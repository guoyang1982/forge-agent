import { describe, expect, it } from "vitest";
import { createSeedanceAdapter } from "./seedance.js";

describe("Seedance adapter", () => {
  it("submits text and references using content entries", async () => {
    let body: any;
    const adapter = createSeedanceAdapter({
      apiKey: "secret",
      fetchImpl: async (_input, init) => {
        body = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ id: "sd-1", status: "queued" }), { status: 200 });
      },
    });

    await expect(adapter.submit({
      prompt: "一只猫在海边奔跑",
      references: [{ kind: "image", url: "https://example.test/cat.png" }],
      durationSeconds: 6,
    })).resolves.toEqual({ id: "sd-1", status: "queued" });
    expect(body.model).toBe("doubao-seedance-2-5-260628");
    expect(body.content).toEqual(expect.arrayContaining([
      { type: "text", text: "一只猫在海边奔跑" },
      { type: "image_url", image_url: { url: "https://example.test/cat.png" } },
    ]));
  });

  it("maps a completed task from content.video_url", async () => {
    const adapter = createSeedanceAdapter({
      apiKey: "secret",
      fetchImpl: async () => new Response(JSON.stringify({ id: "sd-1", status: "succeeded", content: { video_url: "https://example.test/sd.mp4" } }), { status: 200 }),
    });

    await expect(adapter.getStatus("sd-1")).resolves.toEqual({
      id: "sd-1",
      status: "succeeded",
      outputUrl: "https://example.test/sd.mp4",
    });
  });
});
