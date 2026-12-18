import {
  employeeRunRuntime,
  parseEmployeeRuntime,
  type EmployeeRuntimeProvider,
} from "./employee-runtime.js";

/**
 * How a company employee should produce video, based on the mounted model.
 *
 * - External workbench (Cursor / Codex / Claude): use that runtime's native video tools.
 * - Forge HappyWan / Seedance (or other modality=video profile): use media_generate.
 */
export type VideoGenerationRoute =
  | { kind: "runtime_native"; provider: Exclude<EmployeeRuntimeProvider, "forge"> }
  | { kind: "forge_media"; modelProfileId: string }
  | { kind: "unavailable"; reason: string };

const FORGE_VIDEO_MODEL_RE = /happywan|seedance|\bwan\b|doubao-seedance/i;

export function isLikelyForgeVideoModelId(id?: string | null): boolean {
  return Boolean(id && FORGE_VIDEO_MODEL_RE.test(String(id)));
}

export function resolveVideoGenerationRoute(
  modelProfileId?: string | null,
  options?: { modality?: "text" | "video" },
): VideoGenerationRoute {
  const runtime = parseEmployeeRuntime(modelProfileId);
  if (runtime.provider === "cursor" || runtime.provider === "codex" || runtime.provider === "claude") {
    return { kind: "runtime_native", provider: runtime.provider };
  }
  const modelId = (runtime.model || String(modelProfileId ?? "").trim()).trim();
  if (options?.modality === "video" || isLikelyForgeVideoModelId(modelId)) {
    return { kind: "forge_media", modelProfileId: modelId };
  }
  if (!modelId) {
    return { kind: "unavailable", reason: "未绑定可用于视频生成的模型" };
  }
  return {
    kind: "unavailable",
    reason: `模型 ${modelId} 不是视频生成模型（HappyWan / Seedance 等）`,
  };
}

/**
 * Default Forge text profile for video-only mounts (HappyWan / Seedance).
 * Prefer dashscope so chat shares the same Alibaba/Bailian wallet as HappyWan
 * video (deepseek-pro is a separate balance and commonly 402s first).
 */
export const VIDEO_EMPLOYEE_CHAT_MODEL = "dashscope";

/** Chat/runtime binding for company runs — video Forge profiles are media-only. */
export function employeeChatRuntime(modelProfileId?: string | null): {
  provider: EmployeeRuntimeProvider;
  model?: string;
} | undefined {
  if (!String(modelProfileId ?? "").trim()) return undefined;
  const route = resolveVideoGenerationRoute(modelProfileId);
  if (route.kind === "forge_media") {
    // Agent loop needs a text model; HappyWan/Seedance only drive media_generate.
    return { provider: "forge", model: VIDEO_EMPLOYEE_CHAT_MODEL };
  }
  return employeeRunRuntime(modelProfileId);
}

/**
 * Cursor/Codex/Claude employees must not be steered onto media_generate (Wan/Seedance).
 * Forge video employees should keep/gain media_generate.
 */
export function filterDaemonToolsForVideoRoute(
  tools: readonly string[],
  modelProfileId?: string | null,
): string[] {
  const cleaned = tools
    .map((name) => String(name || "").trim())
    .filter(Boolean);
  const route = resolveVideoGenerationRoute(modelProfileId);
  if (route.kind === "runtime_native") {
    return cleaned.filter((name) => name !== "media_generate");
  }
  if (route.kind === "forge_media") {
    return cleaned.includes("media_generate")
      ? cleaned
      : [...cleaned, "media_generate"];
  }
  return cleaned.filter((name) => name !== "media_generate");
}

/** Standing rules injected into company run messages / ACP prompts. */
export function videoGenerationRouteGuidance(
  modelProfileId?: string | null,
): string | undefined {
  const route = resolveVideoGenerationRoute(modelProfileId);
  if (route.kind === "runtime_native") {
    const label =
      route.provider === "cursor"
        ? "Cursor"
        : route.provider === "codex"
          ? "Codex"
          : "Claude";
    return [
      `## Video generation route (mounted: ${label})`,
      `- This employee is bound to ${label}. Generate video with ${label}'s native video tools end-to-end.`,
      "- Do not call media_generate / HappyWan / Seedance while this runtime is mounted.",
      "- Do not substitute still keyframes + ffmpeg/minterpolate/slideshow as generated video.",
      `- If ${label} cannot generate video (tool missing or generation fails), report that clearly and stop. Do not fake a video.`,
    ].join("\n");
  }
  if (route.kind === "forge_media") {
    return [
      `## Video generation route (mounted: ${route.modelProfileId})`,
      `- This employee is bound to Forge video model «${route.modelProfileId}». Use media_generate with that model.`,
      `- When calling media_generate, pass modelProfileId: "${route.modelProfileId}" (plus prompt / aspectRatio / resolution).`,
      `- HappyWan wanx2.1-t2v-turbo clips are fixed ~5s: do not pass durationSeconds 10/12 (DashScope rejects custom duration).`,
      "- Do not switch to Cursor/Codex native video tools, and do not deliver stills + ffmpeg interpolation as the final video.",
      "- If media_generate fails, report the failure stage; do not claim success with a slideshow MP4.",
    ].join("\n");
  }
  return undefined;
}
