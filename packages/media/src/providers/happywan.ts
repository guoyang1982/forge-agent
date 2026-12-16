import type { MediaGenerationInput, MediaProviderAdapter, ProviderTask } from "../task-service.js";

type HappyWanOptions = {
  apiKey: string;
  endpoint?: string;
  taskEndpoint?: string;
  model?: string;
  fetchImpl?: typeof fetch;
};

export function createHappyWanAdapter(options: HappyWanOptions): MediaProviderAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = options.endpoint ?? "https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis";
  const model = options.model ?? "happywan";
  const taskBase = options.taskEndpoint ?? endpoint.replace(/\/services\/aigc\/video-generation\/video-synthesis\/?$/, "/tasks");
  const taskEndpoint = (taskId: string) => `${taskBase.replace(/\/$/, "")}/${encodeURIComponent(taskId)}`;
  return {
    provider: "aliyun",
    model,
    async submit(input, signal) {
      const parameters: Record<string, unknown> = {
        ...(input.durationSeconds !== undefined ? { duration: input.durationSeconds } : {}),
        ...(input.aspectRatio ? { size: input.aspectRatio } : {}),
        ...(input.resolution ? { resolution: input.resolution } : {}),
        ...(input.audio !== undefined ? { audio: input.audio } : {}),
        ...input.providerOptions,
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

async function parseHappyWanResponse(response: Response, phase: string, fallbackId?: string): Promise<ProviderTask> {
  const raw = await response.text();
  if (!response.ok) throw new Error(`HappyWan ${phase} failed (${response.status})`);
  let data: any;
  try { data = JSON.parse(raw); } catch { throw new Error(`HappyWan ${phase} returned invalid JSON`); }
  const output = data.output ?? data;
  const id = String(output.task_id ?? data.task_id ?? fallbackId ?? "");
  if (!id) throw new Error(`HappyWan ${phase} response missing task id`);
  const status = String(output.task_status ?? data.status ?? "PENDING").toUpperCase();
  if (status === "SUCCEEDED" || status === "SUCCESS" || status === "COMPLETED") {
    return { id, status: "succeeded", outputUrl: output.video_url ?? output.url ?? data.video_url };
  }
  if (status === "FAILED" || status === "ERROR") return { id, status: "failed", error: "provider request failed" };
  if (status === "CANCELED" || status === "CANCELLED") return { id, status: "cancelled" };
  return { id, status: status === "RUNNING" || status === "PROCESSING" ? "processing" : "queued" };
}
