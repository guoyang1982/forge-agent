import type { MediaProviderAdapter } from "./task-service.js";
import { createHappyWanAdapter } from "./providers/happywan.js";
import { createSeedanceAdapter } from "./providers/seedance.js";

export interface MediaModelConfig {
  provider?: string;
  name?: string;
  apiKey: string;
  baseUrl?: string;
  modality?: "text" | "video";
}

/** Create a direct media adapter from the same provider/model profile used by Forge. */
export function createMediaProviderAdapter(config: MediaModelConfig): MediaProviderAdapter {
  if (config.modality !== "video") {
    throw new Error(`Model "${config.name ?? "unknown"}" is not a video model`);
  }
  if (config.provider === "dashscope") {
    return createHappyWanAdapter({
      apiKey: config.apiKey,
      model: config.name,
      endpoint: config.baseUrl,
    });
  }
  if (config.provider === "volcengine") {
    return createSeedanceAdapter({
      apiKey: config.apiKey,
      model: config.name,
      endpoint: config.baseUrl,
    });
  }
  throw new Error(`No direct media adapter registered for provider "${config.provider ?? "unknown"}"`);
}
