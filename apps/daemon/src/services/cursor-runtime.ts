import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  AgentEvent,
  RunRequest,
  RunResult,
  RuntimeModeSummary,
  RuntimeModelListResult,
  RuntimeModelSummary,
  RuntimeProbeResult,
} from "@forge/protocol";
import { prewarmAcpRuntime, runAcpRuntime } from "./acp-runtime.js";
import { invalidateCli, resolveCli } from "./cli-binary.js";
import {
  buildExternalRuntimeMcpServers,
  type DaemonToolBridgeSession,
} from "./external-runtime-mcp.js";

interface CursorRuntimeOptions {
  cwd: string;
  sessionId: string;
  request: RunRequest;
  priorHistory?: string;
  signal?: AbortSignal;
  emit: (event: AgentEvent) => void;
  daemonToolBridge?: DaemonToolBridgeSession;
}

const CURSOR_BIN_CANDIDATES = ["cursor-agent", "agent"] as const;

const CURSOR_MODES: RuntimeModeSummary[] = [
  { id: "default", label: "Default", isDefault: true },
  { id: "agent", label: "Agent" },
  { id: "ask", label: "Ask" },
  { id: "plan", label: "Plan" },
];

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

/** `FORGE_CURSOR_PATH` overrides discovery; `refresh` re-probes a cached hit (e.g. runtime listing). */
export function resolveCursorBinary(options?: { refresh?: boolean }): string | null {
  for (const candidate of CURSOR_BIN_CANDIDATES) {
    const found = resolveCli(candidate, {
      envVar: candidate === "cursor-agent" ? "FORGE_CURSOR_PATH" : undefined,
      refresh: options?.refresh,
    });
    if (found) return found.path;
    // An explicit override that does not run must not fall through to another binary.
    if (process.env.FORGE_CURSOR_PATH?.trim()) return null;
  }
  return null;
}

export function invalidateCursorBinary(): void {
  for (const candidate of CURSOR_BIN_CANDIDATES) invalidateCli(candidate);
}

function toCursorAcpArgs(request: RunRequest): string[] {
  const sandbox = request.runtime?.sandboxMode;
  if (sandbox === "read-only" || sandbox === "enabled") {
    return ["--sandbox", "enabled"];
  }
  if (sandbox === "danger-full-access" || sandbox === "disabled") {
    return ["--sandbox", "disabled"];
  }
  return [];
}

function cursorAcpArgsKey(request: RunRequest): string {
  return JSON.stringify(toCursorAcpArgs(request));
}

/** cursor-agent model ids are tokens (`auto`, `gpt-5.6-sol-high`, `composer-2.5`). */
const CURSOR_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

function stripInvisible(text: string): string {
  return text.replace(/[\u200b\u200c\u200d\ufeff\u2060]/g, "");
}

function isCursorModelHeader(line: string): boolean {
  return /^available models$/i.test(line.trim());
}

function takeStatusSuffix(name: string): { name: string; isDefault: boolean } {
  const status = name.match(/\s*\(([^)]+)\)\s*$/);
  if (!status || status.index == null) return { name, isDefault: false };
  const parts = status[1].toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const statusWords = new Set(["current", "default"]);
  if (!parts.length || !parts.every((part) => statusWords.has(part))) {
    return { name, isDefault: false };
  }
  return { name: name.slice(0, status.index).trim(), isDefault: true };
}

/**
 * cursor-agent --list-models (2026.07+) prints:
 *   Available models
 *   auto - Auto (current, default)
 *   gpt-5.6-sol-high - GPT-5.6 Sol 1M High
 * Older builds printed a bare id, optionally with `(default)`.
 */
function normalizeCursorModelLine(line: string): RuntimeModelSummary | null {
  const trimmed = stripInvisible(line).trim();
  if (!trimmed || isCursorModelHeader(trimmed)) return null;

  const split = trimmed.match(/^(\S+)\s+-\s+(.+)$/);
  if (!split) {
    const bare = takeStatusSuffix(trimmed);
    if (!CURSOR_MODEL_ID.test(bare.name)) return null;
    return {
      id: bare.name,
      model: bare.name,
      displayName: bare.name,
      isDefault: bare.isDefault,
    };
  }

  const id = split[1] ?? "";
  if (!CURSOR_MODEL_ID.test(id)) return null;
  const named = takeStatusSuffix(split[2] ?? "");
  const displayName = named.name.replace(/[\u0000-\u001f\u007f]/g, "").trim() || id;
  return {
    id,
    model: id,
    displayName,
    isDefault: named.isDefault,
  };
}

function normalizeCursorModelJson(value: unknown): RuntimeModelSummary | null {
  if (typeof value === "string") return normalizeCursorModelLine(value);
  if (!isRecord(value)) return null;
  const id = readString(value, ["id", "model", "name"]);
  if (!id || isCursorModelHeader(id) || !CURSOR_MODEL_ID.test(id)) return null;
  const displayName = readString(value, ["displayName", "name", "label"]) ?? id;
  if (isCursorModelHeader(displayName) && displayName === id) return null;
  return {
    id,
    model: readString(value, ["model"]) ?? id,
    displayName: isCursorModelHeader(displayName) ? id : displayName,
    description: readString(value, ["description"]) ?? undefined,
    isDefault: value.isDefault === true || value.default === true,
  };
}

export function parseCursorModelListText(text: string): RuntimeModelSummary[] {
  const models: RuntimeModelSummary[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const parsed = normalizeCursorModelLine(line);
    if (!parsed || seen.has(parsed.model)) continue;
    seen.add(parsed.model);
    models.push(parsed);
  }
  models.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
  return models;
}

function sortDefaultModelFirst(models: RuntimeModelSummary[]): RuntimeModelSummary[] {
  return [...models].sort(
    (a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)),
  );
}

async function runCursorCommand(
  binary: string,
  cwd: string,
  args: string[],
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.once("error", (cause) => {
      invalidateCursorBinary();
      reject(cause instanceof Error ? cause : new Error(String(cause)));
    });
    child.once("exit", (code) => resolve({ stdout, stderr, code }));
  });
}

const CURSOR_AUTH_REQUIRED = /authentication required|not logged in|login required|unauthenticated/i;

export function listCursorModes(): RuntimeModeSummary[] {
  return CURSOR_MODES;
}

export async function listCursorModels(cwd: string): Promise<RuntimeModelListResult> {
  const binary = resolveCursorBinary();
  if (!binary) {
    throw new Error("未找到 cursor-agent CLI，请先安装 Cursor CLI（curl https://cursor.com/install | bash）");
  }
  const result = await runCursorCommand(binary, cwd, ["--list-models"]);
  if (result.code !== 0 && !result.stdout.trim()) {
    throw new Error(result.stderr.trim() || `cursor-agent --list-models exited (${result.code ?? "unknown"})`);
  }
  const trimmed = result.stdout.trim();
  if (!trimmed) return { models: [] };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return {
        models: sortDefaultModelFirst(
          parsed.map(normalizeCursorModelJson).filter((m): m is RuntimeModelSummary => Boolean(m)),
        ),
      };
    }
    if (isRecord(parsed) && Array.isArray(parsed.models)) {
      return {
        models: sortDefaultModelFirst(
          parsed.models
            .map(normalizeCursorModelJson)
            .filter((m): m is RuntimeModelSummary => Boolean(m)),
        ),
      };
    }
  } catch {
    /* text catalog */
  }
  return { models: parseCursorModelListText(trimmed) };
}

export async function probeCursorRuntime(cwd: string): Promise<RuntimeProbeResult> {
  const binary = resolveCursorBinary({ refresh: true });
  if (!binary) {
    return {
      provider: "cursor",
      status: "binary_missing",
      message: "未找到 cursor-agent CLI",
      modes: CURSOR_MODES,
      models: [],
    };
  }

  try {
    const status = await runCursorCommand(binary, cwd, ["status"]);
    const output = `${status.stdout}\n${status.stderr}`.trim();
    const authed =
      status.code === 0 &&
      !/not logged in|login required|unauthenticated/i.test(output);
    if (!authed && !process.env.CURSOR_API_KEY) {
      return {
        provider: "cursor",
        status: "needs_setup",
        message: "请运行 cursor-agent login 或设置 CURSOR_API_KEY",
        binaryPath: binary,
        modes: CURSOR_MODES,
        models: [],
      };
    }
  } catch {
    if (!process.env.CURSOR_API_KEY) {
      return {
        provider: "cursor",
        status: "needs_setup",
        message: "请运行 cursor-agent login 或设置 CURSOR_API_KEY",
        binaryPath: binary,
        modes: CURSOR_MODES,
        models: [],
      };
    }
  }

  let models: RuntimeModelSummary[] = [];
  try {
    const listed = await listCursorModels(cwd);
    models = listed.models;
  } catch (cause) {
    // `status` can report a cached login while model listing still demands auth.
    const message = cause instanceof Error ? cause.message : String(cause);
    if (CURSOR_AUTH_REQUIRED.test(message)) {
      return {
        provider: "cursor",
        status: "needs_setup",
        message: "Cursor 登录已失效，请运行 cursor-agent login 或设置 CURSOR_API_KEY",
        binaryPath: binary,
        modes: CURSOR_MODES,
        models: [],
      };
    }
    models = [];
  }

  return {
    provider: "cursor",
    status: "ready",
    message: "Cursor Agent ACP 可用",
    binaryPath: binary,
    modes: CURSOR_MODES,
    models,
  };
}

const CURSOR_DRAFT_SESSION_PREFIX = "company-cursor-draft:";
const draftPrewarmKeys = new Set<string>();

function normalizeCursorDraftModel(model?: string): string | undefined {
  const trimmed = model?.trim();
  if (!trimmed || trimmed.toLowerCase() === "auto") return undefined;
  return trimmed;
}

function cursorDraftCwd(cwd?: string): string {
  if (cwd?.trim()) return cwd.trim();
  const root = join(homedir(), ".forge-agent", "cursor-draft");
  mkdirSync(root, { recursive: true });
  return root;
}

function cursorDraftSessionId(
  model?: string,
  purpose: "discussion" | "document" = "discussion",
): string {
  const prefix = purpose === "document" ? "company-cursor-doc:" : CURSOR_DRAFT_SESSION_PREFIX;
  return `${prefix}${normalizeCursorDraftModel(model) ?? "auto"}`;
}

function cursorDraftRequest(options: {
  prompt?: string;
  model?: string;
  cwd: string;
}): RunRequest {
  return {
    message: options.prompt ?? "",
    cwd: options.cwd,
    runtime: {
      provider: "cursor",
      model: normalizeCursorDraftModel(options.model),
      permissionMode: "ask",
      sandboxMode: "enabled",
    },
  };
}

function cursorDraftRuntimeOptions(cwd: string, request: RunRequest) {
  const binary = resolveCursorBinary();
  if (!binary) {
    throw new Error("未找到 cursor-agent CLI，请先安装 Cursor CLI（curl https://cursor.com/install | bash）");
  }
  return {
    cwd,
    request,
    providerKey: "cursor" as const,
    providerLabel: "Cursor Agent",
    // Keep draft fingerprints distinct from full workbench ACP (no MCP, ask+sandbox).
    acpArgsKey: `draft:${cursorAcpArgsKey(request)}`,
    provider: {
      binary,
      acpArgs: toCursorAcpArgs(request),
      clientInfo: { name: "forge-agent", version: "0.2.0" },
    },
    authenticateMethodId: "cursor_login",
    shouldAuthenticate: () => !process.env.CURSOR_API_KEY,
    buildSessionParams: (req: RunRequest) => ({
      model: req.runtime?.model,
      mode: "ask",
      // Discussion drafts are text-only; skip MCP bootstrap cost.
      mcpServers: [],
    }),
  };
}

/** Fire-and-forget ACP prewarm for company Cursor discussion drafts. */
export function ensureCursorDraftPrewarm(options?: { model?: string; cwd?: string }): void {
  if (!resolveCursorBinary()) return;
  const cwd = cursorDraftCwd(options?.cwd);
  const model = normalizeCursorDraftModel(options?.model);
  const key = `${cwd}:${model ?? "auto"}`;
  if (draftPrewarmKeys.has(key)) return;
  draftPrewarmKeys.add(key);
  void prewarmCursorDraftSession({ cwd, model })
    .catch(() => {
      draftPrewarmKeys.delete(key);
    });
}

export async function prewarmCursorDraftSession(options?: {
  model?: string;
  cwd?: string;
}): Promise<{ ok: boolean; skipped?: string }> {
  if (!resolveCursorBinary()) return { ok: false, skipped: "binary_missing" };
  const cwd = cursorDraftCwd(options?.cwd);
  const model = normalizeCursorDraftModel(options?.model);
  const request = cursorDraftRequest({ model, cwd });
  try {
    return await prewarmAcpRuntime(cursorDraftRuntimeOptions(cwd, request));
  } catch {
    return { ok: false };
  }
}

/**
 * Company text via warm ACP ask session (reused across turns).
 * `discussion` = short @ replies; `document` = lifecycle step drafts (spec/plan).
 */
export async function generateCursorAskDraft(options: {
  prompt: string;
  model?: string;
  cwd?: string;
  timeoutMs?: number;
  purpose?: "discussion" | "document";
}): Promise<string> {
  const binary = resolveCursorBinary();
  if (!binary) {
    throw new Error("未找到 cursor-agent CLI，请先安装 Cursor CLI（curl https://cursor.com/install | bash）");
  }
  const purpose = options.purpose ?? "discussion";
  const cwd = cursorDraftCwd(options.cwd);
  const model = normalizeCursorDraftModel(options.model);
  const sessionId = cursorDraftSessionId(model, purpose);
  ensureCursorDraftPrewarm({ cwd, model });

  const wrapped = (
    purpose === "document"
      ? [
        "你在起草公司流程中的一份交付文档。只根据下面正文作答，忽略本会话更早的内容。",
        "不要调用工具、不要改文件。直接输出完整 Markdown 正文，不要寒暄。",
        "",
        options.prompt,
      ]
      : [
        "你在回答公司讨论里的一条消息。只根据下面正文作答，忽略本会话更早的内容。",
        "不要调用工具、不要改文件、不要输出思考过程。直接给出最终中文回复。",
        "",
        options.prompt,
      ]
  ).join("\n");
  const request = cursorDraftRequest({ prompt: wrapped, model, cwd });
  const timeoutMs = options.timeoutMs ?? (purpose === "document" ? 600_000 : 180_000);
  const signal = AbortSignal.timeout(timeoutMs);
  const runtime = cursorDraftRuntimeOptions(cwd, request);

  try {
    const result = await runAcpRuntime({
      ...runtime,
      sessionId,
      request,
      signal,
      emit: () => {},
    });
    const text = (result.finalText || "").trim();
    if (!text) throw new Error(purpose === "document" ? "Cursor 交稿为空" : "Cursor 讨论回复为空");
    return text;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/abort|timeout|超时/i.test(detail)) {
      throw new Error(
        purpose === "document"
          ? `Cursor 交稿超时（>${Math.round(timeoutMs / 1000)}s），可点重试`
          : `Cursor 讨论回复超时（>${Math.round(timeoutMs / 1000)}s）`,
      );
    }
    if (CURSOR_AUTH_REQUIRED.test(detail)) {
      throw new Error("Cursor 未登录。请先执行 cursor-agent login，或设置 CURSOR_API_KEY。");
    }
    throw new Error(`Cursor ${purpose === "document" ? "交稿" : "讨论回复"}失败：${detail.slice(0, 400)}`);
  }
}

export async function runCursorRuntime(options: CursorRuntimeOptions): Promise<RunResult> {
  const binary = resolveCursorBinary();
  if (!binary) {
    throw new Error("未找到 cursor-agent CLI，请先安装 Cursor CLI（curl https://cursor.com/install | bash）");
  }

  return runAcpRuntime({
    cwd: options.cwd,
    sessionId: options.sessionId,
    request: options.request,
    priorHistory: options.priorHistory,
    signal: options.signal,
    emit: options.emit,
    providerKey: "cursor",
    providerLabel: "Cursor Agent",
    acpArgsKey: cursorAcpArgsKey(options.request),
    turnScoped: Boolean(options.daemonToolBridge),
    provider: {
      binary,
      acpArgs: toCursorAcpArgs(options.request),
      clientInfo: { name: "forge-agent", version: "0.2.0" },
    },
    authenticateMethodId: "cursor_login",
    shouldAuthenticate: () => !process.env.CURSOR_API_KEY,
    buildSessionParams: (request, cwd) => {
      const mcpServers = buildExternalRuntimeMcpServers({
        cwd,
        bridge: options.daemonToolBridge,
      });
      return {
        model: request.runtime?.model,
        mode: request.runtime?.permissionMode,
        mcpServers,
      };
    },
  });
}

function cursorAcpRuntimeOptions(
  cwd: string,
  request: RunRequest,
): Omit<Parameters<typeof prewarmAcpRuntime>[0], "emit" | "sessionId"> {
  const binary = resolveCursorBinary();
  if (!binary) {
    throw new Error("未找到 cursor-agent CLI，请先安装 Cursor CLI（curl https://cursor.com/install | bash）");
  }
  return {
    cwd,
    request,
    providerKey: "cursor",
    providerLabel: "Cursor Agent",
    acpArgsKey: cursorAcpArgsKey(request),
    provider: {
      binary,
      acpArgs: toCursorAcpArgs(request),
      clientInfo: { name: "forge-agent", version: "0.2.0" },
    },
    authenticateMethodId: "cursor_login",
    shouldAuthenticate: () => !process.env.CURSOR_API_KEY,
    buildSessionParams: (req, workdir) => {
      // Prewarm has no run-scoped grant; do not inject forge-daemon-tools.
      const mcpServers = buildExternalRuntimeMcpServers({ cwd: workdir });
      return {
        model: req.runtime?.model,
        mode: req.runtime?.permissionMode,
        mcpServers,
      };
    },
  };
}

export async function prewarmCursorAcp(options: {
  cwd: string;
  model?: string;
  mode?: string;
  sandboxMode?: string;
}): Promise<{ ok: boolean; skipped?: string }> {
  if (!resolveCursorBinary()) return { ok: false, skipped: "binary_missing" };
  const request: RunRequest = {
    message: "",
    cwd: options.cwd,
    runtime: {
      provider: "cursor",
      model: options.model,
      permissionMode: options.mode,
      sandboxMode: options.sandboxMode,
    },
  };
  try {
    return await prewarmAcpRuntime(cursorAcpRuntimeOptions(options.cwd, request));
  } catch {
    return { ok: false };
  }
}
