import { describe, expect, it } from "vitest";
import { createHappyWanAdapter, resolveHappyWanDuration, resolveHappyWanSize } from "./happywan.js";

describe("HappyWan adapter", () => {
  it("maps aspect ratios to DashScope width*height sizes", () => {
    expect(resolveHappyWanSize({ aspectRatio: "16:9" })).toBe("1280*720");
    expect(resolveHappyWanSize({ aspectRatio: "9:16", resolution: "480p" })).toBe("480*832");
    expect(resolveHappyWanSize({ aspectRatio: "1280*720" })).toBe("1280*720");
    expect(() => resolveHappyWanSize({ aspectRatio: "21:9" })).toThrow(/不支持画幅/);
  });

  it("drops unsupported wanx turbo durations so DashScope does not fail the task", () => {
    expect(resolveHappyWanDuration(5, "wanx2.1-t2v-turbo")).toBe(5);
    expect(resolveHappyWanDuration(12, "wanx2.1-t2v-turbo")).toBeUndefined();
    expect(resolveHappyWanDuration(10, "wanx2.1-t2v-turbo")).toBeUndefined();
  });

  it("submits a native async task and normalizes its status", async () => {
    const requests: Array<{ url: string; body: unknown }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ output: { task_id: "hw-1", task_status: "PENDING" } }), { status: 200 });
    };
    const adapter = createHappyWanAdapter({ apiKey: "secret", fetchImpl });

    const task = await adapter.submit({
      prompt: "一只猫在海边奔跑",
      durationSeconds: 12,
      aspectRatio: "16:9",
    });

    expect(task).toEqual({ id: "hw-1", status: "queued" });
    expect(requests[0]?.url).toContain("video-synthesis");
    expect(requests[0]?.body).toMatchObject({
      model: "wanx2.1-t2v-turbo",
      input: { prompt: "一只猫在海边奔跑" },
      parameters: { size: "1280*720" },
    });
    expect((requests[0]?.body as { parameters: Record<string, unknown> }).parameters.duration).toBeUndefined();
  });

  it("surfaces provider error details instead of a generic failure", async () => {
    const adapter = createHappyWanAdapter({
      apiKey: "secret",
      fetchImpl: async () => new Response(
        JSON.stringify({ code: "InvalidParameter", message: "Model not exist." }),
        { status: 400 },
      ),
    });
    await expect(adapter.submit({ prompt: "一只猫" }))
      .rejects.toThrow(/Model not exist/);
  });

  it("surfaces failed-task messages from DashScope polling", async () => {
    const adapter = createHappyWanAdapter({
      apiKey: "secret",
      fetchImpl: async () => new Response(JSON.stringify({
        output: {
          task_id: "hw-1",
          task_status: "FAILED",
          code: "InvalidParameter",
          message: "size is not in the correct format.",
        },
      }), { status: 200 }),
    });
    await expect(adapter.getStatus("hw-1")).resolves.toEqual({
      id: "hw-1",
      status: "failed",
      error: "InvalidParameter: size is not in the correct format.",
    });
  });

  it("maps a completed task and output URL", async () => {
    const adapter = createHappyWanAdapter({
      apiKey: "secret",
      fetchImpl: async () => new Response(JSON.stringify({ output: { task_status: "SUCCEEDED", video_url: "https://example.test/hw.mp4" } }), { status: 200 }),
    });

    await expect(adapter.getStatus("hw-1")).resolves.toEqual({
      id: "hw-1",
      status: "succeeded",
      outputUrl: "https://example.test/hw.mp4",
    });
  });

  it("uses the DashScope task endpoint for polling", async () => {
    const requests: string[] = [];
    const adapter = createHappyWanAdapter({
      apiKey: "secret",
      fetchImpl: async (input) => {
        requests.push(String(input));
        return new Response(JSON.stringify(
          requests.length === 1
            ? { output: { task_id: "hw-1", task_status: "PENDING" } }
            : { output: { task_id: "hw-1", task_status: "SUCCEEDED", video_url: "https://example.test/hw.mp4" } },
        ));
      },
    });
    await adapter.submit({ prompt: "test" });
    await adapter.getStatus("hw-1");
    expect(requests[1]).toBe("https://dashscope.aliyuncs.com/api/v1/tasks/hw-1");
  });
});
