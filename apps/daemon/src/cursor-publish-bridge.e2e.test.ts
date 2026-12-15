import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { SessionStore } from "@forge/session";
import { ForgeStore } from "@forge/store";
import { McpClient } from "@forge/tool-mcp";
import { DaemonHost } from "./host/daemon-host.js";
import type { ForgeDaemonContext } from "./modules/context.js";
import { createDaemonToolsModule } from "./modules/daemon-tools-module.js";
import { AcpClient } from "./services/acp-client.js";
import { CancelService } from "./services/cancel-service.js";
import { executeForgeRun } from "./services/run-service.js";
import { ToolGrantStore } from "./services/tool-grant-store.js";

vi.mock("./services/cli-binary.js", () => ({
  resolveCli: () => ({ path: "mock-cursor" }),
  invalidateCli: () => {},
}));

it("opens the bridge supplied to Cursor, lists tools, queries accounts and revokes the grant", async () => {
  const root = mkdtempSync(join(tmpdir(), "forge-mcp-"));
  const socketPath = join(root, "daemon.sock");
  const store = ForgeStore.open({
    dbPath: join(root, "data.db"),
    migrationsDir: join(import.meta.dirname, "../../../migrations"),
    owner: "test",
  });
  const toolGrants = new ToolGrantStore();
  const host = new DaemonHost([createDaemonToolsModule()], {
    store, socketPath, toolGrants,
    extensionTools: { publish: { db: store.db, subject: { kind: "human", id: "local" } } },
  } as ForgeDaemonContext);
  const tools = ["connector_list_publish_accounts", "connector_publish"];
  let mcp: McpClient | undefined;
  // Replace only Cursor's model process. Use its exact session/new configuration
  // to start the built stdio bridge against the real, isolated daemon socket.
  const spawn = vi.spyOn(AcpClient, "spawn").mockReturnValue({
    onStderr() {}, initialize: async () => ({}), authenticate: async () => {},
    async sessionNew({ mcpServers }: { mcpServers: Array<{
      name: string; command: string; args: string[]; env: { name: string; value: string }[];
    }> }) {
      const server = mcpServers.find((entry) => entry.name === "forge-daemon-tools");
      if (!server) throw new Error("missing forge-daemon-tools in session/new");
      mcp = new McpClient({
        ...server,
        env: Object.fromEntries(server.env.map(({ name, value }) => [name, value])),
      });
      expect((await mcp.listTools()).map((tool) => tool.name).sort()).toEqual(tools);
      const result = JSON.parse(await mcp.callTool(tools[0], {}));
      expect(result.ok).toBe(true);
      expect(JSON.parse(result.result)).toEqual({ ok: true, accounts: [] });
      return "acp-session";
    },
    setPermissionHandler() {}, close() {},
    async *promptStream() { yield { kind: "result", stopReason: "end_turn" }; },
  } as unknown as AcpClient);
  try {
    await host.start();
    await executeForgeRun({
      cwd: root, message: "只查发布账号", companyWorkItemId: "work-test",
      runtime: { provider: "cursor" }, requestedDaemonTools: ["read_file", ...tools],
    }, () => {}, {
      sessions: new SessionStore(store.db), cancelService: new CancelService(),
      getRuntime: async () => ({} as never), toolGrants, daemonSocketPath: socketPath,
    });
    expect(spawn).toHaveBeenCalledOnce();
    expect(toolGrants.size()).toBe(0);
    expect(await mcp?.listTools()).toEqual([]);
  } finally {
    spawn.mockRestore();
    mcp?.stop();
    await host.stop();
    rmSync(root, { recursive: true, force: true });
  }
}, 15_000);
