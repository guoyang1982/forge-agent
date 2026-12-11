import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { hasUiRestoreFigmaSkill, parseSelectedStyleTheme } from "./company-run.js";

export type FigmaRestoreGateIssue = {
  code: string;
  message: string;
};

export type FigmaRestoreGateResult = {
  ok: boolean;
  /** Kept for callers; no longer drives PNG comparison. */
  claimsOneToOne: boolean;
  /** True when delivery is Phase A HTML checkpoint awaiting owner interaction confirm. */
  phaseACheckpoint: boolean;
  theme: "a" | "b" | "c" | "d" | "e" | null;
  issues: FigmaRestoreGateIssue[];
};

const FIGMA_URL = /https?:\/\/([\w.-]+\.)?figma\.com\//i;

/** Avoid matching path segment `design-prototype`. */
const PROTOTYPE_HINT =
  /(?<![\w/-])Prototype(?![\w/-])|Figma\s*Prototype|原型连线|已挂\s*Prototype|交互链接|按钮跳|弹出弹窗|Dev\s*Mode|开发看两份|开发用\s*Dev|蓝线/i;

/** Phase A: HTML delivered, waiting for owner to confirm interaction before Figma. */
const PHASE_A_CHECKPOINT =
  /Phase\s*A|待确认交互|确认前不做\s*Figma|等你确认交互|请确认交互|交互原型待确认|先交可点 HTML[\s\S]{0,80}待确认/i;

function themeFromBody(bodyMd: string): "a" | "b" | "c" | "d" | "e" | null {
  return (
    parseSelectedStyleTheme(bodyMd)
    || (() => {
      const m = String(bodyMd || "").match(/styles\/theme-([a-e])\//i)
        || String(bodyMd || "").match(/design-prototype\/theme-([a-e])\//i);
      return m ? (m[1]!.toLowerCase() as "a" | "b" | "c" | "d" | "e") : null;
    })()
  );
}

function bodyMentionsHtmlPrototype(bodyMd: string): boolean {
  return /design-prototype\/theme-[a-e]\/[\w./-]*\.html|可点\s*HTML|交互\s*HTML|HTML\s*入口|index\.html/i.test(
    bodyMd,
  );
}

function hasHtmlPrototypeFiles(workspaceRoot: string, theme: string): boolean {
  const dir = join(workspaceRoot, "design-prototype", `theme-${theme}`);
  if (!existsSync(dir)) return false;
  try {
    return readdirSync(dir).some((file) => /\.html?$/i.test(file));
  } catch {
    return false;
  }
}

/**
 * Structural gate for ui-restore-figma deliveries.
 * Phase A checkpoint may be HTML-only (awaiting human confirm).
 * Final / Phase B requires HTML + Figma URL + Prototype handoff note.
 */
export function validateStrictFigmaRestoreDelivery(input: {
  bodyMd: string;
  skills?: readonly string[] | null;
  workspaceRoot?: string | null;
  theme?: "a" | "b" | "c" | "d" | "e" | null;
  /** When true (e.g. pass into 方案), Phase A checkpoint is not enough. */
  requireFinalDualDelivery?: boolean;
}): FigmaRestoreGateResult {
  const body = String(input.bodyMd || "");
  const issues: FigmaRestoreGateIssue[] = [];
  if (!hasUiRestoreFigmaSkill(input.skills)) {
    return { ok: true, claimsOneToOne: false, phaseACheckpoint: false, theme: null, issues: [] };
  }

  const theme = input.theme ?? themeFromBody(body);
  const root = input.workspaceRoot?.trim() || "";
  const phaseACheckpoint = PHASE_A_CHECKPOINT.test(body) && !FIGMA_URL.test(body);

  const htmlMentioned = bodyMentionsHtmlPrototype(body);
  const htmlOnDisk = Boolean(root && theme && hasHtmlPrototypeFiles(root, theme));
  if (!htmlMentioned && !htmlOnDisk) {
    issues.push({
      code: "missing_html_prototype",
      message:
        "须先交出可点 HTML（正文写明 design-prototype/theme-*/…html 入口，或工作区落盘该目录下的 HTML）。",
    });
  }

  if (phaseACheckpoint && !input.requireFinalDualDelivery) {
    return {
      ok: issues.length === 0,
      claimsOneToOne: false,
      phaseACheckpoint: true,
      theme,
      issues,
    };
  }

  if (!FIGMA_URL.test(body)) {
    issues.push({
      code: "missing_figma_link",
      message:
        "最终定稿须交出可打开的 Figma 链接（定稿 + Prototype）。若仍在等交互确认，正文须标明 Phase A / 待确认交互且不要声称 Figma 已完成。",
    });
  }

  if (FIGMA_URL.test(body) && !PROTOTYPE_HINT.test(body)) {
    issues.push({
      code: "missing_prototype_handoff",
      message:
        "Figma 定稿须说明 Prototype 面板可见蓝线（按钮跳转/弹窗），并写明前端用 Dev Mode 看样式 + Prototype 看交互。",
    });
  }

  return {
    ok: issues.length === 0,
    claimsOneToOne: false,
    phaseACheckpoint: false,
    theme,
    issues,
  };
}

export function formatFigmaRestoreGateErrors(result: FigmaRestoreGateResult): string {
  if (result.ok) return "";
  return result.issues.map((issue) => `- ${issue.message}`).join("\n");
}
