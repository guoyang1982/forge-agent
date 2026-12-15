import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadForgeAcpMcpServers, toAcpMcpServer } from "./acp-mcp-bridge.js";

export const FORGE_DAEMON_TOOLS_MCP_NAME = "forge-daemon-tools";

export interface DaemonToolBridgeSession {
  grantToken: string;
  socketPath: string;
  grantId?: string;
}

export function resolveForgeMcpBridgeCliPath(monorepoRoot?: string): string {
  if (monorepoRoot) return join(monorepoRoot, "apps", "mcp-forge-bridge", "dist", "cli.js");
  // pnpm deploy ships the bridge as a daemon dependency, without a repo root.
  try {
    return createRequire(import.meta.url).resolve("@forge/mcp-forge-bridge/dist/cli.js");
  } catch {
    // Source checkouts before relinking: src/services and dist/services are siblings.
    return fileURLToPath(new URL("../../../mcp-forge-bridge/dist/cli.js", import.meta.url));
  }
}

/**
 * Merge user/plugin ACP MCP servers with an optional grant-scoped Forge bridge.
 * When a grant is present, always inject (or replace) `forge-daemon-tools` so the
 * session carries FORGE_TOOL_GRANT from this run — not a stale mcp.json token.
 */
export function buildExternalRuntimeMcpServers(options: {
  cwd: string;
  bridge?: DaemonToolBridgeSession | null;
  monorepoRoot?: string;
}): unknown[] {
  const base = loadForgeAcpMcpServers(options.cwd).filter((server) => {
    return !(isRecord(server) && server.name === FORGE_DAEMON_TOOLS_MCP_NAME);
  });

  const token = options.bridge?.grantToken?.trim() ?? "";
  const socketPath = options.bridge?.socketPath?.trim() ?? "";
  if (!token || !socketPath) return base;

  const cliPath = resolveForgeMcpBridgeCliPath(options.monorepoRoot);
  if (!existsSync(cliPath)) {
    throw new Error(
      `找不到 Forge 工具桥接程序 ${cliPath}，请构建 @forge/mcp-forge-bridge 后重试。`,
    );
  }

  const injected = toAcpMcpServer({
    name: FORGE_DAEMON_TOOLS_MCP_NAME,
    command: process.execPath,
    args: [cliPath],
    env: {
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
      FORGE_SOCKET: socketPath,
      FORGE_TOOL_GRANT: token,
    },
  });
  if (!injected) throw new Error("无法生成 Forge 工具桥接配置");
  return [...base, injected];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
