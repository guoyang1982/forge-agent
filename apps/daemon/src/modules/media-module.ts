import { randomUUID } from "node:crypto";
import {
  createMediaProviderAdapter,
  MediaTaskService,
  WorkspaceMediaStorage,
  type MediaGenerationInput,
} from "@forge/media";
import { DAEMON_METHODS } from "@forge/protocol";
import type { DaemonModule } from "../host/types.js";
import { resolveMediaModelConfig } from "../services/media-model.js";
import type { ForgeDaemonContext } from "./context.js";

const MAX_PROMPT_CHARS = 20_000;

/** Direct media generation entry point; MCP tools remain on their existing path. */
export function createMediaModule(): DaemonModule<ForgeDaemonContext> {
  const services = new Map<string, MediaTaskService>();
  return {
    id: "media",
    feature: { version: 1, enabled: true },
    register(router, context) {
      router.registerProduct(DAEMON_METHODS.MEDIA_GENERATE, async (params) => {
        const prompt = typeof (params as any)?.prompt === "string" ? (params as any).prompt.trim() : "";
        if (!prompt || prompt.length > MAX_PROMPT_CHARS) throw new Error("media prompt is required and must be at most 20000 characters");
        const modelProfileId =
          typeof (params as any)?.modelProfileId === "string"
            ? (params as any).modelProfileId
            : undefined;
        const model = resolveMediaModelConfig(modelProfileId);
        const adapter = createMediaProviderAdapter(model);
        const key = `${adapter.provider}:${adapter.model}`;
        let service = services.get(key);
        if (!service) {
          const storage = new WorkspaceMediaStorage({
            root: context.dataDir,
            registerArtifact: async (artifact) => {
              const result = await context.artifacts.register({
                id: `media-${randomUUID()}`,
                producerRunId: String((params as any)?.runId || "media-generation"),
                mediaType: artifact.mediaType,
                content: artifact.content,
                accessScope: typeof (params as any)?.companyId === "string"
                  ? { companyId: (params as any).companyId }
                  : {},
                metadata: artifact.metadata,
              });
              return { id: result.id };
            },
          });
          service = new MediaTaskService(adapter, storage, { maxPolls: 120 });
          services.set(key, service);
        }
        const input: MediaGenerationInput = {
          prompt,
          references: Array.isArray((params as any)?.references) ? (params as any).references : undefined,
          durationSeconds: typeof (params as any)?.durationSeconds === "number" ? (params as any).durationSeconds : undefined,
          aspectRatio: typeof (params as any)?.aspectRatio === "string" ? (params as any).aspectRatio : undefined,
          resolution: typeof (params as any)?.resolution === "string" ? (params as any).resolution : undefined,
          audio: typeof (params as any)?.audio === "boolean" ? (params as any).audio : undefined,
          providerOptions: typeof (params as any)?.providerOptions === "object" && (params as any).providerOptions
            ? (params as any).providerOptions
            : undefined,
        };
        return service.createAndWait(input, typeof (params as any)?.idempotencyKey === "string" ? (params as any).idempotencyKey : randomUUID());
      });
    },
  };
}
