import { afterEach, describe, expect, it, vi } from "vitest";
import { LlmError } from "./errors.js";
import { classifyLlmFailure, classifyRuntimeErrorText, retryDelayMs } from "./failure.js";
import { LlmClient } from "./index.js";

afterEach(() => vi.unstubAllGlobals());

const config = { baseUrl: "http://127.0.0.1:1/v1", apiKey: "test-key", name: "test-model" };
const okBody = JSON.stringify({ choices: [{ message: { content: "hi" } }] });

function http(status: number, message: string, code?: string) {
  return LlmError.fromHttp(status, JSON.stringify({ error: { message, code } }));
}

describe("classifyLlmFailure", () => {
  it.each([
    [http(401, "bad key"), "auth", false],
    [http(402, "Insufficient Balance"), "quota", false],
    [http(429, "You exceeded your current quota", "insufficient_quota"), "quota", false],
    [http(429, "Rate limit reached"), "rate_limited", true],
    [http(503, "overloaded"), "upstream_unavailable", true],
    [http(400, "This model's maximum context length is 128000 tokens"), "context_exceeded", false],
    [http(404, "model not found"), "model_not_found", false],
    [http(400, "bad field"), "invalid_request", false],
    [new LlmError("x", 0, "network"), "network", true],
    [Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }), "network", true],
    [new DOMException("timed out", "TimeoutError"), "timeout", false],
  ])("classifies %#", (error, reason, retryable) => {
    expect(classifyLlmFailure(error)).toMatchObject({ reason, retryable });
  });

  it("hints /compact on context overflow", () => {
    expect(classifyLlmFailure(http(413, "too large")).hint).toContain("/compact");
  });
});

describe("classifyRuntimeErrorText", () => {
  it.each([
    ["API Error: 401 {\"type\":\"authentication_error\"}", "auth"],
    ["unexpected status 429 Too Many Requests", "rate_limited"],
    ["You've hit your usage limit", "quota"],
    ["prompt is too long: 210000 tokens > 200000 maximum", "context_exceeded"],
    ["stream disconnected before completion", "network"],
    ["failed at src/a.ts line 500", "unknown"],
  ])("classifies %s", (text, reason) => {
    expect(classifyRuntimeErrorText(text).reason).toBe(reason);
  });
});

describe("retryDelayMs", () => {
  it("honors Retry-After seconds with a cap", () => {
    expect(retryDelayMs(1, 1000, "2")).toBe(2000);
    expect(retryDelayMs(1, 1000, "600")).toBe(30_000);
  });
});

describe("LlmClient retry", () => {
  it("does not send video models to the chat endpoint", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = new LlmClient({ ...config, name: "happywan", modality: "video" });
    await expect(client.chat({ messages: [{ role: "user", content: "生成视频" }], tools: [] }))
      .rejects.toThrow("cannot be used with LlmClient.chat");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retries a 503 and then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{\"error\":{\"message\":\"overloaded\"}}", { status: 503 }))
      .mockResolvedValueOnce(new Response(okBody, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const statuses: string[] = [];
    const client = new LlmClient(config, { retry: { baseDelayMs: 1 } });
    const result = await client.chat({
      messages: [{ role: "user", content: "hi" }],
      tools: [],
      onStreamStatus: (m) => statuses.push(m),
    });
    expect(result.text).toBe("hi");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(statuses[0]).toContain("503");
  });

  it("does not retry an auth failure", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{\"error\":{\"message\":\"bad key\"}}", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new LlmClient(config, { retry: { baseDelayMs: 1 } });
    await expect(client.chat({ messages: [{ role: "user", content: "hi" }], tools: [] })).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("turns exhausted network failures into a network LlmError", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);
    const client = new LlmClient(config, { retry: { baseDelayMs: 1 } });
    const error = await client.chat({ messages: [{ role: "user", content: "hi" }], tools: [] }).catch((e) => e);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(classifyLlmFailure(error).reason).toBe("network");
  });

  it("stops retrying when the user aborts during backoff", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
    const abort = new AbortController();
    const client = new LlmClient(config, { retry: { baseDelayMs: 10_000 } });
    const pending = client.chat({ messages: [{ role: "user", content: "hi" }], tools: [], signal: abort.signal });
    await new Promise((r) => setTimeout(r, 10));
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
