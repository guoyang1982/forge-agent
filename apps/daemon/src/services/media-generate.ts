import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  createMediaProviderAdapter,
  MediaTaskService,
  WorkspaceMediaStorage,
  type MediaGenerationInput,
} from "@forge/media";
import { resolveMediaModelConfig } from "./media-model.js";

export type MediaGenerateDeps = {
  dataDir: string;
  registerArtifact: (input: {
    mediaType: string;
    content: Buffer;
    metadata: Record<string, unknown>;
    producerRunId?: string;
    companyId?: string;
  }) => Promise<{ id: string }>;
};

/**
 * Prefer the active project workspace; fall back to daemon dataDir only when
 * no valid workspace root is available.
 */
export function resolveMediaWorkspaceRoot(
  workspaceRoot: unknown,
  fallbackDataDir: string,
): string {
  const candidate = typeof workspaceRoot === "string" ? workspaceRoot.trim() : "";
  if (candidate) {
    const abs = resolve(candidate);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) {
      throw new Error(`media workspace root is invalid: ${candidate}`);
    }
    return abs;
  }
  return resolve(fallbackDataDir);
}

export async function generateMediaToWorkspace(
  args: Record<string, unknown>,
  deps: MediaGenerateDeps,
): Promise<string> {
  const modelProfileId =
    typeof args.modelProfileId === "string" ? args.modelProfileId : undefined;
  const model = resolveMediaModelConfig(modelProfileId);
  const adapter = createMediaProviderAdapter(model);
  const root = resolveMediaWorkspaceRoot(args.workspaceRoot, deps.dataDir);
  const storage = new WorkspaceMediaStorage({
    root,
    registerArtifact: async (artifact) => {
      const result = await deps.registerArtifact({
        mediaType: artifact.mediaType,
        content: artifact.content,
        metadata: artifact.metadata,
        producerRunId:
          typeof args.runId === "string" && args.runId.trim()
            ? args.runId.trim()
            : "runtime-media-generation",
        companyId:
          typeof args.companyId === "string" && args.companyId.trim()
            ? args.companyId.trim()
            : undefined,
      });
      return { id: result.id };
    },
  });
  const service = new MediaTaskService(adapter, storage, { maxPolls: 120 });
  const input: MediaGenerationInput = {
    prompt: String(args.prompt ?? "").trim(),
    references: Array.isArray(args.references)
      ? (args.references as MediaGenerationInput["references"])
      : undefined,
    durationSeconds: typeof args.durationSeconds === "number" ? args.durationSeconds : undefined,
    aspectRatio: typeof args.aspectRatio === "string" ? args.aspectRatio : undefined,
    resolution: typeof args.resolution === "string" ? args.resolution : undefined,
    audio: typeof args.audio === "boolean" ? args.audio : undefined,
    providerOptions:
      args.providerOptions && typeof args.providerOptions === "object"
        ? (args.providerOptions as Record<string, unknown>)
        : undefined,
  };
  if (!input.prompt) throw new Error("media prompt is required");
  const result = await service.createAndWait(
    input,
    typeof args.idempotencyKey === "string" ? args.idempotencyKey : randomUUID(),
  );
  return JSON.stringify({
    ...result,
    workspaceRoot: root,
  });
}

/** Drop client-supplied workspace paths; only trusted run cwd may set them. */
export function stripClientWorkspaceOverride(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...args };
  delete next.workspaceRoot;
  delete next.cwd;
  return next;
}
