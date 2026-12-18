import { describe, expect, it } from "vitest";
import { createMediaProviderAdapter } from "./provider-factory.js";

describe("createMediaProviderAdapter", () => {
  it("maps configured video profiles to direct provider adapters", () => {
    expect(createMediaProviderAdapter({
      provider: "dashscope",
      name: "wanx2.1-t2v-turbo",
      apiKey: "secret",
      modality: "video",
    }).provider).toBe("aliyun");
    expect(createMediaProviderAdapter({
      provider: "volcengine",
      name: "doubao-seedance-2-5-260628",
      apiKey: "secret",
      modality: "video",
    }).provider).toBe("volcengine");
  });

  it("does not route text models into media APIs", () => {
    expect(() => createMediaProviderAdapter({ provider: "openai", name: "gpt-4o", apiKey: "secret" }))
      .toThrow("is not a video model");
  });
});
