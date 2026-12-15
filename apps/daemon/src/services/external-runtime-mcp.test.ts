import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FORGE_DAEMON_TOOLS_MCP_NAME,
  buildExternalRuntimeMcpServers,
  resolveForgeMcpBridgeCliPath,
} from "./external-runtime-mcp.js";

describe("buildExternalRuntimeMcpServers", () => {
  it("resolves the real sibling bridge from the daemon module, independent of the run cwd", () => {
    expect(resolveForgeMcpBridgeCliPath()).toBe(
      join(import.meta.dirname, "../../../mcp-forge-bridge/dist/cli.js"),
    );
  });

  it("returns only user/plugin servers when no grant bridge is provided", () => {
    const cwd = tempDir();
    expect(buildExternalRuntimeMcpServers({ cwd })).toEqual(
      expect.not.arrayContaining([
        expect.objectContaining({ name: FORGE_DAEMON_TOOLS_MCP_NAME }),
      ]),
    );
  });

  it("injects forge-daemon-tools with socket + grant env when bridge is set", () => {
    const root = tempDir();
    const cliDir = join(root, "apps", "mcp-forge-bridge", "dist");
    mkdirSync(cliDir, { recursive: true });
    const cliPath = join(cliDir, "cli.js");
    writeFileSync(cliPath, "// stub\n");

    const cwd = tempDir();
    const servers = buildExternalRuntimeMcpServers({
      cwd,
      monorepoRoot: root,
      bridge: {
        grantToken: "tok-1",
        socketPath: "/tmp/forge.sock",
        grantId: "g1",
      },
    });

    expect(resolveForgeMcpBridgeCliPath(root)).toBe(cliPath);
    expect(servers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: FORGE_DAEMON_TOOLS_MCP_NAME,
          command: process.execPath,
          args: [cliPath],
          env: expect.arrayContaining([
            { name: "FORGE_SOCKET", value: "/tmp/forge.sock" },
            { name: "FORGE_TOOL_GRANT", value: "tok-1" },
          ]),
        }),
      ]),
    );
  });

  it("reports a missing bridge instead of silently running without requested tools", () => {
    const root = tempDir();
    const cwd = tempDir();
    expect(() => buildExternalRuntimeMcpServers({
      cwd,
      monorepoRoot: root,
      bridge: { grantToken: "tok", socketPath: "/tmp/x.sock" },
    })).toThrow(/@forge\/mcp-forge-bridge/);
  });
});

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "forge-ext-mcp-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
