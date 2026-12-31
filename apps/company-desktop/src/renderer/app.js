// Forge Company: one lifecycle from idea to done. Board (columns = flow steps),
// item drawer (handoff, outputs, materials, discussion), overview, organization
// and flow settings. Every value written into markup goes through esc(); step
// outputs are Markdown rendered by the sanitizing Workbench preview.

const METHODS = {
  company: "company.get",
  listCompanies: "company.list",
  createCompany: "company.create",
  board: "company.board.get",
  detail: "company.workItems.lifecycle",
  act: "company.workItems.act",
  updateItem: "company.workItems.update",
  removeItem: "company.workItems.remove",
  register: "company.workItems.register",
  assignWork: "company.workItems.assign",
  loopWork: "company.workItems.loop",
  materialAdd: "company.materials.add",
  materialRemove: "company.materials.remove",
  organization: "company.organization.tree",
  dashboard: "company.dashboard.get",
  accessGet: "company.employees.accessGet",
  accessSet: "company.employees.accessSet",
  onboardOptions: "company.employees.onboardOptions",
  onboard: "company.employees.onboard",
  bind: "company.employees.bind",
  openSeat: "company.organization.openSeat",
  createDepartment: "company.organization.createDepartment",
  offboard: "company.employees.offboard",
  setAutonomy: "company.employees.setAutonomy",
  setPersona: "company.employees.setPersona",
  moveDepartment: "company.employees.moveDepartment",
  goals: "company.goals.list",
  createGoal: "company.goals.create",
  createProject: "company.projects.create",
  bindProjectWorkspaces: "company.projects.bindWorkspaces",
  flows: "company.flows.list",
  createFlow: "company.flows.create",
  updateFlow: "company.flows.update",
  setProjectFlow: "company.projects.setFlow",
  comments: "company.comments.list",
  addComment: "company.comments.add",
  publishListAccounts: "company.publish.listAccounts",
  publishConfirmDraft: "company.publish.confirmDraft",
  publishBeginXiaohongshuLogin: "company.publish.beginXiaohongshuLogin",
  publishConfirmXiaohongshuLogin: "company.publish.confirmXiaohongshuLogin",
  publishBeginToutiaoLogin: "company.publish.beginToutiaoLogin",
  publishConfirmToutiaoLogin: "company.publish.confirmToutiaoLogin",
  publishDisconnectAccount: "company.publish.disconnectAccount",
  gatheringsList: "company.gatherings.list",
  gatheringsGet: "company.gatherings.get",
  gatheringsCreate: "company.gatherings.create",
  gatheringsSay: "company.gatherings.say",
  gatheringsTick: "company.gatherings.tick",
  gatheringsStop: "company.gatherings.stop",
  gatheringsCreateWork: "company.gatherings.createWork",
  gatheringsPause: "company.gatherings.pause",
  gatheringsResume: "company.gatherings.resume",
  gatheringsAddRounds: "company.gatherings.addRounds",
};

const MEETING_TEMPLATES = [
  { name: "需求评审", agenda: "明确用户、范围、边界条件和验收标准" },
  { name: "头脑风暴", agenda: "先提出不同思路，再比较可行性并选出待验证的方案", informal: true },
  { name: "工作例会", agenda: "依次汇报进展、阻塞和下一步，明确协作事项" },
  { name: "技术评审", agenda: "比较实现方案，检查兼容性、风险、测试和回滚计划" },
  { name: "决策会议", agenda: "列出候选方案和取舍，区分已确认决策和未决问题" },
  { name: "自由讨论", agenda: "分享观察和疑问，自由接话，不强求结论", informal: true },
];

const GATHER_PLACES = {
  meeting_room: { label: "正式会议", hint: "评审需求、形成结论", rounds: 30 },
  tea_room: { label: "自由讨论", hint: "轻松闲聊", rounds: 20 },
};
/** Short remarks (cut-ins, "no add") keep the round of the turn before them. */
function gatherBriefFlags(turns) {
  let prevRound = null;
  return turns.map((t) => {
    if (t.speakerKind === "system") return false;
    const brief = t.speakerKind === "employee" && prevRound !== null && t.round === prevRound;
    prevRound = t.round ?? prevRound;
    return brief;
  });
}
const GATHER_MAX_ROUNDS = 200;
const GATHER_EXTRA_ROUNDS = 10;
const GATHER_STATUS = { live: "进行中", paused: "已暂停", done: "已结束" };

const PUBLISH_CHANNELS = [
  { connectorId: "xiaohongshu-browser", label: "小红书创作者" },
  { connectorId: "toutiao-browser", label: "今日头条头条号" },
];
/** Discussion quick replies may send operators「去连接账号」to the staffing publish panel. */

const ACTOR = "ceo";
const STATUS_LABEL = { wait_you: "等你处理", running: "执行中", queued: "排队中", paused: "已暂停", returned: "被打回", done: "已完成", dropped: "不做",
  submitted: "提交成功", reviewing: "平台审核中", published: "已发布", rejected: "审核未通过" };
const OUTPUT_STATUS = { waiting: "待你确认", accepted: "已确认", returned: "已退回", delivered: "已交付" };
const ROLE_LABEL = { research: "调研", decision: "立项决定", spec: "写需求", plan: "出方案", build: "开发", review: "审查", acceptance: "验收", custom: "自定义" };
const ROLE_DESC = {
  research: "启动调研工作流，按四个角度并行，交来调研报告",
  decision: "你读报告后决定做、继续调研或不做",
  spec: "员工起草需求文档，可多版",
  plan: "员工起草技术方案，可多版",
  build: "员工执行开发，可拆成并行子任务",
  review: "审查员执行一次审查，可打回",
  acceptance: "你对照需求的验收标准逐条检查",
  custom: "员工按本步骤要求执行一次",
};
const HUMAN_ROLES = new Set(["decision", "acceptance"]);
const PHASES = ["探索", "设计", "交付", "运营", "完成"];
const PHASE_COLOR = { 探索: "#7c3aed", 设计: "#0284c7", 交付: "#0f766e", 运营: "#b54708", 完成: "#12b76a" };
const MATERIAL_LABEL = { file: "文件", link: "链接", note: "备注" };
const ACCESS_LABEL = { anyone: "谁都可以", department: "只限本部门", managers: "只限上级" };
const CREW_GENDER = {
  程晚: "f", 林川: "m", 苏衡: "m", 江澄: "m", 沈清: "f", 乔麦: "f", 闻启: "m",
  顾言: "m", 温砚: "f", 韩舟: "m", 叶宁: "f", 沈律: "m", 映像: "f",
};
const PORTRAITS = {
  程晚: "avatars/chengwan.jpg",
  林川: "avatars/linchuan.jpg",
  苏衡: "avatars/suheng.jpg",
  江澄: "avatars/jiangcheng.jpg",
  沈清: "avatars/shenqing.jpg",
  乔麦: "avatars/qiaomai.jpg",
  闻启: "avatars/wenqi.jpg",
  顾言: "avatars/guyan.jpg",
  温砚: "avatars/wenyan.jpg",
  韩舟: "avatars/hanzhou.jpg",
  叶宁: "avatars/yening.jpg",
  沈律: "avatars/shenlv.jpg",
  映像: "avatars/yingxiang.jpg?v=3",
};
const RUNTIME_PROVIDERS = [
  { id: "forge", label: "Forge 模型" },
  { id: "cursor", label: "Cursor" },
  { id: "codex", label: "Codex" },
  { id: "claude", label: "Claude Code" },
];

function parseRuntimeBinding(value) {
  const raw = String(value || "").trim();
  if (!raw) return { provider: "forge", model: "" };
  const colon = raw.indexOf(":");
  const head = colon >= 0 ? raw.slice(0, colon) : raw;
  const tail = colon >= 0 ? raw.slice(colon + 1).trim() : "";
  if (head === "cursor" || head === "codex" || head === "claude") {
    return { provider: head, model: tail };
  }
  if (head === "forge") return { provider: "forge", model: tail };
  return { provider: "forge", model: raw };
}

function formatRuntimeBinding(provider, model) {
  const cleaned = String(model || "").trim();
  if (!provider || provider === "forge") return cleaned;
  return cleaned ? `${provider}:${cleaned}` : provider;
}

function fillRuntimeControls(runtimeSelect, modelSelect, modelField, currentValue) {
  if (!runtimeSelect || !modelSelect) return;
  const binding = parseRuntimeBinding(currentValue);
  const runtimes = (state.onboard?.runtimes?.length ? state.onboard.runtimes : RUNTIME_PROVIDERS);
  runtimeSelect.innerHTML = runtimes.map((item) => `<option value="${esc(item.id)}">${esc(item.label || item.id)}</option>`).join("");
  runtimeSelect.value = runtimes.some((item) => item.id === binding.provider) ? binding.provider : "forge";
  if (modelField) modelField.classList.remove("hidden");
  const selected = runtimes.find((item) => item.id === runtimeSelect.value);
  const models = runtimeSelect.value === "forge"
    ? (selected?.models?.length ? selected.models : (state.onboard?.models || []))
    : (selected?.models || []);
  const emptyLabel = runtimeSelect.value === "forge" ? "默认模型" : "运行时默认模型";
  modelSelect.innerHTML = `<option value="">${esc(emptyLabel)}</option>${models.map((item) => `<option value="${esc(item.id)}">${esc(item.name || item.id)}</option>`).join("")}`;
  if (binding.model && !models.some((item) => item.id === binding.model)) {
    modelSelect.insertAdjacentHTML("beforeend", `<option value="${esc(binding.model)}">${esc(binding.model)}</option>`);
  }
  modelSelect.value = binding.model || "";
}

function runtimeBindingFromForm(form) {
  return formatRuntimeBinding(form.elements.runtimeProvider?.value || "forge", form.elements.modelProfileId?.value || "");
}

const state = {
  companyId: localStorage.getItem("forgeCompany.companyId") || "",
  companyName: localStorage.getItem("forgeCompany.companyName") || "",
  view: "overview",
  returnView: "overview",
  board: null,
  org: null,
  access: {},
  scorecards: [],
  onboard: null,
  goals: [],
  flowsCatalog: { flows: [], templates: [] },
  selectedId: sessionStorage.getItem("forgeCompany.selectedId") || "",
  detail: null,
  comments: [],
  openDoc: "",
  docEdit: null,
  tab: "flow",
  draft: "",
  mention: { open: false, query: "", index: 0, start: -1 },
  checks: {},
  query: "",
  project: "all",
  workProject: "all",
  workAssign: "",
  workAssignEmployee: "",
  mine: false,
  showDone: false,
  newStart: "",
  newFlow: "",
  boardFlowId: "",
  projectQuery: "",
  projectSettings: "",
  flowEdit: null,
  flowPicked: 0,
  flowCreating: false,
  matKind: "file",
  editEmployee: "",
  orgTab: "people",
  reader: null,
  readerEdit: false,
  editingItem: "",
  editDraft: null,
  loading: false,
  sendingComment: false,
  authorizingFigma: false,
  publishAccounts: { accounts: [], states: [] },
  publishLoginPending: "",
  pendingComment: null,
  railCollapsed: localStorage.getItem("forgeCompany.railCollapsed") === "1",
  itemDocCollapsed: localStorage.getItem("forgeCompany.itemDocCollapsed") === "1",
  itemDocWidth: Number(localStorage.getItem("forgeCompany.itemDocWidth") || 36) || 36,
  /** Local product ports listening map, e.g. { "8100": true, "5173": false }. */
  localDevStatus: {},
  gatherings: [],
  gatheringId: "",
  gatheringDetail: null,
  gatheringBusy: false,
  gatheringAuto: false,
  gatheringAutoToken: 0,
  gatherMinutesOpen: false,
  gatherDraft: {
    template: "",
    place: "meeting_room",
    topicMode: "fixed",
    topic: "",
    participantIds: [],
    hostEmployeeId: "",
    autoStart: false,
    maxRounds: "",
  },
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function clipText(text, max) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function markdown(text) {
  const preview = window.ForgeMarkdownPreview;
  if (preview?.renderMarkdown) return preview.renderMarkdown(text);
  return `<pre class="md-preview">${esc(text)}</pre>`;
}

function paintFlowcharts(root) {
  window.mountFlowcharts?.(root);
}

function api() {
  if (!window.forgeCompany?.invoke) throw new Error("公司服务尚未连接");
  return window.forgeCompany;
}

function invoke(method, params = {}) {
  return api().invoke(method, { companyId: state.companyId, ...params });
}

function errorMessage(error) {
  const message = String(error?.message || error || "操作失败");
  return message.replace(/^Error invoking remote method '[^']+': /, "").replace(/^Error: /, "");
}

let toastTimer = 0;
function toast(message, isError = false) {
  const element = $("#toast");
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("error", Boolean(isError));
  element.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.add("hidden"), isError ? 6000 : 3500);
}

async function run(label, fn) {
  try {
    return await fn();
  } catch (error) {
    toast(`${label}失败：${errorMessage(error)}`, true);
    throw error;
  }
}

function setStatus(text, warn = false) {
  const element = $("#globalStatus");
  element.textContent = text;
  element.classList.toggle("warn", warn);
}

// ─── data ───────────────────────────────────────────────────────────────

const employees = () => (state.org?.employees || []).filter((e) => e.status === "active");
const employeeName = (id) => employees().find((e) => e.id === id)?.displayName || "";

/** Gender comes from the employee's persona; only the built-in photo crew keep a legacy fallback. */
function personGender(name, _title, person) {
  const chosen = (person || employees().find((entry) => entry.displayName === name))?.persona?.gender;
  if (chosen === "male") return "m";
  if (chosen === "female") return "f";
  return CREW_GENDER[name] || "u";
}

const pronounOf = (gender) => (gender === "f" ? "她" : gender === "m" ? "他" : "TA");

function personTrade(title) {
  const text = title || "";
  if (/设计/.test(text)) return "design";
  if (/质量|审查|测试/.test(text)) return "quality";
  if (/调研|研究|市场/.test(text)) return "research";
  if (/产品/.test(text)) return "product";
  if (/运营|增长/.test(text)) return "growth";
  if (/支持|客服/.test(text)) return "support";
  if (/财务|合规/.test(text)) return "finance";
  if (/总裁|事务|幕僚/.test(text)) return "office";
  if (/前端/.test(text)) return "frontend";
  if (/工程|研发|开发|执行/.test(text)) return "engineering";
  return "general";
}

function portraitSvg(gender, trade) {
  const shirt = {
    engineering: "#3d6f8f",
    frontend: "#2f7d6e",
    product: "#c47b4a",
    research: "#5b6e8c",
    design: "#8b5e83",
    quality: "#6d7a4e",
    growth: "#b25b4a",
    support: "#4f7d78",
    finance: "#5c6670",
    office: "#3e4c63",
    general: "#6a7c74",
  }[trade] || "#6a7c74";
  const hair = gender === "f" ? "#3b2924" : gender === "u" ? "#322823" : "#241e1b";
  const hairShape = gender === "f"
    ? `<path d="M10 18c0-8 3.5-13 10-13s10 5 10 13v2c-1.5 1-3-2-5-1.2-1.6 1.6-4.4 1.6-6 0-2-.8-3.5 2.2-5 1.2z" fill="${hair}"/>
       <path d="M10 19c-.4 7 .6 12 3.2 14h1.6c-.6-5.2.2-10 .2-14zM30 19c.4 7-.6 12-3.2 14h-1.6c.6-5.2-.2-10-.2-14z" fill="${hair}"/>`
    : `<path d="M11 16.5c.2-6 3.4-10.5 9-10.5s8.8 4.5 9 10.5c0 1.4-.8 2.2-.8 2.2H11.8s-.8-.8-.8-2.2z" fill="${hair}"/>`;
  return `<svg class="portrait" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="20" fill="${shirt}"/><ellipse cx="20" cy="36" rx="13" ry="9" fill="#f4e4d4"/><circle cx="20" cy="17" r="8" fill="#f3d2b8"/>${hairShape}<circle cx="17.2" cy="17.2" r=".7" fill="#3a2a22"/><circle cx="22.8" cy="17.2" r=".7" fill="#3a2a22"/></svg>`;
}

function avatarHtml(name, title, large) {
  const label = String(name || "").trim();
  if (!label || label === "未分配") {
    return `<span class="avatar${large ? " lg" : ""}">${esc((label || "?").slice(0, 1))}</span>`;
  }
  const person = employees().find((entry) => entry.displayName === label);
  const job = title || positionOf(person)?.title || person?.profile?.talentRole || "";
  const photo = PORTRAITS[label];
  if (photo) {
    return `<span class="avatar photo${large ? " lg" : ""}" title="${esc(job || label)}"><img src="${photo}" alt="" /></span>`;
  }
  return `<span class="avatar${large ? " lg" : ""}" title="${esc(job || label)}">${portraitSvg(personGender(label, job, person), personTrade(job))}</span>`;
}

function learnedLine(employee) {
  const notes = Array.isArray(employee?.memories) ? employee.memories : [];
  if (!notes.length) return "";
  const top = notes.find((note) => note.kind === "standing")
    || notes.find((note) => note.kind === "gate")
    || notes[0];
  const tag = top.kind === "standing" ? "一直要遵守" : top.kind === "gate" ? "不要再犯" : "上次有效";
  const extra = notes.length > 1 ? ` · 共 ${notes.length} 条` : "";
  return `${tag}：${top.content}${extra}`;
}
const positionOf = (employee) => (state.org?.positions || []).find((p) => p.id === employee?.positionId);
const departmentOf = (employee) => (state.org?.departments || []).find((d) => d.id === positionOf(employee)?.departmentId);
const projects = () => (state.board?.projects || []).filter((p) => !p.completed);
const flowById = (id) => (state.board?.flows || []).find((f) => f.id === id) || (state.flowsCatalog.flows || []).find((f) => f.id === id);
const projectTitle = (id) => (state.board?.projects || []).find((p) => p.id === id)?.title || "未归属项目";

/** Flows that have items under the current project filter, plus the project's default. */
function boardFlowChoices() {
  const seen = new Map();
  const add = (id) => {
    const flow = id && flowById(id);
    if (flow && !seen.has(flow.id)) seen.set(flow.id, flow);
  };
  if (state.project !== "all") add((state.board?.projects || []).find((p) => p.id === state.project)?.flowId);
  else add(state.board?.flowId);
  for (const item of state.board?.items || []) {
    if (state.project === "all" || item.projectId === state.project) add(item.flowId);
  }
  return [...seen.values()];
}

function boardFlow() {
  if (state.boardFlowId) {
    const picked = boardFlowChoices().find((f) => f.id === state.boardFlowId);
    if (picked) return picked;
  }
  if (state.project !== "all") {
    const project = (state.board?.projects || []).find((p) => p.id === state.project);
    if (project?.flowId) return flowById(project.flowId);
  }
  return flowById(state.board?.flowId);
}

$("#previewCompany").addEventListener("click", () => $("#companyDemo").showModal());

let retryTimer;
let retryCount = 0;
function retryConnection(error) {
  const seconds = [1, 2, 4, 8, 16][retryCount];
  if (!seconds || !window.forgeCompany?.invoke) {
    setStatus("连接失败：" + errorMessage(error) + "。请刷新或重启最新版 Forge。", true);
    return;
  }
  retryCount++;
  setStatus("公司服务暂时不可用，" + seconds + " 秒后重试…", true);
  retryTimer = setTimeout(() => void loadAll({ reason: "retry" }), seconds * 1000);
}

async function showSetup(seq) {
  $("#setupPanel").classList.remove("hidden");
  let companies = [];
  try {
    const listed = await api().invoke(METHODS.listCompanies, {});
    companies = Array.isArray(listed) ? listed : [];
  } catch (error) {
    if (seq === loadAllSeq) retryConnection(error);
    return;
  }
  if (seq !== loadAllSeq) return;
  retryCount = 0;
  const box = $("#existingCompanies");
  box.classList.toggle("hidden", companies.length === 0);
  $("#companyChoices").innerHTML = companies.map((company) =>
    `<button type="button" class="choice" data-open-company="${esc(company.id)}" data-company-name="${esc(company.name)}"><b>${esc(company.name)}</b><span>打开这家公司的看板</span></button>`,
  ).join("");
  $("#createCompanyTitle").textContent = companies.length ? "或创建一家新公司" : "创建你的数字公司";
  $("#createCompanyHint").textContent = "首次使用？先看示例，或选择团队并命名。创建后打开「会议」查看议题，配置模型后再开始发言。";
  setStatus(companies.length ? "选择一家公司" : "还没有公司");
}

async function openCompanySwitcher() {
  const modal = $("#companySwitchModal");
  const box = $("#companySwitchList");
  modal.classList.remove("hidden");
  box.textContent = "正在读取公司列表…";
  try {
    const listed = await api().invoke(METHODS.listCompanies, {});
    const companies = Array.isArray(listed) ? listed : [];
    box.innerHTML = companies.map((company) => {
      const current = company.id === state.companyId;
      return `<button type="button" class="choice" aria-pressed="${current}" data-switch-company="${esc(company.id)}" data-company-name="${esc(company.name)}"><b>${esc(company.name)}</b><span>${current ? "当前公司" : "切换到这家公司"}</span></button>`;
    }).join("") || "还没有公司";
  } catch (error) {
    box.textContent = `读取失败：${errorMessage(error)}`;
  }
}

function closeCompanySwitcher() {
  $("#companySwitchModal")?.classList.add("hidden");
}

function switchToCompany(id, name) {
  localStorage.setItem("forgeCompany.companyId", id);
  localStorage.setItem("forgeCompany.companyName", name || "");
  // Reload so per-company state (filters, open items, drafts) cannot leak across companies.
  location.reload();
}

let loadAllSeq = 0;

async function loadAll(options = {}) {
  const { reason = "auto" } = options;
  clearTimeout(retryTimer);
  if (reason === "manual") retryCount = 0;
  const seq = ++loadAllSeq;
  if (!state.companyId) {
    await showSetup(seq);
    return;
  }
  $("#setupPanel").classList.add("hidden");
  state.loading = true;
  const refreshBtn = $("#refreshBtn");
  if (refreshBtn) {
    refreshBtn.disabled = true;
    if (reason === "manual") refreshBtn.textContent = "刷新中…";
  }
  if (reason === "manual") setStatus("正在刷新…");
  try {
    const results = await Promise.allSettled([
      invoke(METHODS.board),
      invoke(METHODS.organization),
      invoke(METHODS.dashboard),
      invoke(METHODS.accessGet),
      invoke(METHODS.flows),
      invoke(METHODS.goals),
      invoke(METHODS.company),
    ]);
    // A newer refresh won — drop this response so we don't paint stale data.
    if (seq !== loadAllSeq) return;
    const [board, org, dashboard, access, flows, goals, company] = results;
    if (board.status === "fulfilled") state.board = board.value;
    if (org.status === "fulfilled") state.org = org.value;
    if (dashboard.status === "fulfilled") state.scorecards = dashboard.value?.employeeScorecards || [];
    if (access.status === "fulfilled") state.access = Object.fromEntries((access.value || []).map((row) => [row.employeeId, row.mode]));
    if (flows.status === "fulfilled") state.flowsCatalog = flows.value || { flows: [], templates: [] };
    if (goals.status === "fulfilled") state.goals = goals.value || [];
    if (company.status === "fulfilled" && company.value?.name) {
      state.companyName = company.value.name;
      localStorage.setItem("forgeCompany.companyName", state.companyName);
    }
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length === results.length) {
      retryConnection(failed[0].reason);
      return;
    }
    retryCount = 0;
    if (failed.length) {
      const msg = `部分数据没取到（${failed.length}）：${errorMessage(failed[0].reason)}`;
      setStatus(msg, true);
      if (reason === "manual") toast(msg, true);
    } else {
      const open = (state.board?.items || []).filter((i) => i.status !== "done" && i.status !== "dropped").length;
      const running = (state.board?.items || []).filter((i) => i.status === "running").length;
      setStatus(`已同步 · ${open} 项进行中${running ? ` · ${running} 项执行中` : ""}`);
      if (reason === "manual") toast("看板已刷新");
    }
    if (state.selectedId) await loadDetail(state.selectedId, { quiet: true });
    if (["overview", "office", "gatherings"].includes(state.view) || state.gatheringId) {
      await loadGatherings({ quiet: true });
    }
    if (seq !== loadAllSeq) return;
    render();
  } catch (error) {
    if (seq !== loadAllSeq) return;
    const msg = `刷新失败：${errorMessage(error)}`;
    setStatus(msg, true);
    if (reason === "manual") toast(msg, true);
  } finally {
    if (seq === loadAllSeq) {
      state.loading = false;
      if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.textContent = "刷新";
      }
    }
  }
}

async function loadGatherings({ quiet = false } = {}) {
  if (!state.companyId) return;
  try {
    const listed = await invoke(METHODS.gatheringsList, { companyId: state.companyId });
    state.gatherings = listed?.gatherings || [];
    if (state.gatheringId) {
      const still = state.gatherings.some((g) => g.id === state.gatheringId);
      if (!still) {
        state.gatheringId = "";
        state.gatheringDetail = null;
      } else {
        const detail = await invoke(METHODS.gatheringsGet, {
          companyId: state.companyId,
          gatheringId: state.gatheringId,
        });
        state.gatheringDetail = detail;
      }
    }
  } catch (error) {
    if (!quiet) toast(`读取会议失败：${errorMessage(error)}`, true);
  }
}

async function loadDetail(id, { quiet = false } = {}) {
  try {
    const [detail, comments] = await Promise.all([
      invoke(METHODS.detail, { workItemId: id }),
      invoke(METHODS.comments, { workItemId: id }).catch(() => ({ comments: [] })),
    ]);
    const changedItem = state.detail?.id !== detail.id;
    state.detail = detail;
    state.comments = comments?.comments || [];
    // Docs stay collapsed by default. Quiet board sync used to treat "" as
    // "unset" and reopen the waiting output after the user folded it.
    if (changedItem) {
      state.openDoc = "";
      state.docEdit = null;
    } else if (state.openDoc && !state.openDoc.startsWith(`${detail.id}:`)) {
      state.openDoc = "";
      state.docEdit = null;
    } else     if (state.docEdit && !state.docEdit.key.startsWith(`${detail.id}:`)) {
      state.docEdit = null;
    }
    await refreshLocalDevStatus({ quiet: true, repaint: false });
    void refreshPublishAccounts();
  } catch (error) {
    state.detail = null;
    state.selectedId = "";
    state.localDevStatus = {};
    sessionStorage.removeItem("forgeCompany.selectedId");
    if (!quiet) toast(`打开工作项失败：${errorMessage(error)}`, true);
  }
}

// ─── shell ──────────────────────────────────────────────────────────────

const PAGE_TEXT = {
  work: ["工作", "所有流程里的任务按当前状态汇总。这里不是流程模板，列表示任务现在停在哪。"],
  board: ["看板", "从调研到完成一条线。列是流程步骤，写明谁负责、产出什么。"],
  office: ["办公室", "查看员工当前负责的工作和参加的会议，点击卡片查看详情。"],
  overview: ["总览", "等你处理的事、各项目进展和员工表现。"],
  projects: ["项目", "一个项目就是一个产品或一份代码。在这里提需求、看进展；需求怎么做，提的时候再选。"],
  organization: ["组织", "部门、员工和岗位。点开某个人，可以安排一件事、按周期反复做，或设定 TA 的人设。"],
  publishAccounts: ["发布账号", "管理小红书、头条等对外发布渠道登录。增长运营发文前须至少连接一个渠道。"],
  newItem: ["新需求", "一句话说清要什么，再按这次的大小选怎么做。登记后负责的员工马上开始处理。"],
  flows: ["流程设置", "每一步写清谁负责、交什么、要不要你确认、能不能跳过。看板的列就是这里的步骤。"],
  item: ["工作台", "看产出物、讨论修改、确认或退回。"],
  gatherings: ["会议", "邀请数字员工参加正式会议或自由讨论，结束后查看会议纪要。"],
};

function showPage(view) {
  if (view !== "newItem" && view !== "item") state.returnView = view;
  state.view = view;
  const navOn = view === "newItem" || view === "item" ? (state.returnView || "board") : view;
  $$(".nav").forEach((button) => button.classList.toggle("on", button.dataset.nav === navOn));
  $$(".page").forEach((page) => page.classList.toggle("hidden", page.dataset.page !== view));
  const title = view === "item" && state.detail?.title ? state.detail.title : PAGE_TEXT[view]?.[0] || "Forge";
  const sub = view === "item"
    ? (state.detail ? `${projectTitle(state.detail.projectId)} · ${state.detail.flow?.name || "流程"}` : PAGE_TEXT.item[1])
    : PAGE_TEXT[view][1];
  $("#pageTitle").textContent = title;
  $("#pageSub").textContent = sub;
  render();
}

function render() {
  const items = state.board?.items || [];
  const flowItems = items.filter((item) => item.stepId);
  $("#companyLabel").textContent = state.companyName || "Forge Company";
  $("#brandMark").textContent = (state.companyName || "F").slice(0, 1);
  $("#navBoardCount").textContent = flowItems.filter((i) => i.status !== "done" && i.status !== "dropped").length || "";
  const workOpen = items.filter((item) => item.status !== "done" && item.status !== "dropped").length;
  const workCount = $("#navWorkCount");
  if (workCount) workCount.textContent = workOpen || "";
  const waiting = items.filter((i) => i.status === "wait_you").length;
  $("#navWaitingCount").textContent = waiting ? `${waiting} 待你` : "";
  $("#navPeopleCount").textContent = employees().length || "";
  $("#navProjectCount").textContent = projects().length || "";
  const flow = flowById(state.board?.flowId);
  $("#railFlow").innerHTML = flow
    ? `<span>流程：<b>${esc(flow.name)}</b></span><span>${esc(flow.steps.map((s) => s.name).join(" → "))}</span>`
    : "";
  if (state.view === "work") renderWorkPanel();
  if (state.view === "board") renderBoard();
  if (state.view === "overview") renderOverview();
  if (state.view === "office") renderOffice();
  if (state.view === "projects") renderProjects();
  if (state.view === "organization") renderOrganization();
  if (state.view === "publishAccounts") renderPublishSettings();
  if (state.view === "flows") renderFlows();
  if (state.view === "item") renderItemWorkbench();
  if (state.view === "gatherings") renderGatherings();
  const liveGatherings = (state.gatherings || []).filter((g) => g.status === "live" || g.status === "paused").length;
  const gatherCount = $("#navGatheringCount");
  if (gatherCount) gatherCount.textContent = liveGatherings || "";
  else {
    const host = $("#itemWorkbench");
    if (host) host.innerHTML = "";
  }
  renderReader();
}

// ─── work panel (all flows, by current status — not the flow template) ──

const WORK_STAGES = [
  { id: "plan", name: "待规划", tint: "plan" },
  { id: "todo", name: "待办", tint: "todo" },
  { id: "doing", name: "进行中", tint: "doing" },
  { id: "review", name: "审核中", tint: "review" },
  { id: "done", name: "已完成", tint: "done" },
  { id: "blocked", name: "已阻塞", tint: "blocked" },
  { id: "cancelled", name: "已取消", tint: "cancelled" },
];

function clientWorkStage(item) {
  if (item.stage) return item.stage;
  const flow = (state.board?.flows || []).find((entry) => entry.id === item.flowId);
  const role = flow?.steps?.find((step) => step.id === item.stepId)?.role || "";
  if (item.status === "dropped") return "cancelled";
  if (item.status === "done") return "done";
  if (item.status === "returned" || item.draftError) return "blocked";
  if (role === "review" || role === "acceptance") return "review";
  if (item.status === "wait_you" && role !== "research" && role !== "decision") return "review";
  if (item.status === "running") return "doing";
  if (item.status === "draft" || role === "research" || role === "decision" || !role) return "plan";
  if (item.status === "queued" || item.status === "paused") return "todo";
  return "doing";
}

function relativeUpdated(value) {
  const time = new Date(value).getTime();
  if (!time) return "";
  const minutes = Math.max(0, Math.round((Date.now() - time) / 60000));
  if (minutes < 60) return `${Math.max(1, minutes)} 分钟前更新`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} 小时前更新`;
  return `${Math.round(hours / 24)} 天前更新`;
}

function workCardHtml(item) {
  const flow = (state.board?.flows || []).find((entry) => entry.id === item.flowId);
  const step = flow?.steps?.find((entry) => entry.id === item.stepId);
  const owner = item.owner || "未分配";
  const stage = clientWorkStage(item);
  const alert = item.draftError
    || (item.status === "returned" ? "被打回，需要处理才能继续" : "");
  const where = step?.name
    ? `当前阶段：${step.name}`
    : (stage === "plan" ? "还没进入流程" : "");
  return `<button type="button" class="work-card" data-open="${esc(item.id)}" aria-label="${esc(`${item.title}，${WORK_STAGES.find((entry) => entry.id === stage)?.name || ""}`)}">
    <span class="work-card-top">
      <span class="work-time">${esc(relativeUpdated(item.updatedAt))}</span>
      ${flow?.name ? `<span class="work-kind">${esc(flow.name)}</span>` : `<span class="work-kind muted">未进流程</span>`}
    </span>
    <span class="work-title">${esc(item.title)}</span>
    ${item.summary ? `<span class="work-summary">${esc(item.summary)}</span>` : ""}
    ${where ? `<span class="work-where">${esc(where)}</span>` : ""}
    ${alert ? `<span class="work-alert">${esc(alert)}</span>` : ""}
    <span class="work-people">${avatarHtml(owner)}${esc(owner)}</span>
  </button>`;
}

function renderWorkPanel() {
  const select = $("#workProject");
  if (!select) return;
  select.innerHTML = `<option value="all">全部项目</option>${projects().map((project) => `<option value="${esc(project.id)}">${esc(project.title)}</option>`).join("")}`;
  select.value = state.workProject;
  const items = (state.board?.items || []).filter((item) => state.workProject === "all" || item.projectId === state.workProject);
  const summary = $("#workSummary");
  if (summary) {
    const open = items.filter((item) => clientWorkStage(item) !== "done" && clientWorkStage(item) !== "cancelled").length;
    summary.textContent = `${items.length} 项任务 · ${open} 项未结束`;
  }
  const host = $("#workBoard");
  if (!host) return;
  host.innerHTML = WORK_STAGES.map((stage) => {
    const here = items.filter((item) => clientWorkStage(item) === stage.id);
    const add = stage.id === "plan"
      ? `<button type="button" class="work-add" data-work-new title="登记一项新任务">+</button>`
      : "";
    const cards = here.map((item) => workCardHtml(item)).join("")
      || `<div class="col-empty">${here.length ? "" : "无任务"}</div>`;
    return `<section class="work-col tint-${stage.tint}" aria-label="${esc(stage.name)}">
      <header class="work-col-head"><span class="work-col-title">${esc(stage.name)}</span><b>${here.length}</b>${add}</header>
      <div class="work-col-body">${cards}</div>
    </section>`;
  }).join("");
}

// ─── board ──────────────────────────────────────────────────────────────

function visibleItems(flow) {
  const q = state.query.trim();
  return (state.board?.items || []).filter((item) =>
    (state.project === "all" || item.projectId === state.project)
    && (!flow || item.flowId === flow.id)
    && (!q || item.title.includes(q))
    && (!state.mine || item.status === "wait_you"));
}

function renderBoard() {
  const flow = boardFlow();
  const projectSelect = $("#boardProject");
  projectSelect.innerHTML = `<option value="all">全部项目</option>${projects().map((p) => `<option value="${esc(p.id)}">${esc(p.title)}</option>`).join("")}`;
  projectSelect.value = state.project;
  const flowChoices = boardFlowChoices();
  $("#boardFlowField").classList.toggle("hidden", flowChoices.length < 2);
  $("#boardFlow").innerHTML = flowChoices.map((f) => {
    const n = (state.board?.items || []).filter((i) => i.flowId === f.id && (state.project === "all" || i.projectId === state.project) && i.status !== "done" && i.status !== "dropped").length;
    return `<option value="${esc(f.id)}" ${f.id === flow?.id ? "selected" : ""}>${esc(`${f.name} · ${n}`)}</option>`;
  }).join("");
  if (!flow) {
    $("#board").innerHTML = `<div class="empty-note">还没有流程。到「组织」里建一个项目，或到「流程设置」新建流程。</div>`;
    return;
  }
  const items = visibleItems(flow);
  const otherFlows = (state.board?.items || []).filter((i) => i.flowId !== flow.id && (state.project === "all" || i.projectId === state.project) && i.status !== "done" && i.status !== "dropped").length;
  const openCount = items.filter((i) => i.status !== "done" && i.status !== "dropped").length;
  $("#boardSummary").textContent = otherFlows
    ? `${openCount} 项进行中 · 另有 ${otherFlows} 项在其他流程`
    : `${openCount} 项进行中`;

  const width = (step) => (step.terminal && !state.showDone ? 96 : 216);
  const phases = [];
  flow.steps.forEach((step) => {
    const phase = step.phase || (step.terminal ? "完成" : "交付");
    const last = phases.at(-1);
    if (last && last.name === phase) last.width += width(step) + 10;
    else phases.push({ name: phase, width: width(step) });
  });
  const phaseHtml = phases
    .map((p) => `<div class="phase p${Math.max(0, PHASES.indexOf(p.name))}" style="flex:0 0 ${p.width}px">${esc(p.name === "完成" ? "完成" : `${p.name}阶段`)}</div>`)
    .join("");
  const columns = flow.steps.map((step) => {
    const here = items.filter((i) => (step.terminal ? i.stepId === step.id || i.status === "dropped" : i.stepId === step.id && i.status !== "dropped"));
    const hot = here.some((i) => i.status === "wait_you");
    if (step.terminal && !state.showDone) {
      return `<section class="column done collapsed" aria-label="${esc(step.name)}"><button type="button" class="collapse-btn" data-toggle-done><span>${esc(step.name)}</span><b>${here.length}</b><small>点击展开</small></button></section>`;
    }
    const who = stepWho(step);
    const cards = here.map((item) => cardHtml(item, flow)).join("") || `<div class="col-empty">${state.mine ? "这一步没有等你处理的" : state.query ? "没有匹配的工作项" : "暂无"}</div>`;
    return `<section class="column${step.terminal ? " done" : ""}" aria-label="${esc(step.name)}" data-drop-step="${esc(step.id)}" data-step-name="${esc(step.name)}">
      <div class="col-head"><span>${esc(step.name)}</span><span class="col-count${hot ? " hot" : ""}">${here.length}</span></div>
      ${who ? `<div class="col-meta">${esc(who)}</div>` : ""}
      ${step.output?.name ? `<div class="col-out">产出：${esc(step.output.name)}</div>` : ""}
      ${cards}
    </section>`;
  }).join("");
  $("#board").innerHTML = `<div class="phases">${phaseHtml}</div><div class="columns">${columns}</div>`;
}

function stepWho(step) {
  if (!step || step.terminal) return "";
  if (HUMAN_ROLES.has(step.role)) return step.role === "decision" ? "你读报告后决定" : "你对照验收标准";
  const h = step.handoff || { kind: "none" };
  const name = h.kind === "employee" ? employeeName(h.employeeId) : h.kind === "department" ? (state.org?.departments || []).find((d) => d.id === h.departmentId)?.name : "";
  const suffix = step.confirm ? " · 你确认" : "";
  if (h.kind === "employee") return `${name || "指定员工"}负责${suffix}`;
  if (h.kind === "department") return `交给${name || "部门"}${h.split ? " · 可拆分" : ""}${suffix}`;
  return `保持当前负责人${suffix}`;
}

function stepActor(step) {
  if (!step) return "下一步会自动开始。";
  if (HUMAN_ROLES.has(step.role)) return "这一步等你处理。";
  const handoff = step.handoff || { kind: "none" };
  const output = step.output?.name || "这一步的产出";
  if (handoff.kind === "employee") return `${employeeName(handoff.employeeId) || "负责员工"}开始写${output}。`;
  if (handoff.kind === "department") {
    const name = (state.org?.departments || []).find((d) => d.id === handoff.departmentId)?.name || "部门";
    return `${name}开始做${output}。`;
  }
  return "当前负责人继续这一步。";
}

function cardHtml(item, flow) {
  const extras = [];
  if (item.subtasks) extras.push(`${item.subtasks.done}/${item.subtasks.total} 子任务`);
  if (item.materials) extras.push(`资料 ${item.materials}`);
  if (item.draftError) extras.push(item.draftError);
  const owner = item.owner || "未分配";
  const steps = (flow?.id && item.flowId && flow.id !== item.flowId
    ? (state.board?.flows || []).find((entry) => entry.id === item.flowId)?.steps
    : null) || flow?.steps || [];
  const index = steps.findIndex((entry) => entry.id === item.stepId);
  const step = index >= 0 ? steps[index] : null;
  const nextId = step?.onPass || "";
  const earlier = [...earlierStepIds({ ...item, stepId: item.stepId, flowId: item.flowId || flow?.id })].join(",");
  const movable = item.status !== "done" && item.status !== "dropped" && (Boolean(nextId) || Boolean(earlier));
  const progress = item.runProgress;
  const progressLine = progress?.headline
    ? `<span class="card-progress" title="${esc(progress.detail || progress.headline)}">${esc(progress.headline)}</span>`
    : "";
  return `<button type="button" class="card-item${item.id === state.selectedId ? " on" : ""}${progress ? " live" : ""}" draggable="${movable ? "true" : "false"}" data-open="${esc(item.id)}" data-drag-item="${esc(item.id)}" data-seq="${esc(item.seq)}" data-status="${esc(item.status)}" data-step="${esc(item.stepId || "")}" data-next="${esc(nextId)}" data-earlier="${esc(earlier)}" aria-label="${esc(`${item.title}，${STATUS_LABEL[item.status] || ""}${progress?.headline ? `，${progress.headline}` : ""}`)}">
    <span class="tags"><span class="badge ${esc(item.status)}">${esc(STATUS_LABEL[item.status] || item.status)}</span>${item.waitingOutput ? `<span class="badge">${esc(item.waitingOutput.name)}${item.waitingOutput.version > 1 ? ` 第 ${item.waitingOutput.version} 版` : ""}</span>` : ""}</span>
    <span class="title">${esc(item.title)}</span>
    ${progressLine}
    <span class="project">${esc(projectTitle(item.projectId))}</span>
    <span class="card-foot"><span class="who">${avatarHtml(owner)}${esc(owner)}</span><span>${esc(extras.join(" · "))}</span></span>
  </button>`;
}

// ─── item workbench ─────────────────────────────────────────────────────

function itemProgressMeta(d, step, flow) {
  const index = flow.steps.findIndex((s) => s.id === d.stepId);
  const skipped = new Set(d.skipped || []);
  const firstIndex = Math.max(0, flow.steps.findIndex((s) => !skipped.has(s.id)));
  const totalSteps = flow.steps.length - skipped.size;
  const progress = flow.steps.map((s, i) => {
    const cls = skipped.has(s.id) ? "skip" : i < index || d.status === "done" ? "done" : i === index && d.status !== "dropped" ? `now${d.status === "returned" ? " returned" : ""}` : "";
    const label = `${s.name}${skipped.has(s.id) ? "（跳过）" : cls === "done" ? "（已完成）" : cls.startsWith("now") ? "（当前）" : ""}`;
    return `<li class="${cls}" title="${esc(label)}"><span class="sr-only">${esc(label)}</span></li>`;
  }).join("");
  const progressText = d.status === "done"
    ? `全部 ${totalSteps} 步已走完${skipped.size ? `（跳过 ${skipped.size} 步）` : ""}`
    : `第 ${index - firstIndex + 1} / ${totalSteps} 步 · ${step.phase ? `${step.phase}阶段 · ` : ""}${step.name || ""}${skipped.size ? ` · 跳过了${flow.steps.filter((s) => skipped.has(s.id)).map((s) => s.name).join("、")}` : ""}`;
  return { progress, progressText };
}

function renderItemWorkbench() {
  const host = $("#itemWorkbench");
  if (!host) return;
  const d = state.detail;
  if (!d || d.id !== state.selectedId) {
    host.innerHTML = `<div class="empty-note">没有打开的工作项。<button type="button" class="btn" data-back-board>返回</button></div>`;
    return;
  }
  const talkScroll = $(".item-talk-scroll", host)?.scrollTop || 0;
  const flow = d.flow;
  const step = flow.steps.find((s) => s.id === d.stepId) || {};
  const { progress, progressText } = itemProgressMeta(d, step, flow);
  const banner = bannerFor(d, step);
  const materialsCount = (d.materials || []).length;
  const logCount = (d.events || []).length + state.comments.length;
  const editing = state.editingItem === d.id;
  const draft = editing
    ? (state.editDraft || { title: d.title, problem: d.problem || "", expectedOutcome: d.expectedOutcome || "" })
    : null;

  if (editing) {
    host.innerHTML = `
      <div class="item-head">
        <div class="item-title-row">
          <button type="button" class="btn ghost" data-back-board>← 返回</button>
          <div class="grow"><span class="muted small">${esc(projectTitle(d.projectId))} · ${esc(flow.name)}</span><h2>编辑卡片</h2></div>
        </div>
      </div>
      <div class="item-main item-edit-body">
        <form id="itemEditForm" class="item-edit">
          <label>标题<input name="title" maxlength="200" required value="${esc(draft.title)}" /></label>
          <label>要解决的问题<textarea name="problem" maxlength="4000" required rows="4">${esc(draft.problem)}</textarea></label>
          <label>预期结果<textarea name="expectedOutcome" maxlength="4000" required rows="3">${esc(draft.expectedOutcome)}</textarea></label>
          <div class="item-edit-actions">
            <button type="button" class="btn primary" data-save-edit>保存</button>
            <button type="button" class="btn" data-cancel-edit>取消</button>
          </div>
        </form>
      </div>`;
    $("#itemEditForm input[name=title]")?.focus();
    return;
  }

  const live = d.runProgress;
  const liveMain = live?.headline || "";
  const liveDetail = live?.detail && live.detail !== live.headline ? live.detail : "";
  // Merge banner + live progress into one strip so 产出物/讨论 sit higher.
  const statusStrip = live
    ? `<div class="status-strip banner ${esc(banner.tone)}" aria-live="polite">
        <div class="status-strip-row">
          <b class="status-strip-title">${esc(banner.title)}</b>
          <span class="status-strip-live">${esc(liveMain)}</span>
        </div>
        ${liveDetail ? `<div class="status-strip-detail">${esc(liveDetail)}</div>` : ""}
      </div>`
    : `<div class="status-strip banner ${esc(banner.tone)}">
        <div class="status-strip-row">
          <b class="status-strip-title">${esc(banner.title)}</b>
          <span class="status-strip-text">${esc(banner.text)}</span>
        </div>
      </div>`;
  const head = `
    <div class="item-head">
      <div class="item-title-row">
        <button type="button" class="btn sm ghost" data-back-board>← 返回</button>
        <div class="grow min-0 item-title-block">
          <h2>${esc(d.title)}</h2>
          <span class="muted small item-meta">${esc(projectTitle(d.projectId))} · ${esc(flow.name)}</span>
        </div>
        <div class="drawer-tools">
          <button type="button" class="btn sm ghost" data-edit-item>编辑</button>
          <button type="button" class="btn sm danger" data-remove-item>删除</button>
        </div>
      </div>
      <div class="item-progress-row" title="${esc(progressText)}">
        <ol class="progress" aria-label="流程进度">${progress}</ol>
        <span class="item-progress-hint">${esc(progressText)}</span>
      </div>
      ${statusStrip}
    </div>`;

  const docScroll = $(".item-doc-scroll", host)?.scrollTop || 0;
  const sideTab = state.tab === "materials" ? "materials" : "log";
  const sideTabs = [["log", `记录与讨论 ${logCount}`], ["materials", `资料 ${materialsCount}`]]
    .map(([id, label]) => `<button type="button" role="tab" class="tab" data-tab="${id}" aria-selected="${sideTab === id}">${esc(label)}</button>`)
    .join("");
  const paneLabel = d.status === "wait_you" && step.confirm && !HUMAN_ROLES.has(step.role) ? "待确认产出物" : "产出物";
  const docWidth = Math.min(70, Math.max(18, Number(state.itemDocWidth) || 36));
  const docCollapsed = Boolean(state.itemDocCollapsed);
  host.innerHTML = `
    ${head}
    <div class="item-split${docCollapsed ? " doc-collapsed" : ""}" style="--item-doc-width:${docCollapsed ? "36px" : `${docWidth}%`}">
      <section class="item-doc-pane" aria-label="${esc(paneLabel)}">
        <div class="item-pane-label">
          <span>${esc(paneLabel)}</span>
          <button type="button" class="item-pane-collapse" data-toggle-doc-pane title="${docCollapsed ? "展开产出物栏" : "收起产出物栏"}" aria-label="${docCollapsed ? "展开产出物栏" : "收起产出物栏"}">${docCollapsed ? "›" : "‹"}</button>
        </div>
        <div class="item-doc-scroll">${docPane(d, step)}</div>
      </section>
      <button type="button" class="item-split-handle" data-resize-doc-pane title="拖动调整左右栏宽度" aria-label="拖动调整左右栏宽度"></button>
      <section class="item-talk-pane" aria-label="讨论">
        <div class="tabs" role="tablist" aria-label="讨论与资料">${sideTabs}</div>
        <div class="item-talk-scroll">${sideTab === "materials" ? materialsTab(d) : logTab(d)}</div>
        <div class="item-talk-composer">${discussComposer(d, step)}</div>
      </section>
    </div>
    <div class="item-foot">${actionBar(d, step)}</div>`;
  const talk = $(".item-talk-scroll", host);
  if (talk) talk.scrollTop = state.pendingComment || !talkScroll ? talk.scrollHeight : talkScroll;
  const docs = $(".item-doc-scroll", host);
  if (docs) docs.scrollTop = docScroll;
  paintFlowcharts(host);
}

/** Refresh the open workbench without leaving the page. */
function refreshItemView() {
  if (state.view === "item") renderItemWorkbench();
  else if (state.selectedId) showPage("item");
}

function versionButtons(key, versions, { selected, pending = false } = {}) {
  if (!versions.length) return "";
  const latest = versions.at(-1);
  return `<div class="doc-versions${selected ? " reader-versions" : ""}" role="group" aria-label="版本记录">${versions.map((v) => {
    const active = selected ? v === selected : !pending && v === latest;
    const status = OUTPUT_STATUS[v.status] || v.status;
    const tip = [status, v.by, formatTime(v.createdAt), v.returnReason ? `${v.status === "accepted" ? "继续" : "退回"}：${v.returnReason}` : ""]
      .filter(Boolean).join(" · ");
    const suffix = pending ? ` · ${status}` : v === latest ? (active ? " · 当前" : " · 最新") : "";
    return `<button type="button" class="ver-mark${active ? " on" : ""}" data-read="${esc(key)}" data-output-id="${esc(v.id)}" title="${esc(tip)}"${selected ? ` aria-pressed="${active}"` : ""}>第 ${esc(v.version)} 版${esc(suffix)}</button>`;
  }).join("")}</div>`;
}

function renderReader() {
  const host = $("#reader");
  if (!host) return;
  const d = state.detail;
  const key = state.reader?.key;
  const stepId = key && d && key.startsWith(`${d.id}:`) ? key.slice(d.id.length + 1) : "";
  const versions = stepId ? (d.outputs || []).filter((output) => output.stepId === stepId) : [];
  const latest = versions.at(-1);
  if (!latest || !key) {
    host.classList.add("hidden");
    host.innerHTML = "";
    state.readerEdit = false;
    delete host.dataset.doc;
    delete host.dataset.rev;
    return;
  }
  const step = d.flow?.steps?.find((item) => item.id === stepId);
  const selected = versions.find((v) => v.id === state.reader.outputId) || latest;
  const historical = selected !== latest;
  const canEdit = !historical && latest.status === "waiting" && d.status === "wait_you" && step && !HUMAN_ROLES.has(step.role);
  const editing = state.readerEdit && canEdit;
  const identity = `${key}:${selected.id}`;
  const revision = `${latest.id}:${selected.status}:${selected.updatedAt}:${selected.bodyMd.length}:${editing ? "edit" : canEdit ? "editable" : "view"}`;
  const sameDoc = host.dataset.doc === identity;
  // Quiet refresh must not wipe scroll or an in-progress edit draft.
  if (sameDoc && host.dataset.rev === revision && !host.classList.contains("hidden") && !editing) return;
  if (sameDoc && editing && host.dataset.rev === revision && $("#readerEditBody", host)) return;
  const scroll = sameDoc && !editing ? (host.querySelector(".reader-body")?.scrollTop || 0) : 0;
  const draft = editing ? (state.docEdit?.key === key ? state.docEdit.body : latest.bodyMd) : "";
  if (editing && state.docEdit?.key !== key) state.docEdit = { key, body: latest.bodyMd || "" };
  host.classList.remove("hidden");
  host.dataset.doc = identity;
  host.dataset.rev = revision;
  const actions = editing
    ? `<div class="reader-actions">
        <button type="button" class="btn primary" data-save-doc-edit>保存修改</button>
        <button type="button" class="btn" data-cancel-reader-edit>取消编辑</button>
        <button type="button" class="btn" data-close-reader>关闭</button>
      </div>`
    : `<div class="reader-actions">
        ${canEdit ? `<button type="button" class="btn primary" data-edit-doc="${esc(key)}">编辑</button>` : ""}
        <button type="button" class="btn" data-close-reader>关闭</button>
      </div>`;
  const versionMarks = !editing && versions.length > 1 ? versionButtons(key, versions, { selected }) : "";
  const titleSuffix = historical ? ` · 第 ${selected.version} 版（只读）` : editing ? " · 编辑" : "";
  const meta = [step?.name, OUTPUT_STATUS[selected.status], selected.by, formatTime(selected.createdAt)].filter(Boolean).join(" · ");
  const bodyHtml = editing
    ? `<div class="reader-body reader-edit">
        <p class="hint">全屏编辑 Markdown，可滚动查看全文。保存后仍需在工作台点「确认」才会进入下一步。</p>
        <textarea id="readerEditBody" class="reader-edit-area" maxlength="200000">${esc(draft || latest.bodyMd || "")}</textarea>
      </div>`
    : `<div class="reader-body">${markdown(selected.bodyMd)}</div>`;
  host.innerHTML = `<div class="reader-bar"><div><p class="muted small">${esc(d.title)}</p><h2 id="readerTitle">${esc(selected.title + titleSuffix)}</h2><p class="hint">${esc(meta)}</p>${versionMarks}</div>${actions}</div>${bodyHtml}`;
  if (editing) {
    const area = $("#readerEditBody", host);
    area?.focus();
    area?.addEventListener("input", () => {
      if (state.docEdit?.key === key) state.docEdit = { ...state.docEdit, body: area.value };
    });
  } else {
    const body = host.querySelector(".reader-body");
    if (body) body.scrollTop = scroll;
    paintFlowcharts(host);
  }
}

function handoffSummaryFromBody(bodyMd = "") {
  const body = String(bodyMd || "");
  const matchers = [
    /##\s*当前阶段与结论\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*方案概述\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*目标与边界\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*(?:执行)?摘要\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
    /##\s*概述\s*\n+([\s\S]*?)(?=\n##\s|$)/i,
  ];
  let chunk = "";
  for (const re of matchers) {
    const hit = body.match(re)?.[1]?.trim();
    if (hit) { chunk = hit; break; }
  }
  if (!chunk) chunk = body.replace(/^#[^\n]*\n+/, "").trim();
  const sub = chunk.match(/###\s*[^\n]+\n+([\s\S]*?)(?=\n###\s|$)/);
  if (sub?.[1]?.trim() && /^#{1,6}\s/.test(chunk)) chunk = sub[1];
  const cleaned = chunk
    .replace(/^#{1,6}\s+[^\n]*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/`{1,3}[^`]*`{1,3}/g, " ")
    .replace(/[*_~>|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > 120 ? `${cleaned.slice(0, 120)}…` : cleaned;
}

function bannerFor(d, step) {
  const latest = (d.outputs || []).filter((o) => o.stepId === d.stepId).at(-1);
  if (d.publication) {
    const { platform, status, canSync } = d.publication;
    const title = `${platform} · ${STATUS_LABEL[status]}`;
    if (status === "rejected") return { tone: "returned", title, text: "请在创作者后台核对审核原因，修改后再提交。" };
    const text = !canSync ? "平台已收到投稿，请在创作者后台核对状态，不要重复发布。"
      : status === "published" ? "审核已通过，正在同步公开链接。无需重新发布。"
      : "等待平台审核，审核通过后自动同步公开链接并完成任务。无需重复发布。";
    return { tone: status === "published" ? "done" : "running", title, text };
  }
  if (d.draftError && (d.status === "running" || d.status === "queued")) {
    return { tone: "error", title: `没能开始「${step.name}」`, text: `${d.draftError}。可以点「重试」，或换一位负责人。` };
  }
  if (String(d.expectedOutcome || "").startsWith("循环") && d.status === "queued") {
    return { tone: "", title: `循环中 · ${step.name}`, text: `${d.expectedOutcome}。上一轮结果在左侧，到点自动再跑，不用确认。` };
  }
  switch (d.status) {
    case "wait_you":
      if (d.publishReview) {
        const { platform, connected, version } = d.publishReview;
        return {
          tone: "wait_you", title: `待确认发布 · ${platform}`,
          text: connected ? `第 ${version} 版已交稿。点「确认发布到${platform}」核对账号和正文，取得链接后自动完成。`
            : `请先连接${platform}账号，再回到这里核对并发布。`,
        };
      }
      if (step.role === "decision") return { tone: "wait_you", title: "等你处理 · 立项", text: "读完调研报告，决定做不做、按什么方向做。" };
      if (step.role === "acceptance") return { tone: "wait_you", title: "等你处理 · 验收", text: "对照需求文档的验收标准逐条检查。" };
      {
        const body = latest?.bodyMd || "";
        if (shellSourcePendingFromBody(body) || figmaAuthPendingFromBody(body)) {
          const bits = [];
          if (shellSourcePendingFromBody(body)) bits.push("点选壳层真源（任务列表 / 初批审核 / 终审导出）");
          if (figmaAuthPendingFromBody(body)) bits.push("点「去授权 Figma」→ 浏览器 Allow →「已授权，继续」");
          return {
            tone: "wait_you",
            title: `等你裁定 · ${step.name}`,
            text: `严格档停工待你拍板：${bits.join("；")}。都在下方会话「点选回复」里完成。`,
          };
        }
        const pendingSubs = (d.subtasks || []).filter((t) =>
          t.state === "waiting_approval" || t.state === "submitted" || t.state === "verifying");
        const blockedSubs = (d.subtasks || []).filter((t) => t.state === "blocked");
        if (step.role === "build" && (pendingSubs.length || blockedSubs.length)) {
          const who = pendingSubs.map((t) => t.assignee).filter(Boolean).join("、");
          const board = (d.subtasks || []).map((t) => {
            const role = /前端|界面|UI/i.test(t.title || "") ? "前端" : /后端|API|服务/i.test(t.title || "") ? "后端" : (t.assignee || "子任务");
            const st = t.state === "waiting_approval" || t.state === "submitted" || t.state === "verifying"
              ? "待验收"
              : t.state === "blocked" ? "待修" : t.state === "in_progress" || t.runId ? "执行中" : t.state === "ready" ? "排队" : (t.state || "");
            return `${t.assignee ? `${t.assignee}·` : ""}${role} ${st}`;
          }).filter(Boolean).join(" / ");
          const lead = pendingSubs.length
            ? `${who || "前后端"}已交稿待验收。`
            : `${blockedSubs.map((t) => t.assignee).filter(Boolean).join("、") || "子任务"}失败待修。`;
          const next = pendingSubs.length
            ? "先点「一键启动前后端」或分别启动 → 打开预览走主路径 → 读交付说明；通过后点「验收子任务并汇总」，失败项可回「改下吧」重跑。只开前端不开后端时登录会 HTTP 500。"
            : "点子任务旁「修复」只重跑待修复项；或点「查看执行」看失败原因。";
          return {
            tone: "wait_you",
            title: `等你处理 · ${step.name}`,
            text: `${lead}${board ? `进度：${board}。` : ""}${next}`,
          };
        }
        if (step.role === "build") {
          const tip = d.runPreview?.tip ? `可运行：${d.runPreview.tip}` : "请打开工作区核对工程路径与启动方式。";
          const summary = handoffSummaryFromBody(body);
          const title = `「${latest?.title || step.output?.name || step.name}」${latest?.version > 1 ? `第 ${latest.version} 版` : ""}已交来`;
          return {
            tone: "wait_you",
            title: `等你处理 · ${step.name}`,
            text: summary
              ? `${title}。结论：${summary} ${tip}`
              : `${title}。${tip} 确认无误后进入「${d.next?.name || "审查"}」。`,
          };
        }
        const summary = handoffSummaryFromBody(body);
        const title = `「${latest?.title || step.output?.name || step.name}」${latest?.version > 1 ? `第 ${latest.version} 版` : ""}已交来`;
        return {
          tone: "wait_you",
          title: `等你处理 · ${step.name}`,
          text: summary ? `${title}。汇总：${summary}` : `${title}，请确认；细节见讨论区交接说明。`,
        };
      }
    case "running": {
      if (d.returned || (latest?.status === "returned" && latest.stepSeq === d.seq)) {
        return {
          tone: "running",
          title: `执行中 · ${step.name} · ${d.owner?.name || ""}`,
          text: `正在按退回意见修改：${d.returned?.reason || latest?.returnReason || ""}`,
        };
      }
      // Live progress merges into the same status strip; keep title short.
      const live = (d.subtasks || []).filter((t) => t.runId || t.state === "in_progress");
      const waiting = (d.subtasks || []).filter((t) => t.state === "ready" && !t.runId);
      const who = live.map((t) => t.assignee).filter(Boolean).join("、")
        || d.owner?.name
        || "";
      return {
        tone: "running",
        title: `执行中 · ${step.name} · ${who}`,
        text: waiting.length && !live.length
          ? `子任务在排队（同目录写锁一次只能跑一个）。`
          : `交「${step.output?.name || step.name}」后会出现在左侧。`,
      };
    }
    case "queued":
      return { tone: "", title: `排队中 · ${step.name}`, text: "工作目录空出后自动开始，不用手动派活。" };
    case "paused":
      return {
        tone: "",
        title: `已暂停 · ${step.name}`,
        text: /设计|原型|UI|稿/i.test(String(step?.name || ""))
          ? "不会自动跑。点绿色「继续」，或发「重新跑一下」：先可点 HTML 验交互 → 再 Figma 定稿并挂 Prototype。换 Figma 账号先点「去授权 Figma」。"
          : "不会自动跑。点绿色「继续」或发「重新跑一下」才会重新开跑本步。",
      };
    case "returned":
      return { tone: "returned", title: `被打回 · ${step.name}`, text: d.returned?.reason || "按打回原因修改后再提交。" };
    case "dropped":
      return { tone: "", title: "已结束 · 不做", text: "调研报告和决定保留在产出物里。" };
    default:
      return { tone: "done", title: "已完成", text: "所有产出物都保留在下面。" };
  }
}

function outputCard({ d, stepMeta, versions, latest, key, waiting, editable }) {
  const edited = latest.updatedAt && latest.createdAt && latest.updatedAt !== latest.createdAt;
  const meta = [
    stepMeta?.name || "",
    latest.by || "",
    formatTime(latest.createdAt),
    edited ? `编辑过 ${formatTime(latest.updatedAt)}` : "",
  ].filter(Boolean).join(" · ");
  const buildDocHints = stepMeta?.role === "build"
    ? `<p class="hint doc-card-meta">应含：改动 · 工程与模块结构 · 可运行入口 · 部署与验证 · 测试结果</p>`
    : "";
  return `<article class="doc-card${waiting ? " current" : ""}">
    <button type="button" class="doc-card-main" data-read="${esc(key)}" aria-label="${esc(`放大阅读：${latest.title}`)}">
      <div class="doc-card-top">
        <span class="muted small">${esc(stepMeta?.name || latest.stepId || "")}</span>
        <span class="badge ${esc(latest.status)}">${esc(latest.status === "waiting" && d.publication ? STATUS_LABEL[d.status] : OUTPUT_STATUS[latest.status] || latest.status)}</span>
      </div>
      <div class="doc-card-title">
        <span class="name">${esc(latest.title)}</span>
        ${versions.length > 1 ? `<small>第 ${latest.version} 版</small>` : ""}
      </div>
      <p class="hint doc-card-meta">${esc(meta)}</p>
      ${buildDocHints}
      <p class="doc-card-hint">点击放大阅读全文</p>
    </button>
    ${versionButtons(key, versions)}
    <div class="doc-card-actions">
      ${editable ? `<button type="button" class="btn primary" data-edit-doc="${esc(key)}">编辑</button>` : ""}
      <button type="button" class="btn" data-read="${esc(key)}">放大阅读</button>
      ${stepMeta?.role === "build" ? `<button type="button" class="btn" data-open-delivery=".">打开工作区</button>` : ""}
    </div>
  </article>`;
}

const CURRENT_STEP_STATE = {
  running: "进行中",
  queued: "排队中",
  paused: "已暂停",
  returned: "被打回",
  wait_you: "等你处理",
};

/** Placeholder for the current step before it has handed anything in this round. */
function currentStepCard(d, step) {
  const flow = d.flow;
  const outputs = d.outputs || [];
  const index = flow.steps.findIndex((s) => s.id === d.stepId);
  const prev = [...outputs].reverse().find((o) => flow.steps.findIndex((s) => s.id === o.stepId) < index && (o.status === "accepted" || o.status === "delivered"));
  const next = d.next ? flow.steps.find((s) => s.id === d.next.stepId) : null;
  const who = HUMAN_ROLES.has(step.role) ? "由你处理" : `由${d.owner?.name || "负责人"}交付`;
  const versions = outputs.filter((o) => o.stepId === d.stepId);
  const latest = versions.at(-1);
  const key = `${d.id}:${d.stepId}`;
  const flowLine = [
    prev ? `上一步交来「${prev.title}」` : (d.materials || []).length ? "上一步交来：你提供的资料" : "从这一步开始",
    next ? `交出后进入「${next.name}」` : "",
  ].filter(Boolean).join(" · ");
  return `<article class="doc-card current pending">
    <div class="doc-card-main static">
      <div class="doc-card-top">
        <span class="muted small">${esc(step.name || d.stepId)} · 当前步骤</span>
        <span class="badge ${esc(d.status)}">${esc(CURRENT_STEP_STATE[d.status] || "进行中")}</span>
      </div>
      <div class="doc-card-title"><span class="name">${esc(step.output?.name || step.name)}</span></div>
      <p class="hint doc-card-meta">${esc(who)}${d.status === "running" ? "，交稿后会出现在这里" : ""}</p>
      <p class="hint doc-card-meta">${esc(flowLine)}</p>
      ${versionButtons(key, versions, { pending: true })}
      ${latest && latest.stepSeq !== d.seq ? `<p class="hint doc-card-meta">上面是上一轮的稿，这一轮还没有新的待确认汇总。</p>` : ""}
    </div>
    ${latest ? `<div class="doc-card-actions"><button type="button" class="btn" data-read="${esc(key)}">看上一版</button></div>` : ""}
  </article>`;
}

function subtaskStatus(t) {
  // Prefer durable work-item state over a leftover runId — finished children must
  // never keep showing「执行中」after the agent has stopped.
  if (t.state === "completed" || t.state === "accepted") return { cls: "done", label: "已完成" };
  if (t.state === "waiting_approval" || t.state === "submitted" || t.state === "verifying") {
    return { cls: "wait_you", label: "待验收" };
  }
  if (t.state === "blocked") return { cls: "returned", label: "待修复" };
  if (t.state === "cancelled") return { cls: "returned", label: "已停止" };
  if (t.state === "in_progress" || t.runId) return { cls: "running", label: "执行中" };
  if (t.state === "ready") return { cls: "queued", label: "排队中" };
  return { cls: "", label: t.state || "待开始" };
}

function startCommandPorts(row) {
  if (Array.isArray(row?.ports) && row.ports.length) {
    return row.ports.map(Number).filter((port) => port === 8100 || port === 5173);
  }
  if (row?.kind === "stack" || /前后端|dev:stack/i.test(String(row?.label || ""))) return [8100, 5173];
  if (row?.kind === "backend" || /后端|:8100/i.test(String(row?.label || ""))) return [8100];
  if (row?.kind === "frontend" || /前端|:5173/i.test(String(row?.label || ""))) return [5173];
  return [];
}

function startCommandRunning(row) {
  const ports = startCommandPorts(row);
  if (!ports.length) return false;
  return ports.every((port) => state.localDevStatus[String(port)]);
}

function startCommandActionLabel(row, running) {
  if (!running) return row.label;
  if (row.kind === "stack" || /前后端/i.test(row.label)) return "重启前后端";
  if (row.kind === "backend" || /后端/i.test(row.label)) return "重启后端 :8100";
  if (row.kind === "frontend" || /前端/i.test(row.label)) return "重启前端 :5173";
  return `重启 · ${row.label.replace(/^启动/, "").trim() || "服务"}`;
}

function startCommandStopLabel(row) {
  if (row.kind === "stack" || /前后端/i.test(row.label)) return "停止前后端";
  if (row.kind === "backend" || /后端/i.test(row.label)) return "停止后端";
  if (row.kind === "frontend" || /前端/i.test(row.label)) return "停止前端";
  return "停止";
}

async function refreshLocalDevStatus({ quiet = true, repaint = true } = {}) {
  const starts = state.detail?.runPreview?.startCommands || [];
  const ports = [...new Set(starts.flatMap((row) => startCommandPorts(row)))];
  if (!ports.length) {
    state.localDevStatus = {};
    return;
  }
  if (typeof api().devStatus !== "function") return;
  try {
    const res = await api().devStatus({ ports });
    state.localDevStatus = res?.status && typeof res.status === "object" ? res.status : {};
    if (repaint && state.view === "item") renderItemWorkbench();
  } catch (error) {
    if (!quiet) toast(`探测本地服务失败：${errorMessage(error)}`, true);
  }
}

function buildPreviewCard(d, step) {
  if (!(step.role === "build" || step.role === "review" || step.role === "acceptance")) return "";
  const preview = d.runPreview;
  const root = preview?.workspaceRoot || deliveryWorkspaceRoot(d);
  const entries = preview?.entries || [];
  const starts = preview?.startCommands || [];
  if (!root && !entries.length && !starts.length) return "";
  const openBtns = [
    root ? `<button type="button" class="btn sm" data-open-delivery="." title="${esc(root)}">打开工作区</button>` : "",
    ...entries.slice(0, 4).map((entry) =>
      `<button type="button" class="btn sm" data-open-delivery="${esc(entry.path)}" title="${esc(entry.path)}">${esc(entry.label)}</button>`),
  ].filter(Boolean).join("");
  const runBtns = [
    ...starts.flatMap((row, i) => {
      const running = startCommandRunning(row);
      const action = running ? "restart" : "start";
      const label = startCommandActionLabel(row, running);
      const title = running
        ? `已在运行 · ${row.cwd} · ${row.command}`
        : `${row.cwd} · ${row.command}`;
      const primary = `<button type="button" class="btn sm primary" data-run-dev="${i}" data-run-action="${action}" title="${esc(title)}">${esc(label)}</button>`;
      if (!running) return [primary];
      return [
        primary,
        `<button type="button" class="btn sm" data-run-dev="${i}" data-run-action="stop" title="停止占用端口 ${esc(startCommandPorts(row).join("/"))}">${esc(startCommandStopLabel(row))}</button>`,
      ];
    }),
    preview?.previewUrl
      ? `<button type="button" class="btn sm" data-open-delivery="${esc(preview.previewUrl)}" title="${esc(preview.previewUrl)}">打开预览</button>`
      : "",
    preview?.tip
      ? `<button type="button" class="btn sm ghost" data-copy-start-cmd title="${esc(preview.tip)}">复制说明</button>`
      : "",
  ].filter(Boolean).join("");
  const tip = preview?.tip
    ? `<p class="hint" style="margin:0">本地联调：已启动的服务会显示「重启 / 停止」。优先「一键启动前后端」，再打开预览。只开前端时登录会 HTTP 500。</p>`
    : `<p class="hint" style="margin:0">打开工程后按 README 启动。当前没有一键云部署；本地预览靠终端启动 + 浏览器打开。</p>`;
  return `<section class="stack build-preview">
    <span class="section-label">开发交付 · 工程与本地运行</span>
    <div class="handoff-card-actions">${openBtns || `<span class="muted small">尚未扫描到 frontend/backend 目录</span>`}</div>
    ${runBtns ? `<div class="handoff-card-actions">${runBtns}</div>` : ""}
    ${tip}
  </section>`;
}

function stepExtras(d, step) {
  const preview = buildPreviewCard(d, step);
  const subtasks = (d.subtasks || []).length ? `<section class="stack"><span class="section-label">子任务 · 同目录一次只能跑一个，全部完成后由负责人汇总</span>${d.subtasks.map((t) => {
    const st = subtaskStatus(t);
    const tip = t.runHeadline || "";
    const openRun = t.runId || t.lastRunId
      ? `<button type="button" class="btn ghost sm" data-open-run="${esc(t.runId || t.lastRunId)}" ${t.sessionId ? `data-open-session="${esc(t.sessionId)}"` : ""}>查看执行</button>`
      : "";
    const fixBtn = t.state === "blocked" && t.id
      ? `<button type="button" class="btn sm" data-retry-child="${esc(t.id)}" title="只重跑这个待修复子任务，不动已待验收的">修复</button>`
      : "";
    return `<div class="subtask">${avatarHtml(t.assignee || "")}<span class="grow min-0">${esc(t.assignee || "")}：${esc(t.title)}</span><span class="badge ${st.cls}" title="${esc(tip)}">${esc(st.label)}</span>${openRun}${fixBtn}</div>`;
  }).join("")}</section>` : "";
  const criteria = d.acceptance || [];
  const checked = criteria.filter((_, i) => state.checks[`${d.id}:${i}`]).length;
  const acceptance = step.role === "acceptance" && d.status === "wait_you"
    ? `<section class="stack"><span class="section-label">验收清单（来自需求文档的验收标准）· 已勾选 ${checked} / ${criteria.length}</span>${criteria.length ? criteria.map((c, i) => `<label class="check-row"><input type="checkbox" data-check="${i}" ${state.checks[`${d.id}:${i}`] ? "checked" : ""} />${esc(c)}</label>`).join("") : `<div class="empty-note">需求文档里没有找到「验收标准」小节，可以直接验收。</div>`}</section>`
    : "";
  return `${preview}${subtasks}${acceptance}`;
}

/** Left pane of the workbench, for every status: current step on top, earlier outputs below. */
function docPane(d, step) {
  const flow = d.flow;
  const versions = (d.outputs || []).filter((o) => o.stepId === d.stepId);
  const latest = versions.at(-1);
  const key = `${d.id}:${d.stepId}`;
  const waiting = latest?.status === "waiting" && d.status === "wait_you";
  const currentDelivered = latest && latest.stepSeq === d.seq && (latest.status === "accepted" || latest.status === "delivered");
  if (waiting && state.openDoc !== key) state.openDoc = key;
  const editable = waiting && step.confirm && !HUMAN_ROLES.has(step.role);
  const terminal = step.terminal || d.status === "done" || d.status === "dropped";
  const current = terminal
    ? ""
    : waiting || currentDelivered
      ? outputCard({ d, stepMeta: step, versions, latest, key, waiting, editable })
      : currentStepCard(d, step);
  const byStep = new Map();
  for (const output of d.outputs || []) {
    if (!byStep.has(output.stepId)) byStep.set(output.stepId, []);
    byStep.get(output.stepId).push(output);
  }
  const priorCards = flow.steps
    .filter((s) => (terminal || s.id !== d.stepId) && byStep.has(s.id))
    .map((s) => {
      const list = byStep.get(s.id) || [];
      const last = list.at(-1);
      if (!last) return "";
      return outputCard({
        d,
        stepMeta: s,
        versions: list,
        latest: last,
        key: `${d.id}:${s.id}`,
        waiting: false,
        editable: false,
      });
    })
    .filter(Boolean)
    .join("");
  // Any outputs whose stepId is not in the current flow (defensive).
  const known = new Set(flow.steps.map((s) => s.id));
  const orphanCards = [...byStep.entries()]
    .filter(([stepId]) => stepId !== d.stepId && !known.has(stepId))
    .map(([stepId, list]) => {
      const last = list.at(-1);
      if (!last) return "";
      return outputCard({
        d,
        stepMeta: { id: stepId, name: stepId },
        versions: list,
        latest: last,
        key: `${d.id}:${stepId}`,
        waiting: false,
        editable: false,
      });
    })
    .filter(Boolean)
    .join("");
  return `${current}${stepExtras(d, step)}
  ${priorCards || orphanCards ? `<div class="doc-card-list">
    <div class="item-pane-label" style="padding:4px 0 0">${terminal ? "全部产出物" : "更早的产出物"}</div>
    ${priorCards}${orphanCards}
  </div>` : `<div class="empty-note soft">还没有更早步骤的产出物可对照。</div>`}`;
}

function materialsTab(d) {
  const rows = (d.materials || []).map((m) => `<div class="material"><span class="kind ${esc(m.kind)}">${esc(MATERIAL_LABEL[m.kind])}</span><span>${esc(m.name)}</span><span class="muted small">${esc(m.addedByName || "")}${m.stepId ? ` · ${esc(d.flow.steps.find((s) => s.id === m.stepId)?.name || "")}` : " · 登记"}</span><button type="button" class="icon-btn" data-remove-material="${esc(m.id)}" aria-label="${esc(`移除资料：${m.name}`)}">✕</button></div>`).join("");
  return `<section class="stack">
    <p class="hint">你或员工补充的文件、链接、备注，会作为输入交给后续每一步。链接只交给员工参考，系统不会替你打开。</p>
    ${rows || `<div class="empty-note">还没有资料。可以补充访谈记录、竞品链接、截图或一句提醒。</div>`}
    <form class="row wrap" id="materialForm">
      <label>类型<select name="kind">${Object.entries(MATERIAL_LABEL).map(([k, v]) => `<option value="${k}" ${state.matKind === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="grow">内容<input name="name" maxlength="500" required placeholder="文件名、链接或一句话" /></label>
      <button class="btn" type="submit">添加资料</button>
    </form>
  </section>`;
}

function isHandoffCommentBody(body) {
  const text = String(body || "");
  return /已交出「/.test(text) && (/当前状态：|请点|你可以怎么|快捷回复|汇总：/.test(text));
}

function parseHandoffCommentParts(body) {
  const lines = String(body || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const title = lines.find((line) => line.startsWith("已交出")) || "已交稿";
  const summary = (lines.find((line) => line.startsWith("汇总：")) || "").replace(/^汇总：/, "");
  const statusIdx = lines.findIndex((line) => line.startsWith("当前状态："));
  const status = statusIdx >= 0
    ? [lines[statusIdx].replace(/^当前状态：/, ""), lines[statusIdx + 1] && !/^(请点|·|回「|注意)/.test(lines[statusIdx + 1]) ? lines[statusIdx + 1] : ""]
      .filter(Boolean).join("；")
    : "";
  const actions = lines.filter((line) => /^[·•\d]/.test(line) || /^回「/.test(line) || /^注意/.test(line));
  return { title, summary, status, actions };
}

function projectWorkspaceRoot(projectId) {
  const project = projects().find((entry) => entry.id === projectId);
  return project?.workspaces?.[0]?.rootPath || "";
}

/** Project bind first; fall back to detail.workspaceRoot (assignee default write dir). */
function deliveryWorkspaceRoot(d = state.detail) {
  return String(d?.workspaceRoot || projectWorkspaceRoot(d?.projectId) || "").trim();
}

function joinWorkspacePath(root, rel) {
  const base = String(root || "").replace(/\/+$/, "");
  const part = String(rel || "").replace(/^\/+/, "");
  if (!base) return part;
  if (!part) return base;
  return `${base}/${part}`;
}

/** Clickable delivery links for UI design handoffs (prototype pages + hi-fi folders). */
function deliveryViewLinks(d, step, bodyMd = "") {
  const uiStep = /设计|原型|UI|稿/i.test(String(step?.name || ""));
  if (!uiStep) return [];
  const text = String(bodyMd || waitingOutputBody(d) || "");
  const theme =
    (text.match(/默认落地风格[：:]\s*([A-Ea-e])/)?.[1]
      || text.match(/风格\s*([A-Ea-e])\s*[「"]/)?.[1]
      || text.match(/(?:已选|选定|风格)\s*([A-Ea-e])\b/)?.[1]
      || text.match(/选([A-Ea-e])/)?.[1]
      || text.match(/theme-([a-e])\b/i)?.[1]
      || "e").toLowerCase();
  const key = `${d.id}:${d.stepId}`;
  // Real layout: design-prototype/theme-<x>/index.html + screens/theme-<x>/ (Figma exports).
  // Never hardcode design-prototype/login.html or design-prototype/screens — those paths do not exist.
  const htmlEntry =
    (text.match(/`?(design-prototype\/theme-[a-e]\/index\.html)`?/i)?.[1]
      || text.match(/(?:可点\s*HTML|交互原型|原型入口)[^`\n]{0,40}`?(design-prototype\/[^\s`\n]+?\.(?:html?))`?/i)?.[1]
      || text.match(/`?(design-prototype\/theme-[a-e]\/[01][^`\s\n]*\.html)`?/i)?.[1]
      || `design-prototype/theme-${theme}/index.html`);
  const screenDir =
    text.match(/`?(screens\/theme-[a-e])\/?`?/i)?.[1]
    || `screens/theme-${theme}`;
  const styleDir = `styles/theme-${theme}`;
  const links = [
    { label: "放大阅读设计稿", kind: "read", value: key },
    { label: "打开交互原型", kind: "path", value: htmlEntry },
    { label: `Figma截图 ${theme.toUpperCase()}`, kind: "path", value: screenDir },
    { label: `风格参考 ${theme.toUpperCase()}`, kind: "path", value: styleDir },
  ];
  const pages = [
    ...text.matchAll(/`?(design-prototype\/theme-[a-e]\/[a-z0-9._\u4e00-\u9fff-]+\.html)`?/gi),
    ...text.matchAll(/`?(design-prototype\/[a-z0-9._-]+\.html)`?/gi),
  ]
    .map((m) => m[1])
    .filter((path, i, arr) => arr.indexOf(path) === i)
    .slice(0, 4);
  for (const page of pages) {
    const name = page.split("/").pop() || page;
    if (!links.some((link) => link.value === page)) {
      links.push({ label: name, kind: "path", value: page });
    }
  }
  const figmaUrls = [...text.matchAll(/https?:\/\/(?:[\w.-]+\.)?figma\.com\/[^\s)\]>'"]+/gi)]
    .map((m) => m[0].replace(/[.,;]+$/, ""))
    .filter((url, i, arr) => arr.indexOf(url) === i)
    .slice(0, 3);
  for (const url of figmaUrls) {
    links.unshift({ label: "打开 Figma", kind: "url", value: url });
  }
  return links;
}

function renderHandoffCard(body, d, step) {
  const parts = parseHandoffCommentParts(body);
  const views = deliveryViewLinks(d, step, body);
  const viewHtml = views.length
    ? `<div class="handoff-card-views">
        <div class="handoff-card-label">查看交付物</div>
        <div class="handoff-card-actions">${views.map((link) => (
          link.kind === "read"
            ? `<button type="button" class="quick-reply sm" data-read="${esc(link.value)}">${esc(link.label)}</button>`
            : `<button type="button" class="quick-reply sm" data-open-delivery="${esc(link.value)}" title="${esc(link.value)}">${esc(link.label)}</button>`
        )).join("")}</div>
      </div>`
    : "";
  return `<div class="handoff-card">
    <div class="handoff-card-title">${esc(parts.title)}</div>
    ${parts.status ? `<div class="handoff-card-status">${esc(parts.status)}</div>` : ""}
    ${parts.summary ? `<p class="handoff-card-summary">${esc(parts.summary)}</p>` : ""}
    ${viewHtml}
    <p class="handoff-card-note muted small">操作请用输入框上方「点选回复」</p>
  </div>`;
}

function logTab(d) {
  const step = d.flow.steps.find((s) => s.id === d.stepId) || { name: "", role: "" };
  const stepName = (id) => d.flow.steps.find((s) => s.id === id)?.name || id || "";
  const causeText = { start: "进入", move: "移到", pass: "通过，进入", reject: "打回到", route: "分配", split: "拆分" };
  const entries = [
    ...(d.events || []).map((e) => ({
      at: e.createdAt,
      kind: e.cause === "reject" ? "reject" : e.cause === "pass" ? "pass" : "",
      who: e.actor || "系统",
      meta: e.cause === "route" || e.cause === "split" ? `${causeText[e.cause]} · ${stepName(e.to)}` : `${causeText[e.cause] || e.cause}「${stepName(e.to)}」`,
      text: [e.cause === "route" && e.assignee ? `交给 ${e.assignee}` : "", e.reason || ""].filter(Boolean).join("。"),
      bubble: false,
      handoff: false,
    })),
    ...state.comments.map((c) => {
      const asked = c.authorKind === "human" && c.kind === "comment";
      const answered = asked && state.comments.some((r) => r.replyTo === c.id);
      const question = c.replyTo ? state.comments.find((q) => q.id === c.replyTo) : null;
      const handoff = c.authorKind !== "human" && isHandoffCommentBody(c.body);
      return {
        at: c.createdAt,
        kind: handoff ? "handoff" : c.kind === "reply" ? "reply" : "",
        who: c.authorKind === "human" ? "你" : employeeName(c.authorId) || "员工",
        meta: handoff ? "交稿" : c.kind === "note" ? "备注" : c.kind === "reply" ? `回复${question ? `「${clipText(question.body, 14)}」` : ""}` : "提问",
        status: !asked ? "" : answered ? `<span class="reply-state ok">已回复</span>` : `<span class="reply-state none">未回复</span>`,
        hint: asked && !answered ? "没有收到回复。可再 @姓名 问一次；若刚弹出模型错误，先检查该员工模型余额/开通。" : "",
        text: c.body,
        bubble: true,
        mine: c.authorKind === "human",
        handoff,
      };
    }),
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const pending = state.pendingComment;
  if (pending) {
    entries.push({ at: pending.at, kind: "", who: "你", meta: pending.note ? "备注" : "提问", status: pending.note ? "" : pending.who ? `<span class="reply-state wait">等${esc(pending.who)}回复</span>` : `<span class="reply-state none">没人回复</span>`, text: pending.body, bubble: true, mine: true, handoff: false });
    if (pending.who) entries.push({ at: pending.at, kind: "typing", who: pending.who, meta: "正在回答", text: "正在看记录并回答…", bubble: true, handoff: false });
  }
  if (!entries.length) return `<div class="empty-note">还没有记录。</div>`;
  return `<section class="timeline">${entries.map((e) => {
    const content = e.handoff
      ? renderHandoffCard(e.text, d, step)
      : (e.text ? `<span class="event-text">${esc(e.text).replace(/\n/g, "<br>")}</span>` : "");
    const face = eventAvatar(e.who);
    return `<div class="event"><div class="rail-dot"><span class="dot ${e.kind}"></span><span class="line"></span></div><div class="body${e.bubble ? " bubble" : ""}${e.mine ? " mine" : ""}${e.kind === "reply" || e.kind === "handoff" ? " answer" : ""}${e.kind === "typing" ? " typing" : ""}${e.handoff ? " handoff" : ""}"><span class="event-head">${face}<span class="who-name">${esc(e.who)}</span> <span class="meta">${esc(e.meta)} · ${esc(formatTime(e.at))}</span>${e.status || ""}</span>${content}${e.hint ? `<span class="reply-hint">${esc(e.hint)}</span>` : ""}</div></div>`;
  }).join("")}</section>`;
}

function eventAvatar(who) {
  const name = String(who || "").trim();
  if (!name || name === "你" || name === "系统") return "";
  if (!PORTRAITS[name] && !employees().some((person) => person.displayName === name)) return "";
  return avatarHtml(name);
}

function waitingOutputBody(d) {
  return (d.outputs || []).filter((o) => o.stepId === d.stepId && o.status === "waiting").at(-1)?.bodyMd || "";
}

function publishAuthPendingFromBody(body) {
  return /没有(?:小红书|头条|今日头条)?账号|账号权限|去连接账号|needs_auth|创作者登录已失效|请先.*登录/i.test(
    String(body || ""),
  );
}

function figmaAuthPendingFromBody(body) {
  const text = String(body || "").slice(0, 4_000);
  if (/https?:\/\/([\w.-]+\.)?figma\.com\//i.test(text) && !/缺\s*Figma\s*授权|未授权|未见\s*Figma|needsAuth/i.test(text)) {
    return false;
  }
  return /缺\s*Figma\s*授权|Figma\s*MCP\s*缺可用授权|Figma\s*MCP\/?API\s*未授权|无\s*Figma\s*MCP|未见\s*Figma\s*MCP|Figma\s*工具不可用|无法(?:在)?本环境授权|请(?:先)?(?:去)?授权\s*Figma|浏览器里(?:点|点击)\s*Allow|去授权\s*Figma|needsAuth|仅\s*Cursor\s*Desktop/i
    .test(text);
}

function shellSourceAlreadySettledFromBody(body) {
  const text = String(body || "").slice(0, 3_500);
  return /壳层真源\*{0,2}\s*[：:]\s*\*{0,2}\s*(?:任务列表|初批审核|终审导出)/.test(text)
    || /负责人已裁定\s*[「"*]*(?:任务列表|初批审核|终审导出)/.test(text)
    || /壳层真源以[「"*]*(?:任务列表|初批审核|终审导出)/.test(text)
    || /已按裁定统一壳层|确认：壳层真源以/.test(text);
}

function shellSourcePendingFromBody(body) {
  if (shellSourceAlreadySettledFromBody(body)) return false;
  const text = String(body || "").slice(0, 3_500);
  return /(?:请(?:负责人)?裁定|待裁定|以哪(?:一)?页为准|品牌名.{0,12}互斥|导航壳.{0,12}互斥|不得擅自统一)/.test(text)
    && /壳层真源|02-任务列表|03-初批审核|04-终审导出|任务列表|初批审核|终审导出/.test(text);
}

function currentStepHandoff(d) {
  const versions = (d?.outputs || []).filter((output) => output.stepId === d.stepId && output.stepSeq === d.seq);
  return versions.at(-1) || null;
}

function pendingBuildSubtasks(d) {
  return (d.subtasks || []).filter((t) =>
    t.state === "waiting_approval" || t.state === "submitted" || t.state === "verifying");
}

function clarifyOptionsFromComments(d) {
  const comments = d.comments || [];
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const c = comments[i];
    if (!c || c.authorKind !== "employee") continue;
    const hit = String(c.body || "").match(/<!--\s*clarify-options:(\[[\s\S]*?\])\s*-->/);
    if (!hit?.[1]) continue;
    try {
      const raw = JSON.parse(hit[1]);
      if (!Array.isArray(raw)) return [];
      return raw
        .map((opt) => ({
          label: String(opt?.label || "").trim(),
          body: String(opt?.body || "").trim(),
          title: "按澄清选项回复",
          primary: true,
        }))
        .filter((opt) => opt.label && opt.body)
        .slice(0, 6);
    } catch {
      return [];
    }
  }
  return [];
}

/** Clickable owner replies for wait_you confirm steps — avoid typing 选E / 确认 by hand. */
function quickReplyOptions(d, step) {
  if (d.publication) return [];
  if (d.status !== "wait_you" || HUMAN_ROLES.has(step.role)) return [];
  if (d.publishReview) {
    const { connected, platform } = d.publishReview;
    return [
      connected
        ? { label: `确认发布到${platform}`, body: "确认发布", title: "先核对账号和正文，再对外发布", primary: true }
        : { label: `去连接${platform}账号`, body: "__connect_publish__", connectPublish: true, primary: true },
      { label: "改下吧", body: "改下吧" },
      { label: "退回…", body: "退回：", danger: true, fillOnly: true },
    ];
  }
  const clarify = clarifyOptionsFromComments(d);
  if (clarify.length) return clarify;
  const publishBodies = [
    waitingOutputBody(d),
    ...(state.comments || [])
      .slice(-12)
      .filter((c) => c.authorKind === "employee")
      .map((c) => c.body),
  ].join("\n");
  if ((d.status === "wait_you" || d.status === "running") && publishAuthPendingFromBody(publishBodies)) {
    if (!anyPublishChannelConnected()) {
      return [{
        label: "去连接账号",
        connectPublish: true,
        body: "__connect_publish__",
        title: "打开发布账号页登录小红书或头条",
        primary: true,
      }];
    }
    return [{
      label: "重新准备待审稿",
      body: "退回：请重新查询目标平台的账号，交付账号 ID 和可发布的正文 JSON 供我审核，不要发布。",
      title: "重新核对目标平台和文稿，不会直接发布",
      primary: true,
    }];
  }
  const waiting = (d.outputs || []).some((o) => o.stepId === d.stepId && o.status === "waiting");
  const pendingSubs = pendingBuildSubtasks(d);
  // Build split: children already submitted even if parent has no「waiting」output yet.
  if (!waiting && !(step.role === "build" && pendingSubs.length)) return [];
  const nextName = d.next?.name || "下一步";
  const uiStep = /设计|原型|UI|稿/i.test(String(step?.name || ""));
  const body = waitingOutputBody(d).slice(0, 4_000);
  const figmaAuthPending = figmaAuthPendingFromBody(body);
  const shellPending = shellSourcePendingFromBody(body);
  const assetsPending = /尚未落盘|待真实生成|图片文件尚未|待生成(?:高保真|图片|截图|原图)?|工作区内仍无/.test(body)
    && !/(?:已落盘|已真实生成|高保真已齐)/.test(body.match(/##\s*当前阶段与结论[\s\S]{0,900}/)?.[0] || "");
  const opts = [];
  // Build accept/reject live in the footer action bar — do not duplicate here.
  if (step.role === "build" && pendingSubs.length) {
    return [
      { label: "改下吧", body: "改下吧", title: "按讨论改子任务代码" },
      { label: "确认验收", body: "确认", title: "验收已交稿子任务并汇总", primary: true },
    ];
  }
  if (uiStep && (shellPending || figmaAuthPending)) {
    if (shellPending) {
      opts.push({
        label: "壳层：任务列表",
        body: "壳层：任务列表",
        title: "以 02-任务列表 为品牌/导航真源（仍在本步）",
        primary: !figmaAuthPending,
      });
      opts.push({
        label: "壳层：初批审核",
        body: "壳层：初批审核",
        title: "以 03-初批审核 为品牌/导航真源（仍在本步）",
      });
      opts.push({
        label: "壳层：终审导出",
        body: "壳层：终审导出",
        title: "以 04-终审导出 为品牌/导航真源（仍在本步）",
      });
    }
    if (figmaAuthPending) {
      opts.push({
        label: "去授权 Figma",
        body: "__authorize_figma__",
        title: "打开浏览器，登录并点 Allow（只需一次）",
        primary: true,
        authorizeFigma: true,
      });
      opts.push({
        label: "已授权，继续",
        body: "已授权，继续",
        title: "授权完成后继续本步 Figma 还原",
      });
    }
    opts.push({ label: "退回…", body: "退回：", title: "填写退回原因后发送", fillOnly: true, danger: true });
    return opts;
  }
  if (uiStep) {
    // Always offer re-auth on UI steps (seat/account switch); not only when body says 缺授权.
    opts.push({
      label: "去授权 Figma",
      body: "__authorize_figma__",
      title: "打开浏览器重新登录 Figma 并点 Allow（可换会员账号）",
      authorizeFigma: true,
    });
    const styleAlreadyPicked = /(?:风格\s*[A-Ea-e]|theme-[a-e]|选(?:择)?\s*[A-Ea-e]\b|design-prototype\/theme-[a-e])/i.test(body)
      || /可点\s*HTML|Figma|Prototype|Phase\s*[AB]/i.test(body);
    const waitingStyle = /等选风格|请选择风格|选风格|推荐默认/.test(body) && !styleAlreadyPicked;
    // 选A–E only before a style is locked; afterwards they just clutter the bar.
    if (waitingStyle || !styleAlreadyPicked) {
      for (const letter of ["A", "B", "C", "D", "E"]) {
        opts.push({
          label: `选${letter}`,
          body: `选${letter}`,
          title: `按风格 ${letter} 生成可点 HTML（仍在本步）`,
        });
      }
    }
    if (assetsPending) {
      opts.push({ label: "生成图片", body: "生成图片", title: "本步出静态高保真，不进下一步" });
      opts.push({
        label: `确认通过 → ${nextName}`,
        body: "确认通过",
        title: `跳过出图，直接进入「${nextName}」`,
        primary: true,
      });
    } else {
      if (styleAlreadyPicked) {
        opts.push({
          label: "交互没问题",
          body: "交互没问题",
          title: "确认 HTML 交互 OK，开始做 Figma 定稿 + Prototype",
        });
      }
      opts.push({
        label: `确认 → ${nextName}`,
        body: "确认",
        title: `本步过关，进入「${nextName}」（须 HTML + Figma Prototype 已齐）`,
        primary: true,
      });
    }
  } else {
    opts.push({
      label: `确认 → ${nextName}`,
      body: "确认",
      title: `本步过关，进入「${nextName}」`,
      primary: true,
    });
  }
  if (uiStep) {
    opts.push({
      label: "改交互/Figma…",
      body: "改交互：",
      title: "写清要改的跳转/弹窗/样式，发送后温砚会改 HTML 与 Figma",
      fillOnly: true,
    });
  } else {
    opts.push({ label: "改下吧", body: "改下吧", title: "按讨论改当前稿，仍在本步" });
  }
  opts.push({ label: "退回…", body: "退回：", title: "填写退回原因后发送", fillOnly: true, danger: true });
  return opts;
}

function discussComposer(d, step) {
  const respondent = d.respondent?.name || "";
  const canAskRevise = d.status === "wait_you" && respondent && !HUMAN_ROLES.has(step.role)
    && ((d.outputs || []).some((o) => o.stepId === d.stepId && o.status === "waiting")
      || (step.role === "build" && pendingBuildSubtasks(d).length > 0));
  const nextName = d.next?.name || "下一步";
  const uiStep = /设计|原型|UI|稿/i.test(String(step?.name || ""));
  const quick = quickReplyOptions(d, step);
  const quickHtml = quick.length
    ? `<div class="quick-replies" role="group" aria-label="快捷回复">
        <div class="quick-replies-head">
          <span class="quick-replies-label">点选回复</span>
          <span class="quick-replies-hint muted small">${d.publishReview ? "发布前会显示账号和完整正文" : "点一下即发送；「退回…」会先填入输入框"}</span>
        </div>
        <div class="quick-replies-row">${quick.map((opt) => {
          const cls = [
            "quick-reply",
            opt.primary ? "primary" : "",
            opt.danger ? "danger" : "",
          ].filter(Boolean).join(" ");
          const authAttr = opt.authorizeFigma ? " data-authorize-figma" : "";
          const publishAttr = opt.connectPublish ? " data-connect-publish" : "";
          return `<button type="button" class="${cls}" data-quick-reply="${esc(opt.body)}"${opt.fillOnly ? " data-quick-fill" : ""}${authAttr}${publishAttr} title="${esc(opt.title || opt.label)}" ${state.sendingComment || state.authorizingFigma ? "disabled" : ""}>${esc(opt.authorizeFigma && state.authorizingFigma ? "正在打开授权…" : opt.label)}</button>`;
        }).join("")}</div>
      </div>`
    : "";
  const bodyForHint = waitingOutputBody(d);
  const shellOrAuth = uiStep && (shellSourcePendingFromBody(bodyForHint) || figmaAuthPendingFromBody(bodyForHint));
  const inputLabel = d.publication
    ? "投稿已提交，可在这里留言。"
    : d.publishReview
    ? "输入「确认发布」核对稿件，或直接写修改意见。"
    : respondent
    ? (canAskRevise
      ? (shellOrAuth
        ? `或手动输入：壳层：任务列表 / 去授权后回「已授权，继续」`
        : uiStep
          ? `或手动输入：改交互：… / 交互没问题 / 确认进「${nextName}」 / 退回：原因`
          : `或手动输入：确认进「${nextName}」 / 改下吧 / 退回：原因`)
      : `问题默认由${respondent}回答，@姓名 可以换人；/note 只记备注。`)
    : "现在没有员工负责这一步，写 @姓名 指定谁来回答；/note 只记备注。";
  const placeholder = respondent
    ? (canAskRevise
      ? `回复${respondent}… 或点上方快捷项`
      : `问${respondent}…`)
    : (d.status === "wait_you" ? "写点意见，或大改退回原因…" : "@员工 补充说明…");
  return `${quickHtml}<label>${esc(inputLabel)}<span class="row compose-wrap"><input id="draftInput" class="grow" maxlength="2000" value="${esc(state.draft)}" placeholder="${esc(placeholder)}" autocomplete="off" ${state.sendingComment ? "disabled" : ""} /><div id="mentionMenu" class="mention-menu hidden" role="listbox" aria-label="选择数字人"></div><button type="button" class="btn" data-send ${state.sendingComment ? "disabled" : ""}>${state.sendingComment ? "发送中" : "发送"}</button></span></label>`;
}

function mentionMatch(input) {
  const pos = input.selectionStart ?? 0;
  const before = input.value.slice(0, pos);
  const found = before.match(/(?:^|[\s])@([^\s@]*)$/);
  if (!found) return null;
  const query = found[1] || "";
  const start = pos - query.length - 1;
  return { start, query, end: pos };
}

function mentionCandidates(query) {
  const q = String(query || "").trim().toLowerCase();
  return employees()
    .filter((e) => {
      const title = positionOf(e)?.title || "";
      return !q
        || e.displayName.toLowerCase().includes(q)
        || title.toLowerCase().includes(q);
    })
    .slice(0, 8);
}

function closeMentionMenu() {
  state.mention = { open: false, query: "", index: 0, start: -1 };
  const menu = $("#mentionMenu");
  if (menu) {
    menu.classList.add("hidden");
    menu.innerHTML = "";
  }
}

function renderMentionMenu() {
  const menu = $("#mentionMenu");
  const input = $("#draftInput");
  if (!menu || !input || !state.mention.open) {
    if (menu) {
      menu.classList.add("hidden");
      menu.innerHTML = "";
    }
    return;
  }
  const list = mentionCandidates(state.mention.query);
  if (!list.length) {
    menu.classList.remove("hidden");
    menu.innerHTML = `<div class="mention-empty">没有匹配的数字人</div>`;
    return;
  }
  if (state.mention.index >= list.length) state.mention.index = 0;
  menu.classList.remove("hidden");
  menu.innerHTML = list.map((e, i) => {
    const title = positionOf(e)?.title || "";
    return `<button type="button" class="mention-item${i === state.mention.index ? " on" : ""}" role="option" aria-selected="${i === state.mention.index}" data-mention-name="${esc(e.displayName)}"><b>${esc(e.displayName)}</b><small>${esc(title)}</small></button>`;
  }).join("");
}

function insertMention(name) {
  const input = $("#draftInput");
  if (!input || state.mention.start < 0) return;
  const start = state.mention.start;
  const end = input.selectionStart ?? start;
  const value = input.value;
  const next = `${value.slice(0, start)}@${name} ${value.slice(end)}`;
  input.value = next;
  state.draft = next;
  const cursor = start + name.length + 2;
  input.focus();
  input.setSelectionRange(cursor, cursor);
  closeMentionMenu();
}

function syncMentionFromInput(input) {
  if (!input || input.id !== "draftInput" || state.sendingComment) {
    closeMentionMenu();
    return;
  }
  const match = mentionMatch(input);
  if (!match) {
    closeMentionMenu();
    return;
  }
  state.mention = {
    open: true,
    query: match.query,
    index: state.mention.open ? state.mention.index : 0,
    start: match.start,
  };
  renderMentionMenu();
}

function actionBar(d, step) {
  if (d.publication && d.status !== "rejected") {
    return `<div class="foot-row"><span class="hint foot-hint">${esc(bannerFor(d, step).text)}</span></div>`;
  }
  let actions = "";
  let hint = "";
  const respondent = d.respondent?.name || "";
  const next = d.next ? d.flow.steps.find((s) => s.id === d.next.stepId) : null;
  const rejectTarget = step.onReject ? d.flow.steps.find((s) => s.id === step.onReject) : null;
  if (d.status === "wait_you") {
    if (d.publishReview) {
      hint = "「确认发布」会先打开预览，只有在预览中点击发布才会对外发送。";
    } else if (step.role === "decision") {
      actions = `<button type="button" class="btn sm primary" data-act="pass">立项，进入「${esc(next?.name || "下一步")}」</button><button type="button" class="btn sm danger" data-act="reject">继续调研</button><button type="button" class="btn sm" data-act="drop">不做了</button>`;
      hint = `立项后进入「${next?.name || "下一步"}」，${stepActor(next)} 「继续调研」退回调研并带上你的意见；「不做了」结束这项工作，报告保留。`;
    } else if (step.role === "acceptance") {
      const total = (d.acceptance || []).length;
      const checkedCount = (d.acceptance || []).filter((_, i) => state.checks[`${d.id}:${i}`]).length;
      const blocked = total > 0 && checkedCount < total;
      actions = `<button type="button" class="btn sm primary" data-act="pass" ${blocked ? "disabled" : ""}>${blocked ? `还有 ${total - checkedCount} 条没勾选` : "验收通过，完成"}</button><button type="button" class="btn sm danger" data-act="reject">打回「${esc(rejectTarget?.name || "上一步")}」</button>`;
      hint = "全部勾选后才能通过；打回的原因会写进下一次执行指令。";
    } else if (step.role === "build") {
      const pending = pendingBuildSubtasks(d);
      // Decision only here — open/run controls live once in the left「工程与本地运行」卡。
      if (pending.length) {
        actions = `<button type="button" class="btn sm primary" data-act="pass">验收子任务并汇总</button>
          <button type="button" class="btn sm danger" data-act="reject">退回重做</button>`;
        hint = `左侧可启动后端/前端并打开预览。核对通过后点「验收子任务并汇总」；缺文档或保真不对请退回。汇总稿出来后再确认进「${next?.name || "审查"}」。`;
      } else {
        const handoff = currentStepHandoff(d);
        if (handoff?.status === "waiting") {
          actions = `<button type="button" class="btn sm primary" data-act="pass">确认，进入「${esc(next?.name || "审查")}」</button>
            <button type="button" class="btn sm danger" data-act="reject">退回重做</button>`;
          hint = `左侧核对工程与本地预览；交付文档应含路径/模块/启动说明。能跑通后再确认进「${next?.name || "审查"}」。`;
        } else {
          actions = `<button type="button" class="btn sm primary" data-act="pass">重新汇总</button>
            <button type="button" class="btn sm danger" data-act="reject">退回重做</button>`;
          hint = "子任务已经齐了，但这一轮还没有新的待确认汇总稿。左侧已确认的是上一轮旧稿，不能拿它进审查。点「重新汇总」让负责人再交一版。";
        }
      }
    } else {
      actions = "";
      hint = /设计|原型|UI|稿/i.test(String(step?.name || ""))
        ? `当前在「${step.name}」等你处理。① 直接说调整点（如「改交互：登录后跳任务列表」）→ 温砚改 HTML/Figma 后刷新可见；②「交互没问题」→ 做 Figma 定稿；③「确认」进「${next?.name || "下一步"}」；④「重新跑一下」/「退回：原因」重做。`
        : `「确认」→ 过关进「${next?.name || "下一步"}」；「改下吧」→ 本步改稿；「退回：原因」/「重新跑一下」→ 打回重做。`;
    }
  } else if (d.status === "running" || d.status === "queued" || d.status === "paused") {
    const options = employees().map((e) => `<option value="${esc(e.id)}" ${e.id === d.owner?.id ? "selected" : ""}>${esc(e.displayName)} · ${esc(positionOf(e)?.title || "")}</option>`).join("");
    const rerunLabel = d.draftError ? "重试" : d.status === "paused" ? "继续" : "停止并重跑";
    const uiStep = /设计|原型|UI|稿/i.test(String(step?.name || ""));
    actions = `${d.status === "running" || d.status === "queued" ? `<button type="button" class="btn sm" data-open-run>查看执行</button>` : ""}
      <button type="button" class="btn sm primary" data-act="resume">${esc(rerunLabel)}</button>
      ${d.status === "paused" ? "" : `<button type="button" class="btn sm" data-act="pause">暂停</button>`}
      ${uiStep ? `<button type="button" class="btn sm" data-authorize-figma ${state.authorizingFigma ? "disabled" : ""}>${state.authorizingFigma ? "正在打开授权…" : "去授权 Figma"}</button>` : ""}
      ${HUMAN_ROLES.has(step.role) ? "" : `<label class="owner-inline"><span>负责人</span><select id="reassignSelect">${options}</select></label>`}`;
    hint = d.status === "queued"
      ? "前一个任务交付后自动开始；也可点「停止并重跑」立刻重开。"
      : d.status === "paused"
        ? (uiStep
          ? "已暂停：点绿色「继续」或发「重新跑一下」才会真的重开跑（先可点 HTML → Figma 定稿 + Prototype）。仅发闲聊不会开跑。换账号先「去授权 Figma」。"
          : "已暂停：点绿色「继续」或发「重新跑一下」才会重新开跑本步；仅发闲聊不会开跑。")
        : (uiStep
          ? "执行中可发消息。卡住点「停止并重跑」或发「重新跑一下」。换 Figma 账号/席位点「去授权 Figma」。"
          : "执行中可发消息。卡住点「停止并重跑」或发「重新跑一下」。");
  } else if (d.status === "rejected") {
    actions = `<button type="button" class="btn" data-act="reject">退回修改</button>`;
    hint = "请根据审核原因修改稿件。";
  } else if (d.status === "returned") {
    const uiStep = /设计|原型|UI|稿/i.test(String(step?.name || ""));
    actions = `<button type="button" class="btn sm primary" data-act="resume">按打回原因重新开跑</button>
      ${uiStep ? `<button type="button" class="btn sm" data-authorize-figma ${state.authorizingFigma ? "disabled" : ""}>${state.authorizingFigma ? "正在打开授权…" : "去授权 Figma"}</button>` : ""}`;
    hint = uiStep
      ? "被打回了：点「按打回原因重新开跑」或发「重新跑一下」。严格档顺序：可点 HTML → Figma 定稿 + Prototype。"
      : "被打回了：点「按打回原因重新开跑」或发「重新跑一下」。";
  } else {
    actions = `<span class="grow muted">${d.status === "dropped" ? "已决定不做。" : "已完成。"}</span><button type="button" class="btn sm" data-act="reopen">${d.status === "dropped" ? "重新考虑" : "重新打开"}</button>`;
  }
  // One compact row: actions + owner + hint (hint truncates; full text in title).
  if (!actions && !hint) return "";
  return `<div class="foot-row"${hint ? ` title="${esc(hint)}"` : ""}>
    ${actions ? `<div class="actions">${actions}</div>` : ""}
    ${hint ? `<span class="hint foot-hint">${esc(hint)}</span>` : ""}
  </div>`;
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

async function openItem(id) {
  state.selectedId = id;
  state.tab = "log";
  state.draft = "";
  state.docEdit = null;
  state.readerEdit = false;
  state.reader = null;
  state.editingItem = "";
  state.editDraft = null;
  sessionStorage.setItem("forgeCompany.selectedId", id);
  await loadDetail(id);
  if (state.selectedId === id) showPage("item");
}

function backToBoard() {
  state.docEdit = null;
  state.readerEdit = false;
  state.editingItem = "";
  state.editDraft = null;
  state.reader = null;
  const back = ["overview", "work", "projects", "board"].includes(state.returnView) ? state.returnView : "board";
  showPage(back);
}

function rememberItemDraft(event) {
  if (event.target?.id === "draftInput") {
    state.draft = event.target.value;
    return;
  }
  if ((event.target?.id === "docEditBody" || event.target?.id === "readerEditBody") && state.docEdit) {
    state.docEdit = { ...state.docEdit, body: event.target.value };
    return;
  }
  const form = event.target.closest?.("#itemEditForm");
  if (!form || state.editingItem !== state.detail?.id) return;
  state.editDraft = {
    title: form.elements.title.value,
    problem: form.elements.problem.value,
    expectedOutcome: form.elements.expectedOutcome.value,
  };
}

async function saveItemEdits() {
  const d = state.detail;
  const form = $("#itemEditForm");
  if (!d || !form) return;
  const title = form.elements.title.value.trim();
  const problem = form.elements.problem.value.trim();
  const expectedOutcome = form.elements.expectedOutcome.value.trim();
  if (!title || !problem || !expectedOutcome) {
    toast("标题、问题和预期结果都要填", true);
    return;
  }
  try {
    await run("保存", () => invoke(METHODS.updateItem, { workItemId: d.id, title, problem, expectedOutcome }));
    state.editingItem = "";
    state.editDraft = null;
    toast("已保存。");
    await loadAll();
  } catch {}
}

async function removeItem() {
  const d = state.detail;
  if (!d) return;
  if (!window.confirm(`从看板删除「${d.title}」？调研记录还留着，只是这张卡片不再显示。`)) return;
  try {
    await run("删除", () => invoke(METHODS.removeItem, { workItemId: d.id }));
    state.selectedId = "";
    state.detail = null;
    state.editingItem = "";
    state.editDraft = null;
    state.docEdit = null;
    sessionStorage.removeItem("forgeCompany.selectedId");
    toast("已从看板删除，调研记录还留着。");
    await loadAll();
    showPage("board");
  } catch {}
}

async function saveDocEdit() {
  const d = state.detail;
  const edit = state.docEdit;
  if (!d || !edit) return;
  const field = $("#readerEditBody") || $("#docEditBody");
  const bodyMd = (field?.value ?? edit.body).trim();
  if (!bodyMd) return toast("正文不能为空", true);
  try {
    await run("保存产出物", () => invoke(METHODS.act, {
      workItemId: d.id,
      action: "revise",
      actorId: ACTOR,
      expectedSeq: d.seq,
      bodyMd,
    }));
    state.docEdit = null;
    state.readerEdit = false;
    toast("已保存修改。确认无误后再点「确认」。");
    await loadDetail(d.id);
    refreshItemView();
    if (state.reader) renderReader();
  } catch {}
}

async function act(action, extra = {}) {
  const d = state.detail;
  if (!d) return;
  if (state.docEdit) {
    toast("先保存或取消产出物编辑", true);
    return;
  }
  const reason = state.draft.trim();
  if (action === "reject" && !reason) {
    toast("退回或打回要先在上面写原因", true);
    $("#draftInput")?.focus();
    return;
  }
  if (action === "continue" && !reason) {
    toast("继续要先写明选择，例如：选A", true);
    $("#draftInput")?.focus();
    return;
  }
  const checked = (d.acceptance || []).map((_, i) => i).filter((i) => state.checks[`${d.id}:${i}`]);
  const label = { pass: "提交", reject: "退回", continue: "继续", drop: "结束", pause: "暂停", resume: "重跑", reassign: "换人", reopen: "重新打开" }[action];
  try {
    const result = await invoke(METHODS.act, { workItemId: d.id, action, actorId: ACTOR, expectedSeq: d.seq, reason: reason || undefined, checked, ...extra }).catch((error) => {
      // Someone (or the system) moved the item since the drawer was drawn: show where it is now.
      const moved = /moved to step (\S+)/.exec(errorMessage(error));
      if (moved) {
        const where = d.flow.steps.find((s) => s.id === moved[1])?.name || moved[1];
        toast(`没执行：这项刚被推进到「${where}」，已刷新成最新状态，请再看一眼。`, true);
        void loadAll();
      } else {
        toast(`${label}失败：${errorMessage(error)}`, true);
      }
      throw error;
    });
    state.draft = "";
    const messages = {
      pass: result?.awaitingHandoff
        ? "这一轮还没有新稿。已让负责人重新汇总，交来后再确认进审查。"
        : result?.integrating
        ? "子任务已验收，负责人正在汇总完整交付文档（含路径/模块/启动方式）；汇总交来后再确认进审查。"
        : result?.acceptedChildren
          ? "子任务已验收。"
          : (d.next ? `已进入「${d.next.name}」，${stepActor(d.flow.steps.find((s) => s.id === d.next.stepId))}` : "已通过。"),
      reject: "已退回，原因会写进下一次执行指令。",
      continue: "已按你的选择继续，员工在同一步推进下一阶段。",
      drop: "已结束这项工作，报告保留。",
      pause: "已暂停。",
      resume: "已停止当前执行并重新开跑。",
      reassign: "已换负责人。",
      reopen: "已重新打开。",
    };
    toast(messages[action] || "已提交");
    // Don't await the full board reload before the click "lands" — 7 RPCs + detail
    // felt like the button hung. Refresh in background after the act returns.
    if (state.view === "item" && state.selectedId) {
      if (state.tab !== "materials") state.tab = "log";
      void loadDetail(state.selectedId).then(() => {
        refreshItemView();
        if (state.detail) {
          $("#pageTitle").textContent = state.detail.title || PAGE_TEXT.item[0];
          $("#pageSub").textContent = `${projectTitle(state.detail.projectId)} · ${state.detail.flow?.name || "流程"}`;
        }
      });
    }
    void loadAll();
  } catch {}
}

// ─── overview ───────────────────────────────────────────────────────────

function renderOffice() {
  const staff = employees();
  $("#officeCount").textContent = staff.length;
  const groups = new Map();
  for (const person of staff) {
    const department = departmentOf(person)?.name || "未分组";
    if (!groups.has(department)) groups.set(department, []);
    const meeting = state.gatherings.find((m) => m.status === "live" && m.participantIds.includes(person.id));
    const tasks = (state.board?.items || []).filter((i) => i.assigneeId === person.id && !["done","dropped"].includes(i.status));
    const task = tasks.find((i) => i.status === "running") || tasks[0];
    const status = meeting ? (meeting.roundCount ? "参会" : "待开会") : task ? STATUS_LABEL[task.status] || "负责中" : "空闲";
    const link = meeting ? `data-gather-open="${esc(meeting.id)}"` : task ? `data-open="${esc(task.id)}"` : `data-edit-employee="${esc(person.id)}"`;
    groups.get(department).push(`<button class="officeDesk" type="button" ${link}>
      ${avatarHtml(person.displayName, positionOf(person)?.title || "", true)}
      <strong>${esc(person.displayName)}</strong><small>${esc(positionOf(person)?.title || "")}</small>
      <span class="officeStatus">${esc(status)}</span>
      <span>${esc(meeting?.topic || task?.title || "查看员工资料")}</span></button>`);
  }
  $("#officeFloor").innerHTML = [...groups].map(([name, desks]) =>
    `<section class="card"><h2>${esc(name)} · ${desks.length}</h2><div class="officeDesks">${desks.join("")}</div></section>`
  ).join("") || '<button class="btn" data-nav="organization">去组织招聘第一位员工</button>';
}

function renderOverview() {
  const items = state.board?.items || [];
  const count = (fn) => items.filter(fn).length;
  const meetings = state.gatherings.slice(0, 3);
  const recent = items.filter((i) => ["done", "paused", "returned"].includes(i.status)).slice(0, 3);
  $("#companyBrief").innerHTML = `<div class="grid-2">
    <section class="card"><h2>会议与决策</h2>${meetings.map((m) =>
      `<button class="list-btn" data-gather-open="${esc(m.id)}"><b>${m.status === "live" && !m.roundCount ? "开始体验" : GATHER_STATUS[m.status]}</b>
       <span>${esc(m.outcome?.decisions?.[0] || m.topic)}</span><span>→</span></button>`
    ).join("") || '<button class="btn" data-nav="gatherings">发起会议</button>'}</section>
    <section class="card"><h2>交付与跟进</h2>${recent.map((i) =>
      `<button class="list-btn" data-open="${esc(i.id)}"><b>${esc(STATUS_LABEL[i.status])}</b><span>${esc(i.title)}</span><span>→</span></button>`
    ).join("") || '<button class="btn" data-nav="office">去办公室查看团队</button>'}</section></div>`;
  const stats = [
    ["amber", "待你处理", count((i) => i.status === "wait_you"), "mine"],
    ["blue", "执行中", count((i) => i.status === "running" || i.status === "queued"), "all"],
    ["red", "被打回", count((i) => i.status === "returned"), "all"],
    ["green", "已完成", count((i) => i.status === "done"), "done"],
  ];
  $("#stats").innerHTML = stats.map(([tone, label, value, go]) => `<button type="button" class="stat ${tone}" data-stat="${go}"><span>${label}</span><b>${value}</b></button>`).join("");
  const waiting = items.filter((i) => i.status === "wait_you");
  $("#waitingList").innerHTML = waiting.length
    ? waiting.map((i) => {
      const flow = flowById(i.flowId);
      const step = flow?.steps.find((s) => s.id === i.stepId);
      const what = step?.role === "decision" ? "读调研报告，决定做不做" : step?.role === "acceptance" ? "对照验收标准验收" : `确认「${i.waitingOutput?.name || step?.output?.name || step?.name || ""}」`;
      return `<button type="button" class="list-btn" data-open="${esc(i.id)}"><span class="badge wait_you">${esc(step?.name || "")}</span><span><span>${esc(i.title)}</span><span class="muted small">${esc(what)}</span></span><span class="go">处理</span></button>`;
    }).join("")
    : `<div class="empty-note">没有等你处理的事。</div>`;
  $("#projectProgress").innerHTML = projects().map((p) => {
    const flow = flowById(p.flowId);
    const its = items.filter((i) => i.projectId === p.id);
    const by = PHASES.map((ph) => its.filter((i) => {
      const step = flow?.steps.find((s) => s.id === i.stepId);
      return (step?.terminal || i.status === "dropped" ? "完成" : step?.phase) === ph;
    }).length);
    const summary = by.map((n, i) => (n ? `${PHASES[i]} ${n}` : "")).filter(Boolean).join(" · ") || "暂无工作项";
    return `<div class="stack" style="gap:6px"><div class="row" style="justify-content:space-between;font-size:13px"><span>${esc(p.title)}</span><span class="muted">${esc(`${its.length} 项 · ${summary}`)}</span></div><div class="bar">${by.map((n, i) => `<span title="${esc(`${PHASES[i]} ${n}`)}" style="width:${its.length ? Math.round((n / its.length) * 100) : 0}%;background:${PHASE_COLOR[PHASES[i]]}"></span>`).join("")}</div></div>`;
  }).join("") || `<div class="empty-note">还没有项目。</div>`;
  $("#phaseLegend").innerHTML = PHASES.map((ph) => `<span><i style="background:${PHASE_COLOR[ph]}"></i>${ph}</span>`).join("");
  const cards = new Map(state.scorecards.map((c) => [c.employeeId, c]));
  const ownedBy = (e) => items.filter((i) => {
    if (i.status === "done" || i.status === "dropped") return false;
    if (i.assigneeId) return i.assigneeId === e.id;
    return i.owner === e.displayName;
  });
  const rows = employees().map((e) => {
    const card = cards.get(e.id) || {};
    const openItems = ownedBy(e);
    const open = openItems.length;
    const running = openItems.filter((i) => i.status === "running" || i.status === "queued").length;
    const runs = card.runs || 0;
    const decided = (card.approved || 0) + (card.rejected || 0);
    return `<tr><td><b>${esc(e.displayName)}</b></td><td class="muted">${esc(`${departmentOf(e)?.name || ""} · ${positionOf(e)?.title || ""}`)}</td><td>${open}</td><td>${running}</td><td>${runs}</td><td>${decided ? `${Math.round(((card.approved || 0) / decided) * 100)}%` : "—"}</td><td>${card.rejected || 0}</td></tr>`;
  }).join("");
  $("#employeeTable").innerHTML = `<thead><tr><th>员工</th><th>部门 · 岗位</th><th>负责中</th><th>执行中</th><th>执行次数</th><th>通过率</th><th>被打回</th></tr></thead><tbody>${rows || `<tr><td colspan="7" class="muted">还没有员工。</td></tr>`}</tbody>`;
}

// ─── organization ───────────────────────────────────────────────────────

async function ensureOnboardOptions() {
  const stale = state.onboard?.runtimes?.some((runtime) => runtime.id !== "forge" && !Array.isArray(runtime.models));
  if (state.onboard && !stale) return;
  try {
    state.onboard = await invoke(METHODS.onboardOptions);
  } catch (error) {
    state.onboard = { positions: [], talents: [], models: [], workspaces: [], runtimes: RUNTIME_PROVIDERS };
    toast(`读取招聘选项失败：${errorMessage(error)}`, true);
  }
}

function publishStateFor(connectorId) {
  return (state.publishAccounts?.states || []).find((row) => row.connectorId === connectorId) || null;
}

function anyPublishChannelConnected() {
  return PUBLISH_CHANNELS.some((channel) => publishStateFor(channel.connectorId)?.health === "connected");
}

function publishHealthLabel(health) {
  if (health === "connected") return "已连接";
  if (health === "needs_auth") return "需登录";
  return "未连接";
}

async function refreshPublishAccounts() {
  try {
    const data = await invoke(METHODS.publishListAccounts);
    state.publishAccounts = {
      accounts: Array.isArray(data?.accounts) ? data.accounts : [],
      states: Array.isArray(data?.states) ? data.states : [],
    };
  } catch (error) {
    state.publishAccounts = { accounts: [], states: [] };
    if (state.view === "organization" || state.view === "publishAccounts") {
      toast(`读取发布账号失败：${errorMessage(error)}`, true);
    }
  }
  renderPublishAccounts();
  renderOrgPublishSummary();
}

function publishChannelShortLabel(label) {
  return String(label || "").replace(/创作者|头条号/g, "").trim() || label;
}

function renderOrgPublishSummary() {
  const el = $("#orgPublishSummary");
  if (!el) return;
  const parts = PUBLISH_CHANNELS.map((channel) => {
    const row = publishStateFor(channel.connectorId);
    const name = publishChannelShortLabel(channel.label);
    const ok = row?.health === "connected";
    return `${name}：${ok ? "已连接" : "未连接"}`;
  });
  el.textContent = parts.join(" · ");
  const navHint = $("#navPublishHint");
  if (navHint) {
    const connected = PUBLISH_CHANNELS.filter((ch) => publishStateFor(ch.connectorId)?.health === "connected").length;
    navHint.textContent = connected ? `${connected} 已连` : "未连接";
  }
}

function renderPublishSettings() {
  void refreshPublishAccounts();
}

function renderPublishAccounts() {
  const host = $("#publishAccounts");
  if (!host) return;
  host.innerHTML = PUBLISH_CHANNELS.map((channel) => {
    const row = publishStateFor(channel.connectorId);
    const health = row?.health || "";
    const connected = health === "connected";
    const pending = state.publishLoginPending === channel.connectorId;
    const accountId = row?.accountId || row?.connectorAccountId || "";
    let action = "";
    if (connected && accountId) {
      action = `<button type="button" class="btn ghost sm" data-publish-disconnect="${esc(channel.connectorId)}" data-account-id="${esc(accountId)}">断开</button>`;
    } else if (pending) {
      action = `<button type="button" class="btn primary sm" data-publish-confirm="${esc(channel.connectorId)}">我已登录</button>`;
    } else {
      action = `<button type="button" class="btn sm" data-publish-login="${esc(channel.connectorId)}">登录</button>`;
    }
    const meta = [publishHealthLabel(connected ? "connected" : health || ""), row?.name].filter(Boolean).join(" · ");
    return `<div class="publish-row"><div><b>${esc(channel.label)}</b><small class="muted">${esc(meta || "未连接")}</small></div>${action}</div>`;
  }).join("");
}

async function beginPublishLogin(connectorId) {
  const begin = connectorId === "xiaohongshu-browser"
    ? METHODS.publishBeginXiaohongshuLogin
    : METHODS.publishBeginToutiaoLogin;
  toast(connectorId === "xiaohongshu-browser"
    ? "正在打开小红书创作者页面。登录完成后点「我已登录」。"
    : "正在打开头条号页面。登录完成后点「我已登录」。");
  await invoke(begin);
  state.publishLoginPending = connectorId;
  renderPublishAccounts();
}

async function confirmPublishLogin(connectorId) {
  const confirm = connectorId === "xiaohongshu-browser"
    ? METHODS.publishConfirmXiaohongshuLogin
    : METHODS.publishConfirmToutiaoLogin;
  await invoke(confirm);
  state.publishLoginPending = "";
  toast("发布账号已连接。");
  await refreshPublishAccounts();
}

async function disconnectPublishAccount(accountId) {
  if (!accountId) return toast("没有可断开的账号", true);
  await invoke(METHODS.publishDisconnectAccount, { connectorAccountId: accountId });
  state.publishLoginPending = "";
  toast("已断开，需重新登录才能发布。");
  await refreshPublishAccounts();
}

async function openPublishAccountsPanel() {
  state.editEmployee = "";
  state.workAssign = "";
  state.workAssignEmployee = "";
  showPage("publishAccounts");
  await refreshPublishAccounts();
}

function setOrgTab(tab) {
  state.orgTab = tab === "staffing" ? tab : "people";
  if (state.orgTab !== "people") state.editEmployee = "";
  $$(".org-tab").forEach((button) => {
    const on = button.dataset.orgTab === state.orgTab;
    button.classList.toggle("on", on);
    button.setAttribute("aria-selected", on ? "true" : "false");
  });
  $$("[data-org-panel]").forEach((panel) => {
    panel.classList.toggle("hidden", panel.dataset.orgPanel !== state.orgTab);
  });
}

function stopGatheringAuto() {
  state.gatheringAuto = false;
  state.gatheringAutoToken += 1;
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gatherOutcomeHtml(outcome, meeting) {
  if (!outcome) return "";
  const projectOptions = projects().map((p) => `<option value="${esc(p.id)}">${esc(p.title)}</option>`).join("");
  const owners = employees().filter((p) => meeting.participantIds.includes(p.id));
  const options = owners.map((p) => `<option value="${esc(p.id)}">${esc(p.displayName)}</option>`).join("");
  const actions = (outcome.suggestedActions || []).map((action, i) => {
    const linked = outcome.actionWorkIds?.[i];
    const controls = linked
      ? `<button type="button" class="btn" data-meeting-work="${esc(linked)}">查看工作项</button>`
      : !projectOptions ? "请先在「项目」中新建项目"
      : options
        ? `<select data-action="project-${i}" aria-label="行动项 ${i + 1} 所属项目"><option value="">选择项目</option>${projectOptions}</select>
           <select data-action="${i}" aria-label="行动项 ${i + 1} 负责人"><option value="">选择负责人</option>${options}</select>
           <button type="button" class="btn" data-meeting-action="${i}">转为工作项</button>`
        : "暂无在职参会员工";
    return `<li>${esc(action)}<div class="row">${controls}</div></li>`;
  }).join("");
  return `<p>${esc(outcome.summary || "")}</p>${
    outcome.decisions?.length ? `<div><strong>已确认决策</strong><ul>${outcome.decisions.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""
  }${
    outcome.agreements?.length ? `<div><small class="muted">共识</small><ul>${outcome.agreements.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""
  }${
    outcome.openQuestions?.length ? `<div><small class="muted">未决</small><ul>${outcome.openQuestions.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""
  }${
    actions ? `<div><strong>行动项</strong> <small class="muted">创建草稿，不自动派发</small><ul>${actions}</ul></div>` : ""
  }`;
}

function renderGatherMinutesModal() {
  const modal = $("#gatherMinutesModal");
  const body = $("#gatherMinutesBody");
  if (!modal || !body) return;
  const outcome = state.gatheringDetail?.gathering?.outcome;
  const open = Boolean(state.gatherMinutesOpen && outcome);
  modal.classList.toggle("hidden", !open);
  if (open) {
    const meeting = state.gatheringDetail.gathering;
    const previous = new Map();
    if (body.dataset.meeting === meeting.id) {
      for (const select of body.querySelectorAll("select")) previous.set(select.dataset.action, select.value);
    }
    body.dataset.meeting = meeting.id;
    body.innerHTML = gatherOutcomeHtml(outcome, meeting);
    for (const select of body.querySelectorAll("select")) {
      select.value = previous.get(select.dataset.action) || "";
    }
  }
}

async function startGatheringAuto() {
  if (!state.gatheringId || state.gatheringAuto) return;
  const gathering = state.gatheringDetail?.gathering;
  if (gathering?.status === "paused") {
    try {
      state.gatheringDetail = await invoke(METHODS.gatheringsResume, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
      });
    } catch (error) {
      toast(errorMessage(error), true);
      return;
    }
  }
  const token = ++state.gatheringAutoToken;
  state.gatheringAuto = true;
  renderGatherings();
  toast("已开始自动接话");
  while (state.gatheringAuto && state.gatheringAutoToken === token) {
    const current = state.gatheringDetail?.gathering;
    if (!current || current.status !== "live" || current.roundCount >= current.maxRounds) break;
    state.gatheringBusy = true;
    renderGatherings();
    try {
      const result = await invoke(METHODS.gatheringsTick, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
        count: 1,
      });
      state.gatheringDetail = result;
      await loadGatherings({ quiet: true });
      if (!result?.speeches) {
        if (result.gathering?.status === "paused") {
          toast("会议已暂停，已达到本次设定的轮数。");
        } else {
          toast("暂无新发言，已停止自动接话");
        }
        break;
      }
      if (result.gathering?.status === "paused") {
        toast("会议已暂停，已达到本次设定的轮数。");
        break;
      }
      if (result.gathering?.status === "done") break;
    } catch (error) {
      toast(`自动接话中断：${errorMessage(error)}`, true);
      break;
    } finally {
      if (state.gatheringAutoToken === token) state.gatheringBusy = false;
      renderGatherings();
    }
    if (!state.gatheringAuto || state.gatheringAutoToken !== token) break;
    await sleepMs(1200);
  }
  if (state.gatheringAutoToken === token) {
    state.gatheringAuto = false;
    state.gatheringBusy = false;
    renderGatherings();
  }
}

function renderGatherings() {
  const panel = $("#gatheringsPanel");
  if (!panel) return;
  const draft = state.gatherDraft;
  const template = MEETING_TEMPLATES.find((t) => t.name === draft.template);
  const people = employees();
  const selected = new Set(draft.participantIds || []);
  const list = state.gatherings || [];
  const detail = state.gatheringDetail;
  const gathering = detail?.gathering;
  const turns = detail?.turns || [];
  const busy = state.gatheringBusy;
  const auto = state.gatheringAuto;
  const placeOptions = Object.entries(GATHER_PLACES)
    .map(([id, meta]) => `<option value="${esc(id)}" ${draft.place === id ? "selected" : ""}>${esc(meta.label)} · ${esc(meta.hint)}</option>`)
    .join("");
  const hostOptions = [
    `<option value="" ${!draft.hostEmployeeId ? "selected" : ""}>你主持</option>`,
    ...people
      .filter((p) => selected.has(p.id))
      .map((p) => `<option value="${esc(p.id)}" ${draft.hostEmployeeId === p.id ? "selected" : ""}>${esc(p.displayName)}</option>`),
  ].join("");
  const personChips = people.map((p) => {
    const on = selected.has(p.id);
    const job = positionOf(p)?.title || "";
    return `<label class="gather-person${on ? " on" : ""}">${avatarHtml(p.displayName, job)}<input type="checkbox" data-gather-participant="${esc(p.id)}" ${on ? "checked" : ""} /><span>${esc(p.displayName)} <small class="muted">${esc(job)}</small></span></label>`;
  }).join("") || `<p class="muted small">还没有员工，先去「组织」招聘。</p>`;
  const listHtml = list.length
    ? list.map((g) => {
      const place = GATHER_PLACES[g.place]?.label || g.place;
      const on = g.id === state.gatheringId;
      return `<button type="button" class="gather-item${on ? " on" : ""}" data-gather-open="${esc(g.id)}"><b>${esc(g.topic)}</b><small class="muted">${esc(place)} · ${esc(GATHER_STATUS[g.status] || g.status)} · ${g.roundCount}/${g.maxRounds} 轮</small></button>`;
    }).join("")
    : `<p class="muted small">暂无会议记录。</p>`;
  let roomHtml = `<div class="card empty-note"><p class="muted">选择会议查看记录，或邀请至少两名员工发起会议。</p></div>`;
  if (gathering) {
    const placeLabel = GATHER_PLACES[gathering.place]?.label || gathering.placeLabel || gathering.place;
    const faces = (gathering.participantIds || [])
      .map((id) => {
        const person = people.find((p) => p.id === id);
        return person ? avatarHtml(person.displayName, positionOf(person)?.title || "") : "";
      })
      .join("");
    const briefFlags = gatherBriefFlags(turns);
    const turnHtml = turns.map((t, i) => {
      const kind = t.speakerKind === "employee" ? "employee" : t.speakerKind === "human" ? "human" : "system";
      const face = t.speakerKind === "employee" || t.speakerKind === "human"
        ? avatarHtml(t.speakerName)
        : `<span class="avatar">场</span>`;
      const brief = briefFlags[i];
      return `<div class="gather-turn ${kind}${brief ? " brief" : ""}"><div>${face}</div><div><div class="meta"><b>${esc(t.speakerName)}</b><small class="muted">${brief ? "插话" : `第 ${t.round || 0} 轮`}</small></div><div class="body">${esc(t.body)}</div></div></div>`;
    }).join("") || `<p class="muted small">还没有发言。</p>`;
    const outcome = gathering.outcome;
    const minutesCard = outcome
      ? `<div class="gather-turn system"><div><span class="avatar">记</span></div><div>
          <button type="button" class="gather-minutes-link" data-gather-minutes-open>
            <b>纪要已生成</b>
            <small class="muted">${esc(clipText(outcome.summary || "点击查看决策、未决问题与行动项", 72))}</small>
          </button>
        </div></div>`
      : "";
    const live = gathering.status === "live";
    const paused = gathering.status === "paused";
    const done = gathering.status === "done";
    const atCap = gathering.roundCount >= gathering.maxRounds;
    roomHtml = `
      <div class="gather-room">
        <div class="gather-room-head">
          <div>
            <h2>${esc(gathering.topic)}</h2>
            <p class="muted small">${esc(placeLabel)} · ${esc(GATHER_STATUS[gathering.status] || gathering.status)}${auto ? " · 自动接话中" : ""} · ${gathering.roundCount}/${gathering.maxRounds} 轮 · ${faces}</p>
          </div>
          <div class="gather-room-actions">
            ${live && !auto ? `<button type="button" class="btn primary" data-gather-auto-start ${busy ? "disabled" : ""}>自动接话</button>
              <button type="button" class="btn" data-gather-tick="1" ${busy ? "disabled" : ""}>下一位发言</button>
              <button type="button" class="btn" data-gather-tick="3" ${busy ? "disabled" : ""}>连发 3 轮</button>
              <button type="button" class="btn ghost" data-gather-pause ${busy ? "disabled" : ""}>暂停</button>` : ""}
            ${live && auto ? `<button type="button" class="btn" data-gather-auto-stop>停止自动</button>
              <button type="button" class="btn ghost" data-gather-pause>暂停</button>` : ""}
            ${paused && !atCap ? `<button type="button" class="btn" data-gather-resume ${busy ? "disabled" : ""}>继续</button>
              <button type="button" class="btn primary" data-gather-auto-start ${busy ? "disabled" : ""}>自动接话</button>` : ""}
            ${!done && atCap && gathering.maxRounds < GATHER_MAX_ROUNDS ? `<button type="button" class="btn" data-gather-add-rounds ${busy ? "disabled" : ""}>延长会议（+${Math.min(GATHER_EXTRA_ROUNDS, GATHER_MAX_ROUNDS - gathering.maxRounds)} 轮）</button>` : ""}
            ${!done && atCap && gathering.maxRounds >= GATHER_MAX_ROUNDS ? `<span class="muted small">已到 ${GATHER_MAX_ROUNDS} 轮上限</span>` : ""}
            ${!done ? `<button type="button" class="btn primary" data-gather-stop ${busy && !auto ? "disabled" : ""}>结束会议并生成纪要</button>` : ""}
            ${done && outcome ? `<button type="button" class="btn" data-gather-minutes-open>查看纪要</button>` : ""}
          </div>
        </div>
        <div class="gather-transcript" id="gatherTranscript">${turnHtml}${minutesCard}${busy ? `<div class="gather-turn system"><div><span class="avatar">…</span></div><div><div class="body">${auto ? "自动接话中，有人正在发言…" : "有人正在发言…"}</div></div>` : ""}</div>
        ${!done ? `<form class="gather-composer" id="gatherSayForm">
          <textarea name="body" maxlength="800" placeholder="你也可以插话；发出后全员都能看到，并请下一位接话。" ${busy || auto ? "disabled" : ""}></textarea>
          <div class="row" style="justify-content:flex-end;gap:8px">
            <button class="btn primary" type="submit" ${busy || auto ? "disabled" : ""}>插入一句</button>
          </div>
        </form>` : ""}
      </div>`;
  }
  panel.innerHTML = `
    <aside class="gather-side">
      <section class="card gather-form">
        <h2>发起会议</h2>
        <p class="muted small">至少选择 2 名员工。正常发言计一轮，插话和略过不计轮数。</p>
        <form id="gatherCreateForm" class="stack">
          <label>会议模板<select name="template">
            <option value="">自定义</option>
            ${MEETING_TEMPLATES.map((t) => `<option ${t === template ? "selected" : ""}>${t.name}</option>`).join("")}
          </select></label>
          ${template ? `<small class="muted">议程：${template.agenda}</small>` : ""}
          <label>会议类型<select name="place">${placeOptions}</select></label>
          <label>主题模式<select name="topicMode">
            <option value="fixed" ${draft.topicMode === "fixed" ? "selected" : ""}>指定主题</option>
            <option value="open" ${draft.topicMode === "open" ? "selected" : ""}>开放主题</option>
          </select></label>
          <label>主题 / 开场<input name="topic" maxlength="200" required value="${esc(draft.topic)}" placeholder="${draft.topicMode === "open" ? "例如：最近各自卡住什么" : "例如：窗格最大化要不要进 v1"}" /></label>
          <label>主持人<select name="hostEmployeeId">${hostOptions}</select></label>
          <div>
            <span class="field-label">参会人（已选 ${selected.size} 人）</span>
            <div class="gather-people">${personChips}</div>
          </div>
          <label>轮数<input name="maxRounds" type="number" min="2" max="${GATHER_MAX_ROUNDS}" step="1" value="${esc(String(draft.maxRounds || GATHER_PLACES[draft.place]?.rounds || 30))}" />
            <small class="muted">2～${GATHER_MAX_ROUNDS}，达到设定轮数后自动暂停</small></label>
          <label class="gather-person${draft.autoStart ? " on" : ""}" style="align-self:flex-start">
            <input type="checkbox" name="autoStart" ${draft.autoStart ? "checked" : ""} />
            <span>会议开始后自动接话</span>
          </label>
          <button class="btn primary" type="submit" ${busy || selected.size < 2 ? "disabled" : ""}>发起会议</button>
        </form>
      </section>
      <section class="card">
        <h2>会议记录</h2>
        <div class="gather-list">${listHtml}</div>
      </section>
    </aside>
    <div class="gather-main">${roomHtml}</div>`;
  const transcript = $("#gatherTranscript");
  if (transcript) transcript.scrollTop = transcript.scrollHeight;
  renderGatherMinutesModal();
}

function renderOrganization() {
  void ensureOnboardOptions().then(() => {
    renderOrgForms();
    renderEmployeeEditor();
  });
  void refreshPublishAccounts();
  setOrgTab(state.orgTab);
  const departments = state.org?.departments || [];
  const items = state.board?.items || [];
  const active = employees();
  const occupied = new Set(active.map((person) => person.positionId));
  const vacant = (state.org?.positions || []).filter((position) => !occupied.has(position.id)).length;
  const summary = $("#orgSummary");
  if (summary) {
    summary.textContent = `${departments.length} 个部门 · ${active.length} 人在职 · ${vacant} 个空岗`;
  }
  renderAssignForm();
  $("#departments").innerHTML = departments.map((dept) => {
    const people = active.filter((e) => departmentOf(e)?.id === dept.id);
    const ids = new Set(people.map((p) => p.id));
    const lead = people.find((p) => !p.managerEmployeeId || !ids.has(p.managerEmployeeId));
    const rows = people.map((p) => {
      const open = items.filter((i) => {
        if (i.status === "done" || i.status === "dropped") return false;
        if (i.assigneeId) return i.assigneeId === p.id;
        return i.owner === p.displayName;
      }).length;
      const mode = state.access[p.id] || "anyone";
      const editing = state.editEmployee === p.id;
      const assigning = state.workAssignEmployee === p.id;
      const level = Number.isInteger(p.autonomyLevel) ? `L${p.autonomyLevel}` : "";
      const learned = learnedLine(p);
      const job = positionOf(p)?.title || "";
      const gender = personGender(p.displayName, job, p);
      const pronoun = pronounOf(gender);
      const persona = personaSummary(p.persona);
      const meta = [level, open ? `手头 ${open} 件事` : "", p.profile?.talentRole || ""].filter(Boolean).join(" · ");
      const access = Object.entries(ACCESS_LABEL).map(([key, label]) => `<option value="${key}" ${mode === key ? "selected" : ""}>${label}</option>`).join("");
      return `<div class="person${editing || assigning ? " on" : ""}">
        <button type="button" class="person-open" data-edit-employee="${esc(p.id)}" aria-pressed="${editing}">
          ${avatarHtml(p.displayName, job, true)}
          <span><b>${esc(p.displayName)} <small>${esc(job)}</small></b><small>${esc(meta || "点开可以改配置")}</small>${persona ? `<small class="person-persona" title="${esc(p.persona?.bio || "")}">${esc(persona)}</small>` : ""}${learned ? `<small class="person-learned">${esc(learned)}</small>` : ""}</span>
        </button>
        <div class="person-toolbar">
          <span class="person-actions">
            <button type="button" class="btn ghost" data-work-assign="solo" data-employee="${esc(p.id)}" aria-pressed="${assigning && state.workAssign === "solo"}">安排一件事</button>
            <button type="button" class="btn ghost" data-work-assign="loop" data-employee="${esc(p.id)}" aria-pressed="${assigning && state.workAssign === "loop"}">定期来做</button>
          </span>
          <label class="person-access"><span>谁可以把事交给${pronoun}</span>
            <select data-access="${esc(p.id)}" aria-label="${esc(`谁可以把事交给${p.displayName}。你亲自安排不受这个限制。`)}" title="其他数字员工把事交给${esc(pronoun)}时，谁可以交。你亲自安排不受限制。">${access}</select>
          </label>
        </div>
      </div>`;
    }).join("");
    return `<section class="card"><div class="row" style="justify-content:space-between;align-items:baseline"><h2>${esc(dept.name)}</h2><span class="muted small">${esc(lead ? `${lead.displayName} · ` : "")}${people.length} 人</span></div>${rows || `<div class="empty-note">还没有员工。</div>`}</section>`;
  }).join("") || `<div class="empty-note">还没有部门。去「编制」新建。</div>`;
  renderOrgForms();
  renderEmployeeEditor();
}

function renderAssignForm() {
  const form = $("#workAssignForm");
  if (!form) return;
  const employeeId = state.workAssignEmployee;
  const open = state.view === "organization" && Boolean(state.workAssign) && Boolean(employeeId);
  form.classList.toggle("hidden", !open);
  if (!open) return;
  form.querySelector(".work-loop-field")?.classList.toggle("hidden", state.workAssign !== "loop");
  const who = employeeName(employeeId) || "这位员工";
  const person = employees().find((entry) => entry.id === employeeId);
  const pronoun = pronounOf(personGender(who, positionOf(person)?.title, person));
  const title = $("#workAssignTitle");
  if (title) title.textContent = state.workAssign === "loop" ? `让${who}定期做一件事` : `给${who}安排一件事`;
  const note = $("#workAssignWho");
  if (note) {
    note.textContent = state.workAssign === "loop"
      ? `按你选的时间，反复把同一件事交给${pronoun}。第一轮现在就开始，不进产品流程。`
      : `把这件事直接交给${pronoun}。做完交结果，不进产品流程。`;
  }
  const submit = $("#workAssignSubmit");
  if (submit) submit.textContent = state.workAssign === "loop" ? "按这个周期做" : `交给${pronoun}`;
  if (form.elements.employeeId) form.elements.employeeId.value = employeeId;
  const project = form.elements.projectId;
  if (project) {
    const current = project.value && project.value !== "all" ? project.value : "";
    const preferred = current || (state.workProject !== "all" ? state.workProject : "");
    const list = projects();
    project.innerHTML = list.map((item) => `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join("")
      || `<option value="">还没有项目</option>`;
    if (preferred && [...project.options].some((option) => option.value === preferred)) project.value = preferred;
  }
}

function personaSummary(persona) {
  if (!persona) return "";
  const parts = [...(persona.traits || []).slice(0, 3)];
  if (persona.voice) parts.push(`说话${persona.voice}`);
  return parts.join(" · ");
}

function renderPersonaFields(box, persona) {
  const options = state.onboard?.persona;
  if (!box || !options) return false;
  const p = persona || {};
  const selectedTraits = p.traits || [];
  const selectedHabits = p.habits || [];
  const chips = (name, list, selected, max) => list.map((value) =>
    `<label class="persona-chip"><input type="checkbox" name="${name}" value="${esc(value)}" data-max="${max}" ${selected.includes(value) ? "checked" : ""} /><span>${esc(value)}</span></label>`).join("");
  const limits = options.limits || {};
  box.innerHTML = `<legend>${box.id === "hirePersona" ? "人设（可选）" : "人设"}</legend>
    <div class="row wrap">
      <label class="grow">性别<select name="gender">${(options.genders || []).map((g) => `<option value="${esc(g.value)}" ${(p.gender || "unspecified") === g.value ? "selected" : ""}>${esc(g.label)}</option>`).join("")}</select></label>
      <label class="grow">说话风格<select name="voice"><option value="">不指定</option>${(options.voices || []).map((v) => `<option value="${esc(v)}" ${p.voice === v ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
    </div>
    <div><span class="field-label">性格（最多 ${limits.traits || 3} 项）</span><div class="persona-chips">${chips("traits", options.traits || [], selectedTraits, limits.traits || 3)}</div></div>
    <div><span class="field-label">做事习惯（最多 ${limits.habits || 3} 项）</span><div class="persona-chips">${chips("habits", options.habits || [], selectedHabits, limits.habits || 3)}</div></div>
    <label>背景 / 一句话介绍<input name="bio" maxlength="${limits.bio || 100}" placeholder="例如：做过五年电商后端，喜欢把复杂的事讲简单" value="${esc(p.bio || "")}" /></label>
    <label>口头禅 / 小爱好<input name="quirk" maxlength="${limits.quirk || 40}" placeholder="例如：先喝口咖啡再说" value="${esc(p.quirk || "")}" /></label>`;
  return true;
}

function readPersonaFields(box) {
  const values = (name) => [...box.querySelectorAll(`input[name="${name}"]:checked`)].map((input) => input.value);
  return {
    gender: box.querySelector('[name="gender"]')?.value || "unspecified",
    voice: box.querySelector('[name="voice"]')?.value || "",
    traits: values("traits"),
    habits: values("habits"),
    bio: box.querySelector('[name="bio"]')?.value.trim() || "",
    quirk: box.querySelector('[name="quirk"]')?.value.trim() || "",
  };
}

document.addEventListener("change", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.type !== "checkbox" || !input.closest(".persona-fields")) return;
  const max = Number(input.dataset.max || 0);
  if (!max || !input.checked) return;
  const group = input.closest(".persona-fields").querySelectorAll(`input[name="${input.name}"]:checked`);
  if (group.length > max) {
    input.checked = false;
    toast(`最多选 ${max} 项`, true);
  }
});

function renderEmployeeEditor() {
  const panel = $("#employeeEditor");
  const employee = employees().find((person) => person.id === state.editEmployee);
  if (!panel) return;
  if (!employee) {
    panel.classList.add("hidden");
    const personaReset = $("#editPersona");
    if (personaReset) personaReset.dataset.employee = "";
    const box = $("#bindWorkspaces");
    if (box) box.dataset.employee = "";
    workspacePages.delete("bindWorkspaces");
    return;
  }
  panel.classList.remove("hidden");
  $("#employeeEditorTitle").textContent = `编辑 ${employee.displayName}`;
  $("#employeeEditorMeta").textContent = `${departmentOf(employee)?.name || "未分部门"} · ${positionOf(employee)?.title || "未分岗"}`;
  const memory = $("#employeeMemory");
  if (memory) {
    const notes = Array.isArray(employee.memories) ? employee.memories : [];
    const label = { standing: "一直要遵守", gate: "不要再犯", lesson: "上次有效" };
    if (!notes.length) {
      memory.classList.add("hidden");
      memory.innerHTML = "";
    } else {
      memory.classList.remove("hidden");
      memory.innerHTML = `<p class="muted small">这些会带进 TA 以后的写稿和执行。同样的问题再出现，会收成「一直要遵守」。</p><ul>${notes.map((note) => `<li><b>${esc(label[note.kind] || "经验")}</b> ${esc(note.content || "")}</li>`).join("")}</ul>`;
    }
  }
  const options = state.onboard || { talents: [], models: [], workspaces: [] };
  const talent = $("#bindTalent");
  const talents = options.talents || [];
  const currentTalent = employee.profile?.talentTemplateId || "";
  talent.innerHTML = `<option value="">请选择人才包</option>${talents.map((item) => `<option value="${esc(item.id)}">${esc(item.role || item.id)}</option>`).join("")}`;
  if (currentTalent && !talents.some((item) => item.id === currentTalent)) {
    talent.insertAdjacentHTML("beforeend", `<option value="${esc(currentTalent)}">${esc(employee.profile?.talentRole || currentTalent)}</option>`);
  }
  talent.value = currentTalent;
  fillRuntimeControls($("#bindRuntime"), $("#bindModel"), $("#bindModelField"), employee.profile?.modelProfileId || "");
  const autonomy = $("#bindAutonomy");
  if (autonomy) {
    const level = Number.isInteger(employee.autonomyLevel) ? employee.autonomyLevel : 2;
    autonomy.value = String(Math.min(2, Math.max(0, level)));
  }
  const department = $("#bindDepartment");
  if (department) {
    const departments = state.org?.departments || [];
    const currentDept = departmentOf(employee)?.id || "";
    department.innerHTML = departments.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("") || `<option value="">还没有部门</option>`;
    if (currentDept) department.value = currentDept;
  }
  renderSkillChips($("#bindSkills"), currentTalent, employee);
  const personaBox = $("#editPersona");
  if (personaBox && personaBox.dataset.employee !== employee.id && renderPersonaFields(personaBox, employee.persona)) {
    personaBox.dataset.employee = employee.id;
  }
  const box = $("#bindWorkspaces");
  const sameEmployee = box.dataset.employee === employee.id && box.querySelector("[data-workspace]");
  renderWorkspacePicker(box, sameEmployee ? undefined : { grants: employee.workspaces || [] });
  box.dataset.employee = employee.id;
}

function skillsForTalent(talentId, employee) {
  const talent = (state.onboard?.talents || []).find((item) => item.id === talentId);
  const suggested = talent?.suggestedSkills || [];
  const saved = employee && employee.profile?.talentTemplateId === talentId ? employee.profile?.skills || [] : [];
  if (saved.length) return saved;
  return suggested;
}

function renderSkillChips(container, talentId, employee) {
  if (!container) return;
  const skills = skillsForTalent(talentId, employee);
  container.innerHTML = skills.length
    ? skills.map((skill) => `<span class="chip">${esc(skill)}</span>`).join("")
    : `<span class="muted small">这个人才包没有列出技能。</span>`;
}

const WORKSPACE_PAGE = 6;
const workspacePages = new Map();

function workspaceChoices(grants = []) {
  const listed = state.onboard?.workspaces || [];
  const seen = new Set(listed.map((item) => item.id));
  const extras = grants
    .map((grant) => grant.workspaceId)
    .filter((id) => id && !seen.has(id))
    .map((id) => ({ id, label: id }));
  return [...listed, ...extras];
}

function orderedWorkspaceChoices(model) {
  const byId = new Map(workspaceChoices(model.grants).map((item) => [item.id, item]));
  const ids = [...(model.order || [])];
  for (const id of byId.keys()) if (!ids.includes(id)) ids.push(id);
  model.order = ids.filter((id) => byId.has(id));
  return model.order.map((id) => byId.get(id));
}

function cloneWorkspaceGrants(grants) {
  const unique = new Map();
  for (const grant of grants || []) {
    if (!grant?.workspaceId) continue;
    const mode = grant.mode === "read" ? "read" : "write";
    unique.set(grant.workspaceId, {
      workspaceId: grant.workspaceId,
      mode,
      isDefault: Boolean(grant.isDefault) && mode === "write",
    });
  }
  const list = [...unique.values()];
  for (const grant of list) grant.isDefault = false;
  const chosen = (grants || []).find((grant) => grant?.isDefault && grant.mode !== "read" && unique.has(grant.workspaceId))
    || list.find((grant) => grant.mode === "write");
  if (chosen) unique.get(chosen.workspaceId).isDefault = true;
  return list;
}

function workspaceModel(container, source) {
  let model = workspacePages.get(container.id);
  if (source?.grants) {
    const grants = cloneWorkspaceGrants(source.grants);
    const selected = new Set(grants.map((grant) => grant.workspaceId));
    const order = workspaceChoices(grants)
      .sort((a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id)))
      .map((item) => item.id);
    model = { page: 0, grants, order };
    workspacePages.set(container.id, model);
  } else if (!model) {
    model = { page: 0, grants: [] };
    workspacePages.set(container.id, model);
  }
  return model;
}

function renderWorkspacePicker(container, source) {
  if (!container) return;
  container.classList.add("checks");
  const model = workspaceModel(container, source);
  const choices = orderedWorkspaceChoices(model);
  const pages = Math.max(1, Math.ceil(choices.length / WORKSPACE_PAGE));
  model.page = Math.min(model.page, pages - 1);
  const slice = choices.slice(model.page * WORKSPACE_PAGE, model.page * WORKSPACE_PAGE + WORKSPACE_PAGE);
  const rows = slice.length
    ? slice.map((item, index) => {
      const grant = model.grants.find((row) => row.workspaceId === item.id);
      const on = Boolean(grant);
      const write = grant?.mode !== "read";
      const label = item.label || item.rootPath || item.id;
      const modeName = `${container.id}-mode-${index}`;
      return `<div class="check-row"><label class="check"><input type="checkbox" data-workspace value="${esc(item.id)}" ${on ? "checked" : ""} /><span>${esc(label)}</span></label><span class="mode-pick"><label class="check"><input type="radio" name="${esc(modeName)}" data-workspace-mode data-workspace-id="${esc(item.id)}" value="read" ${on && !write ? "checked" : ""} ${on ? "" : "disabled"} /><span>只读</span></label><label class="check"><input type="radio" name="${esc(modeName)}" data-workspace-mode data-workspace-id="${esc(item.id)}" value="write" ${on && write ? "checked" : ""} ${on ? "" : "disabled"} /><span>可写</span></label></span><label class="check default-pick"><input type="radio" name="${esc(container.id)}Default" data-workspace-default value="${esc(item.id)}" ${on && grant?.isDefault ? "checked" : ""} ${on && write ? "" : "disabled"} /><span>默认</span></label></div>`;
    }).join("")
    : `<p class="muted small">还没有可分配的工作目录。</p>`;
  const pager = choices.length > WORKSPACE_PAGE
    ? `<div class="pager"><button type="button" class="btn ghost" data-workspace-page="-1" ${model.page === 0 ? "disabled" : ""}>上一页</button><span>${model.page * WORKSPACE_PAGE + 1}–${Math.min(choices.length, (model.page + 1) * WORKSPACE_PAGE)} / ${choices.length}</span><button type="button" class="btn ghost" data-workspace-page="1" ${model.page >= pages - 1 ? "disabled" : ""}>下一页</button></div>`
    : "";
  container.innerHTML = `<legend>工作目录（可多选，只读或可写）${model.grants.length ? ` · 已选 ${model.grants.length}` : ""}</legend>${rows}${pager}`;
}

function readWorkspaceGrants(container) {
  if (!container) return [];
  return cloneWorkspaceGrants(workspacePages.get(container.id)?.grants || []);
}

function workspaceGrantsForSave(employee, container) {
  const listed = new Set(workspaceChoices(employee?.workspaces || []).map((item) => item.id));
  const selected = readWorkspaceGrants(container);
  const selectedIds = new Set(selected.map((grant) => grant.workspaceId));
  const hidden = (employee?.workspaces || [])
    .filter((grant) => grant.workspaceId && !listed.has(grant.workspaceId) && !selectedIds.has(grant.workspaceId))
    .map((grant) => ({
      workspaceId: grant.workspaceId,
      mode: grant.mode === "write" ? "write" : "read",
      isDefault: false,
    }));
  return [...hidden, ...selected];
}

function renderOrgForms() {
  const options = state.onboard || { positions: [], talents: [], models: [], workspaces: [], departments: [], seatCatalog: [] };
  const position = $("#hirePosition");
  const keepPosition = position.value;
  const free = (options.positions || []).filter((p) => !p.occupied);
  position.innerHTML = free.length
    ? free.map((p) => {
      const dept = (options.departments || []).find((d) => d.id === p.departmentId)?.name;
      const label = dept ? `${p.title} · ${dept}` : p.title;
      return `<option value="${esc(p.id)}" data-talent="${esc(p.talentTemplateId || "")}">${esc(label)}</option>`;
    }).join("")
    : `<option value="">没有空缺岗位</option>`;
  if (keepPosition && free.some((p) => p.id === keepPosition)) position.value = keepPosition;
  const talent = $("#hireTalent");
  const keepTalent = talent.value;
  talent.innerHTML = (options.talents || []).map((t) => `<option value="${esc(t.id)}">${esc(t.role || t.id)}</option>`).join("") || `<option value="">没有可用的人才包</option>`;
  const suggested = position.selectedOptions[0]?.dataset.talent;
  talent.value = keepTalent || suggested || talent.value;
  fillRuntimeControls(
    $("#hireRuntime"),
    $("#hireModel"),
    $("#hireModelField"),
    formatRuntimeBinding($("#hireRuntime")?.value || "forge", $("#hireModel")?.value || ""),
  );
  renderSkillChips($("#hireSkills"), talent.value, null);
  renderWorkspacePicker($("#hireWorkspaces"));
  const hirePersona = $("#hirePersona");
  if (hirePersona && !hirePersona.dataset.ready && renderPersonaFields(hirePersona, null)) hirePersona.dataset.ready = "1";
  const seatDept = $("#seatDepartment");
  if (seatDept) {
    const keepDept = seatDept.value;
    seatDept.innerHTML = (options.departments || []).map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join("") || `<option value="">先有部门</option>`;
    if (keepDept && (options.departments || []).some((d) => d.id === keepDept)) seatDept.value = keepDept;
  }
  const seatTitle = $("#seatTitle");
  if (seatTitle) {
    const keepTitle = seatTitle.value;
    seatTitle.innerHTML = (options.seatCatalog || []).map((s) => `<option value="${esc(s.title)}">${esc(`${s.title} · ${s.department}`)}</option>`).join("") || `<option value="">没有岗位类型</option>`;
    if (keepTitle && (options.seatCatalog || []).some((s) => s.title === keepTitle)) seatTitle.value = keepTitle;
  }
}

// ─── projects ───────────────────────────────────────────────────────────

function workspaceOptions(selected = "", empty = "暂不绑定") {
  const workspaces = state.onboard?.workspaces || [];
  return `<option value="">${esc(empty)}</option>${workspaces.map((w) => `<option value="${esc(w.id)}" ${w.id === selected ? "selected" : ""}>${esc(w.label || w.rootPath)}</option>`).join("")}`;
}

function flowOptions(selected = "") {
  const flows = editableFlows().length ? editableFlows() : state.board?.flows || [];
  const pick = selected || state.board?.flowId || flows[0]?.id || "";
  return flows.map((f) => `<option value="${esc(f.id)}" ${f.id === pick ? "selected" : ""}>${esc(f.name)}</option>`).join("") || `<option value="">产品全流程</option>`;
}

function renderProjects() {
  if (!state.onboard) {
    void ensureOnboardOptions().then(() => {
      if (state.view === "projects") renderProjects();
    });
  }
  const flowSelect = $("#newProjectFlow");
  if (document.activeElement !== flowSelect) flowSelect.innerHTML = flowOptions(flowSelect.value);
  const workspaceSelect = $("#newProjectWorkspace");
  if (document.activeElement !== workspaceSelect) workspaceSelect.innerHTML = workspaceOptions(workspaceSelect.value);
  const items = state.board?.items || [];
  const noStaff = employees().length === 0;
  const q = state.projectQuery.trim().toLowerCase();
  const all = projects();
  const shown = all.filter((p) => !q || p.title.toLowerCase().includes(q));
  $("#projectSummary").textContent = q ? `${shown.length} / ${all.length} 个项目` : `${all.length} 个项目`;
  $("#projectList").innerHTML = shown.map((p) => {
    const its = items.filter((i) => i.projectId === p.id);
    const open = its.filter((i) => i.status !== "done" && i.status !== "dropped");
    const waiting = its.filter((i) => i.status === "wait_you").length;
    const by = PHASES.map((ph) => its.filter((i) => {
      const step = flowById(i.flowId)?.steps.find((s) => s.id === i.stepId);
      return (step?.terminal || i.status === "dropped" ? "完成" : step?.phase) === ph;
    }).length);
    const bound = p.workspaces || [];
    const settings = state.projectSettings === p.id;
    const dir = bound.length
      ? `<code title="${esc(bound.map((w) => w.rootPath).join("\n"))}">${esc(bound[0].rootPath)}</code>`
      : `<span class="warn-note">还没绑工作目录</span><button type="button" class="link-btn" data-project-settings="${esc(p.id)}">去绑定</button>`;
    return `<section class="card project-card">
      <div class="row project-head"><h2>${esc(p.title)}</h2><span class="muted small">${esc(`${open.length} 进行中${waiting ? ` · ${waiting} 待你` : ""}`)}</span></div>
      <div class="bar" title="${esc(`共 ${its.length} 项`)}">${by.map((n, i) => `<span title="${esc(`${PHASES[i]} ${n}`)}" style="width:${its.length ? Math.round((n / its.length) * 100) : 0}%;background:${PHASE_COLOR[PHASES[i]]}"></span>`).join("")}</div>
      <div class="project-facts"><span class="muted">目录</span>${dir}</div>
      <div class="project-facts"><span class="muted">默认流程</span><span>${esc(flowById(p.flowId)?.name || "未设置")}</span></div>
      ${settings ? `<div class="project-settings">
        <label>工作目录<select data-project-workspace="${esc(p.id)}">${workspaceOptions(bound[0]?.id || "", bound.length ? "保持当前目录" : "选择目录…")}</select></label>
        <label>默认流程<select data-project-flow="${esc(p.id)}">${flowOptions(p.flowId)}</select></label>
        <p class="muted small">改默认流程只影响之后的新需求；每条需求提的时候还能另选。</p>
      </div>` : ""}
      <div class="row wrap">
        <button type="button" class="btn primary" data-project-new="${esc(p.id)}" ${noStaff ? "disabled title=\"先到「组织」招聘员工\"" : ""}>+ 新需求</button>
        <button type="button" class="btn ghost" data-project-board="${esc(p.id)}">看板</button>
        <button type="button" class="btn ghost push" data-project-settings="${esc(p.id)}" aria-pressed="${settings}">${settings ? "收起设置" : "设置"}</button>
      </div>
    </section>`;
  }).join("") || `<div class="card empty-note">${all.length ? "没有匹配的项目。" : noStaff ? "还没有项目。先到「组织」招聘至少一位员工，再回来新建项目。" : "还没有项目。点右上「+ 新建项目」建第一个。"}</div>`;
}

function openNewItem(projectId = "") {
  const form = $("#newItemForm");
  if (state.view !== "newItem") {
    form.reset();
    state.newFlow = "";
    state.newStart = "";
    showPage("newItem");
  }
  renderNewItemForm();
  if (projectId && projects().some((p) => p.id === projectId)) {
    $("#newItemProject").value = projectId;
    renderNewItemForm();
  }
  form.elements.title.focus();
}

// ─── flow settings ──────────────────────────────────────────────────────

function editableFlows() {
  return state.flowsCatalog.flows || [];
}

function ensureFlowEdit() {
  const flows = editableFlows();
  if (state.flowEdit && (state.flowEdit.isNew || flows.some((f) => f.id === state.flowEdit.id))) return;
  const base = flows.find((f) => f.id === state.board?.flowId) || flows[0];
  state.flowEdit = base ? structuredClone(base) : null;
  state.flowPicked = 0;
}

function flowIssues(flow) {
  const issues = [];
  const names = flow.steps.map((s) => s.name.trim());
  let leading = true;
  flow.steps.forEach((s, i) => {
    if (s.terminal) return;
    const label = `第 ${i + 1} 步「${s.name || "未命名"}」`;
    if (!s.name.trim()) issues.push([i, `${label}没有名称`]);
    if (names.indexOf(s.name.trim()) !== i) issues.push([i, `${label}和前面的步骤重名`]);
    if (!s.output?.name?.trim()) issues.push([i, `${label}没写产出物，下一步拿不到输入`]);
    if (s.handoff?.kind === "employee" && !s.handoff.employeeId) issues.push([i, `${label}没选员工`]);
    if (s.handoff?.kind === "department" && !s.handoff.departmentId) issues.push([i, `${label}没选部门`]);
    if (s.onReject && !flow.steps.some((x) => x.id === s.onReject)) issues.push([i, `${label}的打回目标已不存在`]);
    if (s.optional && !leading) issues.push([i, `${label}设为可跳过，但前面有不可跳过的步骤。只有开头连续的步骤能跳过`]);
    if (!s.optional) leading = false;
  });
  if (!flow.name.trim()) issues.push([0, "流程没有名称"]);
  if (!flow.steps.some((s) => s.terminal)) issues.push([0, "流程缺少「完成」步骤"]);
  if (flow.steps.filter((s) => !s.terminal).every((s) => s.optional)) issues.push([0, "所有步骤都可跳过，至少要有一步必须执行"]);
  return issues;
}

function selectFlowById(flowId) {
  if (flowId === "__new") return false;
  const flow = editableFlows().find((entry) => entry.id === flowId);
  if (!flow) return false;
  state.flowEdit = structuredClone(flow);
  state.flowPicked = 0;
  return true;
}

const BLANK_FLOW = {
  id: "blank",
  name: "新流程",
  steps: [
    { id: "s1", name: "第一步", role: "custom", phase: "交付", handoff: { kind: "none" }, output: { name: "产出" } },
    { id: "done", name: "完成", phase: "完成", handoff: { kind: "none" }, terminal: true },
  ],
};

function uniqueFlowName(base) {
  const names = new Set(editableFlows().map((f) => f.name));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

function createFlowFromTemplate(templateId) {
  const template = templateId === BLANK_FLOW.id
    ? BLANK_FLOW
    : (state.flowsCatalog.templates || []).find((entry) => entry.id === templateId);
  if (!template) return false;
  state.flowEdit = {
    ...structuredClone(template),
    id: "",
    name: uniqueFlowName(template.name),
    isNew: true,
    version: 0,
  };
  state.flowPicked = 0;
  state.flowCreating = false;
  return true;
}

function savedFlow(flow) {
  return flow && !flow.isNew ? editableFlows().find((f) => f.id === flow.id) : null;
}

function flowDirty(flow) {
  if (!flow) return false;
  if (flow.isNew) return true;
  const saved = savedFlow(flow);
  if (!saved) return false;
  return flow.name.trim() !== saved.name || JSON.stringify(cleanFlowSteps(flow)) !== JSON.stringify(cleanFlowSteps(saved));
}

/** Leaving an edited flow drops its changes; ask first. */
function confirmLeaveFlow() {
  return !flowDirty(state.flowEdit) || window.confirm(`「${state.flowEdit.name || "这个流程"}」有没保存的修改，放弃吗？`);
}

function renderFlowList() {
  const flow = state.flowEdit;
  const items = state.board?.items || [];
  const rows = editableFlows().map((f) => {
    const on = !state.flowCreating && flow && !flow.isNew && flow.id === f.id;
    const shown = on ? flow : f;
    const defaults = projects().filter((p) => p.flowId === f.id).length;
    const active = items.filter((i) => i.flowId === f.id && i.status !== "done" && i.status !== "dropped").length;
    const meta = [defaults ? `${defaults} 个项目默认` : "", active ? `${active} 条进行中` : ""].filter(Boolean).join(" · ") || "还没在用";
    return flowListRow({ key: f.id, name: shown.name || "未命名", steps: shown.steps, meta, on, dirty: on && flowDirty(flow) });
  });
  if (flow?.isNew) rows.unshift(flowListRow({ key: "", name: flow.name || "未命名", steps: flow.steps, meta: "还没保存", on: !state.flowCreating, dirty: true }));
  $("#flowList").innerHTML = rows.join("") || `<div class="empty-note">还没有流程。</div>`;
}

function flowListRow({ key, name, steps, meta, on, dirty }) {
  const chain = steps.filter((x) => !x.terminal).map((x) => `<i>${esc(x.name)}</i>`).join("");
  return `<button type="button" class="flow-item${on ? " on" : ""}" data-pick-flow="${esc(key)}" aria-current="${on}"><span class="flow-item-top"><b>${esc(name)}</b>${dirty ? `<small class="flow-dirty">未保存</small>` : ""}</span><span class="ni-chain">${chain}</span><span class="muted small">${esc(meta)}</span></button>`;
}

function renderTemplateChoices() {
  const templates = [...(state.flowsCatalog.templates || []), BLANK_FLOW];
  $("#templateChoices").innerHTML = templates.map((t) => {
    const chain = t.steps.filter((x) => !x.terminal).map((x) => `<i>${esc(x.name)}</i>`).join("");
    const exists = editableFlows().some((f) => f.name === t.name);
    const desc = t.id === BLANK_FLOW.id ? "只有一步，自己从头搭。" : FLOW_BLURB[t.name] || "按这套模板的步骤走。";
    return `<button type="button" class="ni-flow" data-template="${esc(t.id)}"><span class="ni-flow-top"><b>${esc(t.id === BLANK_FLOW.id ? "空白流程" : t.name)}</b>${exists ? `<small class="ni-badge">已有同名</small>` : ""}</span><span class="ni-flow-desc">${esc(desc)}</span><span class="ni-chain">${chain}</span></button>`;
  }).join("");
}

function renderFlows() {
  ensureFlowEdit();
  const flow = state.flowEdit;
  if (!flow) state.flowCreating = true;
  renderFlowList();
  $("#flowCreate").classList.toggle("hidden", !state.flowCreating);
  $("#flowEditor").classList.toggle("hidden", state.flowCreating);
  $("#cancelFlowCreate").classList.toggle("hidden", !flow);
  if (state.flowCreating) {
    renderTemplateChoices();
    return;
  }
  const nameInput = $("#flowName");
  const nameKey = flow.isNew ? "__new" : flow.id;
  if (document.activeElement !== nameInput || nameInput.dataset.flow !== nameKey) {
    nameInput.value = flow.name;
    nameInput.dataset.flow = nameKey;
  }
  const picked = Math.min(state.flowPicked, flow.steps.length - 1);
  state.flowPicked = picked;
  $("#flowNodes").innerHTML = flow.steps.map((s, i) => {
    const back = s.onReject ? flow.steps.find((x) => x.id === s.onReject) : null;
    const phase = s.phase || (s.terminal ? "完成" : "");
    const meta = s.terminal
      ? "结束"
      : [ROLE_LABEL[s.role || "custom"], stepWho(s)].filter(Boolean).join(" · ");
    const tools = i === picked && !s.terminal
      ? `<span class="node-tools" role="toolbar" aria-label="${esc(`调整「${s.name}」`)}"><button type="button" data-move-step="-1" title="往前挪一步" aria-label="前移" ${i === 0 ? "disabled" : ""}>←</button><button type="button" data-move-step="1" title="往后挪一步" aria-label="后移" ${i >= flow.steps.length - 2 ? "disabled" : ""}>→</button><button type="button" class="danger" data-remove-step title="删掉这一步" aria-label="删除" ${flow.steps.length <= 2 ? "disabled" : ""}>✕</button></span>`
      : "";
    return `<div class="flow-cell">${tools}<button type="button" class="flow-node${i === picked ? " on" : ""}${s.terminal ? " end" : ""}" data-pick-step="${i}">
      ${phase ? `<span class="phase p${Math.max(0, PHASES.indexOf(phase))}">${esc(phase)}</span>` : ""}
      <b>${i + 1}. ${esc(s.name)}</b>
      <span class="muted small">${esc(meta)}</span>
      ${s.terminal ? "" : `<span class="out">${esc(s.output?.name || "未填产出")}</span>`}
      ${s.terminal || !back ? "" : `<span class="back on">${esc(back.id === s.id ? "原地修改" : `打回 ${back.name}`)}</span>`}
    </button>${i < flow.steps.length - 1 ? `<span class="flow-gap"><button type="button" class="add-step" data-insert-step="${i + 1}" aria-label="${esc(`在「${s.name}」后加一步`)}">+</button></span>` : ""}</div>`;
  }).join("");
  renderStepEditor(flow, picked);
  renderFlowChecks();
  $("#flowProjects").innerHTML = flow.isNew
    ? `<p class="muted small">保存后才能设为项目默认。</p>`
    : projects().map((p) => `<label class="check-row"><input type="checkbox" data-bind-project="${esc(p.id)}" ${p.flowId === flow.id ? "checked" : ""} /><span class="grow">${esc(p.title)}</span><span class="muted small">${esc(p.flowId === flow.id ? "默认用这套" : `现在：${flowById(p.flowId)?.name || "未设置"}`)}</span></label>`).join("") || `<div class="empty-note">还没有项目。</div>`;
}

function renderFlowChecks() {
  const issues = flowIssues(state.flowEdit);
  $("#flowIssues").classList.toggle("bad", issues.length > 0);
  $("#flowIssues").innerHTML = `<h2>${issues.length ? `有 ${issues.length} 个问题要先改` : "检查通过"}</h2>${issues.length ? `<div class="issues">${issues.map(([i, text]) => `<button type="button" class="issue" data-pick-step="${i}">${esc(text)}</button>`).join("")}</div>` : `<p class="muted small">每一步都有负责人和产出物，打回和跳过设置有效。</p>`}`;
  const flow = state.flowEdit;
  const dirty = flowDirty(flow);
  $("#saveFlowBtn").disabled = issues.length > 0 || !dirty;
  $("#saveFlowBtn").textContent = issues.length ? `先改 ${issues.length} 个问题` : flow.isNew ? "保存并启用" : "保存";
  $("#discardFlowBtn").classList.toggle("hidden", !dirty);
  $("#discardFlowBtn").textContent = flow.isNew ? "不建了" : "放弃修改";
  const state_ = $("#flowState");
  state_.className = `flow-state${dirty ? " dirty" : ""}`;
  state_.textContent = flow.isNew ? "新流程，还没保存" : dirty ? "有修改没保存" : `已保存 · 第 ${flow.version} 版`;
  renderFlowList();
}

function renderStepEditor(flow, picked) {
  const s = flow.steps[picked];
  const end = Boolean(s.terminal);
  const human = HUMAN_ROLES.has(s.role);
  const h = s.handoff || { kind: "none" };
  const people = employees().map((e) => `<option value="${esc(e.id)}" ${h.employeeId === e.id ? "selected" : ""}>${esc(e.displayName)} · ${esc(positionOf(e)?.title || "")}</option>`).join("");
  const depts = (state.org?.departments || []).map((d) => `<option value="${esc(d.id)}" ${h.departmentId === d.id ? "selected" : ""}>${esc(d.name)}</option>`).join("");
  const backOptions = flow.steps.slice(0, picked + 1).filter((x) => !x.terminal).map((x) => `<option value="${esc(x.id)}" ${s.onReject === x.id ? "selected" : ""}>${esc(x.id === s.id ? `${x.name}（原地）` : x.name)}</option>`).join("");
  $("#stepEditor").innerHTML = `
    <h2>第 ${picked + 1} 步 · ${esc(s.name)} <span class="muted small">的设置</span></h2>
    ${end ? `<p class="muted small">终点固定在最后，只能改名字。</p>` : ""}
    <div class="grid-fields">
      <label>名称<input data-field="name" maxlength="40" value="${esc(s.name)}" /></label>
      <label>阶段<select data-field="phase">${PHASES.map((p) => `<option ${((s.phase || (end ? "完成" : "交付")) === p) ? "selected" : ""}>${p}</option>`).join("")}</select></label>
      ${end ? "" : `<label>做什么<select data-field="role">${Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}" ${(s.role || "custom") === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>`}
    </div>
    ${end ? "" : `
    ${human ? `<p class="muted small">这一步等你处理，会出现在总览「待你处理」。</p>` : `
    <div class="grid-fields">
      <label>交给<select data-field="handoffKind"><option value="none" ${h.kind === "none" ? "selected" : ""}>当前负责人</option><option value="employee" ${h.kind === "employee" ? "selected" : ""}>指定员工</option><option value="department" ${h.kind === "department" ? "selected" : ""}>部门负责人挑人</option></select></label>
      ${h.kind === "employee" ? `<label>员工<select data-field="employeeId"><option value="">请选择</option>${people}</select></label>` : ""}
      ${h.kind === "department" ? `<label>部门<select data-field="departmentId"><option value="">请选择</option>${depts}</select></label>` : ""}
    </div>
    <div class="row wrap">
      ${h.kind === "department" ? `<label class="check"><input type="checkbox" data-field="split" ${h.split ? "checked" : ""} />可拆并行子任务</label>` : ""}
      <label class="check"><input type="checkbox" data-field="confirm" ${s.confirm ? "checked" : ""} />交付后需你确认</label>
    </div>`}
    <div class="grid-fields">
      <label>产出物<input data-field="outputName" maxlength="40" value="${esc(s.output?.name || "")}" placeholder="例如：需求文档" /></label>
      <label>打回退到<select data-field="onReject"><option value="">不能打回</option>${backOptions}</select></label>
    </div>
    <label>产出小节（每行一个）<textarea data-field="sections" rows="2">${esc((s.output?.sections || []).join("\n"))}</textarea></label>
    <label class="check"><input type="checkbox" data-field="optional" ${s.optional ? "checked" : ""} />登记时可跳过</label>
    <label>执行要求<textarea data-field="instructions" rows="2" maxlength="4000">${esc(s.instructions || "")}</textarea></label>`}`;
}

function updateStep(field, value) {
  const s = state.flowEdit.steps[state.flowPicked];
  const handoff = { ...(s.handoff || { kind: "none" }) };
  switch (field) {
    case "name": s.name = value; break;
    case "phase": s.phase = value; break;
    case "role":
      s.role = value;
      if (HUMAN_ROLES.has(value)) {
        s.handoff = { kind: "none" };
        s.confirm = false;
      }
      break;
    case "handoffKind":
      s.handoff = value === "employee" ? { kind: "employee", employeeId: "" } : value === "department" ? { kind: "department", departmentId: "" } : { kind: "none" };
      break;
    case "employeeId": s.handoff = { ...handoff, kind: "employee", employeeId: value }; break;
    case "departmentId": s.handoff = { ...handoff, kind: "department", departmentId: value }; break;
    case "split": s.handoff = { ...handoff, split: value }; break;
    case "confirm": s.confirm = value; break;
    case "optional": s.optional = value; break;
    case "outputName": s.output = { ...(s.output || {}), name: value }; break;
    case "sections": s.output = { ...(s.output || { name: s.name }), sections: value.split("\n").map((x) => x.trim()).filter(Boolean) }; break;
    case "onReject": s.onReject = value || undefined; break;
    case "instructions": s.instructions = value; break;
    default: break;
  }
}

function cleanFlowSteps(flow) {
  // Arrows follow the order on screen: each step passes to the next one.
  return flow.steps.map((s, i) => {
    const step = { id: s.id, name: s.name.trim(), handoff: s.handoff || { kind: "none" } };
    if (s.terminal) return { ...step, terminal: true, ...(s.phase ? { phase: s.phase } : {}) };
    const next = flow.steps[i + 1];
    if (next) step.onPass = next.id;
    if (s.onReject && flow.steps.findIndex((x) => x.id === s.onReject) <= i) step.onReject = s.onReject;
    if (s.role) step.role = s.role;
    if (s.phase) step.phase = s.phase;
    if (s.output?.name?.trim()) step.output = { name: s.output.name.trim(), ...(s.output.sections?.length ? { sections: s.output.sections } : {}) };
    if (s.confirm && !HUMAN_ROLES.has(s.role)) step.confirm = true;
    if (s.optional) step.optional = true;
    if (s.instructions?.trim()) step.instructions = s.instructions.trim();
    if (step.handoff.kind === "employee" && !step.handoff.employeeId) step.handoff = { kind: "none" };
    if (step.handoff.kind === "department" && !step.handoff.departmentId) step.handoff = { kind: "none" };
    return step;
  });
}

function newStepId(flow) {
  let id = "";
  do id = `s${Math.random().toString(36).slice(2, 8)}`;
  while (flow.steps.some((s) => s.id === id));
  return id;
}

// ─── new item ───────────────────────────────────────────────────────────

function renderNewItemForm() {
  const form = $("#newItemForm");
  const select = $("#newItemProject");
  const keep = select.value;
  select.innerHTML = projects().map((p) => `<option value="${esc(p.id)}">${esc(p.title)}</option>`).join("") || `<option value="">先在「项目」里新建项目</option>`;
  if (keep && projects().some((p) => p.id === keep)) select.value = keep;
  else if (state.project !== "all") select.value = state.project;
  const project = (state.board?.projects || []).find((p) => p.id === select.value);
  const defaultFlow = flowById(project?.flowId) || flowById(state.board?.flowId);
  const options = requestFlowOptions(defaultFlow);
  if (!options.some((o) => o.key === state.newFlow)) state.newFlow = options[0]?.key || "";
  const picked = options.find((o) => o.key === state.newFlow);
  $("#flowChoices").innerHTML = options.map((o) => {
    const on = o.key === state.newFlow;
    const chain = o.steps.filter((x) => !x.terminal).map((x) => `<i>${esc(x.name)}</i>`).join("");
    return `<button type="button" class="ni-flow" role="radio" data-new-flow="${esc(o.key)}" aria-checked="${on}" aria-pressed="${on}"><span class="ni-flow-top"><span class="ni-dot" aria-hidden="true"></span><b>${esc(o.name)}</b>${o.isDefault ? `<small class="ni-badge">项目默认</small>` : ""}</span><span class="ni-flow-desc">${esc(o.desc)}</span><span class="ni-chain">${chain}</span></button>`;
  }).join("");
  const flow = picked;
  const steps = flow?.steps || [];
  const firstMandatory = steps.findIndex((s) => !s.optional);
  const choices = steps.slice(0, firstMandatory + 1).filter((s) => !s.terminal);
  if (!choices.some((s) => s.id === state.newStart)) state.newStart = choices[0]?.id || "";
  const describe = (s, i) => {
    const skipped = i ? `跳过${steps.slice(0, i).map((x) => x.name).join("、")}，` : "";
    if (s.role === "research") return ["从调研开始", "新想法，先查清值不值得做。四个角度并行调研，交来调研报告。"];
    if (s.role === "spec") return [i === 0 ? "写需求" : "想法已明确，直接写需求", `${skipped}${stepWho(s) || "员工"}，根据你的描述和资料写需求文档。`];
    return [`从「${s.name}」开始`, skipped.replace(/，$/, "。")];
  };
  $("#startGroup").classList.toggle("hidden", choices.length < 2);
  $("#startChoices").innerHTML = choices.map((s, i) => {
    const [label, desc] = describe(s, steps.indexOf(s));
    const on = state.newStart === s.id;
    return `<button type="button" class="ni-seg" role="radio" data-start="${esc(s.id)}" aria-checked="${on}" aria-pressed="${on}"><b>${esc(label)}</b><span>${esc(desc)}</span></button>`;
  }).join("");
  const start = steps.find((s) => s.id === state.newStart);
  $("#researchFields").classList.toggle("hidden", start?.role !== "research");
  const who = start ? stepWho(start) : "";
  $("#newItemHint").innerHTML = start
    ? `登记后进入 <b>${esc(start.name)}</b>${who ? `<span class="muted"> · ${esc(who)}</span>` : ""}${flow ? `<span class="muted"> · ${esc(flow.name)}</span>` : ""}`
    : "";
  form.dataset.flow = flow?.key || "";
}

const FLOW_BLURB = {
  产品全流程: "新想法、新功能：先调研值不值得做，再写需求、出方案、开发、审查，最后你验收。",
  小改动: "改文案、调样式、修个小问题：写需求后直接开发和审查，不调研、不出方案。",
  研发交付: "方案已经定了，只要开发、审查、验收。",
  内容生产: "文章、文案类：撰写、审校、发布前确认。",
};

/** What a request can follow: the company's flows, then templates it has not made yet. Project default first. */
function requestFlowOptions(defaultFlow) {
  const flows = editableFlows().length ? editableFlows() : state.board?.flows || [];
  const names = new Set(flows.map((f) => f.name));
  const options = [
    ...flows.map((f) => ({ key: `flow:${f.id}`, flowId: f.id, name: f.name, steps: f.steps, isDefault: f.id === defaultFlow?.id })),
    ...(state.flowsCatalog.templates || []).filter((t) => !names.has(t.name)).map((t) => ({ key: `tpl:${t.id}`, templateId: t.id, name: t.name, steps: t.steps, isDefault: false })),
  ].map((o) => ({ ...o, desc: FLOW_BLURB[o.name] || "按这套流程的步骤走。" }));
  return options.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

function parseMaterials(text) {
  return String(text || "")
    .split(/[,，\n]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((name) => ({ kind: /^https?:\/\//i.test(name) || /链接|官网/.test(name) ? "link" : /\.[a-z0-9]{2,5}$/i.test(name) ? "file" : "note", name }));
}

// ─── events ─────────────────────────────────────────────────────────────

let dragCard = null;
let suppressClick = false;

function itemFlowSteps(item) {
  if (!item) return [];
  return (state.board?.flows || []).find((flow) => flow.id === item.flowId)?.steps
    || boardFlow()?.steps
    || [];
}

function earlierStepIds(item) {
  const steps = itemFlowSteps(item);
  const index = steps.findIndex((step) => step.id === item.stepId);
  if (index <= 0) return new Set();
  return new Set(steps.slice(0, index).filter((step) => !step.terminal).map((step) => step.id));
}

function columnAtPoint(event) {
  const stack = typeof document.elementsFromPoint === "function"
    ? document.elementsFromPoint(event.clientX, event.clientY)
    : [document.elementFromPoint(event.clientX, event.clientY)].filter(Boolean);
  for (const el of stack) {
    if (!el?.closest) continue;
    if (el.closest(".card-item.dragging")) continue;
    const column = el.closest("[data-drop-step]");
    if (column) return column;
  }
  return event.target.closest?.("[data-drop-step]") || null;
}

function dropKind(column, card) {
  if (!column || !card) return null;
  const stepId = column.dataset.dropStep;
  if (!stepId || stepId === card.step) return null;
  if (stepId === card.next) return "forward";
  if (card.earlier.has(stepId)) return "rewind";
  return null;
}

function askRewindReason(stepName) {
  return new Promise((resolve) => {
    const modal = $("#rewindModal");
    const form = $("#rewindForm");
    const input = $("#rewindReason");
    const cancel = $("#rewindCancel");
    const hint = $("#rewindHint");
    if (!modal || !form || !input) {
      resolve("");
      return;
    }
    const title = $("#rewindTitle");
    if (title) title.textContent = `退回「${stepName}」并重新开跑`;
    if (hint) hint.textContent = "写下原因，会写进目标步骤的执行指令。";
    input.value = "";
    modal.classList.remove("hidden");
    setTimeout(() => input.focus(), 0);
    const finish = (value) => {
      modal.classList.add("hidden");
      form.removeEventListener("submit", onSubmit);
      cancel?.removeEventListener("click", onCancel);
      document.removeEventListener("keydown", onKey);
      resolve(value);
    };
    const onSubmit = (event) => {
      event.preventDefault();
      finish(input.value.trim());
    };
    const onCancel = () => finish("");
    const onKey = (event) => {
      if (event.key === "Escape") finish("");
    };
    form.addEventListener("submit", onSubmit);
    cancel?.addEventListener("click", onCancel);
    document.addEventListener("keydown", onKey);
  });
}

document.addEventListener("dragstart", (event) => {
  const card = event.target.closest("[data-drag-item]");
  if (!card || card.getAttribute("draggable") !== "true") {
    event.preventDefault();
    return;
  }
  const item = (state.board?.items || []).find((entry) => entry.id === card.dataset.dragItem);
  const earlier = earlierStepIds(item || {
    id: card.dataset.dragItem,
    stepId: card.dataset.step,
    flowId: boardFlow()?.id,
  });
  for (const id of String(card.dataset.earlier || "").split(",")) {
    if (id) earlier.add(id);
  }
  dragCard = {
    id: card.dataset.dragItem,
    seq: Number(card.dataset.seq),
    status: card.dataset.status,
    step: card.dataset.step || item?.stepId || "",
    next: card.dataset.next || "",
    earlier,
  };
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", dragCard.id);
  // Defer so the browser can snapshot the drag image before we punch through hits.
  requestAnimationFrame(() => card.classList.add("dragging"));
});

document.addEventListener("dragend", () => {
  dragCard = null;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  document.querySelectorAll(".column.drop").forEach((el) => el.classList.remove("drop"));
  document.querySelectorAll(".card-item.dragging").forEach((el) => el.classList.remove("dragging"));
});

document.addEventListener("dragover", (event) => {
  if (!dragCard) return;
  const column = columnAtPoint(event);
  document.querySelectorAll(".column.drop").forEach((el) => { if (el !== column) el.classList.remove("drop"); });
  const kind = dropKind(column, dragCard);
  if (!kind) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  column.classList.add("drop");
});

document.addEventListener("drop", async (event) => {
  const column = columnAtPoint(event);
  document.querySelectorAll(".column.drop").forEach((el) => el.classList.remove("drop"));
  if (!column || !dragCard) return;
  event.preventDefault();
  const moving = dragCard;
  dragCard = null;
  document.querySelectorAll(".card-item.dragging").forEach((el) => el.classList.remove("dragging"));
  const name = column.dataset.stepName || "目标步骤";
  const kind = dropKind(column, moving);
  if (!kind) {
    toast("只能拖到下一列，或拖回更早的列重做", true);
    return;
  }
  const targetId = column.dataset.dropStep;
  const flow = (state.board?.flows || []).find((entry) => entry.steps?.some((step) => step.id === targetId || step.id === moving.step));
  const target = flow?.steps?.find((step) => step.id === targetId);
  if (kind === "rewind") {
    const reason = await askRewindReason(name);
    if (!reason) {
      toast("退回要写原因", true);
      return;
    }
    try {
      await run("退回重做", () => invoke(METHODS.act, {
        workItemId: moving.id,
        action: "rewind",
        actorId: ACTOR,
        expectedSeq: moving.seq,
        stepId: targetId,
        reason,
      }));
      toast(`已退回「${name}」，按你的原因重新开始`);
      await loadAll();
    } catch (error) {
      toast(errorMessage(error), true);
    }
    return;
  }
  if (target?.role === "acceptance") {
    toast("验收要打开卡片，逐条勾选后再通过", true);
    return;
  }
  if (moving.status !== "wait_you") {
    toast("这一步还没交付，交付后才能拖到下一列。拖过去会自动开始下一步的写作或执行", true);
    return;
  }
  try {
    await run("进入下一步", () => invoke(METHODS.act, { workItemId: moving.id, action: "pass", actorId: ACTOR, expectedSeq: moving.seq }));
    toast(`已进入「${name}」，${stepActor(target)}`);
    await loadAll();
  } catch (error) {
    toast(errorMessage(error), true);
  }
});

function applyShellLayout() {
  document.querySelector(".shell")?.classList.toggle("rail-collapsed", Boolean(state.railCollapsed));
  const toggle = $("#railToggle");
  if (toggle) {
    toggle.textContent = state.railCollapsed ? "›" : "‹";
    toggle.title = state.railCollapsed ? "展开左侧导航" : "收起左侧导航";
    toggle.setAttribute("aria-label", toggle.title);
  }
}

function persistLayoutPrefs() {
  localStorage.setItem("forgeCompany.railCollapsed", state.railCollapsed ? "1" : "0");
  localStorage.setItem("forgeCompany.itemDocCollapsed", state.itemDocCollapsed ? "1" : "0");
  localStorage.setItem("forgeCompany.itemDocWidth", String(Math.round(Number(state.itemDocWidth) || 36)));
}

function beginDocPaneResize(handle) {
  const split = handle.closest(".item-split");
  if (!split || split.classList.contains("doc-collapsed")) return;
  split.classList.add("resizing");
  const onMove = (event) => {
    const rect = split.getBoundingClientRect();
    if (!rect.width) return;
    const pct = ((event.clientX - rect.left) / rect.width) * 100;
    const next = Math.min(70, Math.max(18, pct));
    state.itemDocWidth = next;
    split.style.setProperty("--item-doc-width", `${next}%`);
  };
  const onUp = () => {
    split.classList.remove("resizing");
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    persistLayoutPrefs();
  };
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", onUp);
}

document.addEventListener("click", async (event) => {
  if (suppressClick) return;
  const target = event.target.closest("button, [data-open]");
  if (!target) return;
  if (target.id === "railToggle" || target.closest?.("#railToggle")) {
    state.railCollapsed = !state.railCollapsed;
    persistLayoutPrefs();
    applyShellLayout();
    return;
  }
  if (target.hasAttribute("data-toggle-doc-pane")) {
    state.itemDocCollapsed = !state.itemDocCollapsed;
    persistLayoutPrefs();
    return refreshItemView();
  }
  if (target.hasAttribute("data-resize-doc-pane")) {
    // Drag starts on pointerdown; ignore click.
    return;
  }
  if (target.id === "companySwitchBtn" || target.closest?.("#companySwitchBtn")) {
    void openCompanySwitcher();
    return;
  }
  if (target.hasAttribute("data-company-switch-close")) {
    closeCompanySwitcher();
    return;
  }
  if (target.dataset.switchCompany) {
    if (target.dataset.switchCompany === state.companyId) return closeCompanySwitcher();
    switchToCompany(target.dataset.switchCompany, target.dataset.companyName);
    return;
  }
  if (target.dataset.openCompany) {
    state.companyId = target.dataset.openCompany;
    state.companyName = target.dataset.companyName || "";
    localStorage.setItem("forgeCompany.companyId", state.companyId);
    localStorage.setItem("forgeCompany.companyName", state.companyName);
    await loadAll();
    return;
  }
  if (target.dataset.orgTab) {
    setOrgTab(target.dataset.orgTab);
    renderOrganization();
    return;
  }
  if (target.hasAttribute("data-publish-login")) {
    try {
      await run("打开发布登录", () => beginPublishLogin(target.getAttribute("data-publish-login") || ""));
    } catch {}
    return;
  }
  if (target.hasAttribute("data-publish-confirm")) {
    try {
      await run("确认发布登录", () => confirmPublishLogin(target.getAttribute("data-publish-confirm") || ""));
    } catch {}
    return;
  }
  if (target.hasAttribute("data-publish-disconnect")) {
    try {
      await run("断开发布账号", () => disconnectPublishAccount(target.getAttribute("data-account-id") || ""));
    } catch {}
    return;
  }
  if (target.dataset.editEmployee) {
    if (state.view === "office") showPage("organization");
    state.workAssign = "";
    state.workAssignEmployee = "";
    state.orgTab = "people";
    state.editEmployee = target.dataset.editEmployee;
    renderOrganization();
    $("#employeeEditor")?.scrollIntoView({ block: "nearest" });
    return;
  }
  if (target.id === "cancelEditEmployee") {
    state.editEmployee = "";
    return renderOrganization();
  }
  if (target.dataset.nav) {
    const next = target.dataset.nav;
    showPage(next);
    if (["overview", "office", "gatherings"].includes(next)) void loadAll();
    return;
  }
  if (target.dataset.gatherOpen) {
    if (state.view !== "gatherings") showPage("gatherings");
    stopGatheringAuto();
    state.gatheringId = target.dataset.gatherOpen;
    state.gatheringBusy = true;
    renderGatherings();
    try {
      const detail = await invoke(METHODS.gatheringsGet, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
      });
      state.gatheringDetail = detail;
    } catch (error) {
      toast(errorMessage(error), true);
    } finally {
      state.gatheringBusy = false;
      renderGatherings();
    }
    return;
  }
  if (target.dataset.meetingWork) {
    if (state.gatheringDetail?.gathering?.companyId !== state.companyId) return;
    state.gatherMinutesOpen = false;
    renderGatherMinutesModal();
    return openItem(target.dataset.meetingWork);
  }
  if (target.hasAttribute("data-meeting-action")) {
    const meeting = state.gatheringDetail?.gathering;
    if (!meeting || meeting.companyId !== state.companyId || meeting.id !== state.gatheringId) return;
    const [project, owner] = target.parentElement.querySelectorAll("select");
    const projectId = project?.value;
    if (!projectId) return toast("请先选择所属项目", true);
    const ownerId = owner?.value;
    if (!ownerId) return toast("请先选择行动项负责人", true);
    target.disabled = true;
    try {
      const actionIndex = Number(target.dataset.meetingAction);
      const result = await run("转为工作项", () => invoke(METHODS.gatheringsCreateWork, {
        gatheringId: meeting.id, actionIndex, projectId, ownerId,
      }));
      if (state.companyId !== meeting.companyId || state.gatheringId !== meeting.id) return;
      const outcome = state.gatheringDetail.gathering.outcome;
      (outcome.actionWorkIds ??= [])[actionIndex] = result.workItemId;
      renderGatherMinutesModal();
      toast("行动项已关联工作项");
      await loadAll();
    } catch {
      target.disabled = false;
    }
    return;
  }
  if (target.hasAttribute("data-gather-minutes-open")) {
    if (!state.gatheringDetail?.gathering?.outcome) return;
    state.gatherMinutesOpen = true;
    renderGatherMinutesModal();
    return;
  }
  if (target.hasAttribute("data-gather-minutes-close") || target.id === "gatherMinutesModal") {
    if (target.id === "gatherMinutesModal" && event.target !== target) return;
    state.gatherMinutesOpen = false;
    renderGatherMinutesModal();
    return;
  }
  if (target.hasAttribute("data-gather-auto-start")) {
    if (!state.gatheringId || state.gatheringBusy) return;
    if ((state.gatheringDetail?.gathering?.roundCount || 0) >= (state.gatheringDetail?.gathering?.maxRounds || 0)) {
      toast("已达到会议轮数上限，请结束会议并生成纪要", true);
      return;
    }
    void startGatheringAuto();
    return;
  }
  if (target.hasAttribute("data-gather-auto-stop")) {
    stopGatheringAuto();
    state.gatheringBusy = false;
    renderGatherings();
    toast("已停止自动接话");
    return;
  }
  if (target.hasAttribute("data-gather-tick")) {
    const count = Number(target.getAttribute("data-gather-tick") || 1) || 1;
    if (!state.gatheringId || state.gatheringBusy || state.gatheringAuto) return;
    state.gatheringBusy = true;
    renderGatherings();
    try {
      const result = await run("会议发言", () => invoke(METHODS.gatheringsTick, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
        count,
      }));
      state.gatheringDetail = result;
      await loadGatherings({ quiet: true });
      const speeches = Number(result?.speeches || 0);
      const notes = (result?.produced || []).filter((t) => t.speakerKind === "system").length;
      if (speeches > 0) {
        toast(speeches > 1 ? `已发言 ${speeches} 轮${notes ? `，跳过 ${notes} 人` : ""}` : "下一位已发言");
      } else {
        toast(notes ? "本轮暂无发言，已在会议记录中注明" : "这轮没有新发言");
      }
    } catch {
      /* run() already toasted */
    } finally {
      state.gatheringBusy = false;
      renderGatherings();
    }
    return;
  }
  if (target.hasAttribute("data-gather-pause")) {
    if (!state.gatheringId) return;
    stopGatheringAuto();
    try {
      state.gatheringDetail = await run("暂停会议", () => invoke(METHODS.gatheringsPause, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
      }));
      await loadGatherings({ quiet: true });
      toast("已暂停");
      renderGatherings();
    } catch {
      /* run() already toasted */
    } finally {
      state.gatheringBusy = false;
      renderGatherings();
    }
    return;
  }
  if (target.hasAttribute("data-gather-add-rounds")) {
    if (!state.gatheringId || state.gatheringBusy) return;
    try {
      state.gatheringDetail = await run("延长会议", () => invoke(METHODS.gatheringsAddRounds, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
        extra: GATHER_EXTRA_ROUNDS,
      }));
      await loadGatherings({ quiet: true });
      const g = state.gatheringDetail?.gathering;
      toast(g ? `会议已延长至 ${g.maxRounds} 轮，点「继续」或「自动接话」接着聊` : "会议已延长");
      renderGatherings();
    } catch {
      /* run() already toasted */
    }
    return;
  }
  if (target.hasAttribute("data-gather-resume")) {
    if (!state.gatheringId || state.gatheringBusy || state.gatheringAuto) return;
    try {
      state.gatheringDetail = await run("继续会议", () => invoke(METHODS.gatheringsResume, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
      }));
      await loadGatherings({ quiet: true });
      toast("已继续");
      renderGatherings();
    } catch {
      /* run() already toasted */
    }
    return;
  }
  if (target.hasAttribute("data-gather-stop")) {
    if (!state.gatheringId) return;
    stopGatheringAuto();
    state.gatheringBusy = true;
    renderGatherings();
    try {
      state.gatheringDetail = await run("整理纪要", () => invoke(METHODS.gatheringsStop, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
      }));
      await loadGatherings({ quiet: true });
      toast("会议已结束，点击「查看纪要」阅读会议纪要");
      state.gatherMinutesOpen = false;
    } catch {
      /* run() already toasted */
    } finally {
      state.gatheringBusy = false;
      renderGatherings();
    }
    return;
  }
  if (target.hasAttribute("data-work-new")) return openNewItem();
  if (target.dataset.workAssign && target.dataset.employee) {
    const form = $("#workAssignForm");
    const nextMode = target.dataset.workAssign;
    const nextEmployee = target.dataset.employee;
    if (state.workAssign !== nextMode || state.workAssignEmployee !== nextEmployee) form?.reset();
    state.workAssign = nextMode;
    state.workAssignEmployee = nextEmployee;
    state.orgTab = "people";
    state.editEmployee = "";
    showPage("organization");
    form?.elements.title?.focus();
    return;
  }
  if (target.hasAttribute("data-work-assign-cancel")) {
    state.workAssign = "";
    state.workAssignEmployee = "";
    return renderOrganization();
  }
  if (target.dataset.projectNew) return openNewItem(target.dataset.projectNew);
  if (target.dataset.projectSettings) {
    state.projectSettings = state.projectSettings === target.dataset.projectSettings ? "" : target.dataset.projectSettings;
    return renderProjects();
  }
  if (target.id === "newProjectBtn" || target.id === "cancelNewProject") {
    const form = $("#projectForm");
    const opening = target.id === "newProjectBtn" && form.classList.contains("hidden");
    form.classList.toggle("hidden", !opening);
    if (opening) {
      renderProjects();
      form.elements.title.focus();
    }
    return;
  }
  if (target.dataset.projectBoard) {
    state.project = target.dataset.projectBoard;
    state.boardFlowId = "";
    state.mine = false;
    return showPage("board");
  }
  if (target.dataset.open) return openItem(target.dataset.open);
  if (target.hasAttribute("data-toggle-done")) {
    state.showDone = !state.showDone;
    return renderBoard();
  }
  if (target.hasAttribute("data-back-board") || target.hasAttribute("data-close")) {
    return backToBoard();
  }
  if (target.hasAttribute("data-edit-item")) {
    const d = state.detail;
    if (!d) return;
    state.editingItem = d.id;
    state.editDraft = { title: d.title || "", problem: d.problem || "", expectedOutcome: d.expectedOutcome || "" };
    refreshItemView();
    $("#itemEditForm")?.elements.title.focus();
    return;
  }
  if (target.hasAttribute("data-cancel-edit")) {
    state.editingItem = "";
    state.editDraft = null;
    return refreshItemView();
  }
  if (target.hasAttribute("data-save-edit")) return saveItemEdits();
  if (target.hasAttribute("data-remove-item")) return removeItem();
  if (target.dataset.tab) {
    state.tab = target.dataset.tab;
    return refreshItemView();
  }
  if (target.dataset.read) {
    state.reader = { key: target.dataset.read, outputId: target.dataset.outputId };
    state.readerEdit = false;
    renderReader();
    if (target.dataset.outputId) $('#reader .ver-mark[aria-pressed="true"]')?.focus();
    return;
  }
  if (target.hasAttribute("data-close-reader")) {
    state.reader = null;
    state.readerEdit = false;
    state.docEdit = null;
    return renderReader();
  }
  if (target.dataset.workspacePage) {
    const box = target.closest("fieldset");
    const model = box && workspacePages.get(box.id);
    if (!model) return;
    const pages = Math.max(1, Math.ceil(orderedWorkspaceChoices(model).length / WORKSPACE_PAGE));
    model.page = Math.min(pages - 1, Math.max(0, model.page + Number(target.dataset.workspacePage)));
    return renderWorkspacePicker(box);
  }
  if (target.dataset.doc) {
    if (state.docEdit?.key === target.dataset.doc) return;
    state.openDoc = state.openDoc === target.dataset.doc ? "" : target.dataset.doc;
    return refreshItemView();
  }
  if (target.dataset.editDoc) {
    const key = target.dataset.editDoc;
    const stepId = key.slice(String(state.detail?.id || "").length + 1);
    const latest = (state.detail?.outputs || []).filter((o) => o.stepId === stepId).at(-1);
    if (!latest || latest.status !== "waiting") return toast("没有待确认的产出物可编辑", true);
    state.openDoc = key;
    state.docEdit = { key, body: latest.bodyMd || "" };
    state.reader = { key };
    state.readerEdit = true;
    return renderReader();
  }
  if (target.hasAttribute("data-cancel-reader-edit") || target.hasAttribute("data-cancel-doc-edit")) {
    state.readerEdit = false;
    state.docEdit = null;
    if (state.reader) return renderReader();
    return refreshItemView();
  }
  if (target.hasAttribute("data-save-doc-edit")) return saveDocEdit();
  if (target.hasAttribute("data-authorize-figma")) return authorizeFigmaForCurrentWork();
  if (target.dataset.act) return act(target.dataset.act);
  if (target.hasAttribute("data-retry-child")) {
    const childId = target.getAttribute("data-retry-child") || "";
    const d = state.detail;
    if (!d || !childId) return;
    const child = (d.subtasks || []).find((t) => t.id === childId);
    const who = child?.assignee || "子任务";
    toast(`正在只重跑「${who}」…`);
    try {
      await run(`修复·${who}`, () => invoke(METHODS.act, {
        workItemId: d.id,
        action: "retryChild",
        actorId: ACTOR,
        expectedSeq: d.seq,
        childId,
      }));
      toast(`已只重跑「${who}」待修复项，不会动待验收的。`);
      void loadDetail(d.id).then(() => refreshItemView());
      void loadAll();
    } catch {}
    return;
  }
  if (target.hasAttribute("data-open-run")) {
    try {
      const d = state.detail;
      const attrRun = target.getAttribute("data-open-run") || "";
      const attrSession = target.getAttribute("data-open-session") || "";
      const progress = d?.runProgress;
      const liveChild = (d?.subtasks || []).find((t) => t.runId || t.sessionId);
      const runId = (attrRun && attrRun !== "true" ? attrRun : "") || progress?.runId || liveChild?.runId || liveChild?.lastRunId || "";
      const sessionId = attrSession || progress?.sessionId || liveChild?.sessionId || "";
      if (!runId && !sessionId) {
        toast("当前没有可打开的执行会话。拆分后的子任务可能在排队（同目录写锁一次只能跑一个）。", true);
        return;
      }
      await api().openWorkbench(
        runId ? `forge://workbench/run/${runId}` : undefined,
        {
          workItemId: d?.id,
          ...(sessionId ? { sessionId } : {}),
          ...(d?.workspaceRoot ? { cwd: d.workspaceRoot } : {}),
        },
      );
    } catch (error) {
      toast(`打开工作台失败：${errorMessage(error)}`, true);
    }
    return;
  }
  if (target.hasAttribute("data-mention-name")) {
    insertMention(target.getAttribute("data-mention-name") || "");
    return;
  }
  if (state.mention.open && !target.closest?.("#mentionMenu") && target.id !== "draftInput") {
    closeMentionMenu();
  }
  if (target.hasAttribute("data-send")) return sendComment();
  if (target.hasAttribute("data-quick-reply")) {
    const body = target.getAttribute("data-quick-reply") || "";
    if (target.hasAttribute("data-authorize-figma") || body === "__authorize_figma__") {
      return authorizeFigmaForCurrentWork();
    }
    if (target.hasAttribute("data-connect-publish") || body === "__connect_publish__") {
      return openPublishAccountsPanel();
    }
    if (target.hasAttribute("data-quick-fill")) {
      state.draft = body;
      refreshItemView();
      const input = $("#draftInput");
      if (input) {
        input.focus();
        const pos = input.value.length;
        input.setSelectionRange(pos, pos);
      }
      toast("请补全退回原因后发送");
      return;
    }
    return sendComment(body);
  }
  if (target.hasAttribute("data-copy-start-cmd")) {
    const tip = state.detail?.runPreview?.tip || target.getAttribute("title") || "";
    if (!tip) return toast("没有可复制的启动说明", true);
    try {
      await navigator.clipboard.writeText(tip);
      toast("已复制启动说明");
    } catch (error) {
      toast(`复制失败：${errorMessage(error)}`, true);
    }
    return;
  }
  if (target.hasAttribute("data-run-dev")) {
    const idx = Number(target.getAttribute("data-run-dev"));
    const row = state.detail?.runPreview?.startCommands?.[idx];
    const action = target.getAttribute("data-run-action") || "start";
    const ports = startCommandPorts(row);
    if (!row?.cwd || !row?.command) return toast("没有可启动的命令", true);
    if (typeof api().runDev !== "function") {
      toast("当前桌面版本还不支持一键启动，请点「复制启动说明」到终端执行", true);
      return;
    }
    try {
      await api().runDev({ cwd: row.cwd, command: row.command, action, ports });
      if (action === "stop") {
        toast(`已停止：${startCommandStopLabel(row)}`);
        await refreshLocalDevStatus({ quiet: true, repaint: true });
      } else if (action === "restart") {
        toast(`已重启：${startCommandActionLabel(row, true)}（终端会重新拉起）`);
        setTimeout(() => void refreshLocalDevStatus({ quiet: true, repaint: true }), 1200);
      } else {
        toast(`已在终端启动：${row.label}`);
        setTimeout(() => void refreshLocalDevStatus({ quiet: true, repaint: true }), 1500);
      }
    } catch (error) {
      const msg = errorMessage(error);
      if (/No handler registered|run-dev/i.test(msg)) {
        try {
          await navigator.clipboard.writeText(`cd ${row.cwd} && ${row.command}`);
        } catch {}
        toast("桌面主进程未更新：已复制启动命令。请完全退出并重启 Forge 桌面后再点启动。", true);
        return;
      }
      toast(`${action === "stop" ? "停止" : action === "restart" ? "重启" : "启动"}失败：${msg}`, true);
    }
    return;
  }
  if (target.hasAttribute("data-open-delivery")) {
    const rel = target.getAttribute("data-open-delivery") || "";
    if (/^https?:\/\//i.test(rel)) {
      try {
        await api().openPath(rel);
        toast( /127\.0\.0\.1|localhost/i.test(rel)
          ? "已打开预览（若空白请先点「启动后端/前端」）"
          : "已打开链接");
      } catch (error) {
        toast(`打不开：${errorMessage(error)}`, true);
      }
      return;
    }
    const root = deliveryWorkspaceRoot(state.detail) || state.detail?.runPreview?.workspaceRoot || "";
    if (!root) {
      toast("找不到工作目录（项目与负责人均未绑定），无法打开文件", true);
      return;
    }
    const abs = !rel || rel === "." ? root : joinWorkspacePath(root, rel);
    try {
      await api().openPath(abs);
      toast(rel && rel !== "." ? `已打开 ${rel}` : "已打开工作区");
    } catch (error) {
      toast(`打不开：${errorMessage(error)}`, true);
    }
    return;
  }
  if (target.hasAttribute("data-ask-revise")) return askReviseFromDiscussion();
  if (target.dataset.removeMaterial) {
    try {
      await run("移除资料", () => invoke(METHODS.materialRemove, { materialId: target.dataset.removeMaterial }));
      await loadDetail(state.selectedId);
      refreshItemView();
    } catch {}
    return;
  }
  if (target.dataset.stat) {
    state.mine = target.dataset.stat === "mine";
    state.showDone = target.dataset.stat === "done";
    state.project = "all";
    state.query = "";
    $("#boardSearch").value = "";
    return showPage("board");
  }
  if (target.dataset.newFlow) {
    state.newFlow = target.dataset.newFlow;
    state.newStart = "";
    return renderNewItemForm();
  }
  if (target.dataset.start) {
    state.newStart = target.dataset.start;
    return renderNewItemForm();
  }
  if (target.dataset.pickFlow !== undefined) {
    const key = target.dataset.pickFlow;
    const flow = state.flowEdit;
    const same = key ? flow && !flow.isNew && flow.id === key : flow?.isNew;
    if (same) {
      state.flowCreating = false;
      return renderFlows();
    }
    if (!confirmLeaveFlow()) return;
    state.flowCreating = false;
    if (key && !selectFlowById(key)) toast("没找到这个流程", true);
    return renderFlows();
  }
  if (target.id === "newFlowBtn") {
    state.flowCreating = true;
    return renderFlows();
  }
  if (target.id === "cancelFlowCreate") {
    state.flowCreating = false;
    return renderFlows();
  }
  if (target.dataset.template) {
    if (!confirmLeaveFlow()) return;
    if (!createFlowFromTemplate(target.dataset.template)) return toast("没有可用模板", true);
    toast("改好后点「保存并启用」，才会出现在提需求的选项里。");
    renderFlows();
    $("#flowName")?.select();
    return;
  }
  if (target.id === "discardFlowBtn") {
    const flow = state.flowEdit;
    if (!flow) return;
    if (flow.isNew) state.flowEdit = null;
    else selectFlowById(flow.id);
    return renderFlows();
  }
  if (target.dataset.pickStep) {
    state.flowPicked = Number(target.dataset.pickStep);
    return renderFlows();
  }
  if (target.dataset.insertStep && state.flowEdit) {
    const at = Number(target.dataset.insertStep);
    const prev = state.flowEdit.steps[at - 1];
    state.flowEdit.steps.splice(at, 0, {
      id: newStepId(state.flowEdit),
      name: "新步骤",
      role: "custom",
      phase: prev?.phase || "交付",
      handoff: { kind: "none" },
      output: { name: "运营方案" },
      confirm: true,
    });
    state.flowPicked = at;
    return renderFlows();
  }
  if (target.dataset.moveStep && state.flowEdit) {
    const i = state.flowPicked;
    const j = i + Number(target.dataset.moveStep);
    const steps = state.flowEdit.steps;
    if (j < 0 || j >= steps.length - 1 || steps[i].terminal) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    state.flowPicked = j;
    return renderFlows();
  }
  if (target.hasAttribute("data-remove-step") && state.flowEdit) {
    const steps = state.flowEdit.steps;
    const removed = steps[state.flowPicked];
    if (!removed || removed.terminal || steps.length <= 2) return;
    if (!window.confirm(`删掉「${removed.name || "这一步"}」？保存后才真正生效。`)) return;
    steps.splice(state.flowPicked, 1);
    steps.forEach((s) => {
      if (s.onReject === removed.id) delete s.onReject;
    });
    state.flowPicked = Math.max(0, state.flowPicked - 1);
    return renderFlows();
  }
});

document.addEventListener("change", async (event) => {
  const target = event.target;
  if (target.id === "boardProject") {
    state.project = target.value;
    state.boardFlowId = "";
    return renderBoard();
  }
  if (target.id === "workProject") {
    state.workProject = target.value;
    return renderWorkPanel();
  }
  if (target.id === "boardFlow") {
    state.boardFlowId = target.value;
    return renderBoard();
  }
  if (target.dataset.check !== undefined && state.detail) {
    state.checks[`${state.detail.id}:${target.dataset.check}`] = target.checked;
    return refreshItemView();
  }
  if (target.id === "reassignSelect") return act("reassign", { employeeId: target.value });
  if (target.dataset.access) {
    try {
      await run("设置调用权限", () => invoke(METHODS.accessSet, { employeeId: target.dataset.access, mode: target.value }));
      state.access[target.dataset.access] = target.value;
      toast(target.value === "anyone"
        ? `之后谁都可以把事交给${employeeName(target.dataset.access) || "这位员工"}`
        : target.value === "department"
          ? `之后只有本部门的人能把事交给${employeeName(target.dataset.access) || "这位员工"}`
          : `之后只有上级能把事交给${employeeName(target.dataset.access) || "这位员工"}`);
    } catch {
      target.value = state.access[target.dataset.access] || "anyone";
    }
    return;
  }
  if (target.id === "newItemProject") {
    state.newFlow = "";
    state.newStart = "";
    return renderNewItemForm();
  }
  if (target.dataset.projectFlow) {
    try {
      await run("切换项目流程", () => invoke(METHODS.setProjectFlow, { projectId: target.dataset.projectFlow, flowId: target.value }));
      toast("默认流程已改，之后的新需求默认按它走。");
    } catch {}
    return loadAll();
  }
  if (target.dataset.projectWorkspace) {
    if (!target.value) return;
    try {
      await run("绑定目录", () => invoke(METHODS.bindProjectWorkspaces, { projectId: target.dataset.projectWorkspace, workspaceIds: [target.value] }));
      toast("目录已绑定，在职员工都拿到了这个目录的写权限。");
    } catch {}
    return loadAll();
  }
  if (target.id === "hirePosition") {
    const suggested = target.selectedOptions[0]?.dataset.talent;
    if (suggested) $("#hireTalent").value = suggested;
    renderSkillChips($("#hireSkills"), $("#hireTalent").value, null);
    return;
  }
  if (target.id === "seatTitle") {
    const catalog = (state.onboard?.seatCatalog || []).find((s) => s.title === target.value);
    const dept = (state.onboard?.departments || []).find((d) => d.name === catalog?.department);
    if (dept) $("#seatDepartment").value = dept.id;
    return;
  }
  if (target.dataset.bindProject && state.flowEdit) {
    try {
      await run("切换项目流程", () => invoke(METHODS.setProjectFlow, { projectId: target.dataset.bindProject, flowId: target.checked ? state.flowEdit.id : null }));
      toast(target.checked ? "已设为这个项目的默认流程" : "已取消，这个项目回到产品全流程");
      await loadAll();
    } catch {
      target.checked = !target.checked;
    }
    return;
  }
  if (target.dataset.field && state.flowEdit) {
    updateStep(target.dataset.field, target.type === "checkbox" ? target.checked : target.value);
    return renderFlows();
  }
  if (target.name === "kind" && target.closest("#materialForm")) state.matKind = target.value;
});

document.addEventListener("input", (event) => {
  const target = event.target;
  if (target.id === "draftInput") {
    state.draft = target.value;
    syncMentionFromInput(target);
  }
  if (target.id === "projectSearch") {
    state.projectQuery = target.value;
    renderProjects();
  }
  if (target.id === "boardSearch") {
    state.query = target.value;
    renderBoard();
  }
  if (target.id === "flowName" && state.flowEdit) {
    state.flowEdit.name = target.value;
    renderFlowChecks();
  }
  if (target.dataset.field && state.flowEdit && target.type !== "checkbox" && target.tagName !== "SELECT") {
    updateStep(target.dataset.field, target.value);
    renderFlowChecks();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.target.id !== "draftInput") return;
  if (state.mention.open) {
    const list = mentionCandidates(state.mention.query);
    if (event.key === "Escape") {
      event.preventDefault();
      closeMentionMenu();
      return;
    }
    if (event.key === "ArrowDown" && list.length) {
      event.preventDefault();
      state.mention.index = (state.mention.index + 1) % list.length;
      renderMentionMenu();
      return;
    }
    if (event.key === "ArrowUp" && list.length) {
      event.preventDefault();
      state.mention.index = (state.mention.index - 1 + list.length) % list.length;
      renderMentionMenu();
      return;
    }
    if ((event.key === "Enter" || event.key === "Tab") && list.length) {
      if (event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      insertMention(list[state.mention.index]?.displayName || list[0].displayName);
      return;
    }
  }
  if (event.key !== "Enter" || event.shiftKey) return;
  // Let the IME commit the current word. Swallowing this Enter drops the text and looks like a failed send.
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void sendComment();
});

document.addEventListener("submit", async (event) => {
  const form = event.target;
  if (form.id === "gatherCreateForm") {
    event.preventDefault();
    if (state.gatheringBusy) return;
    const place = form.elements.place.value;
    const topicMode = form.elements.topicMode.value;
    const topic = form.elements.topic.value.trim();
    const hostEmployeeId = form.elements.hostEmployeeId.value || "";
    const autoStart = Boolean(form.elements.autoStart?.checked);
    const participantIds = state.gatherDraft.participantIds || [];
    const maxRounds = Number(form.elements.maxRounds?.value);
    if (participantIds.length < 2) return toast("至少选 2 人", true);
    if (!topic) return toast("先写主题或开场", true);
    if (!Number.isInteger(maxRounds) || maxRounds < 2 || maxRounds > GATHER_MAX_ROUNDS) {
      return toast(`轮数填 2～${GATHER_MAX_ROUNDS} 之间的整数`, true);
    }
    const template = MEETING_TEMPLATES.find((t) => t.name === state.gatherDraft.template);
    const agendaTopic = template ? `【${template.name}】${topic} · ${template.agenda}` : topic;
    state.gatherDraft = { ...state.gatherDraft, place, topicMode, topic, hostEmployeeId, autoStart };
    state.gatheringBusy = true;
    renderGatherings();
    try {
      const created = await run("发起会议", () => invoke(METHODS.gatheringsCreate, {
        companyId: state.companyId,
        place,
        topicMode,
        topic: agendaTopic,
        participantIds,
        hostEmployeeId: hostEmployeeId || undefined,
        maxRounds,
      }));
      state.gatheringId = created.gathering.id;
      state.gatheringDetail = created;
      state.gatherDraft = { ...state.gatherDraft, topic: "" };
      await loadGatherings({ quiet: true });
      toast(autoStart ? "会议已开始，开始自动接话" : "会议已开始");
      state.gatheringBusy = false;
      renderGatherings();
      if (autoStart) {
        void startGatheringAuto();
      } else {
        state.gatheringBusy = true;
        renderGatherings();
        try {
          const ticked = await run("首轮发言", () => invoke(METHODS.gatheringsTick, {
            companyId: state.companyId,
            gatheringId: state.gatheringId,
            count: 1,
          }));
          state.gatheringDetail = ticked;
          await loadGatherings({ quiet: true });
        } catch {
          /* room is open; user can retry「下一位发言」 */
        } finally {
          state.gatheringBusy = false;
          renderGatherings();
        }
      }
    } catch {
      /* run() already toasted create failures */
      state.gatheringBusy = false;
      renderGatherings();
    }
    return;
  }
  if (form.id === "gatherSayForm") {
    event.preventDefault();
    if (!state.gatheringId || state.gatheringBusy) return;
    const body = form.elements.body.value.trim();
    if (!body) return;
    state.gatheringBusy = true;
    renderGatherings();
    try {
      const result = await run("插入发言", () => invoke(METHODS.gatheringsSay, {
        companyId: state.companyId,
        gatheringId: state.gatheringId,
        body,
        autoTick: true,
      }));
      state.gatheringDetail = result;
      await loadGatherings({ quiet: true });
      toast("已插入，并请下一位接话");
    } catch {
      /* run() already toasted */
    } finally {
      state.gatheringBusy = false;
      renderGatherings();
    }
    return;
  }
  if (form.id !== "materialForm") return;
  event.preventDefault();
  const kind = form.elements.kind.value;
  const name = form.elements.name.value.trim();
  if (!name) return;
  try {
    await run("添加资料", () => invoke(METHODS.materialAdd, { workItemId: state.selectedId, kind, name, actorId: ACTOR }));
    state.matKind = kind;
    await loadDetail(state.selectedId);
    refreshItemView();
    toast("资料已添加，会交给后续每一步。");
  } catch {}
});

/** Mirror daemon revise-intent cues so the UI toast/status match real behavior. */
function looksLikeReviseRequest(body, { allowAffirmation = false } = {}) {
  const text = String(body || "").trim();
  if (!text) return false;
  if (/^\/(?:改|revise)\b/i.test(text)) return true;
  const plain = text.replace(/@[^\s@]+/g, " ").replace(/\s+/g, " ").trim();
  const reviseVerb = String.raw`(?:修改|改)\s*(?:一?下|一下|稿|改)?`;
  const revisePrefix = String.raw`(?:好的?|行|可以|那就这样|那就|ok|OK)?\s*(?:请)?(?:直接)?(?:按(?:讨论|你说的|刚才说的|上面|这个)\s*)?`;
  const reviseCue = new RegExp(`^${revisePrefix}${reviseVerb}(?:吧|了)?[.!。！]*$`, "i");
  if (/(?:怎么|如何|怎样|要不要|能不能|可不可以|是否|吗|？|\?)/.test(plain) && !reviseCue.test(plain)) return false;
  if (reviseCue.test(plain)) return true;
  if (/^(?:请)?按讨论修改[.!。！]*$/i.test(plain)) return true;
  if (allowAffirmation && /^(?:确认|好的?|行|可以|照做|就这样|同意|ok|OK)[.!。！]*$/i.test(plain)) return true;
  if (new RegExp(`^${revisePrefix}${reviseVerb}(?:吧)?[：:\\s]+`, "i").test(plain)) return true;
  return false;
}

async function authorizeFigmaForCurrentWork() {
  const workItemId = state.detail?.id;
  const companyId = state.companyId;
  if (!workItemId || !companyId || state.authorizingFigma) return;
  if (typeof api()?.authorizeFigma !== "function") {
    toast("当前客户端还不支持一键授权，请升级 Forge Company", true);
    return;
  }
  state.authorizingFigma = true;
  refreshItemView();
  toast("正在打开 Figma 授权页…");
  try {
    const result = await api().authorizeFigma({ companyId, workItemId });
    if (result?.ok) {
      toast(result.message || "Figma 已授权。请点「已授权，继续」。");
    } else {
      toast(result?.message || "授权未完成，请重试并在浏览器中点 Allow。", true);
    }
  } catch (error) {
    toast(`打开授权失败：${errorMessage(error)}`, true);
  } finally {
    state.authorizingFigma = false;
    refreshItemView();
  }
}

async function confirmReviewedPost(detail) {
  if (detail.publication) return toast("该稿已经提交，请勿重复发布。", true);
  const review = detail.publishReview;
  if (!review) {
    toast("没有可直接发布的待审稿。请核对目标账号 ID 和唯一的正文 JSON；如有待审正文，须与 JSON 一致。未发布。", true);
    return;
  }
  if (!review.connected) return openPublishAccountsPanel();
  const dialog = $("#publishReview");
  if (dialog.open) return;
  $("#publishReviewTarget").textContent = `${review.platform} · ${review.accountName}（${review.accountId}） · 第 ${review.version} 版`;
  $("#publishReviewText").textContent = [review.title, review.text].filter(Boolean).join("\n\n");
  $("#publishReviewSubmit").textContent = `发布到${review.platform}`;
  const verified = $("#publishVerified");
  verified.checked = false;
  verified.required = Boolean(review.verifyPreviousId);
  $("#publishVerifyPrevious").hidden = !verified.required;
  const management = { "小红书": "「笔记管理」", "今日头条": "「作品管理」" }[review.platform] || "创作者后台";
  $("#publishVerifyLabel").textContent = `我已在${review.platform}${management}核实，这篇内容未发布且不在审核中。`;
  dialog.returnValue = "";
  dialog.showModal();
  $("#publishReviewText").scrollTop = 0;
  await new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
  if (dialog.returnValue !== "publish" || state.sendingComment) return;
  if (review.verifyPreviousId && !verified.checked) return;
  if (state.detail?.id !== detail.id || state.detail.publishReview?.fingerprint !== review.fingerprint
    || state.detail.publishReview?.verifyPreviousId !== review.verifyPreviousId) {
    return toast("待审稿或账号已变更，请重新核对。未发布。", true);
  }
  state.sendingComment = true;
  state.tab = "log";
  state.pendingComment = { body: `正在发布到${review.platform}，等待连接器回执…`, at: new Date().toISOString(), note: true };
  if (/^确认发布[。！!]*$/.test(state.draft.trim())) state.draft = "";
  refreshItemView();
  try {
    const result = await invoke(METHODS.publishConfirmDraft, {
      workItemId: detail.id, fingerprint: review.fingerprint,
      ...(review.verifyPreviousId ? { verifiedUnpublishedId: review.verifyPreviousId } : {}),
    });
    toast(result.message, !result.submitted && (!result.published || !result.passed));
  } catch (error) {
    toast(`未收到发布回执：${errorMessage(error)}。请核对平台记录后再操作。`, true);
  } finally {
    state.pendingComment = null;
    state.sendingComment = false;
    await loadAll();
    refreshItemView();
  }
}

async function sendComment(presetBody) {
  const field = $("#draftInput");
  const body = String(presetBody ?? field?.value ?? state.draft).trim();
  if (!body || !state.detail || state.sendingComment) return;
  if (/^确认发布[。！!]*$/.test(body)) return confirmReviewedPost(state.detail);
  const workItemId = state.detail.id;
  const note = body.startsWith("/note");
  const canAffirmRevise = state.detail.status === "wait_you"
    && (state.detail.outputs || []).some((o) => o.stepId === state.detail.stepId && o.status === "waiting");
  const revise = !note && looksLikeReviseRequest(body, { allowAffirmation: false });
  const mentioned = employees().filter((e) => body.includes(`@${e.displayName}`)).map((e) => e.displayName);
  const who = note ? "" : mentioned.length ? mentioned.join("、") : state.detail.respondent?.name || "";
  state.sendingComment = true;
  state.pendingComment = { body, who, note, at: new Date().toISOString() };
  if (!presetBody) state.draft = "";
  state.tab = "log";
  refreshItemView();
  const stylePick = !note && canAffirmRevise && /(?:选(?:择)?|用|按)\s*(?:风格\s*)?[A-Ea-e]\b|(?:风格|theme)\s*[-_]?\s*[A-Ea-e]\b/i.test(body);
  const passCue = !note && canAffirmRevise && /^(?:确认|好的?|行|可以|照做|就这样|同意|通过|没问题|ok|OK)[.!。！]*$/i.test(body.replace(/@[^\s@]+/g, " ").replace(/\s+/g, " ").trim());
  const rejectCue = !note && canAffirmRevise && /^(?:请)?(?:退回重写|退回|打回|重写)/i.test(body.replace(/@[^\s@]+/g, " ").trim());
  toast(
    note ? "已记下备注。"
      : stylePick ? "已发送选择，正在继续…"
      : passCue ? "已发送确认…"
      : rejectCue ? "已发送退回…"
      : revise && who ? `已请${who}按讨论改稿…`
      : who ? `已发给${who}，正在回答…`
      : "已记下，但没有员工会回答。写 @姓名 指定一位。",
    !note && !who && !stylePick && !passCue && !rejectCue,
  );
  try {
    const result = await run(
      revise ? "按讨论修改" : stylePick ? "按选择继续" : passCue ? "确认" : rejectCue ? "退回" : "发送",
      () => invoke(METHODS.addComment, { workItemId, authorId: ACTOR, body }),
    );
    state.pendingComment = null;
    if (result?.failures?.length) toast(`有 ${result.failures.length} 位员工没能完成：${errorMessage({ message: result.failures[0].error })}`, true);
    else if (result?.continued) toast("已按你的选择继续，员工开始下一阶段。");
    else if (result?.passed) toast("已确认，进入下一步。");
    else if (result?.rejected) toast("已退回，员工会按原因重做。");
    else if (result?.revised) {
      toast("已按讨论改稿。若还缺图会自动开跑出图；否则请放大阅读后再「确认」进下一步。");
      const key = `${workItemId}:${state.detail?.stepId || ""}`;
      if (state.detail?.stepId) {
        state.reader = { key };
        state.readerEdit = false;
      }
    } else if (result?.replies?.length) toast("数字员工已回复，写在下面的记录里。");
    else if (!note) toast("已记下。没有员工可回答；写 @姓名 可以指定一位员工。", true);
    // The comment is already saved. Refreshing the board used to sit on the
    // send button for the whole reload, which felt like the click never landed.
    void (async () => {
      if (result?.continued || result?.passed || result?.rejected) await loadAll();
      else await loadDetail(workItemId);
      if (state.selectedId !== workItemId) return;
      refreshItemView();
      if (result?.revised && state.reader) renderReader();
    })();
  } catch {
    state.pendingComment = null;
    if (!presetBody) state.draft = body;
    refreshItemView();
  } finally {
    state.sendingComment = false;
    refreshItemView();
    if (state.reader) renderReader();
  }
}

function askReviseFromDiscussion() {
  const extra = (state.draft || "").trim();
  const body = extra && !looksLikeReviseRequest(extra) ? `/改 ${extra}` : (extra || "/改");
  state.draft = "";
  return sendComment(body);
}

for (const form of [$("#createCompanyForm"), $("#companySwitchCreateForm")]) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = form.elements.name.value.trim();
    const starter = form.elements.starter.value || undefined;
    const button = form.querySelector("button[type=submit]");
    if (!name || button.disabled) return;
    button.disabled = true;
    try {
      const company = await run("创建公司", () => api().invoke(METHODS.createCompany, { name, starter }));
      switchToCompany(company.id || company.companyId, company.name || name);
    } catch {
      button.disabled = false;
    }
  });
}

$("#newItemBtn").addEventListener("click", () => {
  if (state.view === "newItem") return $("#newItemForm").elements.title.focus();
  openNewItem(state.view === "board" && state.project !== "all" ? state.project : "");
});
$("#cancelNewItem").addEventListener("click", () => showPage(state.returnView));

$("#workAssignForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const mode = state.workAssign === "loop" ? "loop" : "solo";
  const title = form.elements.title.value.trim();
  const projectId = form.elements.projectId.value;
  const employeeId = state.workAssignEmployee || form.elements.employeeId.value;
  const brief = form.elements.brief.value.trim();
  if (!projectId) return toast("先在「项目」里新建一个项目", true);
  if (!employeeId) return toast("先在「组织」里招聘至少一位员工", true);
  if (!title) return;
  const who = employeeName(employeeId) || "员工";
  try {
    const result = await run(mode === "loop" ? "定期来做" : "安排一件事", () => invoke(
      mode === "loop" ? METHODS.loopWork : METHODS.assignWork,
      {
        projectId,
        employeeId,
        title,
        brief: brief || undefined,
        every: mode === "loop" ? form.elements.every.value : undefined,
        actorId: ACTOR,
      },
    ));
    state.workAssign = "";
    state.workAssignEmployee = "";
    form.reset();
    await loadAll();
    if (result?.startError) toast(`已交给${who}，但这轮没开跑：${result.startError}`, true);
    else if (mode === "loop") toast(`已交给${who}，并按周期重复执行。`);
    else toast(`已交给${who}，正在单独处理。`);
    if (result?.workItemId) void openItem(result.workItemId);
  } catch {}
});

$("#newItemForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const title = form.elements.title.value.trim();
  const projectId = form.elements.projectId.value;
  const ownerId = employees()[0]?.id;
  if (!projectId) return toast("先在「项目」里新建一个项目", true);
  if (!ownerId) return toast("先在「组织」里招聘至少一位员工", true);
  if (!title) return;
  const project = (state.board?.projects || []).find((p) => p.id === projectId);
  const chosen = requestFlowOptions(flowById(project?.flowId)).find((o) => o.key === state.newFlow);
  try {
    const result = await run("登记", () => invoke(METHODS.register, {
      projectId,
      title,
      flowId: chosen?.flowId && !chosen.isDefault ? chosen.flowId : undefined,
      templateId: chosen?.templateId,
      startStepId: state.newStart || undefined,
      targetUser: form.elements.targetUser.value.trim() || undefined,
      materials: parseMaterials(form.elements.materials.value),
      actorId: ACTOR,
      ownerId,
    }));
    form.reset();
    state.mine = false;
    state.query = "";
    $("#boardSearch").value = "";
    state.newFlow = "";
    toast("已登记，负责的员工开始处理。");
    state.selectedId = result?.workItemId || "";
    if (state.selectedId) sessionStorage.setItem("forgeCompany.selectedId", state.selectedId);
    state.tab = "log";
    state.view = "board";
    state.returnView = "board";
    state.project = projectId;
    await loadAll();
    state.boardFlowId = (state.board?.items || []).find((i) => i.id === state.selectedId)?.flowId || "";
    showPage("board");
  } catch {}
});

document.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.dataset.gatherParticipant) {
    const id = target.dataset.gatherParticipant;
    const checked = target.checked;
    const set = new Set(state.gatherDraft.participantIds || []);
    if (checked) {
      set.add(id);
    } else {
      set.delete(id);
      if (state.gatherDraft.hostEmployeeId === id) state.gatherDraft.hostEmployeeId = "";
    }
    state.gatherDraft.participantIds = [...set];
    renderGatherings();
    return;
  }
  if (target.closest?.("#gatherCreateForm")) {
    const form = $("#gatherCreateForm");
    if (form) {
      state.gatherDraft.place = form.elements.place.value;
      state.gatherDraft.topicMode = form.elements.topicMode.value;
      state.gatherDraft.topic = form.elements.topic.value;
      state.gatherDraft.hostEmployeeId = form.elements.hostEmployeeId.value || "";
      state.gatherDraft.autoStart = Boolean(form.elements.autoStart?.checked);
      if (target.name === "template") {
        const draft = state.gatherDraft;
        draft.template = target.value;
        const template = MEETING_TEMPLATES.find((t) => t.name === draft.template);
        if (template) {
          draft.place = template.informal ? "tea_room" : "meeting_room";
          draft.topicMode = template.informal ? "open" : "fixed";
          draft.maxRounds = String(GATHER_PLACES[draft.place].rounds);
        }
        renderGatherings();
        return;
      }
      if (target.name === "maxRounds") state.gatherDraft.maxRounds = form.elements.maxRounds.value;
      if (target.name === "topicMode" || target.name === "place" || target.name === "hostEmployeeId" || target.name === "autoStart") {
        renderGatherings();
      }
    }
    return;
  }
  if (target.id === "bindTalent") {
    const employee = employees().find((person) => person.id === state.editEmployee);
    renderSkillChips($("#bindSkills"), target.value, employee);
  }
  if (target.id === "hireTalent") renderSkillChips($("#hireSkills"), target.value, null);
  if (target.id === "bindRuntime") {
    fillRuntimeControls($("#bindRuntime"), $("#bindModel"), $("#bindModelField"), formatRuntimeBinding(target.value, ""));
  }
  if (target.id === "hireRuntime") {
    fillRuntimeControls($("#hireRuntime"), $("#hireModel"), $("#hireModelField"), formatRuntimeBinding(target.value, ""));
  }
  const box = target.closest("fieldset");
  const model = box && workspacePages.get(box.id);
  if (!model) return;
  if (target.matches("[data-workspace]")) {
    if (target.checked) {
      if (!model.grants.some((grant) => grant.workspaceId === target.value)) {
        model.grants.push({ workspaceId: target.value, mode: "write", isDefault: false });
      }
    } else {
      model.grants = model.grants.filter((grant) => grant.workspaceId !== target.value);
    }
  } else if (target.matches("[data-workspace-mode]")) {
    const grant = model.grants.find((row) => row.workspaceId === target.dataset.workspaceId);
    if (!grant) return;
    grant.mode = target.value === "read" ? "read" : "write";
    if (grant.mode === "read") grant.isDefault = false;
  } else if (target.matches("[data-workspace-default]")) {
    for (const grant of model.grants) {
      grant.isDefault = grant.workspaceId === target.value;
      if (grant.isDefault) grant.mode = "write";
    }
  } else return;
  model.grants = cloneWorkspaceGrants(model.grants);
  renderWorkspacePicker(box);
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const switcher = $("#companySwitchModal");
  if (switcher && !switcher.classList.contains("hidden")) {
    closeCompanySwitcher();
    return;
  }
  if (state.gatherMinutesOpen) {
    state.gatherMinutesOpen = false;
    renderGatherMinutesModal();
    return;
  }
  if (!state.reader) return;
  state.reader = null;
  renderReader();
});

$("#bindForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const employee = employees().find((person) => person.id === state.editEmployee);
  const form = event.currentTarget;
  const talentTemplateId = form.elements.talentTemplateId.value;
  if (!employee) return;
  if (!talentTemplateId) return toast("先选择人才包", true);
  const autonomyLevel = Number(form.elements.autonomyLevel?.value ?? 2);
  const departmentId = form.elements.departmentId?.value || "";
  const currentDept = departmentOf(employee)?.id || "";
  try {
    await run("保存员工", async () => {
      await invoke(METHODS.bind, {
        employeeId: employee.id,
        talentTemplateId,
        modelProfileId: runtimeBindingFromForm(form) || undefined,
        workspaces: workspaceGrantsForSave(employee, $("#bindWorkspaces")),
      });
      if (autonomyLevel !== employee.autonomyLevel) {
        await invoke(METHODS.setAutonomy, { employeeId: employee.id, autonomyLevel });
      }
      if (departmentId && departmentId !== currentDept) {
        await invoke(METHODS.moveDepartment, { employeeId: employee.id, departmentId });
      }
    });
    toast(`已保存 ${employee.displayName} 的配置。`);
    $("#bindWorkspaces").dataset.employee = "";
    workspacePages.delete("bindWorkspaces");
    await loadAll();
  } catch {}
});

$("#personaForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const employee = employees().find((person) => person.id === state.editEmployee);
  if (!employee) return;
  try {
    await run("保存人设", () => invoke(METHODS.setPersona, {
      employeeId: employee.id,
      persona: readPersonaFields($("#editPersona")),
    }));
    $("#editPersona").dataset.employee = "";
    toast(`已保存 ${employee.displayName} 的人设。`);
    await loadAll();
  } catch {}
});

$("#refreshPublishKit")?.addEventListener("click", async () => {
  const employee = employees().find((person) => person.id === state.editEmployee);
  if (!employee) return toast("先选择一名员工", true);
  const form = $("#bindForm");
  const talentTemplateId = employee.profile?.talentTemplateId
    || form?.elements?.talentTemplateId?.value
    || "marketing-growth-hacker";
  try {
    await run("补齐发布能力", () => invoke(METHODS.bind, {
      employeeId: employee.id,
      talentTemplateId,
      modelProfileId: employee.profile?.modelProfileId || runtimeBindingFromForm(form) || undefined,
      workspaces: workspaceGrantsForSave(employee, $("#bindWorkspaces")),
    }));
    toast("已按人才包刷新技能与工具（含发布）");
    await loadAll();
  } catch {}
});

$("#offboardEmployee")?.addEventListener("click", async () => {
  const employee = employees().find((person) => person.id === state.editEmployee);
  if (!employee) return;
  if (!window.confirm(`确认让 ${employee.displayName} 离职并腾出岗位？`)) return;
  try {
    await run("离职", () => invoke(METHODS.offboard, { employeeId: employee.id }));
    state.editEmployee = "";
    state.onboard = null;
    toast(`${employee.displayName} 已离职，岗位已空出。`);
    await loadAll();
  } catch {}
});

$("#hireForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.elements.positionId.value) return toast("先开空岗或等有空缺岗位", true);
  try {
    await run("入职", () => invoke(METHODS.onboard, {
      displayName: form.elements.displayName.value.trim(),
      positionId: form.elements.positionId.value,
      talentTemplateId: form.elements.talentTemplateId.value,
      modelProfileId: runtimeBindingFromForm(form) || undefined,
      autonomyLevel: Number(form.elements.autonomyLevel?.value ?? 2),
      workspaces: readWorkspaceGrants($("#hireWorkspaces")),
      persona: readPersonaFields($("#hirePersona")),
    }));
    form.reset();
    $("#hirePersona").dataset.ready = "";
    if (form.elements.autonomyLevel) form.elements.autonomyLevel.value = "2";
    state.onboard = null;
    workspacePages.delete("hireWorkspaces");
    state.orgTab = "people";
    toast("员工已入职。");
    await loadAll();
  } catch {}
});

$("#seatForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const departmentId = form.elements.departmentId.value;
  const title = form.elements.title.value;
  if (!departmentId || !title) return toast("先选部门和岗位类型", true);
  try {
    await run("开空岗", () => invoke(METHODS.openSeat, { departmentId, title }));
    state.onboard = null;
    toast(`已开空岗：${title}`);
    await loadAll();
  } catch {}
});

$("#departmentForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const name = form.elements.name.value.trim();
  if (!name) return toast("先写部门名称", true);
  try {
    await run("新建部门", () => invoke(METHODS.createDepartment, { name }));
    form.reset();
    state.onboard = null;
    state.orgTab = "people";
    toast(`已新建部门：${name}`);
    await loadAll();
  } catch {}
});

$("#projectForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const title = form.elements.title.value.trim();
  const flowId = form.elements.flowId.value;
  const workspaceId = form.elements.workspaceId.value;
  const ownerId = employees()[0]?.id;
  if (!title) return;
  if (!ownerId) return toast("先到「组织」招聘至少一位员工", true);
  try {
    let goalId = state.goals[0]?.id;
    if (!goalId) {
      const goal = await run("建目标", () => invoke(METHODS.createGoal, { title: "公司目标", ownerId }));
      goalId = goal.id;
    }
    const project = await run("新建项目", () => invoke(METHODS.createProject, { goalId, title }));
    const notes = [];
    if (flowId && flowId !== state.board?.flowId) {
      try {
        await run("设置流程", () => invoke(METHODS.setProjectFlow, { projectId: project.id, flowId }));
      } catch { notes.push("流程没设上"); }
    }
    if (workspaceId) {
      try {
        await run("绑定目录", () => invoke(METHODS.bindProjectWorkspaces, { projectId: project.id, workspaceIds: [workspaceId] }));
      } catch { notes.push("目录没绑上"); }
    }
    form.reset();
    form.classList.add("hidden");
    toast(notes.length ? `项目已建好，但${notes.join("、")}，可在卡片上重试。` : "项目已建好，登记第一个想法吧。");
    await loadAll();
    if (!notes.length) openNewItem(project.id);
  } catch {}
});

$("#saveFlowBtn").addEventListener("click", async () => {
  const flow = state.flowEdit;
  if (!flow || flowIssues(flow).length) return;
  try {
    const steps = cleanFlowSteps(flow);
    const saved = flow.isNew
      ? await run("新建流程", () => invoke(METHODS.createFlow, { name: flow.name.trim(), steps }))
      : await run("保存流程", () => invoke(METHODS.updateFlow, { flowId: flow.id, expectedVersion: flow.version, name: flow.name.trim(), steps }));
    state.flowEdit = structuredClone(saved);
    toast(flow.isNew ? "流程已建好，提需求时就能选它。" : "流程已保存，看板的列会跟着变。");
    await loadAll();
  } catch {}
});

$("#refreshBtn").addEventListener("click", () => {
  void loadAll({ reason: "manual" });
});
$("#openWorkbenchBtn").addEventListener("click", () => {
  Promise.resolve()
    .then(() => api().openWorkbench())
    .catch((error) => toast(`打开工作台失败：${errorMessage(error)}`, true));
});

document.addEventListener("pointerdown", (event) => {
  const handle = event.target.closest?.("[data-resize-doc-pane]");
  if (!handle) return;
  event.preventDefault();
  beginDocPaneResize(handle);
});

applyShellLayout();

try {
  api().onOpenWork?.((payload) => {
    const id = payload?.workItemId || payload?.id;
    if (!id) return;
    showPage("board");
    void openItem(id);
  });
} catch {}

// Keep running work fresh without stealing focus from forms or the discussion box.
document.addEventListener("input", rememberItemDraft);

setInterval(() => {
  if (document.hidden || state.loading || !state.companyId || state.editingItem || state.docEdit || state.readerEdit || dragCard) return;
  if (document.activeElement?.closest?.("form, #stepEditor, .item-foot, .item-talk-composer, .doc-edit, .reader")) return;
  if (state.reader) return;
  const busy = (state.board?.items || []).some((i) => ["running", "queued", "submitted", "reviewing", "published"].includes(i.status))
    || state.detail?.publication?.canSync
    || state.detail?.status === "running"
    || state.detail?.status === "queued";
  // Running work refreshes periodically; keep it light so clicks aren't stacked
  // behind a full board reload every few seconds.
  const watchingLive = state.view === "item" && (state.detail?.status === "running" || state.detail?.status === "queued");
  const intervalOk = watchingLive
    ? !state._lastLiveRefresh || Date.now() - state._lastLiveRefresh > 4000
    : !state._lastLiveRefresh || Date.now() - state._lastLiveRefresh > 8000;
  if (intervalOk && state.view === "office") {
    state._lastLiveRefresh = Date.now();
    void loadAll();
  } else if (busy && intervalOk && (state.view === "board" || state.view === "overview" || state.view === "item")) {
    state._lastLiveRefresh = Date.now();
    // On the item page, prefer detail-only refresh — cheaper than 7 board RPCs.
    if (watchingLive && state.selectedId) {
      void loadDetail(state.selectedId, { quiet: true }).then(() => {
        if (state.view === "item") refreshItemView();
      });
      return;
    }
    void loadAll({ reason: "auto" });
  }
}, 2000);

import("./flowchart.js").then((mod) => {
  window.mountFlowcharts = mod.mountFlowcharts;
  paintFlowcharts(document);
}).catch(() => {});

loadAll().catch((error) => setStatus(`连接失败：${errorMessage(error)}`, true));
