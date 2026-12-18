import type { MediaGenerationInput, MediaProviderAdapter, ProviderTask } from "../task-service.js";

type HappyWanOptions = {
  apiKey: string;
  endpoint?: string;
  taskEndpoint?: string;
  model?: string;
  fetchImpl?: typeof fetch;
};

/** DashScope wanx size must be like 1280*720, not 16:9. */
const ASPECT_SIZE_BY_TIER: Record<string, Record<string, string>> = {
  "480p": {
    "16:9": "832*480",
    "9:16": "480*832",
    "1:1": "624*624",
  },
  "720p": {
    "16:9": "1280*720",
    "9:16": "720*1280",
    "1:1": "960*960",
    "4:3": "1088*832",
    "3:4": "832*1088",
  },
  "1080p": {
    "16:9": "1920*1080",
    "9:16": "1080*1920",
    "1:1": "1440*1440",
    "4:3": "1632*1248",
    "3:4": "1248*1632",
  },
};

export function resolveHappyWanSize(options: {
  aspectRatio?: string;
  resolution?: string;
  providerSize?: unknown;
}): string | undefined {
  const explicit = typeof options.providerSize === "string" ? options.providerSize.trim() : "";
  if (explicit) {
    if (/^\d+\*\d+$/.test(explicit)) return explicit;
    // Allow providerOptions.size to also be an aspect ratio.
    const fromExplicit = mapAspectToSize(explicit, options.resolution);
    if (fromExplicit) return fromExplicit;
    throw new Error(`HappyWan size 格式无效「${explicit}」，请使用如 1280*720`);
  }
  return mapAspectToSize(options.aspectRatio, options.resolution);
}

function mapAspectToSize(aspectRatio?: string, resolution?: string): string | undefined {
  const ratio = String(aspectRatio || "").trim().toLowerCase();
  if (!ratio) return undefined;
  if (/^\d+\*\d+$/.test(ratio)) return ratio;
  const tier = normalizeResolutionTier(resolution);
  for (const key of tier) {
    const size = ASPECT_SIZE_BY_TIER[key]?.[ratio];
    if (size) return size;
  }
  throw new Error(
    `HappyWan 不支持画幅「${aspectRatio}」。请改用 16:9 / 9:16 / 1:1，或直接传 size如 1280*720`,
  );
}

function normalizeResolutionTier(resolution?: string): string[] {
  const raw = String(resolution || "").trim().toLowerCase();
  if (!raw) return ["720p", "480p", "1080p"];
  if (raw.includes("1080")) return ["1080p", "720p", "480p"];
  if (raw.includes("480")) return ["480p", "720p", "1080p"];
  if (raw.includes("720")) return ["720p", "480p", "1080p"];
  return ["720p", "480p", "1080p"];
}

/** wanx2.1-t2v-turbo only accepts the fixed 5s clip; omit other requested lengths. */
export function resolveHappyWanDuration(
  durationSeconds: number | undefined,
  model: string,
): number | undefined {
  if (durationSeconds === undefined || !Number.isFinite(durationSeconds)) return undefined;
  const fixed = /wanx2\.1-t2v-turbo|wanx2\.1-t2v/i.test(model);
  if (fixed) return durationSeconds === 5 ? 5 : undefined;
  return durationSeconds;
}

export function createHappyWanAdapter(options: HappyWanOptions): MediaProviderAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = options.endpoint ?? "https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis";
  const model = options.model ?? "wanx2.1-t2v-turbo";
  const taskBase = options.taskEndpoint ?? endpoint.replace(/\/services\/aigc\/video-generation\/video-synthesis\/?$/, "/tasks");
  const taskEndpoint = (taskId: string) => `${taskBase.replace(/\/$/, "")}/${encodeURIComponent(taskId)}`;
  return {
    provider: "aliyun",
    model,
    async submit(input, signal) {
      const providerOptions = { ...(input.providerOptions || {}) };
      const providerSize = providerOptions.size;
      delete providerOptions.size;
      // wanx2.1 rejects unknown fields like resolution=720p; only pass size/duration/audio.
      delete providerOptions.resolution;
      const size = resolveHappyWanSize({
        aspectRatio: input.aspectRatio,
        resolution: input.resolution,
        providerSize,
      });
      // wanx2.1-t2v-turbo rejects custom durations other than the fixed clip length (5s).
      // Passing 10/12 from a storyboard script → InvalidParameter: duration customization is not supported.
      const duration = resolveHappyWanDuration(input.durationSeconds, model);
      const parameters: Record<string, unknown> = {
        ...(duration !== undefined ? { duration } : {}),
        ...(size ? { size } : {}),
        ...(input.audio !== undefined ? { audio: input.audio } : {}),
        ...providerOptions,
      };
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          "Content-Type": "application/json",
          "X-DashScope-Async": "enable",
        },
        body: JSON.stringify({ model, input: { prompt: input.prompt }, parameters }),
        signal,
      });
      return parseHappyWanResponse(response, "submit");
    },
    async getStatus(taskId, signal) {
      const response = await fetchImpl(taskEndpoint(taskId), {
        headers: { Authorization: `Bearer ${options.apiKey}` },
        signal,
      });
      return parseHappyWanResponse(response, "status", taskId);
    },
  };
}

function providerErrorMessage(data: any, fallback: string): string {
  const code = String(data?.code || data?.output?.code || "").trim();
  const message = String(data?.message || data?.output?.message || "").trim();
  if (code && message) return `${code}: ${message}`;
  return message || code || fallback;
}

async function parseHappyWanResponse(response: Response, phase: string, fallbackId?: string): Promise<ProviderTask> {
  const raw = await response.text();
  let data: any;
  try { data = JSON.parse(raw); } catch { data = null; }
  if (!response.ok) {
    const detail = data ? providerErrorMessage(data, raw.slice(0, 240)) : raw.slice(0, 240);
    throw new Error(`HappyWan ${phase} failed (${response.status}): ${detail}`);
  }
  if (!data) throw new Error(`HappyWan ${phase} returned invalid JSON`);
  const output = data.output ?? data;
  const id = String(output.task_id ?? data.task_id ?? fallbackId ?? "");
  if (!id) {
    throw new Error(`HappyWan ${phase} response missing task id: ${providerErrorMessage(data, raw.slice(0, 240))}`);
  }
  const status = String(output.task_status ?? data.status ?? "PENDING").toUpperCase();
  if (status === "SUCCEEDED" || status === "SUCCESS" || status === "COMPLETED") {
    return { id, status: "succeeded", outputUrl: output.video_url ?? output.url ?? data.video_url };
  }
  if (status === "FAILED" || status === "ERROR") {
    return {
      id,
      status: "failed",
      error: providerErrorMessage(data, providerErrorMessage(output, "provider request failed")),
    };
  }
  if (status === "CANCELED" || status === "CANCELLED") return { id, status: "cancelled" };
  return { id, status: status === "RUNNING" || status === "PROCESSING" ? "processing" : "queued" };
}
