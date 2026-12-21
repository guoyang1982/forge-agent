import { describe, expect, it } from "vitest";
import {
  clarifyOwnerBuildEdit,
  clarifyQuickRepliesForQuestion,
  classifyBuildStackScope,
  encodeClarifyOptions,
  expandBuildCodeTweakReason,
  expandUiDesignTweakReason,
  formatEmployeeReport,
  formatFailureReport,
  humanizeRunFailure,
  formatSplitProgressSummary,
  handoffNextActionForBody,
  isBuildCodePureQuestion,
  parseBuildCodeTweak,
  parseClarifyOptionsFromBody,
  hadFrontendBackendCollaboration,
  hasFrontendBackendPair,
  pickPendingSplitChildrenForTweak,
  resolveBuildStackScope,
  resolveStageEditDispatch,
  scopeBuildDirectiveForRole,
  splitChildStackRole,
  parseFigmaAuthContinue,
  parseHtmlInteractionContinue,
  parsePassRequest,
  parseRerunRequest,
  parseUiDesignTweak,
  parseShellSourceChoice,
  shouldContinueForFigmaAuth,
  shouldContinueForPendingAssets,
  shouldContinueForShellSource,
  waitingForFigmaAuth,
  waitingForPendingAssets,
  waitingForShellSourceChoice,
} from "./company-chat-intent.js";

describe("company chat intent — rerun", () => {
  it("maps 重新跑一下 / 重跑 to rerun cue", () => {
    expect(parseRerunRequest("重新跑一下")).toBe(true);
    expect(parseRerunRequest("重跑")).toBe(true);
    expect(parseRerunRequest("停止并重跑")).toBe(true);
    expect(parseRerunRequest("请再跑一遍")).toBe(true);
    expect(parseRerunRequest("这个交互对吗")).toBe(false);
    expect(parseRerunRequest("退回：不对")).toBe(false);
  });
});

describe("company chat intent — UI tweak", () => {
  it("parses labeled and imperative HTML/Figma tweak cues", () => {
    expect(parseUiDesignTweak("改交互：登录后跳到任务列表")).toBe("登录后跳到任务列表");
    expect(parseUiDesignTweak("改 Figma：补上导出弹窗连线")).toBe("补上导出弹窗连线");
    expect(parseUiDesignTweak("登录按钮改成跳到任务列表")).toContain("登录按钮");
    expect(parseUiDesignTweak("改下吧")).toMatch(/必须落盘|禁止只改交稿/);
    expect(parseUiDesignTweak("交互没问题")).toBe(null);
    expect(parseUiDesignTweak("确认")).toBe(null);
    expect(parseHtmlInteractionContinue("交互没问题")).toBe(true);
    expect(expandUiDesignTweakReason("补蓝线")).toMatch(/必须真正改|禁止只回复聊天|补蓝线/);
  });
});

describe("company chat intent — build code tweak", () => {
  it("maps 改下吧 / labeled cues to a real workspace edit instruction", () => {
    expect(parseBuildCodeTweak("改下吧")).toMatch(/真正改代码|禁止只回复计划/);
    expect(parseBuildCodeTweak("动手改")).toMatch(/真正改代码|禁止只回复计划/);
    expect(parseBuildCodeTweak("改：学生作业占位禁用提示")).toBe("学生作业占位禁用提示");
    expect(parseBuildCodeTweak("学生作业入口要点击提示本期未开放")).toContain("学生作业");
    expect(parseBuildCodeTweak("做1")).toBe("做1");
    expect(parseBuildCodeTweak("确认")).toBe(null);
    expect(parseBuildCodeTweak("这个入口是什么意思？")).toBe(null);
    expect(isBuildCodePureQuestion("这个入口是什么意思？")).toBe(true);
    expect(expandBuildCodeTweakReason("补导航禁用态")).toMatch(/必须在工作区|禁止只聊天|补导航禁用态/);
    expect(clarifyOwnerBuildEdit("增加学生入口").question).toMatch(/做1|占位/);
    expect(clarifyOwnerBuildEdit("做1").clearInstruction).toMatch(/学生作业.*占位|本期未开放/);
    expect(clarifyOwnerBuildEdit("侧栏学生作业灰显禁用提示本期未开放").clearInstruction).toMatch(/学生作业/);
  });

  it("picks frontend split child for 学生作业 / nav tweaks", () => {
    const children = [
      { title: "…负责前端：实现作文输入", state: "waiting_approval", assigneeId: "fe" },
      { title: "…负责后端：实现批改服务", state: "waiting_approval", assigneeId: "be" },
    ];
    expect(pickPendingSplitChildrenForTweak(children, "改下吧")).toHaveLength(2);
    const mixed = [
      { title: "…负责前端：实现作文输入", state: "blocked", assigneeId: "fe" },
      { title: "…负责后端：实现批改服务", state: "waiting_approval", assigneeId: "be" },
      { title: "…架构联调", state: "blocked", assigneeId: "lead" },
    ];
    expect(pickPendingSplitChildrenForTweak(mixed, "待修复的跑下")).toEqual([mixed[0], mixed[2]]);
    expect(pickPendingSplitChildrenForTweak(mixed, "失败待修重跑")).toEqual([mixed[0], mixed[2]]);
    expect(pickPendingSplitChildrenForTweak(mixed, "改下吧")).toHaveLength(3);
    expect(pickPendingSplitChildrenForTweak(children, "学生作业占位")).toEqual([children[0]]);
    expect(pickPendingSplitChildrenForTweak(children, "改后端接口")).toEqual([children[1]]);
    expect(pickPendingSplitChildrenForTweak(children, "@江澄 改下吧", "", ["fe"])).toEqual([children[0]]);
    expect(resolveStageEditDispatch({
      buildCodeStep: true,
      uiDesignStep: false,
      hasWaitingDoc: false,
      pendingSplitCount: 2,
      mentionedPendingCount: 1,
      topicMatchedPendingCount: 0,
    })).toEqual({ kind: "split-children", reason: "mention" });
    expect(resolveStageEditDispatch({
      buildCodeStep: true,
      uiDesignStep: false,
      hasWaitingDoc: true,
      pendingSplitCount: 0,
      mentionedPendingCount: 0,
      topicMatchedPendingCount: 0,
    })).toEqual({ kind: "step-continue", reason: "waiting-handoff" });
    expect(resolveStageEditDispatch({
      buildCodeStep: true,
      uiDesignStep: false,
      hasWaitingDoc: false,
      pendingSplitCount: 0,
      mentionedPendingCount: 0,
      topicMatchedPendingCount: 0,
    })).toEqual({ kind: "step-run", reason: "direct-assignee" });
  });

  it("routes cross-stack asks to both FE and BE with role-scoped directives", () => {
    const children = [
      { title: "…负责前端：实现作文输入", state: "waiting_approval", assigneeId: "fe" },
      { title: "…负责后端：实现批改服务", state: "waiting_approval", assigneeId: "be" },
    ];
    expect(classifyBuildStackScope("数据分析也做下吧")).toBe("both");
    expect(classifyBuildStackScope("侧栏学生作业占位")).toBe("frontend");
    expect(classifyBuildStackScope("补后端接口")).toBe("backend");
    expect(pickPendingSplitChildrenForTweak(children, "数据分析也做下吧")).toEqual(children);
    expect(pickPendingSplitChildrenForTweak(children, "班级表现也实现下")).toEqual(children);
    expect(resolveStageEditDispatch({
      buildCodeStep: true,
      uiDesignStep: false,
      hasWaitingDoc: false,
      pendingSplitCount: 2,
      mentionedPendingCount: 0,
      topicMatchedPendingCount: 2,
      stackScope: "both",
    })).toEqual({ kind: "split-children", reason: "stack" });
    expect(splitChildStackRole(children[0]!.title)).toBe("frontend");
    expect(splitChildStackRole(children[1]!.title)).toBe("backend");
    expect(scopeBuildDirectiveForRole("数据分析", "frontend")).toMatch(/本轮范围·前端|禁止.*essay_grader/);
    expect(scopeBuildDirectiveForRole("数据分析", "backend")).toMatch(/本轮范围·后端|禁止改 frontend/);
  });

  it("splits FE+BE again when they already collaborated on prior edits", () => {
    const children = [
      { title: "…负责前端：实现作文输入", state: "waiting_approval", assigneeId: "fe" },
      { title: "…负责后端：实现批改服务", state: "waiting_approval", assigneeId: "be" },
    ];
    expect(hasFrontendBackendPair(children)).toBe(true);
    expect(hadFrontendBackendCollaboration("", children)).toBe(true);
    expect(resolveBuildStackScope({
      text: "改下吧",
      recentDiscussion: "",
      children,
    })).toBe("both");
    expect(pickPendingSplitChildrenForTweak(children, "改下吧")).toEqual(children);
    expect(pickPendingSplitChildrenForTweak(
      children,
      "再改一版",
      "已按跨端需求拆开前后端并行开跑；本轮范围·前端 / 本轮范围·后端",
    )).toEqual(children);
    // 单端主题仍只开对应侧
    expect(pickPendingSplitChildrenForTweak(children, "侧栏学生作业占位")).toEqual([children[0]]);
  });
});

const pendingBody = `
## 当前阶段与结论
**当前阶段：交互原型（风格 A）已交付；D/E 对照高保真已确认要补齐，图片文件尚未落盘，待确认。**
本回合仅改写设计稿文案，工作区内仍无 \`theme-d\` / \`theme-e\` 图片文件，未生成不得视为已交付。
`;

const pendingShortBody = `
## 当前阶段与结论
风格 D/E 高保真待真实生成，不得视为已交付。
`;

const deliveredWithNarration = [
  "先核对工作区，再按约定补齐尚未落盘的 D、E 两套高保真原图。D/E 的 PNG 已落盘。正在同步 tokens。## 当前阶段与结论",
  "",
  "- **本轮落盘**：已真实生成并写入 D、E 两套高保真原图（各 4 张 PNG）。",
  "- **结论**：五套关键页高保真已落盘。待负责人确认后进入开发对接。",
  "",
  "## 高保真图",
  "### Theme D · 粉笔黑板（本轮新生成 · 已落盘）",
].join("\n");

describe("company chat intent — pending assets", () => {
  it("detects images-not-on-disk drafts", () => {
    expect(waitingForPendingAssets(pendingBody)).toBe(true);
    expect(waitingForPendingAssets(pendingShortBody)).toBe(true);
    expect(waitingForPendingAssets("## 当前阶段与结论\n交互原型待确认。")).toBe(false);
  });

  it("ignores run narration before the markdown draft when images are delivered", () => {
    expect(waitingForPendingAssets(deliveredWithNarration)).toBe(false);
    const ready = handoffNextActionForBody(deliveredWithNarration, {
      currentStepName: "UI设计稿",
      nextStepName: "方案",
      nextStepRole: "plan",
    });
    expect(ready).toMatch(/当前状态/);
    expect(ready).toMatch(/选风格|点选回复/);
    expect(ready).toMatch(/确认/);
    expect(ready).toMatch(/方案/);
    expect(ready).toMatch(/查看交付物/);
  });

  it("maps soft 确认 / 生成图片 to same-step continue when assets are pending", () => {
    expect(shouldContinueForPendingAssets({ body: "确认", waitingBody: pendingBody }))
      .toMatchObject({ continue: true });
    expect(shouldContinueForPendingAssets({ body: "生成图片", waitingBody: pendingBody }))
      .toMatchObject({ continue: true });
    // 改吧 revises first; auto-continue happens after revise, not here.
    expect(shouldContinueForPendingAssets({ body: "改下吧", waitingBody: pendingBody, reviseRequested: true }))
      .toMatchObject({ continue: false });
  });

  it("requires explicit pass wording when assets are pending", () => {
    expect(parsePassRequest("确认", { assetsPending: true })).toBe(false);
    expect(parsePassRequest("确认通过", { assetsPending: true })).toBe(true);
    expect(parsePassRequest("确认")).toBe(true);
  });

  it("tells the owner to generate images in the handoff", () => {
    expect(handoffNextActionForBody(pendingBody, {
      currentStepName: "UI设计稿",
      nextStepName: "方案",
    })).toMatch(/生成图片|确认通过/);
  });
});

const figmaAuthBody = `
## 当前阶段与结论

**缺 Figma 授权，严格档无法开工。**
请在公司端点「去授权 Figma」，浏览器里点 Allow；完成后回「已授权，继续」。
`;

describe("company chat intent — figma auth", () => {
  it("detects missing Figma authorization drafts", () => {
    expect(waitingForFigmaAuth(figmaAuthBody)).toBe(true);
    expect(waitingForFigmaAuth("## 当前阶段与结论\nFigma 链接 https://www.figma.com/design/x\n")).toBe(false);
  });

  it("maps 已授权 to same-step continue", () => {
    expect(parseFigmaAuthContinue("已授权，继续")).toBe(true);
    expect(shouldContinueForFigmaAuth({ body: "已授权", waitingBody: figmaAuthBody }))
      .toMatchObject({ continue: true });
    expect(parsePassRequest("确认", { figmaAuthPending: true })).toBe(false);
  });

  it("tells the owner to authorize Figma in the handoff", () => {
    expect(handoffNextActionForBody(figmaAuthBody, {
      currentStepName: "UI设计稿",
      nextStepName: "方案",
    })).toMatch(/去授权 Figma|已授权/);
  });
});

const shellBody = `
## 当前阶段与结论
同风格 PNG 品牌名 / 导航壳互斥。请负责人裁定壳层真源以哪页为准：
A) 02-任务列表-默认.png
B) 03-初批审核-默认.png
C) 04-终审导出-已终审.png
不得擅自统一。
`;

const settledFigmaBody = `
## 当前阶段与结论

**阶段**：UI设计稿（严格档 / 风格 E「课间暖光」）  
**结论**：已写入可打开真图层帧。本轮不宣称 1:1。  
**Figma 链接**：https://www.figma.com/design/tVNFdFTV4bhoC0CLO9yfWJ  
**壳层真源**：任务列表｜**风格**：E  
**可点 HTML 入口**：\`design-prototype/theme-e/index.html\`  
**阻塞**：Figma Prototype 未连线（交互以本地 HTML 为准）。

## 高保真图
目录：\`styles/theme-e/\`
`;

describe("company chat intent — shell source", () => {
  it("detects shell-source arbitration drafts", () => {
    expect(waitingForShellSourceChoice(shellBody)).toBe(true);
    expect(waitingForShellSourceChoice("## 当前阶段与结论\n交互原型待确认。")).toBe(false);
  });

  it("does not treat settled shell-source as still waiting", () => {
    expect(waitingForShellSourceChoice(settledFigmaBody)).toBe(false);
  });

  it("maps 壳层点选 to same-step continue", () => {
    expect(parseShellSourceChoice("壳层：任务列表")).toBe("task_list");
    expect(parseShellSourceChoice("壳层：初批审核")).toBe("review");
    expect(shouldContinueForShellSource({ body: "壳层：终审导出", waitingBody: shellBody }))
      .toMatchObject({ continue: true });
    expect(parsePassRequest("确认", { shellSourcePending: true })).toBe(false);
  });

  it("guides Figma review instead of 选风格 when shell/style already settled", () => {
    const guide = handoffNextActionForBody(settledFigmaBody, {
      currentStepName: "UI设计稿",
      nextStepName: "方案",
      nextStepRole: "plan",
    });
    expect(guide).not.toMatch(/待裁定壳层真源/);
    expect(guide).not.toMatch(/可点交互原型需你「选风格」/);
    expect(guide).toMatch(/壳层真源已裁定|风格已选 E/);
    expect(guide).toMatch(/Figma \+ 可点 HTML|查看交付物|退回/);
  });
});

describe("company chat intent — employee report helpers", () => {
  it("formats a standup-style report", () => {
    const text = formatEmployeeReport({
      headline: "江澄已交稿",
      summary: "侧栏加了学生作业占位",
      verify: "启动前后端后打开预览",
      next: "请验收",
      actions: ["确认", "改下吧"],
      marker: "t1",
    });
    expect(text).toMatch(/结论：侧栏/);
    expect(text).toMatch(/怎么验证：启动/);
    expect(text).toMatch(/下一步：请验收/);
    expect(text).toMatch(/你可以：确认；改下吧/);
    expect(text).toMatch(/<!-- t1 -->/);
  });

  it("summarizes split children and encode/parse clarify chips", () => {
    expect(formatSplitProgressSummary([
      { title: "负责前端：壳层", state: "waiting_approval", assigneeName: "江澄" },
      { title: "负责后端：登录", state: "blocked", assigneeName: "苏衡" },
    ])).toMatch(/江澄·前端：已交待验收 \/ 苏衡·后端：失败待修/);
    const encoded = encodeClarifyOptions(clarifyQuickRepliesForQuestion("请回「做1」或「做2」"));
    expect(encoded).toMatch(/clarify-options:/);
    expect(parseClarifyOptionsFromBody(`先定口径\n${encoded}`)).toEqual([
      { label: "做1 · 占位", body: "做1" },
      { label: "做2 · 学生端", body: "做2" },
    ]);
  });

  it("gives build acceptance guide with verify steps", () => {
    expect(handoffNextActionForBody("## 当前阶段与结论\n已交付", {
      currentStepName: "开发",
      currentStepRole: "build",
      nextStepName: "审查",
      hasSplitPending: true,
    })).toMatch(/启动后端|打开预览|验收子任务/);
  });
});

describe("company chat intent — warm failure reports", () => {
  it("explains common failures in plain language and keeps the raw error as detail", () => {
    expect(humanizeRunFailure("daemon restarted during agent step").plain).toContain("重启");
    expect(humanizeRunFailure("Request timed out after 60s").plain).toContain("没有回应");
    expect(humanizeRunFailure("HTTP 429 rate limit").plain).toContain("限流");
    expect(humanizeRunFailure("401 Unauthorized").cause).toBe("config");
    expect(humanizeRunFailure("something odd").plain).toBe("执行中出了点问题");
    expect(humanizeRunFailure("").plain).toContain("没留下更多线索");
  });

  it("writes in first person with suggested actions and the marker", () => {
    const text = formatFailureReport({
      headline: "「处理结果」这一轮我没能做完（处理）",
      reason: "daemon restarted during agent step",
      actions: ["回「改下吧」让我重跑"],
      marker: "run-failed:run_1",
    });
    expect(text).toContain("这一轮我没能做完");
    expect(text).toContain("刚才服务中途重启了");
    expect(text).toContain("我可以直接重跑");
    expect(text).toContain("你可以：回「改下吧」让我重跑");
    expect(text).toContain("（原始信息：daemon restarted during agent step）");
    expect(text).toContain("<!-- run-failed:run_1 -->");
    expect(text).not.toContain("结论：");
  });

  it("asks the owner to check config instead of promising a retry", () => {
    const text = formatFailureReport({ headline: "h", reason: "invalid api key" });
    expect(text).toContain("需要你先看一下模型配置");
    expect(text).not.toContain("我可以直接重跑");
  });
});
