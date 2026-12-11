import type { RunSpec, TraceGetResult } from "@forge/protocol";
import { rpcFault } from "@forge/protocol";
import type { DaemonModule } from "../host/types.js";
import { RpcFaultError, TypedRouter } from "../host/router.js";
import type {
  DurableExecutor,
  ExecutionClock,
  ExecutionRecovery,
  ExecutionStore,
} from "@forge/execution";
import { buildTrace, toTraceTree } from "@forge/execution";
import type { EventStore } from "@forge/event-store";
import type { ForgeDaemonContext } from "./context.js";

export interface ExecutionModuleContext {
  executionStore: ExecutionStore;
  executionClock: ExecutionClock;
  executor: DurableExecutor;
  executionRecovery: ExecutionRecovery;
  wakeExecutor(): void;
}

export function createExecutionModule(): DaemonModule<ForgeDaemonContext> {
  return {
    id: "execution",
    featureId: "core.execution.v2",
    feature: { version: 1, enabled: true },
    register(router, context) {
      router.register("run.create", async (spec, rpc) =>
        handleRunCreate(spec, context, rpc.correlationId),
      );
      router.register("run.get", async (params, rpc) =>
        handleRunGet(params.runId, context, rpc.correlationId),
      );
      router.register("run.cancel", async (params, rpc) =>
        handleRunCancel(params, context, rpc.correlationId),
      );
      router.register("run.resume", async (params, rpc) =>
        handleRunResume(params, context, rpc.correlationId),
      );
      router.register("trace.get", async (params, rpc) =>
        handleTraceGet(params, context, rpc.correlationId),
      );
    },
    start: async (context) => {
      await context.executionRecovery.recoverOnStartup();
      context.workspaceLeases?.reclaimExpired(context.executionClock.now());
      context.workspaceLeases?.reclaimOrphaned?.();
      context.wakeExecutor();
    },
  };
}

const SOLO_ASSIGNMENT_FLOW = "单独处理";

/** Which accepted document a company run may link to, if any. */
export function companyRunAnchorOptions(
  context: ForgeDaemonContext,
  workItemId: string,
): { allowSpecAnchor: boolean; allowBriefAnchor: boolean } {
  const row = context.store.db
    .prepare(
      `SELECT w.flow_step_id AS stepId, COALESCE(w.flow_id, p.flow_id) AS flowId
       FROM company_work_items w
       LEFT JOIN company_projects p ON p.id = w.project_id
       WHERE w.id = ?`,
    )
    .get(workItemId) as { stepId: string | null; flowId: string | null } | undefined;
  if (!row?.stepId || !row.flowId) return { allowSpecAnchor: false, allowBriefAnchor: false };
  const flow = context.store.db
    .prepare(`SELECT name, steps_json AS stepsJson FROM company_flows WHERE id = ?`)
    .get(row.flowId) as { name: string; stepsJson: string } | undefined;
  if (!flow) return { allowSpecAnchor: false, allowBriefAnchor: false };
  try {
    const steps = JSON.parse(flow.stepsJson) as Array<{ id: string; role?: string }>;
    const role = steps.find((step) => step.id === row.stepId)?.role;
    const solo = flow.name === SOLO_ASSIGNMENT_FLOW && role === "custom";
    return {
      allowSpecAnchor: role === "custom" && !solo,
      allowBriefAnchor: solo,
    };
  } catch {
    return { allowSpecAnchor: false, allowBriefAnchor: false };
  }
}

export function createLinkedCompanyRun(
  spec: RunSpec,
  context: ForgeDaemonContext,
  correlationId: string,
) {
  validateRunSpec(spec, correlationId);
  const workItemId =
    typeof spec.policyContext.companyWorkItemId === "string"
      ? spec.policyContext.companyWorkItemId
      : undefined;
  if (workItemId === undefined) {
    throw new RpcFaultError(
      rpcFault("INVALID_REQUEST", "companyWorkItemId is required", { correlationId }),
    );
  }
  let plan;
  try {
    plan = context.company.gates.assertLinkedRunAllowed(
      workItemId,
      companyRunAnchorOptions(context, workItemId),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/plan not accepted|spec not accepted/.test(message)) {
      throw new RpcFaultError(
        rpcFault("POLICY_DENIED", message, { correlationId }),
      );
    }
    throw error;
  }
  const created = context.executionStore.createRun(
    spec,
    context.executionClock.now(),
  );
  context.company.gates.linkRun({
    workItemId,
    runId: created.id,
    planArtifactId: plan?.id ?? null,
  });
  context.wakeExecutor();
  return { runId: created.id, state: created.state };
}

async function handleRunCreate(
  spec: RunSpec,
  context: ForgeDaemonContext,
  correlationId: string,
) {
  if (typeof spec.policyContext?.companyWorkItemId === "string") {
    return createLinkedCompanyRun(spec, context, correlationId);
  }
  validateRunSpec(spec, correlationId);
  const created = context.executionStore.createRun(spec, context.executionClock.now());
  context.wakeExecutor();
  return { runId: created.id, state: created.state };
}

async function handleRunGet(
  runId: string,
  context: ForgeDaemonContext,
  correlationId: string,
) {
  if (!runId) {
    throw invalidRequest("runId is required", correlationId);
  }
  const run = context.executionStore.getRun(runId);
  if (!run) {
    throw invalidRequest("run not found", correlationId);
  }
  return {
    runId: run.id,
    state: run.state,
    objective: run.spec.objective,
    correlationId: run.correlationId,
    steps: run.spec.steps.map((step) => ({
      id: step.id,
      kind: step.kind,
      state: context.executionStore.getStep(run.id, step.id)?.state ?? "pending",
    })),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

async function handleRunCancel(
  params: { runId?: string; sessionId?: string; reason?: string },
  context: ForgeDaemonContext,
  correlationId: string,
) {
  if (params.runId) {
    const run = context.executionStore.getRun(params.runId);
    if (!run) {
      throw invalidRequest("run not found", correlationId);
    }
    context.executor.cancelRun(params.runId, params.reason ?? "cancelled by client");
    const sessionId = sessionIdFromRun(run.spec);
    if (sessionId) {
      context.cancelService.cancel(sessionId);
    }
    const cancelled = context.executionStore.getRun(params.runId) ?? run;
    return { ok: true as const, runId: cancelled.id, state: cancelled.state };
  }
  if (params.sessionId) {
    const canceled = context.firstPartyRuns.cancel(params.sessionId);
    return {
      ok: true as const,
      runId: params.sessionId,
      state: canceled.canceled ? ("cancelled" as const) : ("running" as const),
    };
  }
  throw invalidRequest("runId or sessionId is required", correlationId);
}

async function handleRunResume(
  params: { waitId: string; payload: unknown },
  context: ForgeDaemonContext,
  correlationId: string,
) {
  if (!params.waitId) {
    throw invalidRequest("waitId is required", correlationId);
  }
  context.executor.resumeWait(params.waitId, params.payload);
  context.wakeExecutor();
  return { ok: true as const, waitId: params.waitId };
}

const TRACE_PAGE_SIZE = 500;

async function handleTraceGet(
  params: { runId?: string; sessionId?: string },
  context: ForgeDaemonContext,
  correlationId: string,
): Promise<TraceGetResult> {
  const run = params.runId
    ? context.executionStore.getRun(params.runId)
    : params.sessionId
      ? context.executionStore.findLatestRunBySessionId(params.sessionId)
      : null;
  if (!run) {
    throw invalidRequest("run not found", correlationId);
  }
  const events = readAllRunEvents(context.eventStore, run.id);
  const trace = buildTrace(events);
  if (!trace.root.objective) trace.root.objective = run.spec.objective;
  const tree = toTraceTree(trace);
  tree.name = run.spec.objective;
  return {
    runId: run.id,
    sessionId: sessionIdFromRun(run.spec) ?? sessionIdFromTraceEvents(events),
    state: run.state,
    objective: run.spec.objective,
    tree,
    summaries: {
      models: trace.summaries.models,
      tools: trace.summaries.tools,
      versions: trace.summaries.versions,
      totalCostMinor: Number(trace.summaries.totalCostMinor),
      totalPromptTokens: trace.summaries.totalPromptTokens,
      totalCompletionTokens: trace.summaries.totalCompletionTokens,
      contextTokens: trace.summaries.contextTokens || undefined,
      contextSize: trace.summaries.contextSize || undefined,
    },
  };
}

function readAllRunEvents(eventStore: EventStore, runId: string) {
  const events = [];
  let cursor = 0;
  for (;;) {
    const page = eventStore.readAfter({
      sequence: cursor,
      filter: { runId },
      limit: TRACE_PAGE_SIZE,
    });
    if (page.length === 0) break;
    events.push(...page);
    cursor = page[page.length - 1]!.sequence;
    if (page.length < TRACE_PAGE_SIZE) break;
  }
  return events;
}

function sessionIdFromRun(spec: RunSpec): string | undefined {
  const input = spec.steps[0]?.input;
  if (!input || typeof input !== "object") return undefined;
  const sessionId = (input as { sessionId?: unknown }).sessionId;
  return typeof sessionId === "string" && sessionId ? sessionId : undefined;
}

function sessionIdFromTraceEvents(events: Array<{ data?: unknown }>): string | undefined {
  for (const event of events) {
    const data = event.data;
    if (!data || typeof data !== "object") continue;
    const sessionId = (data as { sessionId?: unknown }).sessionId;
    if (typeof sessionId === "string" && sessionId) return sessionId;
  }
  return undefined;
}

function validateRunSpec(spec: RunSpec, correlationId: string): void {
  if (!isRecord(spec)) {
    throw invalidRequest("run spec must be an object", correlationId);
  }
  if (typeof spec.id !== "string" || !spec.id) {
    throw invalidRequest("run spec id is required", correlationId);
  }
  if (typeof spec.objective !== "string" || !spec.objective) {
    throw invalidRequest("run spec objective is required", correlationId);
  }
  if (typeof spec.correlationId !== "string" || !spec.correlationId) {
    throw invalidRequest("run spec correlationId is required", correlationId);
  }
  if (!isRecord(spec.policyContext)) {
    throw invalidRequest("run spec policyContext must be an object", correlationId);
  }
  validateSubjectRef(spec.requestedBy, "requestedBy", correlationId);
  validateSubjectRef(spec.actingSubject, "actingSubject", correlationId);
  if (!Array.isArray(spec.steps) || spec.steps.length === 0) {
    throw invalidRequest("run spec requires at least one step", correlationId);
  }
  for (const step of spec.steps) {
    validateStepSpec(step, correlationId);
  }
}

function validateStepSpec(step: unknown, correlationId: string): void {
  if (!isRecord(step)) {
    throw invalidRequest("step spec must be an object", correlationId);
  }
  if (typeof step.id !== "string" || !step.id) {
    throw invalidRequest("step id is required", correlationId);
  }
  if (typeof step.kind !== "string" || !step.kind) {
    throw invalidRequest("step kind is required", correlationId);
  }
  if (!Array.isArray(step.dependsOn)) {
    throw invalidRequest("step dependsOn must be an array", correlationId);
  }
  if (!isRecord(step.retry)) {
    throw invalidRequest("step retry policy is required", correlationId);
  }
  if (
    !Number.isFinite(step.retry.maxAttempts) ||
    !Number.isFinite(step.retry.backoffMs) ||
    !Number.isFinite(step.retry.maxBackoffMs)
  ) {
    throw invalidRequest("step retry policy is invalid", correlationId);
  }
  if (
    typeof step.timeoutMs !== "number" ||
    !Number.isFinite(step.timeoutMs) ||
    step.timeoutMs <= 0
  ) {
    throw invalidRequest("step timeoutMs must be positive", correlationId);
  }
}

function validateSubjectRef(
  subject: unknown,
  label: string,
  correlationId: string,
): void {
  if (!isRecord(subject)) {
    throw invalidRequest(`${label} must be an object`, correlationId);
  }
  if (typeof subject.kind !== "string" || !subject.kind) {
    throw invalidRequest(`${label}.kind is required`, correlationId);
  }
  if (typeof subject.id !== "string" || !subject.id) {
    throw invalidRequest(`${label}.id is required`, correlationId);
  }
}

function invalidRequest(message: string, correlationId: string): RpcFaultError {
  return new RpcFaultError(
    rpcFault("INVALID_REQUEST", message, { correlationId }),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Test helper: register handlers without module lifecycle. */
export function registerExecutionHandlers(
  router: TypedRouter,
  context: ForgeDaemonContext,
): void {
  createExecutionModule().register(router, context);
}
