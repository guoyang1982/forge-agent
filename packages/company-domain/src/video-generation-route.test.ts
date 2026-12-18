import { describe, expect, it } from "vitest";
import {
  employeeChatRuntime,
  filterDaemonToolsForVideoRoute,
  isLikelyForgeVideoModelId,
  resolveVideoGenerationRoute,
  videoGenerationRouteGuidance,
} from "./video-generation-route.js";

describe("video generation route", () => {
  it("routes Cursor / Codex / Claude to runtime-native video", () => {
    expect(resolveVideoGenerationRoute("cursor:auto")).toEqual({
      kind: "runtime_native",
      provider: "cursor",
    });
    expect(resolveVideoGenerationRoute("codex:gpt-5")).toEqual({
      kind: "runtime_native",
      provider: "codex",
    });
    expect(resolveVideoGenerationRoute("claude")).toEqual({
      kind: "runtime_native",
      provider: "claude",
    });
  });

  it("routes HappyWan / Seedance to forge media_generate", () => {
    expect(resolveVideoGenerationRoute("happywan")).toEqual({
      kind: "forge_media",
      modelProfileId: "happywan",
    });
    expect(resolveVideoGenerationRoute("doubao-seedance-2-5-260628")).toEqual({
      kind: "forge_media",
      modelProfileId: "doubao-seedance-2-5-260628",
    });
    expect(resolveVideoGenerationRoute("forge:seedance")).toEqual({
      kind: "forge_media",
      modelProfileId: "seedance",
    });
    expect(isLikelyForgeVideoModelId("happywan")).toBe(true);
  });

  it("uses modality override for custom video profiles", () => {
    expect(resolveVideoGenerationRoute("my-video", { modality: "video" })).toEqual({
      kind: "forge_media",
      modelProfileId: "my-video",
    });
  });

  it("strips media_generate for Cursor and ensures it for Wan", () => {
    expect(
      filterDaemonToolsForVideoRoute(
        ["media_generate", "read_file", "write_file"],
        "cursor:auto",
      ),
    ).toEqual(["read_file", "write_file"]);
    expect(
      filterDaemonToolsForVideoRoute(["read_file"], "happywan"),
    ).toEqual(["read_file", "media_generate"]);
  });

  it("keeps forge chat off the video model for HappyWan employees", () => {
    expect(employeeChatRuntime("happywan")).toEqual({
      provider: "forge",
      model: "dashscope",
    });
    expect(employeeChatRuntime("cursor:auto")).toEqual({
      provider: "cursor",
      model: "auto",
    });
  });

  it("emits standing guidance for each route", () => {
    const cursor = videoGenerationRouteGuidance("cursor:auto") ?? "";
    expect(cursor).toContain("Cursor");
    expect(cursor).toContain("native video");
    expect(cursor).toContain("minterpolate");

    const wan = videoGenerationRouteGuidance("happywan") ?? "";
    expect(wan).toContain("media_generate");
    expect(wan).toContain('modelProfileId: "happywan"');
  });
});
