import { describe, expect, it, vi } from "vitest";
import { getDaemonExtensionTool } from "./catalog.js";

describe("media extension tool", () => {
  it("delegates generation to the runtime media service", async () => {
    const generate = vi.fn(async () => JSON.stringify({ status: "succeeded", artifactId: "a1" }));
    const tool = getDaemonExtensionTool("media_generate");
    expect(tool?.isAvailable({ media: { generate } })).toBe(true);
    expect(tool?.parameters).toMatchObject({
      properties: expect.objectContaining({ modelProfileId: expect.any(Object) }),
    });
    await expect(tool?.execute({ prompt: "一只猫", modelProfileId: "happywan" }, { media: { generate } }))
      .resolves.toContain("artifactId");
    expect(generate).toHaveBeenCalledWith({ prompt: "一只猫", modelProfileId: "happywan" });
  });
});
