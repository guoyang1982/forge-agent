import { LlmError } from "./errors.js";

/**
 * Canonical reasons a model call failed. Shared by the Forge loop and the
 * external runtimes so retry policy, session recovery and UI hints all key
 * off the same values. The string forms are persisted in session events;
 * renaming one is a breaking change.
 */
export type LlmFailureReason =
  | "auth"
  | "quota"
  | "rate_limited"
  | "context_exceeded"
  | "unsupported_input"
  | "model_not_found"
  | "invalid_request"
  | "upstream_unavailable"
  | "network"
  | "timeout"
  | "empty_response"
  | "unknown";

export interface LlmFailure {
  reason: LlmFailureReason;
  /** Transient: the same request may succeed if sent again unchanged. */
  retryable: boolean;
  /** One-line next step for the user, or undefined when the message already says it. */
  hint?: string;
}

const RETRYABLE: ReadonlySet<LlmFailureReason> = new Set([
  "rate_limited",
  "upstream_unavailable",
  "network",
  "empty_response",
]);

const HINTS: Partial<Record<LlmFailureReason, string>> = {
  context_exceeded: "上下文超出模型上限：执行 /compact 压缩会话，或换用更长上下文的模型。",
  rate_limited: "模型服务限流，已自动重试仍失败；稍后再试或切换 profile。",
  upstream_unavailable: "模型服务暂时不可用，已自动重试仍失败；稍后再试或切换 profile。",
  network: "无法连接模型服务，请检查网络、代理或 model.baseUrl。",
  timeout: "模型长时间无响应，已中止本次请求；可重新发送或切换 profile。",
};

const CONTEXT_EXCEEDED =
  /context[_ ]length|maximum context|context window|too many tokens|prompt is too long|input is too long|exceeds? the (?:model'?s? )?(?:max|context)|上下文.*(?:超|过长)/i;
const QUOTA = /insufficient[_ ]quota|insufficient balance|payment required|余额不足|欠费|overdue-payment/i;
const NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function fromStatus(status: number, message: string, code?: string): LlmFailureReason {
  if (status === 401 || status === 403) {
    return QUOTA.test(message) ? "quota" : "auth";
  }
  if (status === 402) return "quota";
  if (status === 429) {
    return code === "insufficient_quota" || QUOTA.test(message) || /quota/i.test(message)
      ? "quota"
      : "rate_limited";
  }
  if (status === 408) return "timeout";
  if (status === 413 || CONTEXT_EXCEEDED.test(message) || code === "context_length_exceeded") {
    return "context_exceeded";
  }
  if (status === 404 && /model/i.test(message)) return "model_not_found";
  if (status === 400 && /image_url|expected text/i.test(message)) return "unsupported_input";
  if (status === 502 && /空内容/.test(message)) return "empty_response";
  if (status >= 500 || status === 529) return "upstream_unavailable";
  if (QUOTA.test(message)) return "quota";
  if (status === 400 || status === 422) return "invalid_request";
  return "unknown";
}

function networkCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && NETWORK_CODES.has(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** True for transport failures where no HTTP response was received. */
export function isNetworkFailure(error: unknown): boolean {
  if (networkCode(error)) return true;
  return error instanceof TypeError && /fetch failed|network|socket/i.test(error.message);
}

export function classifyLlmFailure(error: unknown): LlmFailure {
  let reason: LlmFailureReason;
  if (error instanceof LlmError) {
    reason = error.code === "network" ? "network" : fromStatus(error.status, error.message, error.code);
  } else if (error instanceof Error && error.name === "TimeoutError") {
    reason = "timeout";
  } else if (isNetworkFailure(error)) {
    reason = "network";
  } else {
    const message = error instanceof Error ? error.message : String(error ?? "");
    reason = CONTEXT_EXCEEDED.test(message) ? "context_exceeded" : QUOTA.test(message) ? "quota" : "unknown";
  }
  return { reason, retryable: RETRYABLE.has(reason), hint: HINTS[reason] };
}

/**
 * Classify a free-form error string surfaced by an external agent CLI
 * (Codex / Claude Code / Cursor), which rarely carries an HTTP status.
 */
export function classifyRuntimeErrorText(text: string): LlmFailure {
  const status =
    /(?:status(?: code)?|http(?:\/\d(?:\.\d)?)?|error|code)\D{0,8}\b(401|402|403|404|408|413|429|500|502|503|504|529)\b/i.exec(
      text,
    );
  let reason: LlmFailureReason;
  if (status) {
    reason = fromStatus(Number(status[1]), text);
  } else if (CONTEXT_EXCEEDED.test(text)) {
    reason = "context_exceeded";
  } else if (QUOTA.test(text) || /usage limit|credit balance/i.test(text)) {
    reason = "quota";
  } else if (/rate.?limit|overloaded|too many requests/i.test(text)) {
    reason = "rate_limited";
  } else if (/unauthori[sz]ed|invalid api key|not logged in|please (?:log ?in|login)|authentication/i.test(text)) {
    reason = "auth";
  } else if (/ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|network error|stream disconnected/i.test(text)) {
    reason = "network";
  } else {
    reason = "unknown";
  }
  return { reason, retryable: RETRYABLE.has(reason), hint: HINTS[reason] };
}

/** Delay before retry `attempt` (1-based), honoring Retry-After when the server sent one. */
export function retryDelayMs(attempt: number, baseMs: number, retryAfter?: string | null): number {
  const cap = 30_000;
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, cap);
    const at = Date.parse(retryAfter);
    if (Number.isFinite(at)) return Math.min(Math.max(at - Date.now(), 0), cap);
  }
  const exp = baseMs * 2 ** (attempt - 1);
  return Math.min(exp + Math.floor(Math.random() * baseMs), cap);
}
