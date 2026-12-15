import { randomUUID } from "node:crypto";
import type { AgentEvent } from "@forge/protocol";
import { emitPermissionDismissedIfNeeded } from "./permission-dismiss.js";
import { permissionService } from "./permission-service.js";

export type AcpPermissionOutcome =
  | { outcome: "selected"; optionId: string }
  | { outcome: "cancelled" };

export type AcpPermissionHandler = (
  params: Record<string, unknown>,
) => Promise<AcpPermissionOutcome>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown, keys: string[]): string | null {
  if (!isRecord(value)) return null;
  for (const key of keys) {
    const next = value[key];
    if (typeof next === "string" && next.length > 0) return next;
  }
  return null;
}

function parseAcpPermissionOptions(
  options: unknown,
): Array<{ optionId: string; name: string; kind?: string }> {
  if (!Array.isArray(options)) return [];
  return options
    .filter(isRecord)
    .map((option) => ({
      optionId: String(option.optionId ?? option.id ?? ""),
      name: String(option.name ?? option.label ?? option.optionId ?? "Option"),
      kind: typeof option.kind === "string" ? option.kind : undefined,
    }))
    .filter((option) => option.optionId);
}

function fallbackRejectOptionId(
  options: Array<{ optionId: string; name: string; kind?: string }>,
): string | null {
  const reject = options.find(
    (option) =>
      option.kind?.includes("reject") ||
      /deny|reject|拒绝/i.test(option.name),
  );
  // The first option may be "allow once"; cancel if no reject option exists.
  return reject?.optionId ?? null;
}

function isPublishRequest(toolCall: Record<string, unknown>): boolean {
  const raw = isRecord(toolCall.rawInput) ? toolCall.rawInput : {};
  const publish = /(?:^|[^a-z0-9])connector_publish(?![a-z0-9_])/i;
  if ([toolCall.name, raw.name, raw.toolName, raw.tool_name, raw.tool].some(
    (name) => typeof name === "string" && publish.test(name),
  )) return true;
  const title = typeof toolCall.title === "string" ? toolCall.title.trim() : "";
  if (!/\s/.test(title) && publish.test(title)) return true;
  // Cursor may use the generic title "MCP: tool" with a nested tool descriptor.
  return /^MCP\b/i.test(title) && publish.test(JSON.stringify(toolCall));
}

/** Keep permission banners short so authorize buttons stay on screen. */
export function buildAcpPermissionSummary(toolCall: Record<string, unknown>): string {
  if (isPublishRequest(toolCall)) return "确认通过连接器对外发布（connector_publish）";
  const kind = readString(toolCall, ["kind", "type"]);
  const title = readString(toolCall, ["title", "name"]);
  const raw = isRecord(toolCall.rawInput) ? toolCall.rawInput : {};
  const command = readString(raw, ["command"]);
  const path = readString(raw, ["path", "file_path", "filePath"]);
  const preview = (text: string, max = 96) => {
    const oneLine = text.replace(/\s+/g, " ").trim();
    if (oneLine.length <= max) return oneLine;
    return `${oneLine.slice(0, max)}…`;
  };

  // Cursor sometimes puts the whole shell script into title.
  if (title && (title.length > 120 || /\n/.test(title) || /<<['\"]?PY/.test(title))) {
    const label = kind && kind !== title ? kind : "Shell";
    return `${label}: ${preview(title)}`;
  }
  if (title && command && command !== title) {
    return `${preview(title, 64)}: ${preview(command)}`;
  }
  if (title && path) return `${preview(title, 64)}: ${path}`;
  if (title) return preview(title, 160);
  if (command) return `Shell: ${preview(command)}`;
  if (path) return `ACP 工具: ${path}`;
  if (kind) return `ACP 工具: ${kind}`;
  return "ACP 工具需要授权";
}

/**
 * Unattended company/automation runs should not stall on routine ACP tools.
 * Still ask a human before commands that can wipe the machine or force-push.
 */
export function acpToolCallNeedsHuman(toolCall: Record<string, unknown>): boolean {
  const raw = isRecord(toolCall.rawInput) ? toolCall.rawInput : {};
  if (isPublishRequest(toolCall)) return true;
  const command = readString(raw, ["command"]) ?? readString(toolCall, ["title", "name"]) ?? "";
  return isHighRiskAcpCommand(command);
}

export function isHighRiskAcpCommand(command: string): boolean {
  const text = command.replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (
    [
      /\b(sudo|doas)\b/i,
      /\bgit\s+push\b.*(?:--force|--force-with-lease|(?:^|\s)-f(?:\s|$))/i,
      /\b(?:curl|wget)\b[^|]*\|\s*(?:ba)?sh\b/i,
      /\b(?:mkfs|shutdown|reboot|halt|poweroff)\b/i,
      /\bdiskutil\s+erase/i,
      /\bdd\b.*\bof=\/dev\//i,
      /\bchmod\s+-R\s+777\s+\//i,
    ].some((pattern) => pattern.test(text))
  ) {
    return true;
  }
  // Recursive delete of the machine root, home, or a parent — not a project subfolder.
  const recursiveRm = /\brm\b/.test(text) && /(?:^|\s)-[^\s]*r/.test(text);
  if (!recursiveRm) return false;
  return /(?:^|\s)(?:\/|\/\*|~|\$HOME|\.\.)(?:\s|$)/.test(text)
    || /(?:^|\s)\/(?:etc|System|private|bin|usr|var)(?:\/|\s|$)/.test(text);
}

/** Prefer a one-shot allow so an unattended run does not grant session-always. */
export function pickAcpAllowOption(
  options: Array<{ optionId: string; name: string; kind?: string }>,
): string | null {
  const once = options.find(
    (option) =>
      option.kind === "allow_once" ||
      /allow[-_ ]?once|允许一次/i.test(`${option.optionId} ${option.name}`),
  );
  if (once) return once.optionId;
  const allow = options.find(
    (option) =>
      (option.kind?.includes("allow") ?? false) ||
      /allow|允许|approve/i.test(option.name),
  );
  return allow?.optionId ?? null;
}

export function createAcpPermissionHandler(
  emit: (event: AgentEvent) => void,
  sessionId: string,
  signal?: AbortSignal,
  options?: { autoApproveSafe?: boolean },
): AcpPermissionHandler {
  return async (params) => {
    const toolCall = isRecord(params.toolCall) ? params.toolCall : {};
    const parsed = parseAcpPermissionOptions(params.options);
    if (options?.autoApproveSafe && !acpToolCallNeedsHuman(toolCall)) {
      const optionId = pickAcpAllowOption(parsed);
      if (optionId) return { outcome: "selected", optionId };
    }

    const id = randomUUID();
    const summary = buildAcpPermissionSummary(toolCall);

    emit({
      type: "permission_request",
      sessionId,
      id,
      kind: "acp",
      summary,
      detail: { toolCall, sessionId: params.sessionId },
      options: parsed,
    });

    const decision = await permissionService.waitForResponse(id, {
      sessionId,
      signal,
    });
    emitPermissionDismissedIfNeeded(emit, sessionId, id, decision);

    if (decision.optionId) {
      return { outcome: "selected", optionId: decision.optionId };
    }

    if (!decision.approved) {
      const rejectId = fallbackRejectOptionId(parsed);
      if (rejectId) return { outcome: "selected", optionId: rejectId };
      return { outcome: "cancelled" };
    }

    const allow = pickAcpAllowOption(parsed) ?? parsed[0]?.optionId;
    if (allow) return { outcome: "selected", optionId: allow };
    return { outcome: "cancelled" };
  };
}
