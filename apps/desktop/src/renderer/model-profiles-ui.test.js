import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./model-profiles-ui.js", import.meta.url), "utf8");

describe("video model profile editor", () => {
  it("offers Seedance and a media-task modality", () => {
    expect(source).toContain("volcengine");
    expect(source).toContain("doubao-seedance-2-5-260628");
    expect(source).toContain("视频生成（媒体任务）");
    expect(source).toContain("profile-modality-input");
  });

  it("lets users reveal API keys and reuses DashScope key for HappyWan", () => {
    expect(source).toContain("secret-reveal-btn");
    expect(source).toContain("显示 API Key");
    expect(source).toContain("findDashscopeApiKey");
    expect(source).toContain('preset.provider === "dashscope" ? findDashscopeApiKey(cfg, listEl) : ""');
  });
});
