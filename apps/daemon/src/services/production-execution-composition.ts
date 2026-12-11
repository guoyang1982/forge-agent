import {
  DurableExecutor,
  ExecutionRecovery,
  ExecutionStore,
  GovernedStepExecutor,
  ForgeAgentStepExecutor,
  StepExecutorRegistry,
  type ClaimedAttempt,
  type ExecutionClock,
  type ForgeAgentRunFn,
  type StoredRun,
  type StoredStep,
} from "@forge/execution";
import type { AgentProfileStore } from "@forge/agent-profile";
import type { ValidationService } from "@forge/evidence";
import { PolicyEngine, type ApprovalService } from "@forge/policy";
import type { BudgetLedgerService } from "@forge/usage-ledger";
import { WorkspaceLeaseService } from "@forge/workspace";
import { EventStore, OutboxDispatcher } from "@forge/event-store";
import type { AgentEvent, ChatContent, EventEnvelope, RunResult } from "@forge/protocol";
import { plainTextFromChatContent } from "@forge/protocol";
import type { StepExecutionInput } from "@forge/execution";
import type { Database } from "@forge/store";
import { createProductionEventSink } from "./core-event-sink.js";
import { getCompanyWorkflowCapabilities } from "./company-workflow-capabilities.js";
import { persistForgeRunResult } from "./forge-run-results.js";
import { createRequirementResearchExecutors } from "./company-workflow-executors.js";

/** Best-effort: last assistant message for a forge.agent step after daemon restart. */
export function recoverForgeAgentResultFromDb(
  db: Database,
  input: StepExecutionInput,
): RunResult | null {
  const stepInput = input.input && typeof input.input === "object"
    ? input.input as { sessionId?: unknown }
    : {};
  let sessionId = typeof stepInput.sessionId === "string" ? stepInput.sessionId.trim() : "";
  if (!sessionId) {
    // Live agent events carry sessionId even when step input never got one.
    const row = db
      .prepare(
        `SELECT envelope_json AS envelope
         FROM core_events
         WHERE run_id = ? AND event_type = 'agent.event'
           AND envelope_json LIKE '%"sessionId":"%'
         ORDER BY sequence DESC
         LIMIT 1`,
      )
      .get(input.runId) as { envelope?: string } | undefined;
    if (row?.envelope) {
      try {
        const env = JSON.parse(row.envelope) as { data?: { sessionId?: string } };
        sessionId = String(env.data?.sessionId || "").trim();
      } catch {
        sessionId = "";
      }
    }
  }
  if (!sessionId) return null;
  const rows = db
    .prepare(
      `SELECT role, content FROM messages
       WHERE session_id = ?
       ORDER BY rowid DESC
       LIMIT 12`,
    )
    .all(sessionId) as Array<{ role: string; content: string }>;
  for (const row of rows) {
    if (row.role !== "assistant") continue;
    let payload: unknown = row.content;
    try {
      payload = JSON.parse(row.content);
    } catch {
      /* plain */
    }
    const chatContent: ChatContent | undefined =
      payload && typeof payload === "object" && "content" in payload
        ? (payload as { content: ChatContent }).content
        : typeof payload === "string"
          ? payload
          : undefined;
    const text = plainTextFromChatContent(chatContent).trim();
    if (text.length >= 20) return { sessionId, finalText: text };
  }
  return null;
}

export interface CoreEventDeliveryFailure {
  event: EventEnvelope;
  error: Error;
}

export interface CoreEventDeliveryFailureSource {
  onCoreEventBroadcastFailure(
    listener: (failure: CoreEventDeliveryFailure) => void,
  ): () => void;
}

export interface ProductionExecutionCompositionOptions {
  db: ConstructorParameters<typeof EventStore>[0];
  clock: ExecutionClock;
  run: ForgeAgentRunFn;
  broadcast(event: EventEnvelope): void | { failed: number };
  onDeliveryFailure?(failure: CoreEventDeliveryFailure): void;
  governance?: {
    profiles: AgentProfileStore;
    approvals: ApprovalService;
    budgets: BudgetLedgerService;
    leases: WorkspaceLeaseService;
    validations: ValidationService;
  };
}

/** Production-only durable execution wiring, shared by main and socket e2e tests. */
export function createProductionExecutionComposition(
  options: ProductionExecutionCompositionOptions,
) {
  const eventStore = new EventStore(options.db);
  const outboxDispatcher = new OutboxDispatcher({
    store: eventStore,
    destination: "internal",
    publish: (claim) => {
      const event = claim.payload as EventEnvelope;
      const result = options.broadcast(event);
      if (result && result.failed > 0) {
        throw new Error(
          `CoreEvent broadcast failed for ${result.failed} subscriber(s)`,
        );
      }
    },
    onFailure: ({ claim, error, terminal }) => {
      const event = claim.payload as EventEnvelope;
      const deliveryError =
        error instanceof Error ? error : new Error(String(error));
      options.onDeliveryFailure?.({
        event,
        error: new Error(
          `${deliveryError.message}${terminal ? " (delivery abandoned)" : " (delivery scheduled for retry)"}`,
        ),
      });
    },
    onLoopError: (error) => {
      console.error(`[forge:events] Outbox dispatch loop failed: ${String(error)}`);
    },
  });
  let executionStore!: ExecutionStore;
  const eventSink = createProductionEventSink({
    events: eventStore,
    getCorrelationId: (runId) => executionStore.getRun(runId)?.correlationId,
    getActingSubject: (runId) => executionStore.getRun(runId)?.spec.actingSubject,
    broadcast: options.broadcast,
    reportDeliveryFailure: (event, error) => {
      options.onDeliveryFailure?.({ event, error });
    },
    now: options.clock.now,
  });
  executionStore = new ExecutionStore(options.db, eventSink.appendInTransaction, {
    onCommitted: eventSink.flush,
    onRolledBack: eventSink.discard,
  });
  const firstPartyEmits = new Map<string, (event: AgentEvent) => void>();
  const stepExecutors = new StepExecutorRegistry();
  stepExecutors.register(
    new ForgeAgentStepExecutor({
      emitAgentEvent: (event, links) => {
        eventSink.emitAgentEvent(event, links);
        firstPartyEmits.get(links.runId)?.(event);
      },
      run: options.run,
      persistResult: (result) => persistForgeRunResult(options.db, result),
      recoverResult: (input) => recoverForgeAgentResultFromDb(options.db, input),
      unattendedFromRun: (runId) => {
        const companyWorkItemId = executionStore.getRun(runId)?.spec.policyContext?.companyWorkItemId;
        return typeof companyWorkItemId === "string" ? { companyWorkItemId } : undefined;
      },
    }),
  );
  for (const executor of createRequirementResearchExecutors({
    db: options.db,
    executionStore,
    run: options.run,
    emitAgentEvent: (event, links) => {
      eventSink.emitAgentEvent(event, links);
      firstPartyEmits.get(links.runId)?.(event);
    },
  })) {
    stepExecutors.register(executor);
  }
  const governedExecutor = options.governance
    ? new GovernedStepExecutor(
        {
          profile: { resolve: (input) => Promise.resolve(options.governance!.profiles.resolveSnapshot(input)) },
          workspace: {
            acquire: (input) => Promise.resolve(options.governance!.leases.acquire(input)),
            renew: (leaseId, expiresAt) =>
              Promise.resolve(options.governance!.leases.renew(leaseId, expiresAt)),
            release: async (leaseId, reason) => {
              options.governance!.leases.release(leaseId, reason);
            },
          },
          policy: { authorize: (input) => PolicyEngine.fromDatabase(options.db).authorize(input) },
          approval: {
            requestApproval: (input) => options.governance!.approvals.requestApproval(input),
            getApproval: (approvalId) => options.governance!.approvals.getApproval(approvalId),
            consumeApproval: (approvalId) => {
              options.governance!.approvals.consumeApproval(approvalId);
            },
          },
          budget: {
            reserve: async (input) => options.governance!.budgets.reserve(input),
            renew: async (reservationId, expiresAt) => {
              options.governance!.budgets.renew(reservationId, expiresAt);
            },
            commit: async (reservationId, amountMinor) => {
              options.governance!.budgets.commit(reservationId, amountMinor);
            },
            release: async (reservationId, reason) => {
              options.governance!.budgets.release(reservationId, reason);
            },
          },
          evidence: {
            hasCoverage: (input) => options.governance!.validations.hasCoverage(input),
            validateDelivery: (input) => options.governance!.validations.validateDelivery(input),
          },
          step: {
            execute: (input, signal) => {
              const step = stepExecutors.get(input.kind);
              if (!step) {
                return Promise.resolve({
                  state: "failed" as const,
                  error: { code: "EXECUTOR_NOT_FOUND", kind: input.kind },
                  retryable: false,
                });
              }
              return step.execute(input, signal);
            },
          },
        },
        executionStore,
        options.clock,
      )
    : undefined;
  const executor = new DurableExecutor(executionStore, stepExecutors, options.clock, {
    governedExecutor,
    requireGovernance: Boolean(governedExecutor),
    buildGovernedInput: governedExecutor
      ? (claimed, step, run) => buildProductionGovernedInput(
          claimed,
          step,
          run,
          executionStore,
        )
      : undefined,
  });
  const executionRecovery = new ExecutionRecovery(
    executionStore,
    stepExecutors,
    options.clock,
  );

  return {
    companyWorkflowCapabilities: () => getCompanyWorkflowCapabilities(stepExecutors, { researchOrchestrationReady: true }),
    eventStore,
    outboxDispatcher,
    executionStore,
    executor,
    executionRecovery,
    bindFirstPartyEmit(
      runId: string,
      emit: (event: AgentEvent) => void,
    ): () => void {
      firstPartyEmits.set(runId, emit);
      return () => {
        firstPartyEmits.delete(runId);
      };
    },
    observeDeliveryFailures(source: CoreEventDeliveryFailureSource): () => void {
      if (!options.onDeliveryFailure) return () => undefined;
      return source.onCoreEventBroadcastFailure(options.onDeliveryFailure);
    },
  };
}

export function buildProductionGovernedInput(
  claimed: ClaimedAttempt,
  step: StoredStep,
  run: StoredRun,
  store: ExecutionStore,
) {
  const governance = readRecord(readRecord(run.spec.policyContext.stepGovernance)?.[step.id])
    ?? readRecord(run.spec.policyContext.governance);
  const resource = readRecord(governance?.resource);
  if (!governance || !resource) return null;
  const profileId = readString(governance.profileId);
  const profileVersionId = readString(governance.profileVersionId);
  const action = readString(governance.action);
  const resourceKind = readString(resource.kind);
  const resourceId = readString(resource.id);
  const risk = readRisk(governance.risk);
  if (!profileId || !profileVersionId || !action || !resourceKind || !resourceId || !risk) {
    return null;
  }
  const workspace = readRecord(governance.workspace);
  const budget = readRecord(governance.budget);
  const delivery = readRecord(governance.delivery);
  const resolved = store.getLatestResolvedWait(run.id, step.id);
  const resumed = readRecord(resolved?.payload);
  const workspaceId = readString(workspace?.id);
  const workspaceRootPath = readString(workspace?.rootPath);
  const budgetAccountId = readString(budget?.accountId) ?? run.spec.budgetAccountId;
  const budgetAmountMinor = readNonNegativeInteger(budget?.amountMinor);
  if (!workspaceId || !workspaceRootPath || !budgetAccountId || budgetAmountMinor == null) {
    return null;
  }
  return {
    runId: claimed.runId,
    stepId: claimed.stepId,
    attemptId: claimed.id,
    attemptNumber: claimed.attemptNumber,
    kind: step.kind,
    input: step.input,
    idempotencyKey: step.idempotencyKey,
    timeoutMs: step.timeoutMs,
    profileId,
    profileVersionId,
    actingSubject: run.spec.actingSubject,
    action,
    resource: { kind: resourceKind, id: resourceId },
    risk,
    policyContext: {
      ...run.spec.policyContext,
      ...(resolved
        ? {
            approvalResume: resumed ?? null,
          }
        : {}),
    },
    workspaceId,
    workspaceRootPath,
    workspaceMode: workspace?.mode === "read" ? "read" as const : "write" as const,
    budgetAccountId,
    budgetAmountMinor: BigInt(budgetAmountMinor),
    ...(delivery
      ? {
          deliveryId: readString(delivery.id) ?? step.id,
          artifactIds: readStringArray(delivery.artifactIds),
          evidenceIds: readStringArray(delivery.evidenceIds),
        }
      : {}),
  };
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
    ? value
    : [];
}

function readNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function readRisk(value: unknown): "low" | "medium" | "high" | "critical" | undefined {
  return value === "low" || value === "medium" || value === "high" || value === "critical"
    ? value
    : undefined;
}
