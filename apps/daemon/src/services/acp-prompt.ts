import type { RunRequest } from "@forge/protocol";

export type AcpPromptBlock =
  | { type: "text"; text: string }
  | { type: "image"; mimeType: string; data: string };

const FORGE_TURN_RULES = [
  "Forge run rules:",
  "- Always reply in Chinese unless the user explicitly asks otherwise.",
  "- Turn output contract: mid-turn progress narration belongs in the activity stream (已处理). Keep it brief — what you are about to check or why you call a tool. After tools finish, write a standalone final answer for the 结论 card that summarizes findings, decisions, and next steps without relying on earlier narration. Do not bury the lasting answer only in mid-turn text and end with a soft closing (e.g. \"分析完成，随时告诉我\"); the final message is the deliverable.",
  "- When the user asks to generate/create an image, create a real image file in the workspace (for example .svg, .png, .jpg, or .webp) and include its relative path in the final answer.",
  "- When the user asks to generate/create an image or video, create a real image or video file in the workspace (for example .svg, .png, .jpg, .webp, .mp4, .mov, or .webm) and include its relative path in the final answer.",
  "- Do not say an image was generated unless a concrete image file exists and its path is returned.",
  "- Do not say a media file was generated unless a concrete image/video file exists, is readable, and its path is returned.",
  "- Computer Use compatibility: when direct Computer Use MCP tools (such as list_apps, get_app_state, click, set_value, type_text, or press_key) are available, use them directly even if the loaded skill describes a node_repl transport. Prefer accessibility element indices and snapshot ids over coordinates. The direct MCP tools are the supported Forge external-runtime transport; do not refuse merely because node_repl is absent.",
  "- Computer Use snapshot discipline: start with the default compact get_app_state response. After a timeout or truncated snapshot, retry at most once with max_elements=50 and never increase it. A front_window.context of file-dialog means the main editor is not currently visible; do not repeatedly scan the dialog for it.",
].join("\n");

export function buildAcpPromptBlocks(
  request: RunRequest,
  options?: { priorHistory?: string },
): AcpPromptBlock[] {
  const sections: string[] = [];

  sections.push(FORGE_TURN_RULES);

  if (request.automationRun || request.companyWorkItemId) {
    const companyPublish = request.companyWorkItemId && request.runtime?.provider === "cursor"
      && request.requestedDaemonTools?.includes("connector_publish");
    const runtimeProvider = request.runtime?.provider;
    const hasMediaGenerate = Boolean(
      request.requestedDaemonTools?.includes("media_generate"),
    );
    const runtimeNativeVideo =
      runtimeProvider === "cursor"
      || runtimeProvider === "codex"
      || runtimeProvider === "claude";
    sections.push(
      [
        request.companyWorkItemId ? "Company execution:" : "Automation execution:",
        "- You are the unattended executor, not a chatbot. Complete the task in this turn.",
        ...(companyPublish ? [
          "- For social publishing, use the forge-daemon-tools MCP tools directly (names may be prefixed). Check connector_list_publish_accounts first. Report tool failure separately from an empty account list.",
          "- Only call connector_publish after the owner explicitly confirms the exact draft and target account. Otherwise deliver a draft for confirmation and stop. Never bypass a denial or retry an unknown publish outcome.",
          "- For a post awaiting review, the owner publishes from the company review dialog. Never treat prior discussion or a quoted confirmation as permission. Include ONLY the target account ID and one fenced json block under '## 可发布 payload': {\"note\":\"完整正文\"} for 小红书 or {\"title\":\"标题\",\"body\":\"完整正文\"} for 今日头条. Keep any separate 待审正文 identical to the JSON body. Do not generate an idempotency key for the owner.",
        ] : [
          "- Do not ask the user clarifying questions, preferences, or confirmation.",
          "- Writes land immediately. Do not wait for REPL y or a click to confirm.",
          "- If a tool is denied or fails, pick a reasonable default and continue; do not wait for a reply.",
        ]),
        ...(runtimeNativeVideo && !hasMediaGenerate ? [
          "- Video generation: this employee is mounted on the current workbench runtime. Use that runtime's native video generation tools end-to-end.",
          "- Do not call media_generate / HappyWan / Seedance while this runtime is mounted.",
          "- Do not deliver still keyframes + ffmpeg/minterpolate/slideshow as generated video. If native video tools are unavailable or fail, report that and stop.",
        ] : []),
        ...(hasMediaGenerate ? [
          "- Video generation: use media_generate with the mounted Forge video model (HappyWan / Seedance). Pass modelProfileId when the run message names one.",
          "- Do not substitute stills + ffmpeg interpolation for media_generate output.",
        ] : []),
        "- Follow the user's task exactly. If they ask to inspect/review only, do not modify files.",
        "- Finish with a concrete result summary.",
      ].join("\n"),
    );
  }

  if (options?.priorHistory) {
    sections.push(options.priorHistory);
  }

  const files = [...(request.files ?? [])];
  if (files.length) {
    sections.push(
      [
        "Referenced files (relative to workspace when possible):",
        ...files.map((file) => `- ${file}`),
      ].join("\n"),
    );
  }

  for (const attachment of request.attachments ?? []) {
    if (attachment.kind === "file") {
      if (attachment.text) {
        sections.push(
          [`--- Attachment: ${attachment.name} ---`, attachment.text].join("\n"),
        );
      } else {
        sections.push(`[File attached: ${attachment.name}]`);
      }
      continue;
    }
    if (attachment.kind === "image") {
      sections.push(
        `[Image attached: ${attachment.name}${attachment.mimeType ? ` (${attachment.mimeType})` : ""}]`,
      );
    }
  }

  const message = request.message.trim();
  if (message) sections.push(message);

  const blocks: AcpPromptBlock[] = [];
  const text = sections.join("\n\n").trim();
  if (text) blocks.push({ type: "text", text });

  for (const attachment of request.attachments ?? []) {
    if (attachment.kind !== "image" || !attachment.dataUrl) continue;
    const match = /^data:([^;]+);base64,(.+)$/i.exec(attachment.dataUrl);
    if (!match) continue;
    blocks.push({
      type: "image",
      mimeType: match[1] || attachment.mimeType || "image/png",
      data: match[2],
    });
  }

  if (!blocks.length) {
    blocks.push({ type: "text", text: request.message || "" });
  }

  return blocks;
}

export function expandRunPromptText(
  request: RunRequest,
  options?: { priorHistory?: string },
): string {
  return buildAcpPromptBlocks(request, options)
    .filter((block): block is { type: "text"; text: string } => block.type === "text")
    .map((block) => block.text)
    .join("\n\n")
    .trim();
}
