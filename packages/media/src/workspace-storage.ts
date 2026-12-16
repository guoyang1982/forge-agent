import { mkdir, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import type { MediaAsset, MediaStorage } from "./task-service.js";

export type WorkspaceMediaStorageOptions = {
  root: string;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
  allowedHosts?: readonly string[];
  registerArtifact?: (input: {
    mediaType: string;
    content: Buffer;
    metadata: Record<string, unknown>;
  }) => Promise<{ id: string }>;
};

/** Downloads a provider result into a Forge-owned workspace path. */
export class WorkspaceMediaStorage implements MediaStorage {
  private readonly maxBytes: number;
  private readonly fetchImpl: typeof fetch;
  private readonly root: string;

  constructor(private readonly options: WorkspaceMediaStorageOptions) {
    this.root = resolve(options.root);
    this.maxBytes = options.maxBytes ?? 512 * 1024 * 1024;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async saveFromUrl(
    url: string,
    metadata: { provider: string; model: string; taskId: string },
  ): Promise<MediaAsset> {
    const parsed = parseProviderUrl(url, this.options.allowedHosts);
    const response = await this.fetchImpl(parsed.href, { redirect: "error" });
    if (!response.ok) throw new Error(`media download failed (${response.status})`);
    const declaredLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > this.maxBytes) {
      throw new Error("media download exceeds size limit");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > this.maxBytes) throw new Error("media download exceeds size limit");

    const mimeType = normalizeMime(response.headers.get("content-type"), parsed.pathname);
    const extension = extensionFor(mimeType, parsed.pathname);
    const safeTaskId = metadata.taskId.replace(/[^a-zA-Z0-9._-]/g, "_");
    const relativePath = join(".forge", "media", `${safeTaskId}${extension}`);
    const absolutePath = resolve(this.root, relativePath);
    if (!absolutePath.startsWith(`${this.root}/`)) throw new Error("media path escapes workspace");
    await mkdir(join(this.root, ".forge", "media"), { recursive: true });
    await writeFile(absolutePath, bytes, { flag: "wx" }).catch(async (error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
      await writeFile(absolutePath, bytes);
    });
    const artifact = this.options.registerArtifact
      ? await this.options.registerArtifact({
          mediaType: mimeType,
          content: Buffer.from(bytes),
          metadata: { provider: metadata.provider, model: metadata.model, taskId: metadata.taskId, sourceUrl: parsed.origin },
        })
      : undefined;
    return {
      ...(artifact ? { artifactId: artifact.id } : {}),
      path: relativePath,
      mimeType,
      size: bytes.byteLength,
      provider: metadata.provider,
      model: metadata.model,
      taskId: metadata.taskId,
      sourceUrl: parsed.origin,
    };
  }
}

function parseProviderUrl(value: string, allowedHosts?: readonly string[]): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("media result URL is invalid"); }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("media result URL must be an HTTPS URL without credentials");
  }
  if (allowedHosts && !allowedHosts.includes(url.hostname)) {
    throw new Error("media result host is not allowed");
  }
  return url;
}

function normalizeMime(header: string | null, pathname: string): string {
  const mime = header?.split(";", 1)[0]?.trim().toLowerCase();
  if (mime && /^(image|video|audio)\//.test(mime)) return mime;
  const extension = extname(pathname).toLowerCase();
  const inferred: Record<string, string> = {
    ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
    ".mp3": "audio/mpeg", ".wav": "audio/wav",
  };
  const result = inferred[extension];
  if (!result) throw new Error("media result MIME type is unsupported");
  return result;
}

function extensionFor(mimeType: string, pathname: string): string {
  const fromPath = extname(basename(pathname)).toLowerCase();
  if (fromPath && fromPath.length <= 6) return fromPath;
  const byMime: Record<string, string> = {
    "video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm",
    "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
    "audio/mpeg": ".mp3", "audio/wav": ".wav",
  };
  return byMime[mimeType] ?? ".bin";
}
