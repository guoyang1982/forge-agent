import type { DaemonExtensionTool } from "./types.js";

const mediaGenerate: DaemonExtensionTool = {
  name: "media_generate",
  description: "Generate an image or video with the configured direct media model and return the Forge artifact path.",
  parameters: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "What to generate" },
      durationSeconds: { type: "number" },
      aspectRatio: { type: "string" },
      resolution: { type: "string" },
      audio: { type: "boolean" },
      references: { type: "array" },
      providerOptions: { type: "object" },
      idempotencyKey: { type: "string" },
    },
    required: ["prompt"],
    additionalProperties: false,
  },
  scopes: ["media.generate"],
  isAvailable: (ctx) => Boolean(ctx.media),
  async execute(args, ctx) {
    return ctx.media!.generate(args);
  },
};

export const mediaExtensionTools: DaemonExtensionTool[] = [mediaGenerate];
