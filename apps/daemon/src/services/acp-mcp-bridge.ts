import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, loadMcpServers } from "@forge/config";
import {
  collectPluginMcpServers,
  discoverPlugins,
} from "@forge/plugin-registry";
import type { McpServerConfig } from "@forge/tool-mcp";
import {
  defaultBuiltinPluginsDir,
  defaultProjectPluginsDir,
  defaultUserPluginsDir,
} from "../runtime.js";

const MONOREPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function listEnabledForgeMcpServers(cwd: string): McpServerConfig[] {
  const cfg = loadConfig({ cwd });
  const dataDir = cfg.daemon.dataDir;
  const servers: McpServerConfig[] = [];
  const names = new Set<string>();

  for (const server of cfg.mcp?.servers ?? []) {
    if (server.enabled === false) continue;
    servers.push(server);
    names.add(server.name);
  }

  for (const server of loadMcpServers(dataDir, cwd)) {
    if (names.has(server.name) || server.enabled === false) continue;
    servers.push(server);
    names.add(server.name);
  }

  const plugins = discoverPlugins({
    builtinDir: defaultBuiltinPluginsDir(MONOREPO_ROOT),
    userDir: defaultUserPluginsDir(dataDir),
    projectDir: defaultProjectPluginsDir(cwd),
    config: cfg,
  });

  for (const server of collectPluginMcpServers(plugins)) {
    if (names.has(server.name)) continue;
    servers.push(server);
    names.add(server.name);
  }

  return servers;
}

/**
 * Cursor ACP `session/new` accepts http | sse | stdio. Figma's remote MCP only
 * authorizes catalog clients (Cursor Agent included); `mcp-remote` DCR gets 403.
 * Allowlist URL MCP so we do not reintroduce the multi-URL ACP abort.
 */
const ACP_HTTP_MCP_ALLOWLIST = new Set(["figma"]);

function readCursorMcpServerNames(cwd: string): Set<string> {
  const names = new Set<string>();
  const paths = [
    join(homedir(), ".cursor", "mcp.json"),
    join(resolve(cwd), ".cursor", "mcp.json"),
  ];
  for (const path of paths) {
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as {
        mcpServers?: Record<string, unknown>;
      };
      for (const name of Object.keys(raw.mcpServers ?? {})) {
        if (name) names.add(name);
      }
    } catch {
      /* ignore malformed mcp.json */
    }
  }
  return names;
}

/**
 * Cursor ACP merges session/new MCP onto the workspace lease by server name.
 * Injecting Figma as a bare `{ type: http, url, headers: [] }` uses a *different*
 * oauth storage key (`figma-<hash>`) than `cursor-agent mcp login` (`figma`), so
 * an already-authorized project Figma is overwritten with `needsAuth`.
 * Skip Forge injection when Cursor already configures that server in mcp.json.
 */
function shouldSkipCursorConfiguredHttpMcp(
  server: McpServerConfig,
  cursorConfigured: Set<string>,
): boolean {
  return ACP_HTTP_MCP_ALLOWLIST.has(server.name) && cursorConfigured.has(server.name);
}

function toAcpHttpMcpServer(server: McpServerConfig): Record<string, unknown> | null {
  if (!server.url || !ACP_HTTP_MCP_ALLOWLIST.has(server.name)) return null;
  const headers: Array<{ name: string; value: string }> = [];
  if (server.authorization) {
    headers.push({ name: "Authorization", value: `Bearer ${server.authorization}` });
  }
  return {
    type: "http",
    name: server.name,
    url: server.url,
    // Omit empty headers so Cursor does not force a hashed oauth key shape
    // that diverges from `cursor-agent mcp login` storage when we must inject.
    ...(headers.length > 0 ? { headers } : {}),
  };
}

export function toAcpMcpServer(
  server: McpServerConfig,
  options?: { cursorConfiguredNames?: Set<string> },
): Record<string, unknown> | null {
  if (
    options?.cursorConfiguredNames &&
    shouldSkipCursorConfiguredHttpMcp(server, options.cursorConfiguredNames)
  ) {
    return null;
  }

  // Prefer native http for allowlisted remotes (Figma). mcp-remote is not a
  // Figma-approved OAuth client and fails with RegistrationRejectedError 403.
  const http = toAcpHttpMcpServer(server);
  if (http) return http;

  if (!server.command) return null;
  const command =
    server.cwd &&
    !isAbsolute(server.command) &&
    (server.command.startsWith(".") || server.command.includes("/") || server.command.includes("\\"))
      ? resolve(server.cwd, server.command)
      : server.command;
  // Cursor ACP stdio variant has no `type` field; omit it.
  return {
    name: server.name,
    command,
    args: server.args ?? [],
    env: Object.entries(server.env ?? {}).map(([name, value]) => ({ name, value })),
  };
}

export function loadForgeAcpMcpServers(cwd: string): unknown[] {
  const cursorConfiguredNames = readCursorMcpServerNames(cwd);
  return listEnabledForgeMcpServers(cwd).flatMap((server) => {
    const mapped = toAcpMcpServer(server, { cursorConfiguredNames });
    return mapped ? [mapped] : [];
  });
}
