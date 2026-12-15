import { createHash } from "node:crypto";
import type { AgentEvent, RunRequest, RunResult } from "@forge/protocol";
import type { RuntimePolicy } from "@forge/agent-profile";
import type { StepExecutionInput, StepExecutor, StepOutcome } from "./executor-types.js";
import type { RunSpec, StepSpec } from "./types.js";

export const FORGE_AGENT_STEP_KIND = "forge.agent" as const;
export const FIRST_PARTY_RUN_ORIGIN = "first-party-chat";

export function isFirstPartyChatPolicyContext(
  policyContext: Record<string, unknown>,
): boolean {
  return policyContext.origin === FIRST_PARTY_RUN_ORIGIN;
}

export interface IdFactory {
  runId(): string;
  correlationId(): string;
  stepId?(): string;
}

export interface ForgeAgentRunFn {
  (
    request: RunRequest,
    emit: (event: AgentEvent) => void,
    signal: AbortSignal,
    runtimePolicy?: RuntimePolicy,
  ): Promise<RunResult>;
}

export interface ForgeAgentStepExecutorOptions {
  run: ForgeAgentRunFn;
  persistResult?: (result: RunResult, input: StepExecutionInput) => string;
  /**
   * On daemon restart, try to recover a finished assistant reply for this step
   * so callers still get a succeeded outcome (and UI「结论」) instead of a silent wait.
   */
  recoverResult?: (input: StepExecutionInput) => RunResult | null;
  emitAgentEvent?: (
    event: AgentEvent,
    links: { runId: string; stepId: string; attemptId: string },
  ) => void;
  unattendedFromRun?: (runId: string) => { companyWorkItemId?: string } | undefined;
}

export function applyUnattendedRunFlags(
  request: RunRequest,
  extras?: { companyWorkItemId?: string },
): RunRequest {
  const companyWorkItemId = request.companyWorkItemId || extras?.companyWorkItemId;
  const autoApply = Boolean(
    request.autoApply ||
    companyWorkItemId ||
    request.automationRun ||
    request.channelRun,
  );
  return {
    ...request,
    autoApply,
    ...(companyWorkItemId ? { companyWorkItemId } : {}),
  };
}

export function runRequestToRunSpec(
  request: RunRequest,
  ids: IdFactory,
): RunSpec {
  const runId = ids.runId();
  return {
    id: runId,
    objective: request.message,
    requestedBy: { kind: "human", id: "local-user" },
    actingSubject: { kind: "agent_profile", id: "forge-default" },
    correlationId: ids.correlationId(),
    policyContext: {},
    steps: [forgeAgentStep(runId, request, ids)],
  };
}

function forgeAgentStep(
  runId: string,
  request: RunRequest,
  ids: IdFactory,
): StepSpec {
  return {
    id: ids.stepId?.() ?? `${runId}:forge-agent`,
    kind: FORGE_AGENT_STEP_KIND,
    dependsOn: [],
    input: forgeAgentRunInput(request),
    idempotencyKey: request.sessionId ?? undefined,
    retry: { maxAttempts: 1, backoffMs: 0, maxBackoffMs: 0 },
    timeoutMs: 3_600_000,
  };
}

export function forgeAgentRunInput(request: RunRequest): RunRequest {
  return {
    cwd: request.cwd,
    message: request.message,
    sessionId: request.sessionId,
    runtime: request.runtime,
    clientRunId: request.clientRunId,
    hookSource: request.hookSource,
    automationRun: request.automationRun,
    channelRun: request.channelRun,
    autoApply: request.autoApply,
    companyWorkItemId: request.companyWorkItemId,
    talentSkillIds: request.talentSkillIds,
    strictTalentSkills: request.strictTalentSkills,
    // Company digital-employee identity — must survive durable step serialization.
    personaPrompt: request.personaPrompt,
    personaLabel: request.personaLabel,
    personaExpected: request.personaExpected,
    requestedDaemonTools: request.requestedDaemonTools,
    files: request.files,
    attachments: request.attachments,
  };
}

export function parseForgeAgentStepInput(input: unknown): RunRequest {
  if (!input || typeof input !== "object") {
    throw new Error("legacy run step input must be an object");
  }
  const value = input as Partial<RunRequest>;
  if (typeof value.cwd !== "string" || typeof value.message !== "string") {
    throw new Error("legacy run step input requires cwd and message");
  }
  return forgeAgentRunInput(value as RunRequest);
}

export function finalTextToArtifactRef(
  sessionId: string,
  finalText: string,
): string {
  const digest = createHash("sha256").update(finalText).digest("hex").slice(0, 16);
  return `artifact:session:${sessionId}:${digest}`;
}

export function bridgeAgentEvent(
  event: AgentEvent,
  links: { runId: string; stepId: string; attemptId: string; correlationId: string },
): Record<string, unknown> {
  return {
    // Marks a bridged AgentEvent payload; not a governance bypass.
    compatibility: true,
    legacyEventType: event.type,
    runId: links.runId,
    stepId: links.stepId,
    attemptId: links.attemptId,
    correlationId: links.correlationId,
    sessionId: "sessionId" in event ? event.sessionId : undefined,
  };
}

export class ForgeAgentStepExecutor implements StepExecutor {
  readonly kind = FORGE_AGENT_STEP_KIND;

  constructor(private readonly options: ForgeAgentStepExecutorOptions) {}

  async execute(
    input: StepExecutionInput,
    signal: AbortSignal,
  ): Promise<StepOutcome> {
    if (signal.aborted) {
      return {
        state: "failed",
        error: { code: "CORE_CANCELLED" },
        retryable: false,
      };
    }

    const company = this.options.unattendedFromRun?.(input.runId);
    const request = applyUnattendedRunFlags(parseForgeAgentStepInput(input.input), company);
    // Only a company dispatch supplies employee capabilities. A chat request
    // cannot opt into the daemon bridge by setting fields in its step input.
    if (!company?.companyWorkItemId || company.companyWorkItemId !== request.companyWorkItemId) {
      delete request.requestedDaemonTools;
    }
    const emit = (event: AgentEvent) => {
      const linked =
        event.type === "session_start" || event.type === "done"
          ? ({ ...event, runId: input.runId } as AgentEvent)
          : event;
      this.options.emitAgentEvent?.(linked, {
        runId: input.runId,
        stepId: input.stepId,
        attemptId: input.attemptId,
      });
    };

    try {
      const result = await this.options.run(
        request,
        emit,
        signal,
        input.runtimePolicy,
      );
      return {
        state: "succeeded",
        outputRef:
          this.options.persistResult?.(result, input) ??
          finalTextToArtifactRef(result.sessionId, result.finalText),
      };
    } catch (error) {
      if (signal.aborted) {
        return {
          state: "failed",
          error: { code: "CORE_CANCELLED" },
          retryable: false,
        };
      }
      return {
        state: "failed",
        error,
        retryable: false,
      };
    }
  }

  async reconcile(input: StepExecutionInput): Promise<StepOutcome | "unknown"> {
    const recovered = this.options.recoverResult?.(input) ?? null;
    const finalText = String(recovered?.finalText || "").trim();
    if (recovered?.sessionId && finalText.length >= 20) {
      return {
        state: "succeeded",
        outputRef:
          this.options.persistResult?.(recovered, input)
          ?? finalTextToArtifactRef(recovered.sessionId, recovered.finalText),
      };
    }
    return {
      state: "failed",
      error: {
        code: "CORE_INTERRUPTED",
        message: "daemon restarted during agent step",
      },
      retryable: false,
    };
  }
}
