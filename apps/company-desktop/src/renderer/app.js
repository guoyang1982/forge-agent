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
  register: "company.workItems.register",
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
};

const ACTOR = "ceo";
const STATUS_LABEL = { wait_you: "等你处理", running: "执行中", queued: "排队中", paused: "已暂停", returned: "被打回", done: "已完成", dropped: "不做" };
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
const ACCESS_LABEL = { anyone: "所有员工", department: "本部门同事", managers: "仅上级" };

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
  tab: "flow",
  draft: "",
  checks: {},
  query: "",
  project: "all",
  mine: false,
  showDone: false,
  newStart: "",
  flowEdit: null,
  flowPicked: 0,
  matKind: "file",
  editEmployee: "",
  orgTab: "people",
  reader: "",
  loading: false,
  sendingComment: false,
  pendingComment: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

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
const positionOf = (employee) => (state.org?.positions || []).find((p) => p.id === employee?.positionId);
const departmentOf = (employee) => (state.org?.departments || []).find((d) => d.id === positionOf(employee)?.departmentId);
const projects = () => (state.board?.projects || []).filter((p) => !p.completed);
const flowById = (id) => (state.board?.flows || []).find((f) => f.id === id) || (state.flowsCatalog.flows || []).find((f) => f.id === id);
const projectTitle = (id) => (state.board?.projects || []).find((p) => p.id === id)?.title || "未归属项目";

function boardFlow() {
  if (state.project !== "all") {
    const project = (state.board?.projects || []).find((p) => p.id === state.project);
    if (project?.flowId) return flowById(project.flowId);
  }
  return flowById(state.board?.flowId);
}

async function showSetup() {
  $("#setupPanel").classList.remove("hidden");
  let companies = [];
  try {
    const listed = await api().invoke(METHODS.listCompanies, {});
    companies = Array.isArray(listed) ? listed : [];
  } catch (error) {
    setStatus(`连接失败：${errorMessage(error)}`, true);
    return;
  }
  const box = $("#existingCompanies");
  box.classList.toggle("hidden", companies.length === 0);
  $("#companyChoices").innerHTML = companies.map((company) =>
    `<button type="button" class="choice" data-open-company="${esc(company.id)}" data-company-name="${esc(company.name)}"><b>${esc(company.name)}</b><span>打开这家公司的看板</span></button>`,
  ).join("");
  $("#createCompanyTitle").textContent = companies.length ? "或创建一家新公司" : "创建你的数字公司";
  $("#createCompanyHint").textContent = companies.length
    ? "新公司是空的，要另外招聘员工、建项目。"
    : "创建后在「组织」里招聘员工、建项目，然后登记第一个想法。";
  setStatus(companies.length ? "选择一家公司" : "还没有公司");
}

async function loadAll() {
  if (!state.companyId) {
    await showSetup();
    return;
  }
  $("#setupPanel").classList.add("hidden");
  state.loading = true;
  const results = await Promise.allSettled([
    invoke(METHODS.board),
    invoke(METHODS.organization),
    invoke(METHODS.dashboard),
    invoke(METHODS.accessGet),
    invoke(METHODS.flows),
    invoke(METHODS.goals),
    invoke(METHODS.company),
  ]);
  state.loading = false;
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
  if (failed.length) setStatus(`部分数据没取到（${failed.length}）：${errorMessage(failed[0].reason)}`, true);
  else setStatus("已同步");
  if (state.selectedId) await loadDetail(state.selectedId, { quiet: true });
  render();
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
    if (changedItem || !state.openDoc.startsWith(`${detail.id}:`)) state.openDoc = defaultDoc(detail);
  } catch (error) {
    state.detail = null;
    state.selectedId = "";
    sessionStorage.removeItem("forgeCompany.selectedId");
    if (!quiet) toast(`打开工作项失败：${errorMessage(error)}`, true);
  }
}

function defaultDoc(detail) {
  const outputs = detail.outputs || [];
  const current = outputs.filter((o) => o.stepId === detail.stepId).at(-1);
  const pick = current || outputs.at(-1);
  return pick ? `${detail.id}:${pick.stepId}` : "";
}

// ─── shell ──────────────────────────────────────────────────────────────

const PAGE_TEXT = {
  board: ["看板", "从调研到完成一条线。列是流程步骤，写明谁负责、产出什么。"],
  overview: ["总览", "等你处理的事、各项目进展和员工表现。"],
  projects: ["项目", "每个项目用哪套流程、在哪个目录干活、进展到哪。从这里登记想法、跳到看板。"],
  organization: ["组织", "部门、员工、岗位和调用权限。"],
  newItem: ["登记新想法", "一句话说清问题，选好项目和从哪一步开始。登记后负责的员工马上开始处理。"],
  flows: ["流程设置", "每一步写清谁负责、交什么、要不要你确认、能不能跳过。看板的列就是这里的步骤。"],
};

function showPage(view) {
  if (view !== "newItem") state.returnView = view;
  state.view = view;
  const navOn = view === "newItem" ? state.returnView : view;
  $$(".nav").forEach((button) => button.classList.toggle("on", button.dataset.nav === navOn));
  $$(".page").forEach((page) => page.classList.toggle("hidden", page.dataset.page !== view));
  $("#pageTitle").textContent = PAGE_TEXT[view][0];
  $("#pageSub").textContent = PAGE_TEXT[view][1];
  render();
}

function render() {
  const items = state.board?.items || [];
  $("#companyLabel").textContent = state.companyName || "Forge Company";
  $("#brandMark").textContent = (state.companyName || "F").slice(0, 1);
  $("#navBoardCount").textContent = items.filter((i) => i.status !== "done" && i.status !== "dropped").length || "";
  const waiting = items.filter((i) => i.status === "wait_you").length;
  $("#navWaitingCount").textContent = waiting ? `${waiting} 待你` : "";
  $("#navPeopleCount").textContent = employees().length || "";
  $("#navProjectCount").textContent = projects().length || "";
  const flow = flowById(state.board?.flowId);
  $("#railFlow").innerHTML = flow
    ? `<span>流程：<b>${esc(flow.name)}</b></span><span>${esc(flow.steps.map((s) => s.name).join(" → "))}</span>`
    : "";
  if (state.view === "board") renderBoard();
  if (state.view === "overview") renderOverview();
  if (state.view === "projects") renderProjects();
  if (state.view === "organization") renderOrganization();
  if (state.view === "flows") renderFlows();
  renderReader();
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
  $("#mineToggle").setAttribute("aria-pressed", String(state.mine));
  const waiting = (state.board?.items || []).filter((i) => i.status === "wait_you").length;
  $("#mineToggle").textContent = `只看等我处理 · ${waiting}`;
  if (!flow) {
    $("#board").innerHTML = `<div class="empty-note">还没有流程。到「组织」里建一个项目，或到「流程设置」新建流程。</div>`;
    renderDrawer();
    return;
  }
  const items = visibleItems(flow);
  const terminal = flow.steps.find((s) => s.terminal);
  const doneCount = items.filter((i) => i.stepId === terminal?.id || i.status === "dropped").length;
  $("#doneToggle").setAttribute("aria-pressed", String(state.showDone));
  $("#doneToggle").textContent = state.showDone ? "收起已完成" : `展开已完成 · ${doneCount}`;
  const otherFlows = state.project === "all" ? (state.board?.items || []).filter((i) => i.flowId !== flow.id).length : 0;
  $("#boardSummary").textContent = `${items.filter((i) => i.status !== "done" && i.status !== "dropped").length} 项进行中${otherFlows ? ` · 另有 ${otherFlows} 项在其他流程，按项目筛选查看` : ""} · 把卡片拖到下一列，就会进入那一步并自动开始`;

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
  renderDrawer();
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
  const step = flow?.steps?.find((entry) => entry.id === item.stepId);
  const nextId = step?.onPass || "";
  const movable = Boolean(nextId) && item.status !== "done" && item.status !== "dropped";
  return `<button type="button" class="card-item${item.id === state.selectedId ? " on" : ""}" draggable="${movable ? "true" : "false"}" data-open="${esc(item.id)}" data-drag-item="${esc(item.id)}" data-seq="${esc(item.seq)}" data-status="${esc(item.status)}" data-next="${esc(nextId)}" aria-label="${esc(`${item.title}，${STATUS_LABEL[item.status] || ""}`)}">
    <span class="tags"><span class="badge ${esc(item.status)}">${esc(STATUS_LABEL[item.status] || item.status)}</span>${item.waitingOutput ? `<span class="badge">${esc(item.waitingOutput.name)}${item.waitingOutput.version > 1 ? ` 第 ${item.waitingOutput.version} 版` : ""}</span>` : ""}</span>
    <span class="title">${esc(item.title)}</span>
    <span class="project">${esc(projectTitle(item.projectId))}</span>
    <span class="card-foot"><span class="who"><span class="avatar">${esc(owner.slice(0, 1))}</span>${esc(owner)}</span><span>${esc(extras.join(" · "))}</span></span>
  </button>`;
}

// ─── drawer ─────────────────────────────────────────────────────────────

function renderDrawer() {
  const drawer = $("#drawer");
  const d = state.detail;
  if (!d || d.id !== state.selectedId) {
    drawer.classList.add("hidden");
    drawer.innerHTML = "";
    return;
  }
  const scroll = $(".drawer-body", drawer)?.scrollTop || 0;
  const flow = d.flow;
  const step = flow.steps.find((s) => s.id === d.stepId) || {};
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
  const banner = bannerFor(d, step);
  const materialsCount = (d.materials || []).length;
  const logCount = (d.events || []).length + state.comments.length;
  const tabs = [["flow", "流转与产出物"], ["materials", `资料 ${materialsCount}`], ["log", `记录与讨论 ${logCount}`]]
    .map(([id, label]) => `<button type="button" role="tab" class="tab" data-tab="${id}" aria-selected="${state.tab === id}">${esc(label)}</button>`)
    .join("");
  drawer.innerHTML = `
    <div class="drawer-head">
      <div class="drawer-title">
        <div><span class="muted small">${esc(projectTitle(d.projectId))} · ${esc(flow.name)}</span><h2>${esc(d.title)}</h2></div>
        <button type="button" class="icon-btn" data-close aria-label="关闭详情">✕</button>
      </div>
      <div><ol class="progress" aria-label="流程进度">${progress}</ol><p class="hint">${esc(progressText)}</p></div>
      <div class="banner ${esc(banner.tone)}"><b>${esc(banner.title)}</b><span>${esc(banner.text)}</span></div>
      <div class="tabs" role="tablist" aria-label="详情分区">${tabs}</div>
    </div>
    <div class="drawer-body">${state.tab === "flow" ? flowTab(d, step) : state.tab === "materials" ? materialsTab(d) : logTab(d)}</div>
    <div class="drawer-foot">${footer(d, step)}</div>`;
  drawer.classList.remove("hidden");
  const body = $(".drawer-body", drawer);
  if (body) body.scrollTop = state.pendingComment ? body.scrollHeight : scroll;
  paintFlowcharts(drawer);
}

function renderReader() {
  const host = $("#reader");
  if (!host) return;
  const d = state.detail;
  const key = state.reader;
  const stepId = key && d && key.startsWith(`${d.id}:`) ? key.slice(d.id.length + 1) : "";
  const versions = stepId ? (d.outputs || []).filter((output) => output.stepId === stepId) : [];
  const latest = versions.at(-1);
  if (!latest) {
    host.classList.add("hidden");
    host.innerHTML = "";
    delete host.dataset.doc;
    delete host.dataset.rev;
    return;
  }
  const identity = `${d.id}:${stepId}:${latest.id}`;
  const revision = `${latest.version}:${latest.status}:${latest.bodyMd.length}`;
  const sameDoc = host.dataset.doc === identity;
  // The board refreshes every few seconds while any item is running. Rebuilding
  // the reader and jumping to the top made a long document scroll itself back up.
  if (sameDoc && host.dataset.rev === revision && !host.classList.contains("hidden")) return;
  const scroll = sameDoc ? (host.querySelector(".reader-body")?.scrollTop || 0) : 0;
  const step = d.flow?.steps?.find((item) => item.id === stepId);
  host.classList.remove("hidden");
  host.dataset.doc = identity;
  host.dataset.rev = revision;
  host.innerHTML = `<div class="reader-bar"><div><p class="muted small">${esc(d.title)}</p><h2 id="readerTitle">${esc(latest.title)}</h2><p class="hint">${esc([step?.name, OUTPUT_STATUS[latest.status], latest.by, formatTime(latest.createdAt)].filter(Boolean).join(" · "))}</p></div><button type="button" class="btn" data-close-reader>关闭</button></div><div class="reader-body">${markdown(latest.bodyMd)}</div>`;
  const body = host.querySelector(".reader-body");
  if (body) body.scrollTop = scroll;
  paintFlowcharts(host);
}

function bannerFor(d, step) {
  const latest = (d.outputs || []).filter((o) => o.stepId === d.stepId).at(-1);
  if (d.draftError && (d.status === "running" || d.status === "queued")) {
    return { tone: "error", title: `没能开始「${step.name}」`, text: `${d.draftError}。可以点「重试」，或换一位负责人。` };
  }
  switch (d.status) {
    case "wait_you":
      if (step.role === "decision") return { tone: "wait_you", title: "等你处理 · 立项", text: "读完调研报告，决定做不做、按什么方向做。" };
      if (step.role === "acceptance") return { tone: "wait_you", title: "等你处理 · 验收", text: "对照需求文档的验收标准逐条检查。" };
      return { tone: "wait_you", title: `等你处理 · ${step.name}`, text: `「${latest?.title || step.output?.name || step.name}」${latest?.version > 1 ? `第 ${latest.version} 版` : ""}已交来，请确认。` };
    case "running":
      return { tone: "running", title: `执行中 · ${step.name} · ${d.owner?.name || ""}`, text: latest?.status === "returned" ? `正在按退回意见修改：${latest.returnReason || ""}` : `${d.owner?.name || "负责人"}正在处理「${step.name}」，交出「${step.output?.name || step.name}」。` };
    case "queued":
      return { tone: "", title: `排队中 · ${step.name}`, text: "工作目录空出后自动开始，不用手动派活。" };
    case "paused":
      return { tone: "", title: `已暂停 · ${step.name}`, text: "不会继续执行；点「继续」恢复。" };
    case "returned":
      return { tone: "returned", title: `被打回 · ${step.name}`, text: d.returned?.reason || "按打回原因修改后再提交。" };
    case "dropped":
      return { tone: "", title: "已结束 · 不做", text: "调研报告和决定保留在产出物里。" };
    default:
      return { tone: "done", title: "已完成", text: "所有产出物都保留在下面。" };
  }
}

function flowTab(d, step) {
  const flow = d.flow;
  const outputs = d.outputs || [];
  const index = flow.steps.findIndex((s) => s.id === d.stepId);
  const prev = [...outputs].reverse().find((o) => flow.steps.findIndex((s) => s.id === o.stepId) < index && (o.status === "accepted" || o.status === "delivered"));
  const next = d.next ? flow.steps.find((s) => s.id === d.next.stepId) : null;
  const nextMeta = !next ? "" : step.confirm ? `交付后等你确认，确认后交给${stepWho(next) || "下一步"}` : HUMAN_ROLES.has(step.role) ? `你处理后交给${stepWho(next) || "下一步"}` : `交付后自动交给${stepWho(next) || "下一步"}`;
  const handoff = step.terminal ? "" : `<section class="handoff" aria-label="交接">
    <div><small>上一步交来</small><b>${esc(prev ? prev.title : (d.materials || []).length ? "你提供的资料" : "你登记的想法")}</b><small>${esc(prev ? `${flow.steps.find((s) => s.id === prev.stepId)?.name || ""} · ${OUTPUT_STATUS[prev.status]}` : "从这一步开始")}</small></div>
    <div class="mid"><small>这一步要交</small><b>${esc(step.output?.name || step.name)}</b><small>${esc(HUMAN_ROLES.has(step.role) ? "由你做出" : `由${d.owner?.name || "负责人"}交付`)}</small></div>
    <div><small>交出后</small><b>${esc(next ? `「${next.name}」` : "—")}</b><small>${esc(nextMeta)}</small></div>
  </section>`;
  const subtasks = (d.subtasks || []).length ? `<section class="stack"><span class="section-label">子任务 · 全部完成后由负责人汇总</span>${d.subtasks.map((t) => `<div class="subtask"><span class="avatar">${esc((t.assignee || "?").slice(0, 1))}</span><span>${esc(t.assignee || "")}：${esc(t.title)}</span><span class="badge ${t.state === "completed" ? "done" : "running"}">${t.state === "completed" ? "已完成" : "执行中"}</span></div>`).join("")}</section>` : "";
  const criteria = d.acceptance || [];
  const checked = criteria.filter((_, i) => state.checks[`${d.id}:${i}`]).length;
  const acceptance = step.role === "acceptance" && d.status === "wait_you"
    ? `<section class="stack"><span class="section-label">验收清单（来自需求文档的验收标准）· 已勾选 ${checked} / ${criteria.length}</span>${criteria.length ? criteria.map((c, i) => `<label class="check-row"><input type="checkbox" data-check="${i}" ${state.checks[`${d.id}:${i}`] ? "checked" : ""} />${esc(c)}</label>`).join("") : `<div class="empty-note">需求文档里没有找到「验收标准」小节，可以直接验收。</div>`}</section>`
    : "";
  const byStep = new Map();
  for (const output of outputs) {
    if (!byStep.has(output.stepId)) byStep.set(output.stepId, []);
    byStep.get(output.stepId).push(output);
  }
  const docs = [...byStep.entries()].map(([stepId, versions]) => {
    const latest = versions.at(-1);
    const s = flow.steps.find((x) => x.id === stepId);
    const key = `${d.id}:${stepId}`;
    const open = state.openDoc === key;
    const current = stepId === d.stepId && latest.status === "waiting";
    const history = versions.slice(0, -1);
    return `<div class="doc${current ? " current" : ""}">
      <div class="doc-bar">
        <button type="button" class="doc-head" data-doc="${esc(key)}" aria-expanded="${open}">
          <span class="muted small">${esc(s?.name || stepId)}</span>
          <span class="name">${esc(latest.title)} ${versions.length > 1 ? `<small>第 ${latest.version} 版</small>` : ""}</span>
          <span class="badge ${esc(latest.status)}">${esc(OUTPUT_STATUS[latest.status] || latest.status)}</span>
          <span aria-hidden="true">${open ? "▴" : "▾"}</span>
        </button>
        <button type="button" class="btn ghost" data-read="${esc(key)}">放大阅读</button>
      </div>
      ${open ? `<div class="doc-body">${markdown(latest.bodyMd)}${history.length ? `<div class="doc-history"><b>历史版本</b>${history.map((h) => `<span>第 ${h.version} 版 · ${esc(OUTPUT_STATUS[h.status])}${h.returnReason ? ` · 退回原因：${esc(h.returnReason)}` : ""}</span>`).join("")}</div>` : ""}<p class="hint">${esc(latest.by || "")} 交付 · ${esc(formatTime(latest.createdAt))}</p></div>` : ""}
    </div>`;
  }).join("");
  return `${handoff}${subtasks}${acceptance}<section class="stack"><span class="section-label">产出物（每一步交的东西，后面的步骤都能看到）</span>${docs || `<div class="empty-note">还没有产出物。「${esc(step.name || "")}」交付后会出现在这里。</div>`}</section>`;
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

function logTab(d) {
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
    })),
    ...state.comments.map((c) => ({
      at: c.createdAt,
      kind: c.kind === "reply" ? "reply" : "",
      who: c.authorKind === "human" ? "你" : employeeName(c.authorId) || "员工",
      meta: c.kind === "note" ? "备注" : c.kind === "reply" ? "回复" : "讨论",
      text: c.body,
      bubble: true,
    })),
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (state.pendingComment) {
    entries.push(
      { at: state.pendingComment.at, kind: "", who: "你", meta: "已发送", text: state.pendingComment.body, bubble: true },
      { at: state.pendingComment.at, kind: "", who: state.pendingComment.who, meta: "正在回答", text: "正在看记录并回答…", bubble: true },
    );
  }
  if (!entries.length) return `<div class="empty-note">还没有记录。</div>`;
  return `<section class="timeline">${entries.map((e) => `<div class="event"><div class="rail-dot"><span class="dot ${e.kind}"></span><span class="line"></span></div><div class="body${e.bubble ? " bubble" : ""}"><span><span class="who-name">${esc(e.who)}</span> <span class="meta">${esc(e.meta)} · ${esc(formatTime(e.at))}</span></span>${e.text ? `<span>${esc(e.text)}</span>` : ""}</div></div>`).join("")}</section>`;
}

function footer(d, step) {
  const respondent = d.owner?.id && d.owner?.name ? d.owner.name : "";
  const inputLabel = respondent
    ? `发给${respondent}，数字员工会回答。/note 只记备注。退回时这段话也会写进下一次执行指令。`
    : "讨论（@员工 让他回答；/note 只记备注）";
  const placeholder = respondent
    ? (d.status === "wait_you" ? `问${respondent}，或写下退回原因…` : `问${respondent}…`)
    : (d.status === "wait_you" ? "写点意见，或退回原因…" : "@员工 补充说明…");
  const input = `<label>${esc(inputLabel)}<span class="row"><input id="draftInput" class="grow" maxlength="2000" value="${esc(state.draft)}" placeholder="${esc(placeholder)}" ${state.sendingComment ? "disabled" : ""} /><button type="button" class="btn" data-send ${state.sendingComment ? "disabled" : ""}>${state.sendingComment ? "发送中" : "发送"}</button></span></label>`;
  let actions = "";
  let hint = "";
  const next = d.next ? d.flow.steps.find((s) => s.id === d.next.stepId) : null;
  const rejectTarget = step.onReject ? d.flow.steps.find((s) => s.id === step.onReject) : null;
  if (d.status === "wait_you") {
    if (step.role === "decision") {
      actions = `<button type="button" class="btn primary block" data-act="pass">立项，进入「${esc(next?.name || "下一步")}」</button><button type="button" class="btn danger" data-act="reject">继续调研</button><button type="button" class="btn" data-act="drop">不做了</button>`;
      hint = `立项后进入「${next?.name || "下一步"}」，${stepActor(next)} 「继续调研」退回调研并带上你的意见；「不做了」结束这项工作，报告保留。`;
    } else if (step.role === "acceptance") {
      const total = (d.acceptance || []).length;
      const checkedCount = (d.acceptance || []).filter((_, i) => state.checks[`${d.id}:${i}`]).length;
      const blocked = total > 0 && checkedCount < total;
      actions = `<button type="button" class="btn primary block" data-act="pass" ${blocked ? "disabled" : ""}>${blocked ? `还有 ${total - checkedCount} 条没勾选` : "验收通过，完成"}</button><button type="button" class="btn danger" data-act="reject">打回「${esc(rejectTarget?.name || "上一步")}」</button>`;
      hint = "全部勾选后才能通过；打回的原因会写进下一次执行指令。";
    } else {
      actions = `<button type="button" class="btn primary block" data-act="pass">确认，进入「${esc(next?.name || "下一步")}」</button><button type="button" class="btn danger" data-act="reject">退回修改</button>`;
      hint = `确认后交给${next ? stepWho(next) || "下一步" : "下一步"}；退回则按你写的原因出新版本，旧版本保留在历史里。`;
    }
  } else if (d.status === "running" || d.status === "queued" || d.status === "paused") {
    const options = employees().map((e) => `<option value="${esc(e.id)}" ${e.id === d.owner?.id ? "selected" : ""}>${esc(e.displayName)} · ${esc(positionOf(e)?.title || "")}</option>`).join("");
    actions = `${d.draftError ? `<button type="button" class="btn primary" data-act="resume">重试</button>` : `<button type="button" class="btn" data-open-run>查看执行</button>`}
      <button type="button" class="btn" data-act="${d.status === "paused" ? "resume" : "pause"}">${d.status === "paused" ? "继续" : "暂停"}</button>
      ${HUMAN_ROLES.has(step.role) ? "" : `<label>负责人<select id="reassignSelect">${options}</select></label>`}`;
    hint = d.status === "queued" ? "前一个任务交付后自动开始。" : "执行中可以在上面发消息，员工会在下一步前看到。";
  } else if (d.status === "returned") {
    actions = `<button type="button" class="btn primary block" data-act="resume">按打回原因重新开跑</button>`;
  } else {
    actions = `<span class="grow muted">${d.status === "dropped" ? "已决定不做。" : "已完成。"}</span><button type="button" class="btn" data-act="reopen">${d.status === "dropped" ? "重新考虑" : "重新打开"}</button>`;
  }
  return `${input}<div class="actions">${actions}</div>${hint ? `<p class="hint">${esc(hint)}</p>` : ""}`;
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

async function openItem(id) {
  state.selectedId = id;
  state.tab = "flow";
  state.draft = "";
  sessionStorage.setItem("forgeCompany.selectedId", id);
  await loadDetail(id);
  // The drawer lives on the board. Overview "处理" must land there or the click looks dead.
  if (state.view !== "board") showPage("board");
  else render();
}

async function act(action, extra = {}) {
  const d = state.detail;
  if (!d) return;
  const reason = state.draft.trim();
  if (action === "reject" && !reason) {
    toast("退回或打回要先在上面写原因", true);
    $("#draftInput")?.focus();
    return;
  }
  const checked = (d.acceptance || []).map((_, i) => i).filter((i) => state.checks[`${d.id}:${i}`]);
  const label = { pass: "提交", reject: "退回", drop: "结束", pause: "暂停", resume: "继续", reassign: "换人", reopen: "重新打开" }[action];
  try {
    await run(label, () => invoke(METHODS.act, { workItemId: d.id, action, actorId: ACTOR, expectedSeq: d.seq, reason: reason || undefined, checked, ...extra }));
    state.draft = "";
    const messages = {
      pass: d.next ? `已进入「${d.next.name}」，${stepActor(d.flow.steps.find((s) => s.id === d.next.stepId))}` : "已通过。",
      reject: "已退回，原因会写进下一次执行指令。",
      drop: "已结束这项工作，报告保留。",
      pause: "已暂停。",
      resume: "已重新开始。",
      reassign: "已换负责人。",
      reopen: "已重新打开。",
    };
    toast(messages[action]);
    await loadAll();
  } catch {}
}

// ─── overview ───────────────────────────────────────────────────────────

function renderOverview() {
  const items = state.board?.items || [];
  const count = (fn) => items.filter(fn).length;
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
  const rows = employees().map((e) => {
    const card = cards.get(e.id) || {};
    const open = items.filter((i) => i.owner === e.displayName && i.status !== "done" && i.status !== "dropped").length;
    const decided = (card.approved || 0) + (card.rejected || 0);
    return `<tr><td><b>${esc(e.displayName)}</b></td><td class="muted">${esc(`${departmentOf(e)?.name || ""} · ${positionOf(e)?.title || ""}`)}</td><td>${open}</td><td>${card.active || 0}</td><td>${decided ? `${Math.round(((card.approved || 0) / decided) * 100)}%` : "—"}</td><td>${card.rejected || 0}</td></tr>`;
  }).join("");
  $("#employeeTable").innerHTML = `<thead><tr><th>员工</th><th>部门 · 岗位</th><th>负责中</th><th>执行中</th><th>通过率</th><th>被打回</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="muted">还没有员工。</td></tr>`}</tbody>`;
}

// ─── organization ───────────────────────────────────────────────────────

async function ensureOnboardOptions() {
  if (state.onboard) return;
  try {
    state.onboard = await invoke(METHODS.onboardOptions);
  } catch (error) {
    state.onboard = { positions: [], talents: [], models: [], workspaces: [] };
    toast(`读取招聘选项失败：${errorMessage(error)}`, true);
  }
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

function renderOrganization() {
  void ensureOnboardOptions().then(() => {
    renderOrgForms();
    renderEmployeeEditor();
  });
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
  $("#departments").innerHTML = departments.map((dept) => {
    const people = active.filter((e) => departmentOf(e)?.id === dept.id);
    const ids = new Set(people.map((p) => p.id));
    const lead = people.find((p) => !p.managerEmployeeId || !ids.has(p.managerEmployeeId));
    const rows = people.map((p) => {
      const open = items.filter((i) => i.owner === p.displayName && i.status !== "done" && i.status !== "dropped").length;
      const mode = state.access[p.id] || "anyone";
      const editing = state.editEmployee === p.id;
      const level = Number.isInteger(p.autonomyLevel) ? `L${p.autonomyLevel}` : "";
      return `<div class="person${editing ? " on" : ""}"><button type="button" class="person-open" data-edit-employee="${esc(p.id)}" aria-pressed="${editing}"><span class="avatar lg">${esc(p.displayName.slice(0, 1))}</span><span><b>${esc(p.displayName)} <small>${esc(positionOf(p)?.title || "")}</small></b><small>${esc([level, open ? `负责中 ${open}` : "", p.profile?.talentRole || ""].filter(Boolean).join(" · ") || "点开编辑")}</small></span></button><label>派活<select data-access="${esc(p.id)}" aria-label="${esc(`${p.displayName} 派活权限`)}">${Object.entries(ACCESS_LABEL).map(([k, v]) => `<option value="${k}" ${mode === k ? "selected" : ""}>${v}</option>`).join("")}</select></label></div>`;
    }).join("");
    return `<section class="card"><div class="row" style="justify-content:space-between;align-items:baseline"><h2>${esc(dept.name)}</h2><span class="muted small">${esc(lead ? `${lead.displayName} · ` : "")}${people.length} 人</span></div>${rows || `<div class="empty-note">还没有员工。</div>`}</section>`;
  }).join("") || `<div class="empty-note">还没有部门。去「编制」新建。</div>`;
  renderOrgForms();
  renderEmployeeEditor();
}

function renderEmployeeEditor() {
  const panel = $("#employeeEditor");
  const employee = employees().find((person) => person.id === state.editEmployee);
  if (!panel) return;
  if (!employee) {
    panel.classList.add("hidden");
    const box = $("#bindWorkspaces");
    if (box) box.dataset.employee = "";
    workspacePages.delete("bindWorkspaces");
    return;
  }
  panel.classList.remove("hidden");
  $("#employeeEditorTitle").textContent = `编辑 ${employee.displayName}`;
  $("#employeeEditorMeta").textContent = `${departmentOf(employee)?.name || "未分部门"} · ${positionOf(employee)?.title || "未分岗"}`;
  const options = state.onboard || { talents: [], models: [], workspaces: [] };
  const talent = $("#bindTalent");
  const talents = options.talents || [];
  const currentTalent = employee.profile?.talentTemplateId || "";
  talent.innerHTML = `<option value="">请选择人才包</option>${talents.map((item) => `<option value="${esc(item.id)}">${esc(item.role || item.id)}</option>`).join("")}`;
  if (currentTalent && !talents.some((item) => item.id === currentTalent)) {
    talent.insertAdjacentHTML("beforeend", `<option value="${esc(currentTalent)}">${esc(employee.profile?.talentRole || currentTalent)}</option>`);
  }
  talent.value = currentTalent;
  const model = $("#bindModel");
  const models = options.models || [];
  const currentModel = employee.profile?.modelProfileId || "";
  model.innerHTML = `<option value="">默认模型</option>${models.map((item) => `<option value="${esc(item.id)}">${esc(item.name || item.id)}</option>`).join("")}`;
  if (currentModel && !models.some((item) => item.id === currentModel)) {
    model.insertAdjacentHTML("beforeend", `<option value="${esc(currentModel)}">${esc(currentModel)}</option>`);
  }
  model.value = currentModel;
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
  $("#hireModel").innerHTML = `<option value="">默认模型</option>${(options.models || []).map((m) => `<option value="${esc(m.id)}">${esc(m.name || m.id)}</option>`).join("")}`;
  renderSkillChips($("#hireSkills"), talent.value, null);
  renderWorkspacePicker($("#hireWorkspaces"));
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
  $("#projectList").innerHTML = projects().map((p) => {
    const flow = flowById(p.flowId);
    const its = items.filter((i) => i.projectId === p.id);
    const open = its.filter((i) => i.status !== "done" && i.status !== "dropped");
    const waiting = its.filter((i) => i.status === "wait_you").length;
    const by = PHASES.map((ph) => its.filter((i) => {
      const step = flow?.steps.find((s) => s.id === i.stepId);
      return (step?.terminal || i.status === "dropped" ? "完成" : step?.phase) === ph;
    }).length);
    const bound = p.workspaces || [];
    const dir = bound.length
      ? bound.map((w) => `<code title="${esc(w.rootPath)}">${esc(w.rootPath)}</code>`).join("")
      : `<span class="warn-note">未绑定，员工会在各自默认目录干活</span>`;
    return `<section class="card project-card">
      <div class="row project-head"><h2>${esc(p.title)}</h2><span class="muted small">${esc(`${open.length} 进行中${waiting ? ` · ${waiting} 待你` : ""} · 共 ${its.length} 项`)}</span></div>
      <div class="bar">${by.map((n, i) => `<span title="${esc(`${PHASES[i]} ${n}`)}" style="width:${its.length ? Math.round((n / its.length) * 100) : 0}%;background:${PHASE_COLOR[PHASES[i]]}"></span>`).join("")}</div>
      <dl class="project-meta">
        <dt>流程</dt><dd><select data-project-flow="${esc(p.id)}" aria-label="${esc(`${p.title} 使用的流程`)}">${flowOptions(p.flowId)}</select></dd>
        <dt>工作目录</dt><dd class="project-dir">${dir}<select data-project-workspace="${esc(p.id)}" aria-label="${esc(`${p.title} 的工作目录`)}">${workspaceOptions(bound[0]?.id || "", bound.length ? "更换目录…" : "选择目录…")}</select></dd>
      </dl>
      <div class="row wrap">
        <button type="button" class="btn primary" data-project-new="${esc(p.id)}" ${noStaff ? "disabled title=\"先到「组织」招聘员工\"" : ""}>+ 登记想法</button>
        <button type="button" class="btn ghost" data-project-board="${esc(p.id)}">看板</button>
      </div>
    </section>`;
  }).join("") || `<div class="card empty-note">还没有项目。${noStaff ? "先到「组织」招聘至少一位员工，再回来新建项目。" : "在上面填名字新建第一个。"}</div>`;
}

function openNewItem(projectId = "") {
  const form = $("#newItemForm");
  if (state.view !== "newItem") {
    form.reset();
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

function fillSelect(select, options, selected) {
  if (!select) return;
  const keepFocus = document.activeElement === select;
  select.replaceChildren();
  for (const option of options) {
    const node = document.createElement("option");
    node.value = option.value;
    node.textContent = option.label;
    if (option.value === selected) node.selected = true;
    select.append(node);
  }
  if (selected != null) select.value = selected;
  if (keepFocus) select.focus();
}

function selectFlowById(flowId) {
  if (flowId === "__new") return false;
  const flow = editableFlows().find((entry) => entry.id === flowId);
  if (!flow) return false;
  state.flowEdit = structuredClone(flow);
  state.flowPicked = 0;
  return true;
}

function createFlowFromTemplate(templateId) {
  const template = (state.flowsCatalog.templates || []).find((entry) => entry.id === templateId)
    || state.flowsCatalog.templates?.[0];
  if (!template) return false;
  state.flowEdit = {
    ...structuredClone(template),
    id: "",
    name: `${template.name}（新）`,
    isNew: true,
    version: 0,
  };
  state.flowPicked = 0;
  return true;
}

function renderFlows() {
  ensureFlowEdit();
  const flows = editableFlows();
  const flow = state.flowEdit;
  const selected = flow?.isNew ? "__new" : flow?.id || "";
  fillSelect(
    $("#flowSelect"),
    [
      ...flows.map((entry) => ({ value: entry.id, label: entry.name })),
      ...(flow?.isNew ? [{ value: "__new", label: `${flow.name}（未保存）` }] : []),
    ],
    selected,
  );
  fillSelect(
    $("#templateSelect"),
    [
      { value: "", label: "+ 从模板新建…" },
      ...(state.flowsCatalog.templates || []).map((entry) => ({ value: entry.id, label: entry.name })),
    ],
    "",
  );
  if (!flow) {
    $("#flowNodes").innerHTML = `<div class="empty-note">还没有流程，从上面的模板新建一个。</div>`;
    $("#stepEditor").innerHTML = "";
    $("#flowIssues").innerHTML = "";
    $("#flowProjects").innerHTML = "";
    return;
  }
  if (document.activeElement?.id !== "flowName") $("#flowName").value = flow.name;
  const picked = Math.min(state.flowPicked, flow.steps.length - 1);
  state.flowPicked = picked;
  $("#flowNodes").innerHTML = flow.steps.map((s, i) => {
    const back = s.onReject ? flow.steps.find((x) => x.id === s.onReject) : null;
    const phase = s.phase || (s.terminal ? "完成" : "");
    const meta = s.terminal
      ? "结束"
      : [ROLE_LABEL[s.role || "custom"], stepWho(s)].filter(Boolean).join(" · ");
    return `<div class="flow-cell"><button type="button" class="flow-node${i === picked ? " on" : ""}${s.terminal ? " end" : ""}" data-pick-step="${i}">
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
    ? `<p class="muted small">保存后可绑定项目。</p>`
    : projects().map((p) => `<label class="check-row"><input type="checkbox" data-bind-project="${esc(p.id)}" ${p.flowId === flow.id ? "checked" : ""} /><span class="grow">${esc(p.title)}</span><span class="muted small">${esc(p.flowId === flow.id ? "使用中" : flowById(p.flowId)?.name || "未绑定")}</span></label>`).join("") || `<div class="empty-note">还没有项目。</div>`;
}

function renderFlowChecks() {
  const issues = flowIssues(state.flowEdit);
  $("#flowIssues").classList.toggle("bad", issues.length > 0);
  $("#flowIssues").innerHTML = `<h2>${issues.length ? `有 ${issues.length} 个问题要先改` : "检查通过"}</h2>${issues.length ? `<div class="issues">${issues.map(([i, text]) => `<button type="button" class="issue" data-pick-step="${i}">${esc(text)}</button>`).join("")}</div>` : `<p class="muted small">每一步都有负责人和产出物，打回和跳过设置有效。</p>`}`;
  $("#saveFlowBtn").disabled = issues.length > 0;
  $("#saveFlowBtn").textContent = issues.length ? "先修正问题" : "保存流程";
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
    <div class="row wrap" style="align-items:center">
      <h2 class="grow">${esc(s.name)} <span class="muted small">第 ${picked + 1} 步</span></h2>
      <button type="button" class="btn sm" data-move-step="-1" ${end || picked === 0 ? "disabled" : ""}>前移</button>
      <button type="button" class="btn sm" data-move-step="1" ${end || picked >= flow.steps.length - 2 ? "disabled" : ""}>后移</button>
      <button type="button" class="btn sm" data-insert-step="${picked + 1}" ${end ? "disabled" : ""}>+ 步骤</button>
      <button type="button" class="btn sm danger" data-remove-step ${end || flow.steps.length <= 2 ? "disabled" : ""}>删除</button>
    </div>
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
  const flow = flowById(project?.flowId) || flowById(state.board?.flowId);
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
  $("#startChoices").innerHTML = choices.map((s, i) => {
    const [label, desc] = describe(s, steps.indexOf(s));
    return `<button type="button" class="choice" data-start="${esc(s.id)}" aria-pressed="${state.newStart === s.id}"><b>${esc(label)}</b><span>${esc(desc)}</span></button>`;
  }).join("");
  const start = steps.find((s) => s.id === state.newStart);
  $("#researchFields").classList.toggle("hidden", start?.role !== "research");
  $("#newItemHint").textContent = start ? `登记后进入「${start.name}」${start.role === "research" ? "，资料会一并交给调研员" : ""}。` : "";
  form.dataset.flow = flow?.id || "";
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

document.addEventListener("dragstart", (event) => {
  const card = event.target.closest("[data-drag-item]");
  if (!card || card.getAttribute("draggable") !== "true") {
    event.preventDefault();
    return;
  }
  dragCard = { id: card.dataset.dragItem, seq: Number(card.dataset.seq), status: card.dataset.status, next: card.dataset.next };
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", dragCard.id);
  card.classList.add("dragging");
});

document.addEventListener("dragend", () => {
  dragCard = null;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  document.querySelectorAll(".column.drop").forEach((el) => el.classList.remove("drop"));
  document.querySelectorAll(".card-item.dragging").forEach((el) => el.classList.remove("dragging"));
});

document.addEventListener("dragover", (event) => {
  const column = event.target.closest("[data-drop-step]");
  document.querySelectorAll(".column.drop").forEach((el) => { if (el !== column) el.classList.remove("drop"); });
  if (!column || !dragCard || column.dataset.dropStep !== dragCard.next) return;
  event.preventDefault();
  column.classList.add("drop");
});

document.addEventListener("drop", async (event) => {
  const column = event.target.closest("[data-drop-step]");
  document.querySelectorAll(".column.drop").forEach((el) => el.classList.remove("drop"));
  if (!column || !dragCard) return;
  event.preventDefault();
  const moving = dragCard;
  dragCard = null;
  const name = column.dataset.stepName || "下一步";
  if (column.dataset.dropStep !== moving.next) {
    toast("只能拖到紧接着的下一列", true);
    return;
  }
  const flow = (state.board?.flows || []).find((entry) => entry.steps?.some((step) => step.id === moving.next));
  const target = flow?.steps?.find((step) => step.id === moving.next);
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
  } catch {}
});

document.addEventListener("click", async (event) => {
  if (suppressClick) return;
  const target = event.target.closest("button, [data-open]");
  if (!target) return;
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
  if (target.dataset.editEmployee) {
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
  if (target.dataset.nav) return showPage(target.dataset.nav);
  if (target.dataset.projectNew) return openNewItem(target.dataset.projectNew);
  if (target.dataset.projectBoard) {
    state.project = target.dataset.projectBoard;
    state.mine = false;
    return showPage("board");
  }
  if (target.dataset.open) return openItem(target.dataset.open);
  if (target.hasAttribute("data-toggle-done") || target.id === "doneToggle") {
    state.showDone = !state.showDone;
    return renderBoard();
  }
  if (target.id === "mineToggle") {
    state.mine = !state.mine;
    return renderBoard();
  }
  if (target.hasAttribute("data-close")) {
    state.selectedId = "";
    state.detail = null;
    sessionStorage.removeItem("forgeCompany.selectedId");
    return renderBoard();
  }
  if (target.dataset.tab) {
    state.tab = target.dataset.tab;
    return renderDrawer();
  }
  if (target.dataset.read) {
    state.reader = target.dataset.read;
    return renderReader();
  }
  if (target.hasAttribute("data-close-reader")) {
    state.reader = "";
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
    state.openDoc = state.openDoc === target.dataset.doc ? "" : target.dataset.doc;
    return renderDrawer();
  }
  if (target.dataset.act) return act(target.dataset.act);
  if (target.hasAttribute("data-open-run")) {
    try {
      await api().openWorkbench(undefined, { workItemId: state.detail?.id });
    } catch (error) {
      toast(`打开工作台失败：${errorMessage(error)}`, true);
    }
    return;
  }
  if (target.hasAttribute("data-send")) return sendComment();
  if (target.dataset.removeMaterial) {
    try {
      await run("移除资料", () => invoke(METHODS.materialRemove, { materialId: target.dataset.removeMaterial }));
      await loadDetail(state.selectedId);
      renderDrawer();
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
  if (target.dataset.start) {
    state.newStart = target.dataset.start;
    return renderNewItemForm();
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
    return renderBoard();
  }
  if (target.dataset.check !== undefined && state.detail) {
    state.checks[`${state.detail.id}:${target.dataset.check}`] = target.checked;
    return renderDrawer();
  }
  if (target.id === "reassignSelect") return act("reassign", { employeeId: target.value });
  if (target.dataset.access) {
    try {
      await run("设置调用权限", () => invoke(METHODS.accessSet, { employeeId: target.dataset.access, mode: target.value }));
      state.access[target.dataset.access] = target.value;
      toast(`已设置为「${ACCESS_LABEL[target.value]}」`);
    } catch {
      target.value = state.access[target.dataset.access] || "anyone";
    }
    return;
  }
  if (target.id === "newItemProject") return renderNewItemForm();
  if (target.dataset.projectFlow) {
    try {
      await run("切换项目流程", () => invoke(METHODS.setProjectFlow, { projectId: target.dataset.projectFlow, flowId: target.value }));
      toast("流程已切换，新登记的想法按新流程走。");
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
  if (target.id === "flowSelect") {
    if (!selectFlowById(target.value)) toast("没找到这个流程", true);
    return renderFlows();
  }
  if (target.id === "templateSelect") {
    const templateId = target.value;
    target.value = "";
    if (!templateId) return;
    if (!createFlowFromTemplate(templateId)) return toast("没有可用模板", true);
    toast(`已从「${state.flowEdit.name.replace(/（新）$/, "")}」模板新建，保存后才会进列表。`);
    return renderFlows();
  }
  if (target.dataset.bindProject && state.flowEdit) {
    try {
      await run("切换项目流程", () => invoke(METHODS.setProjectFlow, { projectId: target.dataset.bindProject, flowId: target.checked ? state.flowEdit.id : null }));
      toast(target.checked ? "项目已改用这个流程" : "已解除，项目会回到产品全流程");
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
  if (target.id === "draftInput") state.draft = target.value;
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
  if (event.target.id !== "draftInput" || event.key !== "Enter" || event.shiftKey) return;
  // Let the IME commit the current word. Swallowing this Enter drops the text and looks like a failed send.
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void sendComment();
});

document.addEventListener("submit", async (event) => {
  const form = event.target;
  if (form.id !== "materialForm") return;
  event.preventDefault();
  const kind = form.elements.kind.value;
  const name = form.elements.name.value.trim();
  if (!name) return;
  try {
    await run("添加资料", () => invoke(METHODS.materialAdd, { workItemId: state.selectedId, kind, name, actorId: ACTOR }));
    state.matKind = kind;
    await loadDetail(state.selectedId);
    renderDrawer();
    toast("资料已添加，会交给后续每一步。");
  } catch {}
});

async function sendComment() {
  const field = $("#draftInput");
  const body = (field?.value ?? state.draft).trim();
  if (!body || !state.detail || state.sendingComment) return;
  const workItemId = state.detail.id;
  const who = state.detail.owner?.name || "负责人";
  state.sendingComment = true;
  state.pendingComment = { body, who, at: new Date().toISOString() };
  state.draft = "";
  state.tab = "log";
  renderDrawer();
  toast(body.startsWith("/note") ? "已记下备注。" : `已发给${who}，正在回答…`);
  try {
    const result = await run("发送", () => invoke(METHODS.addComment, { workItemId, authorId: ACTOR, body }));
    state.pendingComment = null;
    if (result?.failures?.length) toast(`有 ${result.failures.length} 位员工没能回答：${errorMessage({ message: result.failures[0].error })}`, true);
    else if (result?.replies?.length) toast("数字员工已回复，写在下面的记录里。");
    else if (!body.startsWith("/note")) toast("已记下。没有负责人可回答；写 @姓名 可以指定一位员工。");
    await loadDetail(workItemId);
    renderDrawer();
  } catch {
    state.pendingComment = null;
    state.draft = body;
    renderDrawer();
  } finally {
    state.sendingComment = false;
    renderDrawer();
  }
}

$("#createCompanyForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = event.currentTarget.elements.name.value.trim();
  if (!name) return;
  try {
    const company = await run("创建公司", () => api().invoke(METHODS.createCompany, { name }));
    state.companyId = company.id || company.companyId;
    state.companyName = company.name || name;
    localStorage.setItem("forgeCompany.companyId", state.companyId);
    localStorage.setItem("forgeCompany.companyName", state.companyName);
    toast("公司已创建。先到「组织」招聘员工，再到「项目」新建项目。");
    await loadAll();
    showPage("organization");
  } catch {}
});

$("#newItemBtn").addEventListener("click", () => {
  if (state.view === "newItem") return $("#newItemForm").elements.title.focus();
  openNewItem(state.view === "board" && state.project !== "all" ? state.project : "");
});
$("#cancelNewItem").addEventListener("click", () => showPage(state.returnView));

$("#newItemForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const title = form.elements.title.value.trim();
  const projectId = form.elements.projectId.value;
  const ownerId = employees()[0]?.id;
  if (!projectId) return toast("先在「项目」里新建一个项目", true);
  if (!ownerId) return toast("先在「组织」里招聘至少一位员工", true);
  if (!title) return;
  try {
    const result = await run("登记", () => invoke(METHODS.register, {
      projectId,
      title,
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
    toast("已登记，负责的员工开始处理。");
    state.selectedId = result?.workItemId || "";
    if (state.selectedId) sessionStorage.setItem("forgeCompany.selectedId", state.selectedId);
    state.tab = "flow";
    state.view = "board";
    state.returnView = "board";
    await loadAll();
    showPage("board");
  } catch {}
});

document.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.id === "bindTalent") {
    const employee = employees().find((person) => person.id === state.editEmployee);
    renderSkillChips($("#bindSkills"), target.value, employee);
  }
  if (target.id === "hireTalent") renderSkillChips($("#hireSkills"), target.value, null);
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
  if (event.key !== "Escape" || !state.reader) return;
  state.reader = "";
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
        modelProfileId: form.elements.modelProfileId.value || undefined,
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
      modelProfileId: form.elements.modelProfileId.value || undefined,
      autonomyLevel: Number(form.elements.autonomyLevel?.value ?? 2),
      workspaces: readWorkspaceGrants($("#hireWorkspaces")),
    }));
    form.reset();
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
    toast("流程已保存，看板的列会跟着变。");
    await loadAll();
  } catch {}
});

$("#refreshBtn").addEventListener("click", () => loadAll());
$("#openWorkbenchBtn").addEventListener("click", () => {
  Promise.resolve()
    .then(() => api().openWorkbench())
    .catch((error) => toast(`打开工作台失败：${errorMessage(error)}`, true));
});

try {
  api().onOpenWork?.((payload) => {
    const id = payload?.workItemId || payload?.id;
    if (!id) return;
    showPage("board");
    void openItem(id);
  });
} catch {}

// Keep running work fresh without stealing focus from forms or the discussion box.
setInterval(() => {
  if (document.hidden || state.loading || !state.companyId) return;
  if (document.activeElement?.closest?.("form, #stepEditor, .drawer-foot")) return;
  if (state.reader) return;
  const busy = (state.board?.items || []).some((i) => i.status === "running" || i.status === "queued");
  if (busy && (state.view === "board" || state.view === "overview")) void loadAll();
}, 8000);

import("./flowchart.js").then((mod) => {
  window.mountFlowcharts = mod.mountFlowcharts;
  paintFlowcharts(document);
}).catch(() => {});

loadAll().catch((error) => setStatus(`连接失败：${errorMessage(error)}`, true));
