import type { MediaGenerationInput, MediaProviderAdapter, ProviderTask } from "../task-service.js";

type SeedanceOptions = {
  apiKey: string;
  endpoint?: string;
  model?: string;
  fetchImpl?: typeof fetch;
};

export function createSeedanceAdapter(options: SeedanceOptions): MediaProviderAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = options.endpoint ?? "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks";
  const model = options.model ?? "doubao-seedance-2-5-260628";
  const taskEndpoint = (taskId: string) => `${endpoint}/${encodeURIComponent(taskId)}`;
  return {
    provider: "volcengine",
    model,
    async submit(input, signal) {
      const content: Array<Record<string, unknown>> = [{ type: "text", text: input.prompt }];
      for (const reference of input.references ?? []) {
        const type = reference.kind === "image" ? "image_url" : `${reference.kind}_url`;
        content.push({ type, [type]: { url: reference.url } });
      }
      const body = {
        model,
        content,
        ...(input.durationSeconds !== undefined ? { duration: input.durationSeconds } : {}),
        ...(input.aspectRatio ? { ratio: input.aspectRatio } : {}),
        ...(input.resolution ? { resolution: input.resolution } : {}),
        ...input.providerOptions,
      };
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
      return parseSeedanceResponse(response, "submit");
    },
    async getStatus(taskId, signal) {
      const response = await fetchImpl(taskEndpoint(taskId), {
        headers: { Authorization: `Bearer ${options.apiKey}` },
        signal,
      });
      return parseSeedanceResponse(response, "status", taskId);
    },
  };
}

async function parseSeedanceResponse(response: Response, phase: string, fallbackId?: string): Promise<ProviderTask> {
  const raw = await response.text();
  if (!response.ok) throw new Error(`Seedance ${phase} failed (${response.status})`);
  let data: any;
  try { data = JSON.parse(raw); } catch { throw new Error(`Seedance ${phase} returned invalid JSON`); }
  const id = String(data.id ?? data.task_id ?? fallbackId ?? "");
  if (!id) throw new Error(`Seedance ${phase} response missing task id`);
  const status = String(data.status ?? data.task_status ?? "queued").toLowerCase();
  const outputUrl = data.content?.video_url ?? data.output?.video_url ?? data.video_url;
  if (["succeeded", "success", "completed"].includes(status)) return { id, status: "succeeded", outputUrl };
  if (["failed", "error"].includes(status)) return { id, status: "failed", error: "provider request failed" };
  if (["cancelled", "canceled"].includes(status)) return { id, status: "cancelled" };
  return { id, status: ["running", "processing"].includes(status) ? "processing" : "queued" };
}
