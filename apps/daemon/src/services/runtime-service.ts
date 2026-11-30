import type {
  RuntimeListResult,
  RuntimeModelSummary,
  RuntimeProbeResult,
  RuntimeProviderSummary,
  RuntimeStatus,
} from "@forge/protocol";
import { getProvider, loadConfig } from "@forge/config";
import { acpSessionPool } from "./acp-session-pool.js";
import {
  listClaudeModels,
  prewarmClaudeRuntime,
  releaseAllClaudePrewarm,
  releaseClaudeSession,
} from "./claude-runtime.js";
import {
  listCodexModels,
  listCodexModes,
  prewarmCodexAppServer,
  releaseAllCodexPrewarm,
  releaseCodexSession,
  resolveCodexBinary,
} from "./codex-runtime.js";
import { listCursorModes, prewarmCursorAcp, probeCursorRuntime } from "./cursor-runtime.js";
import { resolveCli } from "./cli-binary.js";

function summarizeBinaryProvider(options: {
  id: string;
  label: string;
  kind: RuntimeProviderSummary["kind"];
  binary: string;
  envVar: string;
  readyMessage: string;
}): RuntimeProviderSummary {
  // Re-probe on every listing so an install or upgrade shows up without a daemon restart.
  const found = resolveCli(options.binary, { envVar: options.envVar, refresh: true });
  if (!found) {
    return {
      id: options.id,
      label: options.label,
      kind: options.kind,
      status: "binary_missing",
      message: `未找到 ${options.binary} CLI（可设置 ${options.envVar} 指定路径）`,
    };
  }
  return {
    id: options.id,
    label: options.label,
    kind: options.kind,
    status: "ready",
    message: found.version ? `${options.readyMessage}（v${found.version}）` : options.readyMessage,
    binaryPath: found.path,
    ...(found.version ? { version: found.version } : {}),
  };
}

/** Models selectable for the built-in Forge Agent (config profiles + provider catalog). */
export function listForgeModels(cwd?: string): RuntimeModelSummary[] {
  const cfg = loadConfig(cwd ? { cwd } : undefined);
  const models: RuntimeModelSummary[] = [];
  const seen = new Set<string>();
  const push = (entry: RuntimeModelSummary) => {
    const key = entry.model.trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    models.push(entry);
  };

  const profiles = cfg.profiles ?? {};
  for (const [id, profile] of Object.entries(profiles)) {
    if (profile.enabled === false) continue;
    const name = typeof profile.name === "string" ? profile.name.trim() : "";
    if (!name) continue;
    push({
      id: name,
      model: name,
      displayName: id !== name ? `${name} · ${id}` : name,
      isDefault: id === cfg.activeProfile || name === cfg.model?.name,
    });
  }

  const providerId =
    (typeof cfg.model?.provider === "string" && cfg.model.provider.trim())
    || (typeof cfg.activeProfile === "string" && cfg.activeProfile.trim())
    || "";
  const catalog = providerId ? getProvider(providerId) : undefined;
  if (catalog) {
    for (const item of catalog.models) {
      push({
        id: item.id,
        model: item.id,
        displayName: item.label || item.id,
        isDefault: item.id === catalog.defaultModel && !models.some((m) => m.isDefault),
      });
    }
  }

  if (typeof cfg.model?.name === "string" && cfg.model.name.trim()) {
    push({
      id: cfg.model.name.trim(),
      model: cfg.model.name.trim(),
      displayName: cfg.model.name.trim(),
      isDefault: !models.some((m) => m.isDefault),
    });
  }

  if (models.length && !models.some((m) => m.isDefault)) {
    models[0]!.isDefault = true;
  }
  return models.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
}

export async function listRuntimes(cwd: string): Promise<RuntimeListResult> {
  const cursorProbe = await probeCursorRuntime(cwd);
  const forgeModels = listForgeModels(cwd);
  const claude = summarizeBinaryProvider({
    id: "claude-code",
    label: "Claude Code",
    kind: "cli",
    binary: "claude",
    envVar: "FORGE_CLAUDE_PATH",
    readyMessage: "Claude Code CLI 可用",
  });
  if (claude.status === "ready") {
    claude.models = listClaudeModels().models;
  }

  const codexBinary = resolveCodexBinary();
  const codex: RuntimeProviderSummary = codexBinary
    ? {
        id: "codex",
        label: "Codex",
        kind: "app-server",
        status: "ready",
        message: "Codex app-server 可用",
        binaryPath: codexBinary,
      }
    : {
        id: "codex",
        label: "Codex",
        kind: "app-server",
        status: "binary_missing",
        message: "未找到 codex CLI",
      };
  if (codex.status === "ready") {
    codex.modes = listCodexModes();
    try {
      const listed = await listCodexModels(cwd);
      codex.models = [...listed.models].sort(
        (a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)),
      );
    } catch (cause) {
      codex.message = cause instanceof Error
        ? `Codex 可用，但模型列表加载失败：${cause.message}`
        : "Codex 可用，但模型列表加载失败";
    }
  }

  const providers: RuntimeProviderSummary[] = [
    {
      id: "forge",
      label: "Forge Agent",
      kind: "default",
      status: "ready",
      message: "内置 ReAct runtime",
      models: forgeModels,
    },
    claude,
    codex,
    {
      id: cursorProbe.provider,
      label: "Cursor",
      kind: "acp",
      status: cursorProbe.status,
      message: cursorProbe.message,
      binaryPath: cursorProbe.binaryPath,
      modes: cursorProbe.modes ?? listCursorModes(),
      models: cursorProbe.models,
    },
    {
      id: "opencode",
      label: "OpenCode",
      kind: "acp",
      status: "needs_setup",
      message: "ACP provider，即将支持",
    },
  ];
  return { providers };
}

export async function closeAcpSession(params: {
  provider?: string;
  sessionId: string;
}): Promise<{ ok: true; released: number }> {
  if (!params.provider || params.provider === "*") {
    const released = await acpSessionPool.releaseForgeSession(params.sessionId);
    return { ok: true, released };
  }
  await acpSessionPool.release(params.provider, params.sessionId);
  return { ok: true, released: 1 };
}

export async function releaseAcpForgeSession(sessionId: string): Promise<{ released: number }> {
  const released = await acpSessionPool.releaseForgeSession(sessionId);
  releaseCodexSession(sessionId);
  releaseClaudeSession(sessionId);
  return { released };
}

export async function releaseAllAcpSessions(): Promise<{ released: number }> {
  const released = await acpSessionPool.releaseAll();
  releaseAllCodexPrewarm();
  releaseAllClaudePrewarm();
  return { released };
}

export function listWarmAcpSessions(): Array<{
  providerKey: string;
  forgeSessionId: string;
  cwd: string;
  model?: string;
  mode?: string;
  lastUsedAt: number;
  prewarm?: boolean;
}> {
  return acpSessionPool.listWarmSessions();
}

export async function prewarmAcpSession(params: {
  provider: string;
  cwd: string;
  model?: string;
  mode?: string;
  sandboxMode?: string;
}): Promise<{ ok: boolean; skipped?: string }> {
  const cwd = String(params.cwd || "").trim();
  if (!cwd) throw new Error("cwd required");
  if (params.provider === "cursor") {
    return prewarmCursorAcp({
      cwd,
      model: params.model,
      mode: params.mode,
      sandboxMode: params.sandboxMode as never,
    });
  }
  if (params.provider === "codex") {
    return prewarmCodexAppServer({
      cwd,
      model: params.model,
      mode: params.mode,
      sandboxMode: params.sandboxMode,
    });
  }
  if (params.provider === "claude-code") {
    return prewarmClaudeRuntime({
      cwd,
      model: params.model,
      mode: params.mode,
    });
  }
  return { ok: false, skipped: "unsupported_provider" };
}

export async function probeRuntimeProvider(
  provider: string,
  cwd: string,
): Promise<RuntimeProbeResult> {
  if (provider === "cursor") return probeCursorRuntime(cwd);
  const listed = await listRuntimes(cwd);
  const match = listed.providers.find((item) => item.id === provider);
  if (!match) {
    return { provider, status: "needs_setup" as RuntimeStatus, message: "未知 runtime" };
  }
  return {
    provider: match.id,
    status: match.status,
    message: match.message,
    binaryPath: match.binaryPath,
    modes: match.modes,
    models: match.models,
  };
}
