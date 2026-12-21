/**
 * Agent run traces often prepend turn narration ("补齐尚未落盘…") before the real
 * markdown — sometimes on the same line as the first ##. Prefer the conclusion
 * heading when present.
 */
export function draftBodyForIntentScan(bodyMd: string): string {
  const raw = String(bodyMd || "").replace(/([^\n])(#{1,3}\s+)/g, "$1\n$2");
  const preferred = raw.search(/^#{1,3}\s*当前阶段/m);
  const fromHeading = preferred >= 0 ? preferred : raw.search(/^#{1,3}\s+/m);
  return (fromHeading >= 0 ? raw.slice(fromHeading) : raw).slice(0, 4_000);
}

/** Waiting draft still says hi-fi / screenshots are not on disk yet. */
export function waitingForPendingAssets(bodyMd: string): boolean {
  const text = draftBodyForIntentScan(bodyMd);
  const conclusion =
    text.match(/##\s*当前阶段与结论\s*\n+([\s\S]*?)(?=\n##\s|$)/i)?.[1]
    ?? text.slice(0, 900);
  // Explicit delivery in the conclusion wins over leftover "此前未落盘" wording.
  if (
    /(?:已落盘|已真实生成|高保真已齐|图片已(?:生成|落盘|写入))/.test(conclusion)
    && !/(?:尚未落盘|图片文件尚未|未生成不得视为已交付|待真实生成|仍无\s*`?theme-|工作区内仍无|待出图)/.test(conclusion)
  ) {
    return false;
  }
  return (
    /尚未落盘|图片文件尚未|未生成不得视为已交付|高保真待落盘|工作区内仍无|待真实生成|待落盘|待出图/.test(text)
    || /待生成(?:高保真|图片|截图|原图|对照)?/.test(text)
    || /仍无\s*`?theme-[a-z0-9-]+/.test(text)
    || /(?:高保真|图片|截图|原图).{0,24}(?:尚未|还没|未|待)(?:生成|落盘|写入|真实生成)/.test(text)
  );
}

export function waitingForStyleChoice(bodyMd: string): boolean {
  const text = draftBodyForIntentScan(bodyMd).slice(0, 2_500);
  return /等选风格|请选择风格|选风格|推荐默认/.test(text) && /等选|请选|待选|风格方案/.test(text);
}

/** Waiting draft says Figma MCP is not authorized in this environment. */
export function waitingForFigmaAuth(bodyMd: string): boolean {
  const text = draftBodyForIntentScan(bodyMd);
  if (/https?:\/\/([\w.-]+\.)?figma\.com\//i.test(text) && !/缺\s*Figma\s*授权|未授权|未见\s*Figma|needsAuth/i.test(text)) {
    return false;
  }
  return (
    /缺\s*Figma\s*授权|Figma\s*MCP\s*缺可用授权|Figma\s*MCP\/?API\s*未授权|无\s*Figma\s*MCP|未见\s*Figma\s*MCP|Figma\s*工具不可用|无法(?:在)?本环境授权|请(?:先)?(?:去)?授权\s*Figma|浏览器里(?:点|点击)\s*Allow|去授权\s*Figma|needsAuth|仅\s*Cursor\s*Desktop/i
      .test(text)
  );
}

export type ShellSourceChoice = "task_list" | "review" | "export";

const SHELL_SOURCE_LABEL: Record<ShellSourceChoice, string> = {
  task_list: "任务列表（02）",
  review: "初批审核（03）",
  export: "终审导出（04）",
};

const SHELL_SOURCE_FILE: Record<ShellSourceChoice, string> = {
  task_list: "02-任务列表-默认.png",
  review: "03-初批审核-默认.png",
  export: "04-终审导出-已终审.png",
};

/** True when the draft already records a settled shell-source pick. */
export function shellSourceAlreadySettled(bodyMd: string): boolean {
  const text = draftBodyForIntentScan(bodyMd).slice(0, 3_500);
  return (
    /壳层真源\*{0,2}\s*[：:]\s*\*{0,2}\s*(?:任务列表|初批审核|终审导出)/.test(text)
    || /负责人已裁定\s*[「"*]*(?:任务列表|初批审核|终审导出)/.test(text)
    || /壳层真源以[「"*]*(?:任务列表|初批审核|终审导出)/.test(text)
    || /已按裁定统一壳层|确认：壳层真源以/.test(text)
  );
}

/** Waiting draft asks which theme PNG is the shell/brand source of truth. */
export function waitingForShellSourceChoice(bodyMd: string): boolean {
  if (shellSourceAlreadySettled(bodyMd)) return false;
  const text = draftBodyForIntentScan(bodyMd).slice(0, 3_500);
  return (
    /(?:请(?:负责人)?裁定|待裁定|以哪(?:一)?页为准|品牌名.{0,12}互斥|导航壳.{0,12}互斥|不得擅自统一)/.test(text)
    && /壳层真源|02-任务列表|03-初批审核|04-终审导出|任务列表|初批审核|终审导出/.test(text)
  );
}

/** Parse owner shell-source pick (not style 选A/B/C). */
export function parseShellSourceChoice(body: string): ShellSourceChoice | null {
  const plain = plainChatBody(body);
  if (!plain) return null;
  if (/壳层真源\s*[：:]\s*任务列表|壳层\s*[：:]\s*任务列表|真源\s*[：:]\s*02|以\s*02|任务列表(?:页|稿|图)?为准|^A[.。)）]?\s*$|^选壳?\s*A$/i.test(plain)) {
    return "task_list";
  }
  if (/壳层真源\s*[：:]\s*初批审核|壳层\s*[：:]\s*初批审核|真源\s*[：:]\s*03|以\s*03|初批审核(?:页|稿|图)?为准|^B[.。)）]?\s*$|^选壳?\s*B$/i.test(plain)) {
    return "review";
  }
  if (/壳层真源\s*[：:]\s*终审导出|壳层\s*[：:]\s*终审导出|真源\s*[：:]\s*04|以\s*04|终审导出(?:页|稿|图)?为准|^C[.。)）]?\s*$|^选壳?\s*C$/i.test(plain)) {
    return "export";
  }
  // Explicit labeled buttons: 「壳层：任务列表」
  if (/^壳层[：:]\s*任务列表/.test(plain)) return "task_list";
  if (/^壳层[：:]\s*初批审核/.test(plain)) return "review";
  if (/^壳层[：:]\s*终审导出/.test(plain)) return "export";
  return null;
}

export function expandShellSourceContinueReason(choice: ShellSourceChoice, rawBody?: string): string {
  const label = SHELL_SOURCE_LABEL[choice];
  const file = SHELL_SOURCE_FILE[choice];
  const owner = rawBody?.trim() ? `负责人原话：${rawBody.trim()}` : "";
  return [
    `确认：壳层真源以「${label}」为准（文件 ${file}）。`,
    "品牌名与侧栏信息架构一律跟该页；其余有图页只对齐分区/主控件，不得另起品牌或导航。",
    "登录页无侧栏：品牌字若与真源页不同，产品名跟真源页（或登录页若负责人另注）；导航壳仍跟真源页。",
    "缺图 PRD 页按 PRD 补全功能，视觉跟已拍板壳层，清单标待确认。",
    "仍在 UI设计稿严格档同一步：先可点 HTML 验证交互，再 Figma 定稿 + Prototype；不要擅自美化统一。",
    "若 Figma 仍未授权，先停在授权门，不要假装已定稿。",
    owner,
  ].filter(Boolean).join("\n");
}

export function shouldContinueForShellSource(input: {
  body: string;
  waitingBody: string;
}): { continue: boolean; reason: string } {
  if (!waitingForShellSourceChoice(input.waitingBody)) {
    return { continue: false, reason: "" };
  }
  const choice = parseShellSourceChoice(input.body);
  if (!choice) return { continue: false, reason: "" };
  return { continue: true, reason: expandShellSourceContinueReason(choice, input.body) };
}

/** Owner finished browser Allow and wants the same-step Figma restore to resume. */
export function parseFigmaAuthContinue(body: string): boolean {
  const plain = plainChatBody(body);
  if (!plain) return false;
  return /^(?:已授权(?:，|,)?\s*继续|授权完成(?:，|,)?\s*继续?|已授权|授权好了|Figma\s*已授权)[.!。！]*$/i.test(plain);
}

export const FIGMA_AUTH_CONTINUE_REASON =
  "确认：负责人已完成 Figma MCP 浏览器授权。继续严格档——先可点 HTML 验证交互，再导入 Figma 定稿并挂 Prototype（按钮跳转/弹窗）；前端看 Dev Mode + Prototype。仍在 UI设计稿同一步。";

export function shouldContinueForFigmaAuth(input: {
  body: string;
  waitingBody: string;
}): { continue: boolean; reason: string } {
  if (!waitingForFigmaAuth(input.waitingBody) && !parseFigmaAuthContinue(input.body)) {
    return { continue: false, reason: "" };
  }
  if (parseFigmaAuthContinue(input.body)) {
    return { continue: true, reason: FIGMA_AUTH_CONTINUE_REASON };
  }
  return { continue: false, reason: "" };
}

function plainChatBody(body: string): string {
  return String(body || "").replace(/@[^\s@]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Soft yes: 确认 / 好的 / 可以 — ambiguous between pass and "go generate". */
export function parseSoftConfirm(body: string): boolean {
  return /^(?:确认|好的?|行|可以|照做|就这样|同意|ok|OK)[.!。！]*$/i.test(plainChatBody(body));
}

/** Explicit pass into the next flow step. */
export function parseExplicitPass(body: string): boolean {
  const plain = plainChatBody(body);
  if (!plain) return false;
  return /^(?:确认通过|通过|没问题|可以进入下一步|进入下一步)[.!。！]*$/i.test(plain);
}

/** Pass when the waiting draft is ready; soft confirm also passes unless assets/auth/shell are pending. */
export function parsePassRequest(
  body: string,
  options?: {
    assetsPending?: boolean;
    figmaAuthPending?: boolean;
    shellSourcePending?: boolean;
  },
): boolean {
  if (options?.assetsPending || options?.figmaAuthPending || options?.shellSourcePending) {
    return parseExplicitPass(body);
  }
  return parseSoftConfirm(body) || parseExplicitPass(body);
}

export function parseGenerateAssetsRequest(body: string): boolean {
  const plain = plainChatBody(body);
  if (!plain) return false;
  if (/^(?:请)?(?:生成|出|补齐|落盘)(?:一下)?(?:高保真)?(?:图片|图|截图|原图)?(?:吧|了)?[.!。！]*$/i.test(plain)) {
    return true;
  }
  return /^(?:确认生成|确认出图|继续出图|继续生成|重新生成原图|再生成原图)[.!。！]*$/i.test(plain);
}

/** Owner wants the current step to restart (chat cue, not free-form Q&A). */
export function parseRerunRequest(body: string): boolean {
  const plain = plainChatBody(body);
  if (!plain) return false;
  return /^(?:请)?(?:重新跑(?:一下|一遍|一回)?|再跑(?:一下|一遍)?|重跑(?:一下)?|停止并重跑|继续跑|再开跑)(?:吧|了)?[.!。！]*$/i.test(
    plain,
  );
}

/** Default reject reason when UI 严格档 is asked to rerun without a custom reason. */
export const UI_RERUN_REJECT_REASON =
  "按新流程重跑：先可点 HTML → 人工确认交互 → 再 Figma 定稿并挂 Prototype（Prototype 面板可见蓝线）。前端 = Dev Mode + Prototype。不要再走 PNG→Figma 1:1。";

/** Owner confirmed HTML interaction; continue same step into Figma定稿 + Prototype. */
export function parseHtmlInteractionContinue(body: string): boolean {
  const plain = plainChatBody(body);
  if (!plain) return false;
  return /^(?:交互(?:没问题|OK|ok|可以|通过)|确认交互|交互确认|继续做\s*Figma|开始做\s*Figma|HTML\s*没问题|原型没问题)[.!。！]*$/i.test(
    plain,
  );
}

export const HTML_INTERACTION_CONTINUE_REASON =
  "确认：负责人已核对可点 HTML，交互没问题。进入 Phase B——按已确认 HTML 做 Figma 高保真定稿，并在 Prototype 面板挂可见蓝线（按钮跳转/弹窗 Overlay）。前端交付：Dev Mode 看样式 + Prototype 看交互。仍在 UI设计稿同一步。";

/** Pure Q&A with no edit ask — only these may stay chat-only on UI设计稿. */
export function isUiDesignPureQuestion(body: string): boolean {
  const plain = plainChatBody(body);
  if (!plain) return false;
  if (/(?:改|调整|修改|更新|修好|补上|加上|去掉|删掉|跳到|连到|换成|改成|不要|重做|重跑)/i.test(plain)) {
    return false;
  }
  return /(?:怎么|如何|为什么|什么意思|是什么|能不能看|可不可以看|吗|？|\?)/.test(plain);
}

/**
 * Owner wants an incremental HTML / Figma / Prototype tweak while still on UI设计稿.
 * Returns the concrete instruction, or null if not a tweak cue.
 * Prefer false negatives never: on UI step the caller may still force-run via resolveUiDesignTweakInstruction.
 */
export function parseUiDesignTweak(body: string): string | null {
  const plain = plainChatBody(body);
  if (!plain) return null;
  if (parseHtmlInteractionContinue(plain) || parseRerunRequest(plain) || parseFigmaAuthContinue(plain)) {
    return null;
  }
  if (/^(?:确认|确认通过|通过|立项)[.!。！]*$/i.test(plain)) return null;
  if (/^(?:请)?(?:退回|打回)/i.test(plain)) return null;

  const labeled = plain.match(
    /^(?:请)?(?:改(?:一下|下)?|调整|修改|更新|修好?)(?:一下)?\s*(?:交互|原型|HTML|Figma|Prototype|连线|跳转|弹窗)?\s*[：:\s]+([\s\S]{2,800})$/i,
  );
  if (labeled?.[1]?.trim()) return labeled[1].trim();

  const slash = plain.match(/^\/(?:改|tweak|fix)\b\s+([\s\S]{2,800})$/i);
  if (slash?.[1]?.trim()) return slash[1].trim();

  // Bare「改下吧 / 按讨论修改」→ must run a real edit, not markdown-only revise.
  if (/^(?:请)?(?:改下吧|改一下|修改吧|按讨论修改)[.!。！]*$/i.test(plain)) {
    return "按讨论区最近意见，改可点 HTML 与 Figma/Prototype，必须落盘生效；禁止只改交稿文案或只聊天回复。";
  }

  // Imperative tweak / any edit ask mentioning UI surface.
  if (
    /(?:改|调整|修改|更新|修好|补|加|去|删|跳|连|换|弹窗|连线|Prototype|交互|HTML|Figma|原型|按钮|侧栏|登录|列表)/i.test(plain)
    && plain.length <= 800
    && !isUiDesignPureQuestion(plain)
  ) {
    return plain;
  }
  return null;
}

/**
 * On UI设计稿 waiting handoff: resolve an instruction that MUST trigger a workspace run.
 * Returns null only for pure questions / lifecycle controls (handled elsewhere).
 */
export function resolveUiDesignTweakInstruction(body: string): string | null {
  return parseUiDesignTweak(body);
}

export function expandUiDesignTweakReason(instruction: string): string {
  const note = String(instruction || "").trim();
  return [
    "负责人在对话里要求增量调整（仍在 UI设计稿同一步，不是进方案）。",
    `调整要求：${note}`,
    "必须真正改可点 HTML 和/或 Figma 定稿与 Prototype 连线并落盘；禁止只回复聊天、禁止只改交稿 Markdown。",
    "改完可刷新看到；不要重做无关页面，不要宣称进下一步。",
    "若只动交互：HTML 与 Figma Prototype 保持一致，Prototype 面板须仍有可见蓝线。",
    "若只动视觉：同步 HTML 与 Figma 真图层；不要用整页贴图热区。",
    "交一版说明改了什么 + HTML 入口 + Figma 链接（若有）+ 连线变化。",
  ].join("\n");
}

/** Pure Q&A with no code-edit ask — only these may stay chat-only on 开发. */
export function isBuildCodePureQuestion(body: string): boolean {
  const plain = plainChatBody(body);
  if (!plain) return false;
  if (/(?:改|调整|修改|更新|修好|补上|加上|去掉|删掉|换成|改成|实现|落地|动手|开跑|重做)/i.test(plain)) {
    return false;
  }
  return /(?:怎么|如何|为什么|什么意思|是什么|能不能看|可不可以看|吗|？|\?)/.test(plain);
}

/**
 * Owner wants a real code change while waiting on 开发.
 * Bare「改下吧」must start a workspace run — never markdown-only revise or plan-only chat.
 */
export function parseBuildCodeTweak(body: string): string | null {
  const plain = plainChatBody(body);
  if (!plain) return null;
  if (parseRerunRequest(plain)) return null;
  if (/^(?:确认|确认通过|通过|立项)[.!。！]*$/i.test(plain)) return null;
  if (/^(?:请)?(?:退回|打回)/i.test(plain)) return null;

  const labeled = plain.match(
    /^(?:请)?(?:改(?:一下|下)?|调整|修改|更新|修好?)(?:一下)?\s*(?:代码|前端|后端|工程|实现)?\s*[：:\s]+([\s\S]{2,800})$/i,
  );
  if (labeled?.[1]?.trim()) return labeled[1].trim();

  const slash = plain.match(/^\/(?:改|revise|fix)\b\s+([\s\S]{2,800})$/i);
  if (slash?.[1]?.trim()) return slash[1].trim();

  if (/^(?:请)?(?:改下吧|改一下|修改吧|按讨论修改|动手改|去改|落地改)[.!。！]*$/i.test(plain)) {
    return "按讨论区最近意见，在产品工程里真正改代码并落盘；禁止只回复计划、禁止只改交稿 Markdown。";
  }

  // Follow-ups after we asked the owner to pick an option (做1 / 占位 / …).
  if (/^(?:做\s*[12]|选\s*[12]|做占位|占位|导航占位|学生作业占位|做学生端)[.!。！]*$/i.test(plain)) {
    return plain;
  }

  if (
    /(?:改|调整|修改|更新|修好|补|加|去|删|换|实现|落地|入口|导航|侧栏|按钮|页面|接口)/i.test(plain)
    && plain.length <= 800
    && !isBuildCodePureQuestion(plain)
  ) {
    return plain;
  }
  return null;
}

export function resolveBuildCodeTweakInstruction(body: string): string | null {
  return parseBuildCodeTweak(body);
}

const STUDENT_ENTRY_PLACEHOLDER =
  "侧栏「学生作业」占位入口：可见但灰显禁用，点击提示「本期未开放」，不进学生端任何功能、不接学生数据。";

/**
 * Ambiguous owner edit asks must be clarified in-thread before starting a run.
 * Returns a concrete instruction when clear, or a question for the owner.
 */
export function clarifyOwnerBuildEdit(
  instruction: string,
  recentDiscussion = "",
): { clearInstruction: string | null; question: string | null } {
  const raw = String(instruction || "").trim();
  if (!raw) return { clearInstruction: null, question: null };
  const text = raw
    .replace(/^(?:请)?(?:改下吧|改一下|修改吧|动手改|去改|落地改)[.!。！\s：:]*/i, "")
    .replace(/^按讨论区最近意见[，,]\s*/i, "")
    .replace(/在产品工程里真正改代码并落盘[；;].*$/i, "")
    .trim();

  if (/^(?:做\s*1|选\s*1|做占位|占位|导航占位|学生作业占位)[.!。！]*$/i.test(text)) {
    return { clearInstruction: STUDENT_ENTRY_PLACEHOLDER, question: null };
  }
  if (/^(?:做\s*2|选\s*2|做学生端|学生端)[.!。！]*$/i.test(text)) {
    return {
      clearInstruction: null,
      question:
        "真实学生端入口超出本期 PRD（明确无学生/家长端）。若仍要坚持，请写清页面范围与验收标准；否则回「做1」走侧栏占位。",
    };
  }

  if (/学生入口|增加学生|学生端入口|加学生入口/i.test(text) && !/占位|本期未开放|禁用|灰显|导航灰/i.test(text)) {
    return {
      clearInstruction: null,
      question: [
        "「增加学生入口」还不明确，先定口径再改（避免开跑跑成整包前端任务）：",
        "1) 侧栏「学生作业」占位（灰显 +「本期未开放」，不进学生端）——与已确认口径一致",
        "2) 真实学生端入口（本期 PRD 未开放）",
        "请回「做1」或「做2」，或直接写清具体改法后再说「改下吧」。",
      ].join("\n"),
    };
  }

  if (!text || /真正改代码并落盘|禁止只回复计划/.test(text)) {
    if (/学生作业.*占位|占位入口|本期未开放/.test(recentDiscussion)) {
      return { clearInstruction: STUDENT_ENTRY_PLACEHOLDER, question: null };
    }
    return {
      clearInstruction: null,
      question: "可以改。请写清这一轮要改什么（例如「侧栏学生作业占位禁用提示」），确认后再开跑。",
    };
  }

  return { clearInstruction: text, question: null };
}

export function expandBuildCodeTweakReason(instruction: string): string {
  const note = String(instruction || "").trim();
  return [
    "负责人在对话里要求改代码（仍在开发同一步，不是进审查/验收）。",
    `调整要求：${note}`,
    "必须在工作区产品工程里真正改文件并落盘；禁止只聊天回复计划，禁止只改交稿 Markdown。",
    "改完跑通相关检查；必须正式交一版员工汇报（结论 / 改了什么 / 怎么验证 / 请负责人拍板的下一步）；不要宣称跳流程。",
  ].join("\n");
}

const SPLIT_PENDING_STATES = new Set([
  "waiting_approval",
  "submitted",
  "verifying",
  "blocked",
]);

export type BuildStackScope = "frontend" | "backend" | "both" | "unknown";

const FE_CHILD_RE = /前端|界面|UI|frontend|壳层|导航|页面/i;
const BE_CHILD_RE = /后端|API|服务|backend|接口/i;
const FE_ASK_RE = /学生作业|导航|侧栏|前端|页面|壳层|toast|禁用|入口|样式|组件/i;
const BE_ASK_RE = /后端|接口|API|服务|数据库|endpoint|rpc/i;
/** Cross-cutting product asks that need FE page + BE API together. */
const BOTH_ASK_RE =
  /数据分析|analytics|统计看板|报表|全栈|前后端|端到端|整包|联调|班级表现|班级看板/i;

/** Decide whether an owner ask belongs to frontend, backend, or both — before routing. */
export function classifyBuildStackScope(text: string): BuildStackScope {
  const plain = plainChatBody(text);
  if (!plain.trim()) return "unknown";
  const bothHint = BOTH_ASK_RE.test(plain);
  const feHint = FE_ASK_RE.test(plain);
  const beHint = BE_ASK_RE.test(plain);
  if (bothHint) return "both";
  if (feHint && beHint) return "both";
  if (feHint && !beHint) return "frontend";
  if (beHint && !feHint) return "backend";
  return "unknown";
}

export function splitChildStackRole(title: string): "frontend" | "backend" | null {
  if (FE_CHILD_RE.test(title)) return "frontend";
  if (BE_CHILD_RE.test(title)) return "backend";
  return null;
}

export function hasFrontendBackendPair(
  children: readonly { title: string }[],
): boolean {
  let fe = false;
  let be = false;
  for (const child of children) {
    const role = splitChildStackRole(child.title);
    if (role === "frontend") fe = true;
    if (role === "backend") be = true;
    if (fe && be) return true;
  }
  return false;
}

const PRIOR_FE_COLLAB_RE = /本轮范围·前端|负责前端|·前端（页面|前端产品工程|前端子任务/i;
const PRIOR_BE_COLLAB_RE = /本轮范围·后端|负责后端|·后端（API|后端服务\/API|后端子任务/i;
const PRIOR_JOINT_RE = /跨端需求拆开|前后端并行|各自只做本侧|并行开跑|前后端配合/i;

/**
 * True when this item already ran as a FE+BE pair (joint dispatch in discussion,
 * or both sides already waiting/submitted after a prior split delivery).
 */
export function hadFrontendBackendCollaboration(
  recentDiscussion: string,
  children: readonly { title: string; state: string }[] = [],
): boolean {
  const text = String(recentDiscussion || "");
  if (PRIOR_JOINT_RE.test(text)) return true;
  if (PRIOR_FE_COLLAB_RE.test(text) && PRIOR_BE_COLLAB_RE.test(text)) return true;
  const pending = children.filter((child) => SPLIT_PENDING_STATES.has(child.state));
  if (!hasFrontendBackendPair(pending)) return false;
  const delivered = pending.filter(
    (child) => child.state === "waiting_approval" || child.state === "submitted",
  );
  return hasFrontendBackendPair(delivered);
}

/**
 * Stack scope with FE/BE pair memory: if wording is ambiguous but this work
 * already has FE+BE children that collaborated before → treat as both.
 */
export function resolveBuildStackScope(input: {
  text: string;
  recentDiscussion?: string;
  children?: readonly { title: string; state: string }[];
}): BuildStackScope {
  const scope = classifyBuildStackScope(input.text);
  if (scope !== "unknown") return scope;
  const children = input.children || [];
  const pending = children.filter((child) => SPLIT_PENDING_STATES.has(child.state));
  const pool = pending.length ? pending : children;
  if (
    hasFrontendBackendPair(pool)
    && hadFrontendBackendCollaboration(input.recentDiscussion || "", pool)
  ) {
    return "both";
  }
  return "unknown";
}

/**
 * Narrow the shared owner ask so FE/BE agents do not each take the whole stack.
 */
export function scopeBuildDirectiveForRole(
  directive: string,
  role: "frontend" | "backend",
): string {
  const note = String(directive || "").trim();
  if (role === "frontend") {
    return [
      note,
      "【本轮范围·前端】只做前端产品工程：页面/路由/导航/api 客户端调用与展示态。",
      "后端 API/服务由同事并行负责；禁止在 essay_grader、backend、apps/api 等后端目录落实现。",
      "若暂缺接口：按约定契约写前端调用与空/错态，交稿里写清待对接字段即可。",
    ].join("\n");
  }
  return [
    note,
    "【本轮范围·后端】只做后端服务/API：校验、查询、写入与错误返回（如 essay_grader）。",
    "前端页面/壳层/路由由同事并行负责；禁止改 frontend、apps/web 等前端工程来「顺手做完」。",
    "交稿写清接口路径、请求/响应字段，方便前端对接。",
  ].join("\n");
}

/**
 * Prefer:
 * 1) @提到的子任务执行人（路由到具体执行人）
 * 2) 路由前栈判断：跨端 / 已有前后端配合史 → 前后端分开开跑；单端 → 只开对应子任务
 * 3) 文案匹配的前端/后端子任务
 * 4) 全部待验收/待修子任务
 */
export function pickPendingSplitChildrenForTweak<T extends { title: string; state: string; assigneeId?: string | null }>(
  children: readonly T[],
  body: string,
  recentDiscussion = "",
  mentionedAssigneeIds: readonly string[] = [],
): T[] {
  const pending = children.filter((child) => SPLIT_PENDING_STATES.has(child.state));
  if (!pending.length) return [];
  const plain = plainChatBody(body);
  // 「待修复的跑下」must not also re-run already-submitted 待验收 children.
  const blockedOnly = /待修复|失败待修|待修的|没跑完|执行失败|重试失败|修复一下|修复下/.test(plain);
  const pool = blockedOnly
    ? pending.filter((child) => child.state === "blocked")
    : pending;
  if (!pool.length) return [];
  if (mentionedAssigneeIds.length) {
    const mentioned = new Set(mentionedAssigneeIds);
    const hit = pool.filter((child) => child.assigneeId && mentioned.has(child.assigneeId));
    if (hit.length) return hit;
  }
  const fe = pool.filter((child) => FE_CHILD_RE.test(child.title));
  const be = pool.filter((child) => BE_CHILD_RE.test(child.title));
  const scope = resolveBuildStackScope({
    text: plain,
    recentDiscussion,
    children: pool,
  });
  if (scope === "both" && fe.length && be.length) {
    return [...fe, ...be.filter((child) => !fe.includes(child))];
  }
  if (scope === "frontend" && fe.length) return fe;
  if (scope === "backend" && be.length) return be;
  if (/学生作业|导航|侧栏|前端|页面|壳层|toast|禁用|入口/i.test(plain) && fe.length) return fe;
  if (/后端|接口|API|服务/i.test(plain) && be.length) return be;
  // 有前后端拆分且此前配合改过：默认两边分开开发，避免一人包揽全栈
  if (
    fe.length
    && be.length
    && hadFrontendBackendCollaboration(recentDiscussion, pool)
  ) {
    return [...fe, ...be.filter((child) => !fe.includes(child))];
  }
  return pool;
}

export type StageEditDispatch =
  | { kind: "split-children"; reason: "mention" | "topic" | "stack" | "all-pending" }
  | { kind: "step-continue"; reason: "waiting-handoff" }
  | { kind: "step-run"; reason: "direct-assignee" }
  | { kind: "none" };

/** Decide how an edit cue should mobilize the current stage executor(s). */
export function resolveStageEditDispatch(input: {
  buildCodeStep: boolean;
  uiDesignStep: boolean;
  hasWaitingDoc: boolean;
  pendingSplitCount: number;
  mentionedPendingCount: number;
  topicMatchedPendingCount: number;
  /** Owner ask classified as needing FE+BE together. */
  stackScope?: BuildStackScope;
}): StageEditDispatch {
  if (input.uiDesignStep && input.hasWaitingDoc) {
    return { kind: "step-continue", reason: "waiting-handoff" };
  }
  if (!input.buildCodeStep) return { kind: "none" };
  if (input.pendingSplitCount > 0) {
    if (input.mentionedPendingCount > 0) return { kind: "split-children", reason: "mention" };
    if (input.stackScope === "both" && input.topicMatchedPendingCount >= 2) {
      return { kind: "split-children", reason: "stack" };
    }
    if (input.topicMatchedPendingCount > 0 && input.topicMatchedPendingCount < input.pendingSplitCount) {
      return { kind: "split-children", reason: "topic" };
    }
    if (input.stackScope === "frontend" || input.stackScope === "backend") {
      return { kind: "split-children", reason: "topic" };
    }
    return { kind: "split-children", reason: "all-pending" };
  }
  if (input.hasWaitingDoc) return { kind: "step-continue", reason: "waiting-handoff" };
  return { kind: "step-run", reason: "direct-assignee" };
}

export const GENERATE_PENDING_ASSETS_REASON =
  "确认：按当前 UI 设计稿生成尚未落盘的高保真/原图，写入工作区约定路径，并更新设计稿为已落盘；不要只改文案。";

/**
 * When the draft admits images are missing, soft「确认」/「生成图片」
 * means continue the same step (run agent to write files), not pass to the next step.
 * 「改吧」is revise-first (then auto-continue after revise), so it is not handled here.
 */
export function shouldContinueForPendingAssets(input: {
  body: string;
  waitingBody: string;
  reviseRequested?: boolean;
}): { continue: boolean; reason: string } {
  const assetsPending = waitingForPendingAssets(input.waitingBody);
  if (!assetsPending && !parseGenerateAssetsRequest(input.body)) {
    return { continue: false, reason: "" };
  }
  if (parseGenerateAssetsRequest(input.body) || (assetsPending && parseSoftConfirm(input.body))) {
    return { continue: true, reason: GENERATE_PENDING_ASSETS_REASON };
  }
  return { continue: false, reason: "" };
}

export type HandoffActionContext = {
  currentStepName?: string;
  currentStepRole?: string | null;
  nextStepName?: string;
  nextStepRole?: string | null;
  hasSplitPending?: boolean;
};

function isUiDesignStep(options?: HandoffActionContext): boolean {
  return /设计|原型|UI|稿/i.test(String(options?.currentStepName || ""));
}

function selectedStyleFromBody(bodyMd: string): string | null {
  const text = draftBodyForIntentScan(bodyMd).slice(0, 3_500);
  const m =
    text.match(/\*\*风格\*\*\s*[：:]\s*([A-Ea-e])\b/)
    || text.match(/选定[：:]\s*风格\s*([A-Ea-e])\b/)
    || text.match(/风格\s*([A-Ea-e])\s*[「"「]课间暖光/)
    || text.match(/严格档\s*\/\s*风格\s*([A-Ea-e])\b/)
    || text.match(/默认落地风格[：:]\s*([A-Ea-e])/);
  return m ? m[1]!.toUpperCase() : null;
}

/** Summarize where the UI design draft currently stands. */
export function describeUiDesignStatus(bodyMd: string): string {
  const text = draftBodyForIntentScan(bodyMd);
  const conclusion =
    text.match(/##\s*当前阶段与结论\s*\n+([\s\S]*?)(?=\n##\s|$)/i)?.[1]
    ?? text.slice(0, 900);
  const pending = waitingForPendingAssets(bodyMd);
  const figmaAuth = waitingForFigmaAuth(bodyMd);
  const styleWait = waitingForStyleChoice(bodyMd);
  const hasFigma = /https?:\/\/([\w.-]+\.)?figma\.com\//i.test(text);
  const figmaStrict = /严格档|ui-restore-figma|真图层/.test(text);
  const prototypeReady = /交互原型已交付|可点原型|阶段\s*B/.test(conclusion);
  const prototypeMissing = /Prototype\s*未连线|未连\s*Prototype|Figma\s*Prototype\s*未/.test(text);
  const defaultStyle =
    selectedStyleFromBody(bodyMd)
    || conclusion.match(/风格\s*([A-Ea-e])\s*[「"].{0,12}讨论已确认/)?.[1]?.toUpperCase()
    || null;
  const themes = [...text.matchAll(/theme-([a-e])/gi)].map((m) => m[1]!.toUpperCase());
  const uniqueThemes = [...new Set(themes)];
  const parts: string[] = [];
  if (waitingForShellSourceChoice(bodyMd)) parts.push("待裁定壳层真源（点选任务列表/初批审核/终审导出）");
  else if (shellSourceAlreadySettled(bodyMd)) parts.push("壳层真源已裁定");
  if (figmaAuth) parts.push("缺 Figma 授权（点「去授权 Figma」）");
  if (pending) parts.push("高保真图尚未齐");
  else if (uniqueThemes.length) parts.push(`高保真已齐（${uniqueThemes.join("/")}）`);
  else parts.push(/(已落盘|高保真已齐)/.test(conclusion) ? "高保真已齐" : "高保真状态见左侧稿");
  if (styleWait) parts.push("还在等你选落地风格");
  else if (defaultStyle) parts.push(`风格已选 ${defaultStyle}`);
  const hasHtml =
    /design-prototype\/theme-[a-e]\/[\w./-]*\.html|可点\s*HTML|交互\s*HTML|HTML\s*入口/i.test(text)
    || prototypeReady;
  if (hasFigma || figmaStrict) {
    if (hasFigma && hasHtml) {
      parts.push("Figma + 可点 HTML 均已交：Dev Mode 看样式，Prototype 看交互，本地页点主路径");
    } else if (hasFigma && !hasHtml) {
      parts.push(
        prototypeMissing
          ? "Figma 已交但缺可点 HTML，且 Prototype 未连线（须补 HTML）"
          : "Figma 已交但仍缺可点 HTML（严格档双交付）",
      );
    } else if (!hasFigma && hasHtml) {
      parts.push("有可点 HTML，仍缺 Figma 定稿+Prototype（严格档双交付）");
    } else {
      parts.push("严格档须交可点 HTML + Figma 定稿（含 Prototype），不依赖再「选风格」");
    }
  } else if (prototypeReady) {
    parts.push("稿称可点交互原型已交付");
  } else if (!defaultStyle) {
    parts.push("可点交互原型需你「选风格」后本步生成/切换");
  } else {
    parts.push("可点交互见交稿卡片「打开交互原型」");
  }
  return parts.join("；");
}

/** What the next flow step will actually do after「确认」. */
export function describePassConsequence(options?: HandoffActionContext): string {
  const next = options?.nextStepName?.trim() || "下一步";
  const role = String(options?.nextStepRole || "").toLowerCase();
  const name = next;
  if (role === "plan" || /方案|计划/.test(name)) {
    return `进入「${next}」：员工会写技术方案（架构/任务拆分等），不再出静态高保真图`;
  }
  if (role === "build" || /开发|实现/.test(name)) {
    return `进入「${next}」：员工按方案改代码并自测`;
  }
  if (role === "review" || /审查/.test(name)) {
    return `进入「${next}」：员工审查改动并给结论`;
  }
  if (role === "acceptance" || /验收/.test(name)) {
    return `进入「${next}」：由你按清单验收`;
  }
  if (role === "spec" || /需求/.test(name)) {
    return `进入「${next}」：员工重写/补齐需求文档`;
  }
  if (role === "custom" || /设计|原型|UI/.test(name)) {
    return `进入「${next}」：员工在同流程下一步继续交付（不会自动再出本步缺的图）`;
  }
  return `进入「${next}」并开始该步工作`;
}

function uiDesignActionGuide(bodyMd: string, options?: HandoffActionContext): string {
  const current = options?.currentStepName?.trim() || "UI设计稿";
  const next = options?.nextStepName?.trim() || "下一步";
  const status = describeUiDesignStatus(bodyMd);
  const hasFigma = /https?:\/\/([\w.-]+\.)?figma\.com\//i.test(bodyMd || "");
  const deliveryHint = hasFigma
    ? "Figma（Dev Mode + Prototype）与可点 HTML 都在交稿卡片「查看交付物」。"
    : "可点 HTML 在交稿卡片「查看交付物」/「打开交互原型」。";
  const shellPending = waitingForShellSourceChoice(bodyMd);
  const authPending = waitingForFigmaAuth(bodyMd);
  const styleSelected = Boolean(selectedStyleFromBody(bodyMd));
  const hint = shellPending || authPending
    ? [
        "操作请用输入框上方「点选回复」：",
        shellPending ? "先点壳层真源（任务列表 / 初批审核 / 终审导出）；" : "",
        authPending ? "再「去授权 Figma」→ 浏览器 Allow →「已授权，继续」。" : "点完裁定后会继续本步。",
        deliveryHint,
      ].filter(Boolean).join("")
    : waitingForPendingAssets(bodyMd)
      ? `操作请用输入框上方「点选回复」（生成图片 / 确认通过进「${next}」等）；${deliveryHint}`
      : hasFigma
        ? `操作请用输入框上方「点选回复」：打开 Figma 验收；满意则确认进「${next}」，不满意点「退回…」。${deliveryHint}`
        : styleSelected
          ? `操作请用输入框上方「点选回复」（确认进「${next}」/ 退回重做等）；${deliveryHint}`
          : `操作请用输入框上方「点选回复」（选风格 / 确认进「${next}」等）；${deliveryHint}`;
  return [`当前状态：仍在「${current}」`, status, "", hint].join("\n");
}

/** Owner-facing status for handoff cards; clickable actions live in the composer. */
export function handoffNextActionForBody(bodyMd: string, options?: HandoffActionContext): string {
  if (isUiDesignStep(options)) {
    return uiDesignActionGuide(bodyMd, options);
  }
  const current = options?.currentStepName?.trim() || "本步";
  const next = options?.nextStepName?.trim() || "下一步";
  const passWhat = describePassConsequence(options);
  if (waitingForPendingAssets(bodyMd)) {
    return [
      `当前状态：还缺高保真图，仍停在「${current}」`,
      "",
      `操作请用输入框上方「点选回复」（生成图片不进「${next}」；确认通过则${passWhat}）。`,
    ].join("\n");
  }
  if (waitingForStyleChoice(bodyMd)) {
    return [
      `当前状态：还在「${current}」等你选风格`,
      "",
      `操作请用输入框上方「点选回复」（选A–E 仍在本步；确认则${passWhat}）。`,
    ].join("\n");
  }
  if (options?.currentStepRole === "build") {
    return buildAcceptanceGuide({
      currentStepName: current,
      nextStepName: next,
      hasSplitPending: Boolean(options?.hasSplitPending),
    });
  }
  return [
    `当前状态：产出已齐，仍在「${current}」等你拍板`,
    "",
    `操作请用输入框上方「点选回复」（确认则${passWhat}）。`,
  ].join("\n");
}

/** Structured employee-style report so every handoff reads like a real standup. */
export type EmployeeReport = {
  headline: string;
  summary?: string;
  verify?: string;
  next?: string;
  actions?: string[];
  marker?: string;
};

export function formatEmployeeReport(report: EmployeeReport): string {
  const lines = [String(report.headline || "").trim()].filter(Boolean);
  const summary = String(report.summary || "").trim();
  const verify = String(report.verify || "").trim();
  const next = String(report.next || "").trim();
  const actions = (report.actions || []).map((entry) => String(entry || "").trim()).filter(Boolean);
  if (summary) lines.push(`结论：${summary}`);
  if (verify) lines.push(`怎么验证：${verify}`);
  if (next) lines.push(`下一步：${next}`);
  if (actions.length) {
    lines.push("");
    lines.push(`你可以：${actions.join("；")}`);
  }
  const marker = String(report.marker || "").trim();
  if (marker) lines.push(`<!-- ${marker} -->`);
  return lines.join("\n");
}

const FAILURE_HINTS: Array<{ test: RegExp; plain: string; cause?: "retry" | "config" }> = [
  { test: /daemon restarted|restarted during/i, plain: "服务中途重启了，这一轮被打断", cause: "retry" },
  { test: /取消|cancel/i, plain: "这一轮被取消了", cause: "retry" },
  { test: /timed? ?out|timeout|超时/i, plain: "等得太久，模型一直没有回应", cause: "retry" },
  { test: /rate.?limit|429|too many requests|限流/i, plain: "模型服务暂时限流了", cause: "retry" },
  { test: /quota|insufficient|balance|余额|额度/i, plain: "模型账号额度不够了", cause: "config" },
  { test: /401|403|unauthori[sz]ed|forbidden|api.?key|invalid.*key|鉴权/i, plain: "模型服务没认我的账号（密钥可能失效或没权限）", cause: "config" },
  { test: /ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|network|socket hang up|网络/i, plain: "连不上模型服务，可能是网络问题", cause: "retry" },
  { test: /未带回更细原因/, plain: "没有拿到更详细的原因", cause: "retry" },
];

/** Turn a raw run error into plain language, keeping the original text as detail. */
export function humanizeRunFailure(reason: string): { plain: string; detail: string; cause: "retry" | "config" } {
  const detail = String(reason || "").replace(/\s+/g, " ").trim();
  if (!detail) return { plain: "这一轮没有顺利结束，也没留下更多线索", detail: "", cause: "retry" };
  const hit = FAILURE_HINTS.find((hint) => hint.test.test(detail));
  if (hit) return { plain: hit.plain, detail, cause: hit.cause ?? "retry" };
  return { plain: "执行中出了点问题", detail, cause: "retry" };
}

/**
 * First-person failure note: say what happened in plain words, what I suggest, and what the
 * owner can do. The raw error stays at the end for anyone who wants to dig in.
 */
export function formatFailureReport(report: {
  headline: string;
  reason?: string;
  extra?: string;
  actions?: string[];
  marker?: string;
}): string {
  const { plain, detail, cause } = humanizeRunFailure(report.reason || "");
  const lines = [String(report.headline || "").trim()].filter(Boolean);
  lines.push(`刚才${plain}。`);
  const extra = String(report.extra || "").trim();
  if (extra) lines.push(extra);
  lines.push(
    cause === "config"
      ? "这个我自己修不了，需要你先看一下模型配置；处理好我马上接着做。"
      : "我可以直接重跑；你也可以先看看上一版再决定。",
  );
  const actions = (report.actions || []).map((entry) => String(entry || "").trim()).filter(Boolean);
  if (actions.length) {
    lines.push("");
    lines.push(`你可以：${actions.join("；")}`);
  }
  if (detail) lines.push(`（原始信息：${detail.slice(0, 160)}）`);
  const marker = String(report.marker || "").trim();
  if (marker) lines.push(`<!-- ${marker} -->`);
  return lines.join("\n");
}

export type SplitChildSnapshot = {
  title?: string | null;
  state?: string | null;
  assigneeName?: string | null;
};

/** One-line dashboard for FE/BE (and other) split children. */
export function formatSplitProgressSummary(children: readonly SplitChildSnapshot[]): string {
  if (!children.length) return "";
  const label = (child: SplitChildSnapshot): string => {
    const who = String(child.assigneeName || "").trim();
    const title = String(child.title || "").replace(/\s+/g, " ").trim();
    const role = /前端|frontend|界面|UI|壳层/i.test(title)
      ? "前端"
      : /后端|backend|API|服务|接口/i.test(title)
        ? "后端"
        : (who || "子任务");
    const state = String(child.state || "");
    const status =
      state === "waiting_approval" || state === "submitted" || state === "verifying"
        ? "已交待验收"
        : state === "in_progress"
          ? "执行中"
          : state === "ready"
            ? "排队中"
            : state === "blocked"
              ? "失败待修"
              : state === "completed" || state === "accepted"
                ? "已完成"
                : state || "待开始";
    return `${who ? `${who}·` : ""}${role}：${status}`;
  };
  return `进度：${children.map(label).join(" / ")}`;
}

export type ClarifyQuickReply = { label: string; body: string };

/** Encode clickable clarify choices into a comment HTML marker for the composer. */
export function encodeClarifyOptions(options: readonly ClarifyQuickReply[]): string {
  const clean = options
    .map((opt) => ({
      label: String(opt.label || "").trim().slice(0, 24),
      body: String(opt.body || "").trim().slice(0, 80),
    }))
    .filter((opt) => opt.label && opt.body)
    .slice(0, 6);
  if (!clean.length) return "";
  return `<!-- clarify-options:${JSON.stringify(clean)} -->`;
}

export function parseClarifyOptionsFromBody(body: string): ClarifyQuickReply[] {
  const hit = String(body || "").match(/<!--\s*clarify-options:(\[[\s\S]*?\])\s*-->/);
  if (!hit?.[1]) return [];
  try {
    const raw = JSON.parse(hit[1]) as Array<{ label?: string; body?: string }>;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((opt) => ({
        label: String(opt?.label || "").trim(),
        body: String(opt?.body || "").trim(),
      }))
      .filter((opt) => opt.label && opt.body)
      .slice(0, 6);
  } catch {
    return [];
  }
}

/** Default quick replies for common clarify questions. */
export function clarifyQuickRepliesForQuestion(question: string): ClarifyQuickReply[] {
  const text = String(question || "");
  if (/做1|做2|占位|学生入口/i.test(text)) {
    return [
      { label: "做1 · 占位", body: "做1" },
      { label: "做2 · 学生端", body: "做2" },
    ];
  }
  if (/写清|确认后再开跑|要改什么/i.test(text)) {
    return [
      { label: "改下吧", body: "改下吧" },
    ];
  }
  return [];
}

/** Scenario-tied acceptance guidance for product build handoffs. */
export function buildAcceptanceGuide(input?: {
  currentStepName?: string;
  nextStepName?: string;
  hasSplitPending?: boolean;
}): string {
  const current = input?.currentStepName?.trim() || "开发";
  const next = input?.nextStepName?.trim() || "审查";
  if (input?.hasSplitPending) {
    return [
      `当前状态：子任务已交稿，仍在「${current}」等你验收`,
      "",
      "怎么验收：先点「启动后端」再「启动前端」→ 打开预览走主路径（登录 / 关键页）→ 核对交付说明里的改动点。",
      `通过后：点「验收子任务并汇总」或回「确认」；有问题回「改下吧」或 @执行人。汇总通过后进「${next}」。`,
    ].join("\n");
  }
  return [
    `当前状态：产出已齐，仍在「${current}」等你拍板`,
    "",
    "怎么验收：按交付说明启动前后端 → 打开预览点一遍主路径 → 对照「改了什么」核对。",
    `操作请用输入框上方「点选回复」（确认则进入「${next}」；不满意回「改下吧」或「退回：原因」）。`,
  ].join("\n");
}