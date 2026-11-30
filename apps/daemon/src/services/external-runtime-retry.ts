import type { AgentEvent, RunResult } from "@forge/protocol";
import { classifyRuntimeErrorText, retryDelayMs } from "@forge/llm";
import type { ExternalRuntimeContext, ExternalRuntimeRunner } from "./external-runtime-registry.js";

/** Events that carry no side effect; a run that emitted only these can be replayed safely. */
const NO_PROGRESS_EVENTS = new Set<AgentEvent["type"]>([
  "status",
  "warning",
  "error",
  "session_start",
  "context_usage",
]);

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Run an external agent CLI, retrying once on a transient failure (rate limit,
 * overload, dropped connection) — but only when the failed attempt made no
 * progress. Once the agent has streamed text, called a tool or touched a file,
 * replaying the turn could repeat side effects, so the error surfaces as is.
 */
export async function runExternalWithRetry(input: {
  runner: Pick<ExternalRuntimeRunner, "label" | "run">;
  context: ExternalRuntimeContext;
  maxAttempts?: number;
  baseDelayMs?: number;
}): Promise<RunResult> {
  const { runner, context } = input;
  const maxAttempts = input.maxAttempts ?? 2;
  for (let attempt = 1; ; attempt += 1) {
    let progressed = false;
    let lastErrorText = "";
    const emit = (event: AgentEvent) => {
      if (!NO_PROGRESS_EVENTS.has(event.type)) progressed = true;
      if (event.type === "error") lastErrorText = event.message;
      context.emit(event);
    };
    try {
      return await runner.run({ ...context, emit });
    } catch (e) {
      if (context.signal?.aborted || attempt >= maxAttempts || progressed) throw e;
      const text = `${e instanceof Error ? e.message : String(e)}\n${lastErrorText}`;
      const failure = classifyRuntimeErrorText(text);
      if (!failure.retryable) throw e;
      const delay = retryDelayMs(attempt, input.baseDelayMs ?? 2_000);
      context.emit({
        type: "status",
        phase: "runtime",
        message: `${runner.label} 暂时不可用（${failure.reason}），${Math.ceil(delay / 1000)} 秒后自动重试…`,
      });
      await sleep(delay, context.signal);
    }
  }
}
