import type { ExecutionClock } from "./clock.js";
import type { StepExecutorRegistry } from "./executor-types.js";
import type { ExecutionStore } from "./store.js";
import { FORGE_AGENT_STEP_KIND } from "./forge-agent-adapter.js";

export class ExecutionRecovery {
  constructor(
    private readonly store: ExecutionStore,
    private readonly registry: StepExecutorRegistry,
    private readonly clock: ExecutionClock,
  ) {}

  async recoverOnStartup(): Promise<void> {
    const now = this.clock.now();
    for (const attempt of this.store.listRunningAttempts()) {
      const step = this.store.getStep(attempt.runId, attempt.stepId);
      if (!step) {
        continue;
      }

      const executor = this.registry.get(step.kind);
      // forge.agent often has no idempotencyKey (session id assigned mid-run).
      // Still reconcile so a finished reply is not parked as silent manual_review.
      const shouldReconcile = Boolean(
        executor?.reconcile
        && (step.idempotencyKey || step.kind === FORGE_AGENT_STEP_KIND),
      );
      if (shouldReconcile && executor?.reconcile) {
        const outcome = await executor.reconcile({
          runId: attempt.runId,
          stepId: attempt.stepId,
          attemptId: attempt.id,
          attemptNumber: attempt.attemptNumber,
          kind: step.kind,
          input: step.input,
          idempotencyKey: step.idempotencyKey,
          timeoutMs: step.timeoutMs,
        });

        if (outcome === "unknown") {
          this.store.abandonAttemptForManualReview(attempt.id, now);
          continue;
        }

        if (outcome.state === "succeeded") {
          this.store.finishAttempt(
            attempt.id,
            { state: "succeeded", outputRef: outcome.outputRef },
            now,
          );
          continue;
        }

        if (outcome.state === "waiting") {
          this.store.abandonAttemptForManualReview(attempt.id, now);
          continue;
        }

        if (outcome.retryable) {
          this.store.abandonAttemptAndRetryStep(attempt.id, now);
        } else {
          this.store.finishAttempt(
            attempt.id,
            { state: "failed", error: outcome.error },
            now,
          );
        }
        continue;
      }

      this.store.abandonAttemptForManualReview(attempt.id, now);
    }
  }
}
