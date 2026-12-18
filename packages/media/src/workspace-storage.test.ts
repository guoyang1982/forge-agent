import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { WorkspaceMediaStorage } from "./workspace-storage.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("WorkspaceMediaStorage", () => {
  it("downloads a provider result into a workspace-owned media path", async () => {
    const root = mkdtempSync(join(tmpdir(), "forge-media-"));
    roots.push(root);
    const storage = new WorkspaceMediaStorage({
      root,
      allowedHosts: ["cdn.example.test"],
      fetchImpl: async () => new Response(new Uint8Array([0, 1, 2]), {
        headers: { "content-type": "video/mp4" },
      }),
    });
    const asset = await storage.saveFromUrl("https://cdn.example.test/result.mp4?token=temporary", {
      provider: "aliyun", model: "happywan", taskId: "task/1",
    });
    expect(asset).toMatchObject({ path: ".forge/media/task_1.mp4", mimeType: "video/mp4", size: 3 });
    expect(readFileSync(join(root, asset.path))).toEqual(Buffer.from([0, 1, 2]));
  });

  it("rejects non-HTTPS or unapproved result URLs", async () => {
    const storage = new WorkspaceMediaStorage({ root: mkdtempSync(join(tmpdir(), "forge-media-")), allowedHosts: ["cdn.example.test"] });
    await expect(storage.saveFromUrl("http://cdn.example.test/result.mp4", { provider: "x", model: "y", taskId: "1" }))
      .rejects.toThrow("HTTPS");
    await expect(storage.saveFromUrl("https://other.example.test/result.mp4", { provider: "x", model: "y", taskId: "2" }))
      .rejects.toThrow("not allowed");
  });

  it("can register the downloaded bytes in the existing artifact service", async () => {
    const root = mkdtempSync(join(tmpdir(), "forge-media-"));
    roots.push(root);
    const registerArtifact = async (input: { mediaType: string; content: Buffer; metadata: Record<string, unknown> }) => {
      expect(input.mediaType).toBe("video/mp4");
      expect(input.content.byteLength).toBe(3);
      expect(input.metadata.taskId).toBe("task-2");
      return { id: "artifact-video-2" };
    };
    const storage = new WorkspaceMediaStorage({
      root,
      allowedHosts: ["cdn.example.test"],
      registerArtifact,
      fetchImpl: async () => new Response(new Uint8Array([0, 1, 2]), { headers: { "content-type": "video/mp4" } }),
    });
    await expect(storage.saveFromUrl("https://cdn.example.test/result.mp4", {
      provider: "aliyun", model: "happywan", taskId: "task-2",
    })).resolves.toMatchObject({ artifactId: "artifact-video-2" });
  });
});
