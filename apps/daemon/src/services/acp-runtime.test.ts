import { describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@forge/protocol";
import { AcpClient } from "./acp-client.js";
import { acpSessionPool } from "./acp-session-pool.js";
import { mapAcpUpdate, prewarmAcpRuntime, runAcpRuntime } from "./acp-runtime.js";

describe("turn-scoped ACP servers", () => {
  it("closes the client when session/new fails before the pool owns it", async () => {
    const close = vi.fn();
    const spawn = vi.spyOn(AcpClient, "spawn").mockReturnValue({
      onStderr() {}, initialize: async () => ({}), close,
      async sessionNew() { throw new Error("MCP startup failed"); },
    } as unknown as AcpClient);
    try {
      await expect(runAcpRuntime({
        provider: { binary: "fake" }, providerKey: "test-mcp", providerLabel: "Fake",
        sessionId: "failed-session", cwd: "/project", emit() {}, turnScoped: true,
        request: { cwd: "/project", message: "只列账号" },
        buildSessionParams: () => ({ mcpServers: [{ name: "forge-daemon-tools" }] }),
      })).rejects.toThrow("MCP startup failed");
      expect(close).toHaveBeenCalledOnce();
    } finally {
      spawn.mockRestore();
    }
  });

  it("does not adopt a prewarm or reuse a previous grant; ordinary turns keep their pool", async () => {
    const sessionNew = vi.fn(async () => "acp-id");
    const close = vi.fn();
    const spawn = vi.spyOn(AcpClient, "spawn").mockImplementation(() => ({
      onStderr() {}, initialize: async () => ({}), sessionNew,
      isRunning: () => true, close, setPermissionHandler() {},
      async *promptStream() { yield { kind: "result", stopReason: "end_turn" }; },
    } as unknown as AcpClient));
    const options = {
      provider: { binary: "fake" }, providerKey: "test-mcp", providerLabel: "Fake",
      sessionId: "same-session", cwd: "/project", emit() {},
      request: { cwd: "/project", message: "只列账号" },
    };
    try {
      await prewarmAcpRuntime(options);
      for (const name of ["grant-a", "grant-b"]) {
        await runAcpRuntime({
          ...options, turnScoped: true,
          buildSessionParams: () => ({ mcpServers: [{ name }] }),
        });
        expect(sessionNew).toHaveBeenLastCalledWith(expect.objectContaining({
          mcpServers: [{ name }],
        }));
      }
      expect(close).toHaveBeenCalledTimes(2);
      await runAcpRuntime(options);
      await runAcpRuntime(options);
      expect(spawn).toHaveBeenCalledTimes(3);
    } finally {
      await acpSessionPool.releaseAll();
      spawn.mockRestore();
    }
  });
});

describe("ACP runtime updates", () => {
  it("emits running tool activity when raw input arrives in a tool update", () => {
    const events: AgentEvent[] = [];
    mapAcpUpdate(
      {
        sessionUpdate: "tool_call_update",
        toolCallId: "call-1",
        title: "Edit File",
        status: "in_progress",
        rawInput: { file_path: "src/app.ts" },
      },
      events.push.bind(events),
      "session-1",
      { value: "" },
    );

    expect(events[0]).toMatchObject({
      type: "runtime_activity",
      sessionId: "session-1",
      callId: "call-1",
      status: "running",
      name: "Edit File",
      args: { file_path: "src/app.ts" },
    });
  });

  it("maps ACP usage_update onto context_usage", () => {
    const events: AgentEvent[] = [];
    mapAcpUpdate(
      {
        sessionUpdate: "usage_update",
        used: 53000,
        size: 200000,
        cost: { amount: 0.045, currency: "USD" },
      },
      events.push.bind(events),
      "session-1",
      { value: "" },
    );
    expect(events[0]).toEqual({
      type: "context_usage",
      sessionId: "session-1",
      estimatedTokens: 53000,
      maxContextTokens: 200000,
      costMinor: 45_000,
    });
  });
});
