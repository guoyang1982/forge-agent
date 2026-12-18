import {
  isLikelyForgeVideoModelId,
  videoGenerationRouteGuidance,
} from "./video-generation-route.js";

/** Skill id that switches UI设计稿 to strict Figma restore mode. */
export const UI_RESTORE_FIGMA_SKILL = "ui-restore-figma";

export const VIDEO_PRODUCTION_SKILL = "video-production";

export function hasUiRestoreFigmaSkill(skills?: readonly string[] | null): boolean {
  return (skills || []).some((skill) => String(skill || "").trim() === UI_RESTORE_FIGMA_SKILL);
}

export function hasVideoProductionSkill(skills?: readonly string[] | null): boolean {
  return (skills || []).some((skill) => String(skill || "").trim() === VIDEO_PRODUCTION_SKILL);
}

/** True when body already includes an openable Figma URL. */
export function bodyHasFigmaDeliveryLink(bodyMd: string): boolean {
  return /https?:\/\/([\w.-]+\.)?figma\.com\//i.test(String(bodyMd || ""));
}

/** Parse「选A / 选择风格 B / theme-d」into a|b|c|d|e. */
export function parseSelectedStyleTheme(reason: string): "a" | "b" | "c" | "d" | "e" | null {
  const text = String(reason || "");
  const match =
    text.match(/(?:选(?:择)?|用|按)\s*(?:风格\s*)?([A-Ea-e])\b/)
    || text.match(/(?:风格|theme)\s*[-_]?\s*([A-Ea-e])\b/i)
    || text.match(/\btheme\s*[-_]?\s*([A-Ea-e])\b/i);
  return match ? (match[1]!.toLowerCase() as "a" | "b" | "c" | "d" | "e") : null;
}

export type StyleContinueOptions = {
  /** Assignee skills; presence of ui-restore-figma selects strict Figma brief. */
  skills?: readonly string[] | null;
};

/**
 * Expand a short choice like「选A」into a delivery brief.
 * Default = clickable HTML only; with ui-restore-figma = HTML first → Figma定稿 + Prototype.
 */
export function expandStyleContinueReason(reason: string, options?: StyleContinueOptions): string {
  const raw = String(reason || "").trim();
  const theme = parseSelectedStyleTheme(raw);
  if (!theme) return raw;
  const letter = theme.toUpperCase();
  const dir = `styles/theme-${theme}/`;
  const alt = `design-prototype/styles/theme-${theme}/`;
  const ownerNote =
    raw && !new RegExp(`^选(?:择)?\\s*风格?\\s*${letter}$`, "i").test(raw)
      ? `负责人原话：${raw}`
      : "";

  if (hasUiRestoreFigmaSkill(options?.skills)) {
    return [
      `选定风格 ${letter}：严格档 — 「可点 HTML → 人工确认交互 → Figma 定稿 + Prototype」（仍在 UI设计稿同一步）。禁止再文生图出高保真 PNG。`,
      "功能以已确认 PRD 为完整标准：主路径、关键态、字段、按钮都必须做全。",
      `Phase A（先做并停住）：在 design-prototype/theme-${theme}/ 按 PRD 做可点 HTML（index.html + 主路径）。交稿后必须等负责人确认交互；确认前禁止做 Figma。`,
      "人工确认：负责人回复「交互没问题 / 确认交互 / 继续做 Figma」后才进入 Phase B。",
      `Phase B（确认后）：按已确认 HTML 做 Figma 高保真定稿，并在 Prototype 面板挂蓝线（按钮跳页、弹窗 Overlay）。只写「已连通」但无可见蓝线 = 不合格。`,
      "前端交付：Dev Mode 看样式 + Prototype 看交互。",
      `风格：用文字色板/CSS tokens 表达 ${letter}；若已有 ${dir} 或 ${alt} 旧 PNG，仅色调参考。禁止再 GenerateImage；禁止 PNG→Figma 1:1。`,
      "允许 html_to_figma / generate_figma_design / use_figma 从 HTML 落到 Figma；禁止整页贴图+热区当定稿。",
      "Phase A 正文：HTML 入口 + 可点清单 + 写明待确认交互、确认前不做 Figma。Phase B 正文：HTML 入口 + Figma 链接 + Prototype 蓝线/连线清单 + Dev Mode 说明。",
      ownerNote,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `选定风格 ${letter}：无 Figma 能力 — 只交可点交互 HTML（仍在 UI设计稿同一步）。不要求高保真 PNG，不要求 Figma。`,
    "功能以已确认 PRD 为完整标准：主路径、关键态、字段、按钮都必须做全。",
    `在 design-prototype/theme-${theme}/ 用真实 HTML/CSS 做可点原型（index.html + 主路径）；禁止整页 PNG 热区冒充交互。`,
    `若有 ${dir} 或 ${alt} 参考图，可作风格参考，但不是门禁真源；缺图也须按 PRD 把交互做全。`,
    "正文「界面截图」用表：PRD 页面 → 原型 HTML → 交互是否可点（跳转/弹窗）。",
    ownerNote,
  ]
    .filter(Boolean)
    .join("\n");
}

function visualGateLines(theme: "a" | "b" | "c" | "d" | "e", figmaMode: boolean): string[] {
  const letter = theme.toUpperCase();
  if (figmaMode) {
    return [
      "Functional gate: full accepted PRD page/state list; missing PRD features fails delivery.",
      `Visual gate (Figma Prototype) for style ${letter}: HTML first under design-prototype/theme-${theme}/ → owner confirms interaction → then Figma hi-fi + Prototype blue wires. No mandatory hi-fi PNG.`,
      "Order gate: Phase A HTML → human confirm → Phase B Figma定稿 + Prototype. Never skip confirm; never PNG→Figma 1:1 as main path.",
      "Phase A gate: deliver clickable HTML and STOP for owner confirm. Do not start Figma before confirm.",
      "Prototype gate (Phase B): Prototype panel must show blue wires (nav + overlays). Claiming ON_CLICK without visible wires fails.",
      "Eng handoff: Dev Mode for styles + Prototype for interaction.",
      "Optional style ref: styles/theme-" + theme + "/ PNGs if present — reference only.",
      "Especially 初批审核 / 任务列表 / 导出: no simplified substitute for dual pane, row chrome, or export blocks.",
      "Final markdown (Phase B): HTML path; Figma URL; Prototype blue-wire checklist; Dev Mode note; 风险疑问.",
    ];
  }
  return [
    "Functional gate: full accepted PRD page/state list; missing PRD features fails delivery.",
    `Visual gate (HTML interaction) for style ${letter}: clickable HTML under design-prototype/theme-${theme}/ from PRD. No Figma required; no mandatory hi-fi PNG.`,
    "Interaction gate: main path clickable (nav + key modals). Image+hotspot fails.",
    "Optional style ref: styles/theme-" + theme + "/ if present — reference only, not a 1:1 gate.",
    "Especially 初批审核 / 任务列表 / 导出: no simplified substitute for dual pane, row chrome, or export blocks.",
    "Final markdown: PRD page → HTML → 交互是否可点.",
  ];
}

export type CompanyRunMessageInput = {
  title: string;
  workType?: string;
  assigneeName: string;
  talentRole?: string;
  intent: string;
  spec: string;
  plan: string;
  capability?: {
    skills?: string[];
    tools?: string[];
    qualityGates?: string[];
    methodology?: string[];
    systemPrompt?: string;
    knowledgeRefs?: string[];
    connectors?: string[];
    /** Mounted employee model — drives video generation route. */
    modelProfileId?: string;
  };
  memories?: string[];
  /** Latest discussion on the work item, oldest first, as "author: text" lines. */
  discussion?: string[];
  /**
   * Owner's concrete ask for THIS run (e.g.「侧栏学生作业占位」).
   * When set, headline/objective and the prompt lead with it — not the original subtask title alone.
   */
  ownerDirective?: string;
  /** Present when the work item runs inside a configurable flow step. */
  flowStep?: {
    name: string;
    /** Flow step role when known (build/review/…); used for standing delivery rules. */
    role?: string;
    instructions?: string;
    /** What the step hands in and the sections its final message must contain. */
    output?: { name: string; sections?: string[] };
    /** The item came back here after a reject, with the reviewer's reason. */
    returnedFrom?: { stepName: string; reason?: string };
    /** Owner accepted a checkpoint and stays on this step for the next phase. */
    continuedWith?: { reason: string };
    /** Parallel subtasks of this step that have all finished; this run integrates them. */
    subtasks?: string[];
  };
};

/** Build / 开发 (and aliases) must ship a real app, not the design prototype. */
export function isProductBuildStep(step?: { name?: string; role?: string } | null): boolean {
  const role = String(step?.role || "").trim().toLowerCase();
  if (role === "build") return true;
  const name = String(step?.name || "").trim();
  return /^(开发|实现|编码|build|dev)$/i.test(name) || /开发|实现/.test(name);
}

/**
 * One-line Chinese summary for the execution timeline ("开始执行: …").
 * Must stay short: UI preview truncates ~200 chars and used to dump Intent/Spec.
 */
export function buildCompanyRunHeadline(input: Pick<
  CompanyRunMessageInput,
  "title" | "talentRole" | "assigneeName" | "capability" | "flowStep" | "workType" | "ownerDirective"
>): string {
  const title = String(input.title || "").trim() || "未命名工作项";
  const step = input.flowStep?.name?.trim();
  const figmaMode = hasUiRestoreFigmaSkill(input.capability?.skills);
  const assignee = String(input.assigneeName || "").trim();
  const role = String(input.talentRole || "").trim();
  const who = assignee ? (role ? `${assignee}（${role}）` : assignee) : "";
  const ownerDirective = String(input.ownerDirective || "").replace(/\s+/g, " ").trim();

  let action = "";
  if (ownerDirective) {
    action = `按负责人要求：${clipHeadlinePart(ownerDirective, 42)}`;
  } else if (input.flowStep?.returnedFrom) {
    const reason = String(input.flowStep.returnedFrom.reason || "").trim();
    action = reason
      ? `返工：${clipHeadlinePart(reason, 48)}`
      : `返工：自「${input.flowStep.returnedFrom.stepName}」退回`;
  } else if (input.flowStep?.continuedWith?.reason) {
    const reason = String(input.flowStep.continuedWith.reason).trim();
    const theme = parseSelectedStyleTheme(reason);
    if (theme && figmaMode) {
      action = `风格${theme.toUpperCase()}：可点HTML→确认交互→Figma定稿+Prototype`;
    } else if (theme) {
      action = `风格${theme.toUpperCase()}：做可点交互HTML`;
    } else if (/确认交互|交互没问题|继续做\s*Figma|做\s*Figma/i.test(reason)) {
      action = figmaMode
        ? "交互已确认 → 做 Figma 定稿 + Prototype"
        : clipHeadlinePart(reason, 48);
    } else if (/改|调整|修|加|补|把|请|交互|原型|Figma|HTML/i.test(reason)) {
      action = `按对话改稿：${clipHeadlinePart(reason, 40)}`;
    } else {
      action = clipHeadlinePart(reason, 48);
    }
  } else if (input.flowStep?.subtasks?.length) {
    action = `整合子任务（${input.flowStep.subtasks.length}）`;
  } else if (step) {
    action =
      figmaMode && /UI|设计/.test(step)
        ? `推进「${step}」（HTML→确认→Figma）`
        : `推进「${step}」`;
  } else if (input.workType === "research") {
    action = "调研并交研究结论";
  } else {
    action = "执行已接受计划";
  }

  return [title, step, action, who].filter(Boolean).join(" · ");
}

function clipHeadlinePart(text: string, max: number): string {
  const one = String(text || "").replace(/\s+/g, " ").trim();
  if (one.length <= max) return one;
  return `${one.slice(0, Math.max(0, max - 1))}…`;
}

export function buildCompanyRunMessage(input: CompanyRunMessageInput): string {
  const role = input.talentRole?.trim() || "未绑定人才";
  const capability = input.capability || {};
  const figmaMode = hasUiRestoreFigmaSkill(capability.skills);
  const memories = (input.memories || []).map((note) => note.trim()).filter(Boolean);
  const headline = buildCompanyRunHeadline(input);
  const ownerDirective = String(input.ownerDirective || "").trim();
  const sections = [
    "# 执行任务",
    headline,
    "",
  ];
  if (ownerDirective) {
    sections.push(
      "## Owner directive for THIS run (do this first)",
      ownerDirective,
      "This is the primary goal of this run. Do not restart the whole original subtask from scratch.",
      "Only touch what this directive needs; keep scope tight; then hand in the step output.",
      "",
    );
  }
  sections.push(
    "# Company work item",
    `Title: ${input.title}`,
    `Assignee: ${input.assigneeName} (${role})`,
    "",
    "## Intent",
    input.intent,
    "",
    "## Accepted spec",
    input.spec,
    "",
    "## Accepted plan",
    input.plan,
  );
  if ((capability.skills || []).length) {
    sections.push("", `Skills: ${capability.skills!.join(", ")}`);
  }
  if (figmaMode) {
    sections.push(
      "",
      "## Strict Figma restore standing rules (ui-restore-figma)",
      "- Mandatory order: Phase A clickable HTML → owner confirms interaction → Phase B Figma hi-fi定稿 + Prototype blue wires.",
      "- Do NOT start Figma before owner confirms HTML interaction. Do NOT start with PNG self-consistency / PNG→Figma 1:1.",
      "- Do NOT GenerateImage / 文生图 into styles/theme-*/ as「高保真」— Chinese text will garble (tofu); real hi-fi is Figma in Phase B.",
      "- Phase A handoff: HTML only + explicit「待确认交互」. Phase B handoff: HTML + Figma URL + visible Prototype wires checklist.",
      "- Prototype panel must show blue wires; writing「ON_CLICK 已连通」without visible wires fails.",
      "- Eng handoff: Dev Mode for styles + Prototype for interaction.",
      "- Allowed after confirm: html_to_figma / generate_figma_design / use_figma from HTML. Forbidden: image+hotspot定稿; Figma before HTML confirm; AI style PNG as delivery.",
      "- Follow skill ui-restore-figma exactly.",
    );
  }
  const wantsVideo =
    hasVideoProductionSkill(capability.skills)
    || (capability.tools || []).includes("media_generate")
    || isLikelyForgeVideoModelId(capability.modelProfileId);
  if (wantsVideo) {
    const videoGuidance = videoGenerationRouteGuidance(capability.modelProfileId);
    if (videoGuidance) {
      sections.push("", videoGuidance);
    }
  }
  if ((capability.tools || []).length) {
    sections.push(`Tools: ${capability.tools!.join(", ")}`);
  }
  if ((capability.qualityGates || []).length) {
    sections.push(`Quality gates: ${capability.qualityGates!.join("; ")}`);
  }
  if ((capability.methodology || []).length) {
    sections.push(`Method: ${capability.methodology!.join("; ")}`);
  }
  if ((capability.knowledgeRefs || []).length) {
    sections.push(`Knowledge: ${capability.knowledgeRefs!.join(", ")}`);
  }
  if ((capability.connectors || []).length) {
    sections.push(`Connectors: ${capability.connectors!.join(", ")}`);
  }
  if (capability.systemPrompt?.trim()) {
    sections.push("", "## Employee standing instructions", capability.systemPrompt.trim());
  }
  if (memories.length) {
    sections.push(
      "",
      "## Lessons this employee has learned",
      "Apply every line before you work. 「不要再犯」 and 「一直要遵守」 override habit and plan wording.",
      ...memories.map((note) => `- ${note}`),
    );
  }
  const discussion = (input.discussion || []).filter((line) => line.trim());
  if (discussion.length) {
    sections.push("", "## Discussion on this work item (latest)", ...discussion.map((line) => `- ${line}`));
  }
  if (input.flowStep) {
    sections.push("", `## Current flow step: ${input.flowStep.name}`);
    if (input.flowStep.instructions?.trim()) sections.push(input.flowStep.instructions.trim());
    if (isProductBuildStep(input.flowStep)) {
      sections.push(
        "",
        "## Product engineering standing rules (overrides plan wording)",
        "- Deliver a real product app: either one full-stack project or new `frontend/` + `backend/` (or `apps/web` + `apps/api`).",
        "- NEVER ship `design-prototype/**`, `screens/**`, or `styles/theme-*/**` as the product frontend, and do not “finish” by only wiring APIs into those prototype HTML pages.",
        "- Those paths are design references only. Re-implement in the new app — do not copy/move the old pages into the product tree as-is.",
        "- Visual & interaction fidelity is mandatory: layout, spacing, typography, color tokens, component states, and clickable flows must match the approved design.",
        "- If Figma exists: implement from Figma Dev Mode (styles) + Prototype (interactions); treat pixel/flow mismatch as incomplete.",
        "- If no Figma: match the clickable HTML’s CSS tokens, structure, and interaction behavior in the new stack; “similar enough” without matching the prototype is fail.",
        "- Backend belongs in a service directory with a callable entrypoint; do not leave only ad-hoc scripts as the API.",
        "- Final Markdown must include these H2 sections in order: 改动; 工程与模块结构; 可运行入口; 部署与验证; 测试结果; 需求文档（同步稿）; 技术方案（同步稿） — with real workspace paths and start commands a human can copy.",
        "- 需求文档（同步稿）/ 技术方案（同步稿） must be full documents for review to accept: fold in discussion-driven scope changes; if unchanged, paste the current accepted text and note「本轮无文档口径变更」.",
      );
    }
    const outputSections = (input.flowStep.output?.sections || []).filter((s) => s.trim());
    if (input.flowStep.output?.name) {
      sections.push(
        "",
        `This step hands in「${input.flowStep.output.name}」as your final message (Markdown).`,
        ...(outputSections.length
          ? ["It must contain these level-2 sections, in this order:", ...outputSections.map((s) => `- ${s}`)]
          : []),
        "Start the final message at its first heading; do not prepend progress narration.",
      );
    }
    if (input.flowStep.returnedFrom) {
      const { stepName, reason } = input.flowStep.returnedFrom;
      sections.push(`Returned from ${stepName}${reason ? `: ${reason}` : ""}. Address this before anything else.`);
    }
    if (input.flowStep.continuedWith?.reason) {
      const note = expandStyleContinueReason(input.flowStep.continuedWith.reason, {
        skills: capability.skills,
      });
      const theme = parseSelectedStyleTheme(input.flowStep.continuedWith.reason);
      sections.push(
        "Owner continued on this same step (accepted checkpoint → next phase, not a reject):",
        note,
        "Do the next phase only; do not restart from scratch unless the note requires a new direction.",
      );
      if (theme) {
        sections.push(...visualGateLines(theme, figmaMode));
      }
    }
    if (input.flowStep.subtasks?.length) {
      sections.push(
        "This step was split into parallel subtasks, now finished:",
        ...input.flowStep.subtasks.map((line) => `- ${line}`),
        "Integrate their results, check they fit together against the accepted plan, and fix any gaps.",
        "After integrating code, produce full「需求文档（同步稿）」and「技术方案（同步稿）」that reflect child deliveries plus discussion-driven additions, so review compares against the updated docs.",
      );
    }
    sections.push("Do only this step's part of the work; the next step is handled by someone else.");
  }
  sections.push(
    "",
    ownerDirective
      ? "Carry out the owner directive above in this workspace first. Use the accepted plan only as context. Do not expand scope."
      : input.flowStep
        ? "Carry out the current flow step against the accepted plan in this workspace. Do not expand scope."
        : "Execute the accepted plan in this workspace. Do not expand scope.",
    ownerDirective
      ? "Writes in this run are auto-applied. Do not wait for REPL y or a click to confirm; finish the owner directive, then hand in."
      : "Writes in this run are auto-applied. Do not wait for REPL y or a click to confirm; continue until the accepted plan is done.",
  );
  if (input.workType === "research") {
    sections.push("", "## Research result output contract",
      'End your report with exactly one fenced block labelled forge-research-result containing JSON: {"schemaVersion":1,"conclusion":null,"evidence":[],"risks":[],"unknowns":[],"nextActions":[]}.',
      "Replace conclusion with your supported conclusion (string), or null when unavailable. Evidence entries must have claim and source strings with a verifiable source reference. risks, unknowns and nextActions are arrays of strings. Use empty arrays for missing fields; explicitly record unresolved questions in unknowns. Do not invent evidence. Do not include run IDs, output references, hashes, source metadata or additional keys. Keep the readable report before the block.");
  }
  return sections.join("\n");
}

export function applyCompanyRunTerminalEvent(
  gates: {
    onRunTerminal(input: {
      runId: string;
      outcome: "succeeded" | "failed";
    }): void;
  },
  event: { type: string; runId?: string },
): void {
  if (!event.runId) return;
  if (event.type === "run.succeeded") {
    gates.onRunTerminal({ runId: event.runId, outcome: "succeeded" });
    return;
  }
  if (event.type === "run.failed" || event.type === "run.cancelled") {
    gates.onRunTerminal({ runId: event.runId, outcome: "failed" });
  }
}
