import { describe, expect, it } from "vitest";
import { buildModelPatch, formatProvidersList, getProvider, getProviderModel } from "./providers.js";

describe("MODEL_PROVIDERS", () => {
  it("includes deepseek v4 models", () => {
    const p = getProvider("deepseek");
    expect(p?.baseUrl).toBe("https://api.deepseek.com");
    expect(p?.models.map((m) => m.id)).toContain("deepseek-v4-pro");
    expect(p?.models.map((m) => m.id)).toContain("deepseek-v4-flash");
  });

  it("buildModelPatch sets provider baseUrl and thinking for v4-pro", () => {
    const patch = buildModelPatch("deepseek", "deepseek-v4-pro");
    expect(patch.provider).toBe("deepseek");
    expect(patch.name).toBe("deepseek-v4-pro");
    expect(patch.options?.thinking?.type).toBe("enabled");
    expect(patch.options?.reasoning_effort).toBe("high");
  });

  it("includes dashscope qwen3.7-plus", () => {
    const p = getProvider("dashscope");
    expect(p?.baseUrl).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1");
    expect(p?.models.map((m) => m.id)).toContain("qwen3.7-plus");
    const patch = buildModelPatch("dashscope", "qwen3.7-plus");
    expect(patch.name).toBe("qwen3.7-plus");
  });

  it("registers HappyWan as a video model and Seedance as a video provider", () => {
    expect(getProviderModel("dashscope", "wanx2.1-t2v-turbo")).toMatchObject({ modality: "video" });
    expect(getProvider("volcengine")?.models).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "doubao-seedance-2-5-260628", modality: "video" })]),
    );
    expect(buildModelPatch("dashscope", "wanx2.1-t2v-turbo").modality).toBe("video");
    expect(buildModelPatch("volcengine", "doubao-seedance-2-5-260628").modality).toBe("video");
  });

  it("formatProvidersList includes provider id", () => {
    const text = formatProvidersList("deepseek");
    expect(text).toContain("deepseek");
    expect(text).toContain("deepseek-v4-flash");
  });
});
