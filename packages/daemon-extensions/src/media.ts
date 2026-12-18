import type { DaemonExtensionTool } from "./types.js";

const mediaGenerate: DaemonExtensionTool = {
  name: "media_generate",
  description:
    "Generate a video with the mounted Forge video model (HappyWan / Seedance) and return the Forge artifact path. Pass modelProfileId when the employee is bound to a specific video profile.",
  parameters: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "What to generate" },
      modelProfileId: {
        type: "string",
        description: "Forge video profile id (e.g. happywan, seedance). Prefer the employee mount.",
      },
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
