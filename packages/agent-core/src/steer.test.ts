import { describe, expect, it, vi } from "vitest";

const chatMock = vi.fn();
vi.mock("@forge/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@forge/llm")>();
  return {
    ...actual,
    LlmClient: class {
      chat = chatMock;
    },
  };
});

const { runReActLoop, formatSteerMessage } = await import("./loop.js");

const tools = {
  definitions: [],
  async execute() {
    return JSON.stringify({ ok: true });
  },
} as never;

const config = {
  model: { name: "test", baseUrl: "u", apiKey: "k", options: {} },
  limits: { maxSteps: 5, toolResultMaxChars: 10000 },
  permissions: undefined,
} as never;

describe("mid-run steering", () => {
  it("continues the run when a steer arrives before the final answer is delivered", async () => {
    chatMock.mockReset();
    chatMock
      .mockResolvedValueOnce({ text: "v1", toolCalls: [] })
      .mockResolvedValueOnce({ text: "v2 with steer", toolCalls: [] });
    const queue = [["也顺便改下 README"], []];
    const events: Array<{ type: string; message?: string }> = [];

    const out = await runReActLoop({
      config,
      guard: {} as never,
      messages: [{ role: "user", content: "go" }],
      tools,
      autoApply: false,
      // First drain (step start) is empty; the steer lands at the final-answer check.
      drainSteerMessages: (() => {
        let calls = 0;
        return () => (calls++ === 1 ? queue.shift() ?? [] : []);
      })(),
      onEvent: (e) => events.push(e as never),
    });

    expect(out.finalText).toBe("v2 with steer");
    expect(chatMock).toHaveBeenCalledTimes(2);
    expect(events.filter((e) => e.type === "steer_applied")).toEqual([
      expect.objectContaining({ message: "也顺便改下 README" }),
    ]);
    const roles = out.messages.map((m) => m.role);
    expect(roles).toEqual(["user", "assistant", "user", "assistant"]);
    expect(out.messages[2].content).toBe(formatSteerMessage("也顺便改下 README"));
  });

  it("finishes normally when nothing was steered", async () => {
    chatMock.mockReset();
    chatMock.mockResolvedValueOnce({ text: "done", toolCalls: [] });
    const out = await runReActLoop({
      config,
      guard: {} as never,
      messages: [{ role: "user", content: "go" }],
      tools,
      autoApply: false,
      drainSteerMessages: () => [],
    });
    expect(out.finalText).toBe("done");
    expect(chatMock).toHaveBeenCalledTimes(1);
  });
});
