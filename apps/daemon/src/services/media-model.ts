import { applyRequestedModel, loadConfig } from "@forge/config";
import type { ForgeConfig } from "@forge/protocol";

const VIDEO_PROFILE_RE = /happywan|seedance|\bwan\b|doubao-seedance/i;

/**
 * Resolve which Forge model profile to use for media_generate.
 * Prefer an explicit profile id (employee mount), then active video model,
 * then any enabled video profile in config.
 */
export function resolveMediaModelConfig(
  requestedProfileId?: string | null,
): ForgeConfig["model"] {
  const base = loadConfig();
  const requested = String(requestedProfileId ?? "").trim();
  if (requested) {
    const profiles = base.profiles ?? {};
    const hasProfile = Boolean(profiles[requested]);
    const applied = applyRequestedModel(base, requested);
    if (applied.model.modality === "video") return applied.model;
    // Only accept name heuristics when a real profile exists; never invent
    // "seedance" onto the active DashScope chat profile.
    if (
      hasProfile
      && (VIDEO_PROFILE_RE.test(requested) || VIDEO_PROFILE_RE.test(applied.model.name || ""))
    ) {
      return { ...applied.model, modality: "video" };
    }
    throw new Error(
      `模型「${requested}」不是视频模型或未配置。请先在设置中添加 HappyWan / Seedance 配置档`,
    );
  }
  if (base.model.modality === "video") return base.model;

  const profiles = base.profiles ?? {};
  for (const id of Object.keys(profiles)) {
    if (profiles[id]?.enabled === false) continue;
    const applied = applyRequestedModel(base, id);
    if (applied.model.modality === "video") return applied.model;
  }
  for (const id of Object.keys(profiles)) {
    if (profiles[id]?.enabled === false) continue;
    const name = profiles[id]?.name || "";
    if (VIDEO_PROFILE_RE.test(id) || VIDEO_PROFILE_RE.test(name)) {
      const applied = applyRequestedModel(base, id);
      return { ...applied.model, modality: "video" };
    }
  }
  throw new Error("当前没有可用的视频模型，请先配置 HappyWan 或 Seedance");
}
