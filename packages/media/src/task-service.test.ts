import { describe, expect, it, vi } from "vitest";
import { MediaTaskService, type MediaProviderAdapter, type MediaStorage } from "./task-service.js";

function storage(): MediaStorage {
  return {
    saveFromUrl: vi.fn(async (url, metadata) => ({
      path: `artifacts/${metadata.taskId}.mp4`,
      mimeType: "video/mp4",
      size: 12,
      provider: metadata.provider,
      model: metadata.model,
      taskId: metadata.taskId,
      sourceUrl: url,
    })),
  };
}

describe("MediaTaskService", () => {
  it("submits, polls, downloads and reuses a task by idempotency key", async () => {
    const adapter: MediaProviderAdapter = {
      provider: "test",
      model: "test-video",
      submit: vi.fn(async () => ({ id: "task-1", status: "queued" as const })),
      getStatus: vi
        .fn()
        .mockResolvedValueOnce({ id: "task-1", status: "processing" as const })
        .mockResolvedValueOnce({ id: "task-1", status: "succeeded" as const, outputUrl: "https://example.test/video.mp4" }),
    };
    const mediaStorage = storage();
    const service = new MediaTaskService(adapter, mediaStorage, { pollIntervalMs: 0 });

    const first = await service.createAndWait({ prompt: "a short film" }, "same-request");
    const second = await service.createAndWait({ prompt: "a short film" }, "same-request");

    expect(first.status).toBe("succeeded");
    expect(first.asset?.path).toBe("artifacts/task-1.mp4");
    expect(second).toEqual(first);
    expect(adapter.submit).toHaveBeenCalledTimes(1);
    expect(mediaStorage.saveFromUrl).toHaveBeenCalledTimes(1);
  });

  it("surfaces safe provider failure reasons without exposing assets", async () => {
    const adapter: MediaProviderAdapter = {
      provider: "test",
      model: "test-video",
      submit: async () => ({ id: "task-fail", status: "queued" }),
      getStatus: async () => ({
        id: "task-fail",
        status: "failed",
        error: "InvalidParameter: duration customization is not supported",
      }),
    };
    const service = new MediaTaskService(adapter, storage(), { pollIntervalMs: 0 });

    const result = await service.createAndWait({ prompt: "fail" }, "failure");

    expect(result.status).toBe("failed");
    expect(result.asset).toBeUndefined();
    expect(result.error).toContain("duration customization is not supported");
  });

  it("redacts credential-looking provider errors", async () => {
    const adapter: MediaProviderAdapter = {
      provider: "test",
      model: "test-video",
      submit: vi.fn(async () => { throw new Error("Authorization: Bearer sk-secretvalue"); }),
      getStatus: vi.fn(),
    };
    const result = await new MediaTaskService(adapter, storage(), { pollIntervalMs: 0 })
      .createAndWait({ prompt: "test" }, "error");
    expect(result).toMatchObject({ status: "failed", error: "provider request failed" });
    expect(JSON.stringify(result)).not.toContain("sk-secretvalue");
  });
});
