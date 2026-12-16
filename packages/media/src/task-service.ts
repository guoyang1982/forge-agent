export type MediaKind = "image" | "video" | "audio";

export type MediaTaskState = "queued" | "processing" | "succeeded" | "failed" | "cancelled";

export interface MediaReference {
  kind: MediaKind;
  url: string;
}

export interface MediaGenerationInput {
  prompt: string;
  references?: MediaReference[];
  durationSeconds?: number;
  aspectRatio?: string;
  resolution?: string;
  audio?: boolean;
  outputFormat?: string;
  providerOptions?: Record<string, unknown>;
}

export interface ProviderTask {
  id: string;
  status: MediaTaskState;
  outputUrl?: string;
  error?: string;
}

export interface MediaAsset {
  artifactId?: string;
  path: string;
  mimeType: string;
  size?: number;
  provider: string;
  model: string;
  taskId: string;
  sourceUrl?: string;
}

export interface MediaStorage {
  saveFromUrl(
    url: string,
    metadata: { provider: string; model: string; taskId: string },
  ): Promise<MediaAsset>;
}

export interface MediaProviderAdapter {
  provider: string;
  model: string;
  submit(input: MediaGenerationInput, signal?: AbortSignal): Promise<ProviderTask>;
  getStatus(taskId: string, signal?: AbortSignal): Promise<ProviderTask>;
  cancel?(taskId: string, signal?: AbortSignal): Promise<void>;
}

export interface MediaTaskResult {
  taskId: string;
  provider: string;
  model: string;
  status: MediaTaskState;
  asset?: MediaAsset;
  error?: string;
}

type TaskServiceOptions = {
  pollIntervalMs?: number;
  maxPolls?: number;
  signal?: AbortSignal;
};

export class MediaTaskService {
  private readonly idempotent = new Map<string, Promise<MediaTaskResult>>();

  constructor(
    private readonly adapter: MediaProviderAdapter,
    private readonly storage: MediaStorage,
    private readonly options: TaskServiceOptions = {},
  ) {}

  createAndWait(input: MediaGenerationInput, idempotencyKey: string): Promise<MediaTaskResult> {
    const key = `${this.adapter.provider}:${this.adapter.model}:${idempotencyKey}`;
    const existing = this.idempotent.get(key);
    if (existing) return existing;
    const promise = this.run(input);
    this.idempotent.set(key, promise);
    return promise;
  }

  private async run(input: MediaGenerationInput): Promise<MediaTaskResult> {
    let taskId = "unknown";
    try {
      const submitted = await this.adapter.submit(input, this.options.signal);
      taskId = submitted.id;
      let current = submitted;
      const maxPolls = this.options.maxPolls ?? 120;
      for (let poll = 0; current.status === "queued" || current.status === "processing"; poll += 1) {
        if (poll >= maxPolls) {
          return this.failed(current.id, "media task timed out");
        }
        await delay(this.options.pollIntervalMs ?? 1_000, this.options.signal);
        current = await this.adapter.getStatus(current.id, this.options.signal);
      }
      if (current.status !== "succeeded" || !current.outputUrl) {
        return this.failed(current.id, "provider request failed");
      }
      const asset = await this.storage.saveFromUrl(current.outputUrl, {
        provider: this.adapter.provider,
        model: this.adapter.model,
        taskId: current.id,
      });
      return {
        taskId: current.id,
        provider: this.adapter.provider,
        model: this.adapter.model,
        status: "succeeded",
        asset,
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return { ...this.failed(taskId, "media task cancelled"), status: "cancelled" };
      }
      return this.failed(taskId, "provider request failed");
    }
  }

  private failed(taskId: string, error: string): MediaTaskResult {
    return {
      taskId,
      provider: this.adapter.provider,
      model: this.adapter.model,
      status: "failed",
      error,
    };
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });
}
