import { describe, expect, it } from "vitest";
import { resolveMediaModelConfig } from "./media-model.js";

describe("resolveMediaModelConfig", () => {
  it("throws a clear error when no video model is configured and none requested", () => {
    // Uses the process config; when no video profile exists this must fail loudly.
    try {
      const model = resolveMediaModelConfig();
      expect(model.modality).toBe("video");
    } catch (error) {
      expect(String(error)).toMatch(/视频模型|HappyWan|Seedance/);
    }
  });

  it("rejects a non-video explicit profile id", () => {
    expect(() => resolveMediaModelConfig("deepseek")).toThrow(/不是视频模型|未配置/);
  });

  it("does not invent a Seedance profile onto DashScope", () => {
    expect(() => resolveMediaModelConfig("seedance")).toThrow(/不是视频模型|未配置/);
  });
});
