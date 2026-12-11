import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveCursorBinary } from "./cursor-runtime.js";

export type FigmaAuthStatus = "authorized" | "needs_auth" | "unsupported" | "missing_cli";

export type FigmaAuthProbe = {
  status: FigmaAuthStatus;
  provider: "cursor" | "claude" | "codex" | "forge" | "unknown";
  cwd: string | null;
  detail?: string;
};

const FIGMA_MCP_JSON = JSON.stringify(
  {
    mcpServers: {
      figma: { url: "https://mcp.figma.com/mcp" },
    },
  },
  null,
  2,
) + "\n";

/** Ensure workspace has a project-level Figma MCP entry for cursor-agent. */
export function ensureWorkspaceFigmaMcpConfig(cwd: string): void {
  const dir = join(cwd, ".cursor");
  const path = join(dir, "mcp.json");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  if (!existsSync(path)) {
    writeFileSync(path, FIGMA_MCP_JSON, { encoding: "utf8", mode: 0o600 });
    return;
  }
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as {
      mcpServers?: Record<string, unknown>;
    };
    if (!raw.mcpServers || typeof raw.mcpServers !== "object") {
      writeFileSync(path, FIGMA_MCP_JSON, { encoding: "utf8", mode: 0o600 });
      return;
    }
    if (!raw.mcpServers.figma) {
      raw.mcpServers.figma = { url: "https://mcp.figma.com/mcp" };
      writeFileSync(path, `${JSON.stringify(raw, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
    }
  } catch {
    writeFileSync(path, FIGMA_MCP_JSON, { encoding: "utf8", mode: 0o600 });
  }
}

function runCursorAgent(
  binary: string,
  cwd: string,
  args: string[],
  options?: { timeoutMs?: number },
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(binary, args, {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
    }, options?.timeoutMs ?? 20_000);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr: error.message });
    });
  });
}

export async function probeCursorFigmaAuth(cwd: string): Promise<FigmaAuthStatus> {
  const binary = resolveCursorBinary();
  if (!binary) return "missing_cli";
  ensureWorkspaceFigmaMcpConfig(cwd);
  // Approve locally so list/login do not block on interactive enable prompts.
  await runCursorAgent(binary, cwd, ["mcp", "enable", "figma"], { timeoutMs: 15_000 });
  const listed = await runCursorAgent(binary, cwd, ["mcp", "list"], { timeoutMs: 20_000 });
  const text = `${listed.stdout}\n${listed.stderr}`;
  if (/figma:\s*(ready|connected|authenticated|ok)\b/i.test(text)) return "authorized";
  if (/figma:\s*requires_authentication/i.test(text) || /mcp login figma/i.test(text)) {
    return "needs_auth";
  }
  if (/figma:/i.test(text) && /not loaded|disabled|error/i.test(text)) return "needs_auth";
  // If figma is missing entirely, still treat as needs_auth after we wrote mcp.json.
  if (/No MCP servers configured/i.test(text) || !/figma:/i.test(text)) return "needs_auth";
  return "needs_auth";
}

/**
 * Start cursor-agent Figma OAuth. Returns the authorize URL as soon as it appears;
 * keeps the login process alive until callback or timeout.
 */
export async function beginCursorFigmaAuth(input: {
  cwd: string;
  openUrl: (url: string) => Promise<void> | void;
  timeoutMs?: number;
}): Promise<{ ok: boolean; authorizeUrl?: string; message: string }> {
  const binary = resolveCursorBinary();
  if (!binary) {
    return { ok: false, message: "未找到 cursor-agent，请先安装 Cursor CLI" };
  }
  ensureWorkspaceFigmaMcpConfig(input.cwd);
  await runCursorAgent(binary, input.cwd, ["mcp", "enable", "figma"], { timeoutMs: 15_000 });

  return new Promise((resolve) => {
    const child = spawn(binary, ["mcp", "login", "figma"], {
      cwd: input.cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let buf = "";
    let opened = false;
    let settled = false;
    const timeoutMs = input.timeoutMs ?? 180_000;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      resolve({
        ok: false,
        message: opened
          ? "浏览器已打开，但授权超时。请重试并在浏览器中点 Allow。"
          : "未能拉起 Figma 授权页，请重试。",
      });
    }, timeoutMs);

    const onChunk = (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      if (opened) return;
      const match = buf.match(/https:\/\/www\.figma\.com\/oauth[^\s]+/);
      if (!match) return;
      opened = true;
      const authorizeUrl = match[0]!;
      void Promise.resolve(input.openUrl(authorizeUrl)).catch(() => undefined);
    };

    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const text = buf;
      const success =
        code === 0
        || /Authentication successful|authenticated|connected to figma|授权成功/i.test(text);
      if (success) {
        resolve({
          ok: true,
          authorizeUrl: text.match(/https:\/\/www\.figma\.com\/oauth[^\s]+/)?.[0],
          message: "Figma 已授权，可以点「已授权，继续」。",
        });
        return;
      }
      resolve({
        ok: opened,
        authorizeUrl: text.match(/https:\/\/www\.figma\.com\/oauth[^\s]+/)?.[0],
        message: opened
          ? "已打开浏览器。请在 Figma 页点 Allow，完成后回公司端点「已授权，继续」。"
          : `授权未完成（exit ${code ?? "?"}）。${text.slice(0, 200)}`,
      });
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, message: error.message });
    });
  });
}

export function buildFigmaAuthGateBody(options?: { style?: string | null }): string {
  const style = options?.style ? `已选风格 ${options.style.toUpperCase()}。` : "";
  return [
    "## 当前阶段与结论",
    "",
    "**缺 Figma 授权，严格档无法开工。**",
    `${style}请在公司端点「去授权 Figma」，浏览器里登录并点 Allow（只需一次）；完成后回「已授权，继续」。`,
    "在授权完成前不会擅自统一品牌/导航；授权后先做可点 HTML，再导入 Figma 定稿并挂 Prototype。",
    "",
    "## 操作",
    "",
    "1. 点「去授权 Figma」→ 浏览器 Allow",
    "2. 点「已授权，继续」→ 本步继续 HTML → Figma 定稿 + Prototype",
    "",
    "## 风险疑问",
    "",
    "无（等待负责人完成授权）。",
  ].join("\n");
}
