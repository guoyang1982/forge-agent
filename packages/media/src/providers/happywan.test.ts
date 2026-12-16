import { describe, expect, it } from "vitest";
import { createHappyWanAdapter } from "./happywan.js";

describe("HappyWan adapter", () => {
  it("submits a native async task and normalizes its status", async () => {
    const requests: Array<{ url: string; body: unknown }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      requests.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ output: { task_id: "hw-1", task_status: "PENDING" } }), { status: 200 });
    };
    const adapter = createHappyWanAdapter({ apiKey: "secret", fetchImpl });

    const task = await adapter.submit({ prompt: "一只猫在海边奔跑", durationSeconds: 5 });

    expect(task).toEqual({ id: "hw-1", status: "queued" });
    expect(requests[0]?.url).toContain("video-synthesis");
    expect(requests[0]?.body).toMatchObject({ model: "happywan", input: { prompt: "一只猫在海边奔跑" } });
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
