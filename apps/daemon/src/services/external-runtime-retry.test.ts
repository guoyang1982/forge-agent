import { describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@forge/protocol";
import { runExternalWithRetry } from "./external-runtime-retry.js";

function context(events: AgentEvent[] = []) {
  return {
    cwd: "/tmp",
    sessionId: "s1",
    request: { message: "hi" } as never,
    emit: (e: AgentEvent) => events.push(e),
  };
}

describe("runExternalWithRetry", () => {
  it("retries a transient failure that made no progress", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error("API Error: 529 overloaded"))
      .mockResolvedValueOnce({ sessionId: "s1", finalText: "ok" });
    const events: AgentEvent[] = [];
    const result = await runExternalWithRetry({ runner: { label: "Claude Code", run }, context: context(events), baseDelayMs: 1 });
    expect(result.finalText).toBe("ok");
    expect(run).toHaveBeenCalledTimes(2);
    expect(events.some((e) => e.type === "status" && e.message.includes("自动重试"))).toBe(true);
  });

  it("does not replay once the agent made progress", async () => {
    const run = vi.fn(async (ctx: { emit: (e: AgentEvent) => void }) => {
      ctx.emit({ type: "text_delta", delta: "partial" } as AgentEvent);
      throw new Error("stream disconnected before completion");
    });
    await expect(
      runExternalWithRetry({ runner: { label: "Codex", run }, context: context(), baseDelayMs: 1 }),
    ).rejects.toThrow("stream disconnected");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("does not retry auth failures", async () => {
    const run = vi.fn().mockRejectedValue(new Error("Invalid API key · Please run /login"));
    await expect(
      runExternalWithRetry({ runner: { label: "Claude Code", run }, context: context(), baseDelayMs: 1 }),
    ).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("uses the error event text when the thrown error is generic", async () => {
    const run = vi
      .fn()
      .mockImplementationOnce(async (ctx: { emit: (e: AgentEvent) => void }) => {
        ctx.emit({ type: "error", message: "Codex: unexpected status 429 Too Many Requests" });
        throw new Error("turn failed");
      })
      .mockResolvedValueOnce({ sessionId: "s1", finalText: "ok" });
    await runExternalWithRetry({ runner: { label: "Codex", run }, context: context(), baseDelayMs: 1 });
    expect(run).toHaveBeenCalledTimes(2);
  });
});
