import { describe, expect, it } from "vitest";
import { buildAcpPromptBlocks, expandRunPromptText } from "./acp-prompt.js";
import type { RunRequest } from "@forge/protocol";

function request(message: string): RunRequest {
  return {
    sessionId: "s1",
    cwd: "/tmp/project",
    message,
  };
}

describe("acp-prompt", () => {
  it("injects image generation file rules into ACP prompt blocks", () => {
    const blocks = buildAcpPromptBlocks(request("生成个小花图片"));
    const text = blocks.find((block) => block.type === "text")?.text ?? "";

    expect(text).toContain("create a real image file in the workspace");
    expect(text).toContain("include its relative path in the final answer");
    expect(text).toContain("Do not say an image was generated unless");
    expect(text).toContain("生成个小花图片");
  });

  it("injects image generation file rules into expanded Codex text prompts", () => {
    const text = expandRunPromptText(request("生成个小花图片"));

    expect(text).toContain("create a real image file in the workspace");
    expect(text).toContain("include its relative path in the final answer");
  });

  it("injects media generation file rules for local videos", () => {
    const text = expandRunPromptText(request("生成一个本地视频"));

    expect(text).toContain("create a real image or video file in the workspace");
    expect(text).toContain("include its relative path in the final answer");
    expect(text).toContain("Do not say a media file was generated unless");
  });

  it("allows external runtimes to use direct Computer Use MCP tools", () => {
    const text = expandRunPromptText(request("打开终端并查看当前状态"));

    expect(text).toContain("Computer Use compatibility");
    expect(text).toContain("use them directly");
    expect(text).toContain("do not refuse merely because node_repl is absent");
  });

  it("emits every attached image as its own ACP image block", () => {
    const blocks = buildAcpPromptBlocks({
      ...request("请对比这两张图"),
      attachments: [
        {
          kind: "image",
          name: "a.png",
          mimeType: "image/png",
          dataUrl: "data:image/png;base64,aaa",
        },
        {
          kind: "image",
          name: "b.jpeg",
          mimeType: "image/jpeg",
          dataUrl: "data:image/jpeg;base64,bbb",
        },
        {
          kind: "file",
          name: "notes.txt",
          mimeType: "text/plain",
          text: "plain notes",
        },
      ],
    });
    const images = blocks.filter((block) => block.type === "image");
    expect(images).toEqual([
      { type: "image", mimeType: "image/png", data: "aaa" },
      { type: "image", mimeType: "image/jpeg", data: "bbb" },
    ]);
    const text = blocks.find((block) => block.type === "text")?.text ?? "";
    expect(text).toContain("请对比这两张图");
    expect(text).toContain("notes.txt");
    expect(text).toContain("plain notes");
    expect(text).toContain("[Image attached: a.png");
    expect(text).toContain("[Image attached: b.jpeg");
  });

  it("requires a standalone final conclusion separate from mid-turn process narration", () => {
    const text = expandRunPromptText(request("分析一下这个方案"));

    expect(text).toContain("Turn output contract");
    expect(text).toContain("standalone final answer");
    expect(text).toContain("结论");
    expect(text).toContain("分析一下这个方案");
  });

  it("tells unattended automation runs to finish the task without asking questions", () => {
    const text = expandRunPromptText({
      ...request("写个新的小游戏"),
      automationRun: { name: "执行一次 写个新的小游戏" },
    });

    expect(text).toContain("unattended executor");
    expect(text).toContain("Do not ask the user clarifying questions");
    expect(text).toContain("inspect/review only");
    expect(text).toContain("Do not wait for REPL");
    expect(text).not.toContain("Write real files to the workspace");
    expect(text).toContain("写个新的小游戏");
  });

  it("does not override owner confirmation for Cursor publishing runs", () => {
    const text = expandRunPromptText({
      ...request("准备小红书稿件"),
      companyWorkItemId: "work_1",
      runtime: { provider: "cursor" },
      requestedDaemonTools: ["connector_list_publish_accounts", "connector_publish"],
    });
    expect(text).toContain("forge-daemon-tools");
    expect(text).toContain("connector_list_publish_accounts first");
    expect(text).toContain("owner explicitly confirms");
    expect(text).not.toContain("Do not ask the user");
  });

  it("tells unattended company runs to finish without waiting for confirm", () => {
    const text = expandRunPromptText({
      ...request("实现已接受的计划"),
      companyWorkItemId: "work_1",
    });
    expect(text).toContain("Company execution:");
    expect(text).toContain("unattended executor");
    expect(text).toContain("Do not wait for REPL");
    expect(text).toContain("实现已接受的计划");
  });

  it("steers Cursor company runs to native video and away from media_generate", () => {
    const text = expandRunPromptText({
      ...request("做一段武侠对决短视频"),
      companyWorkItemId: "work_1",
      runtime: { provider: "cursor", model: "auto" },
      requestedDaemonTools: ["read_file", "write_file"],
    });
    expect(text).toContain("native video generation");
    expect(text).toContain("Do not call media_generate");
    expect(text).toContain("minterpolate");
    expect(text).not.toContain("use media_generate with the mounted Forge video model");
  });

  it("steers media_generate grants to the mounted Forge video model", () => {
    const text = expandRunPromptText({
      ...request("用 Seedance 生成宣传片"),
      companyWorkItemId: "work_1",
      runtime: { provider: "forge" },
      requestedDaemonTools: ["media_generate", "read_file"],
    });
    expect(text).toContain("use media_generate with the mounted Forge video model");
    expect(text).not.toContain("Do not call media_generate / HappyWan / Seedance while this runtime is mounted");
  });
});
