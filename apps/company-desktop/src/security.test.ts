import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DAEMON_COMPANY_METHODS } from "@forge/protocol";
import { COMPANY_WINDOW_OPTIONS } from "./host.js";
import { COMPANY_INVOKE_METHODS, createCompanyPreloadApi } from "./preload-api.js";

const rendererDir = join(import.meta.dirname, "renderer");

function fakeIpc() {
  return {
    invoke: vi.fn(async () => ({ ok: true })),
    on() {},
    off() {},
  };
}

describe("company desktop security boundary", () => {
  it("uses isolation and disables renderer node integration", () => {
    expect(COMPANY_WINDOW_OPTIONS.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
    });
  });

  it("exposes only invoke subscribe openWorkbench openPath runDev devStatus authorizeFigma getAppInfo onOpenWork", () => {
    expect(Object.keys(createCompanyPreloadApi(fakeIpc()))).toEqual([
      "invoke",
      "subscribe",
      "openWorkbench",
      "openPath",
      "runDev",
      "devStatus",
      "authorizeFigma",
      "getAppInfo",
      "onOpenWork",
    ]);
  });

  it("rejects unknown invoke methods", async () => {
    const api = createCompanyPreloadApi(fakeIpc());
    await expect(api.invoke("run")).rejects.toThrow("blocked method: run");
  });

  it("allows company.create via invoke", async () => {
    const ipc = fakeIpc();
    const api = createCompanyPreloadApi(ipc);
    await api.invoke("company.create", { name: "曜石" });
    expect(ipc.invoke).toHaveBeenCalledWith("company:invoke", "company.create", { name: "曜石" });
  });

  it("keeps CJS preload off the ESM-only protocol package", () => {
    const source = readFileSync(join(import.meta.dirname, "preload-api.ts"), "utf8");
    expect(source).not.toMatch(/from ["']@forge\/protocol["']/);
    expect([...COMPANY_INVOKE_METHODS].sort()).toEqual(
      Object.values(DAEMON_COMPANY_METHODS).sort(),
    );
  });

  it("compiled company preload loads as CommonJS", () => {
    const dist = join(import.meta.dirname, "../dist");
    const preload = readFileSync(join(dist, "preload.cjs"), "utf8");
    expect(preload).toMatch(/require\(["']\.\/preload-api\.cjs["']\)/);
    const req = createRequire(join(dist, "preload.cjs"));
    expect(typeof req("./preload-api.cjs").createCompanyPreloadApi).toBe("function");
  });
});

describe("company renderer guardrails", () => {
  const markup = readFileSync(join(rendererDir, "index.html"), "utf8");
  const app = readFileSync(join(rendererDir, "app.js"), "utf8");
  const css = readFileSync(join(rendererDir, "styles.css"), "utf8");

  it("keeps a toast host so actions can report success and failure", () => {
    expect(markup).toContain('id="toast"');
    expect(app).toMatch(/if \(!element\) return;/);
  });

  it("uses the light theme tokens", () => {
    expect(css).toMatch(/color-scheme:\s*light/);
    expect(css).toMatch(/--bg:\s*#f6f7f9/i);
  });

  it("lays out the board, item workbench, overview, projects, organization, gatherings and flow settings", () => {
    for (const page of ["board", "overview", "projects", "organization", "publishAccounts", "flows", "gatherings"]) {
      expect(markup).toMatch(new RegExp(`data-page="${page}"`));
      expect(markup).toMatch(new RegExp(`data-nav="${page}"`));
    }
    expect(markup).toMatch(/data-page="item"/);
    expect(markup).toContain('id="itemWorkbench"');
    expect(markup).toContain('id="newItemForm"');
    expect(app).toContain("company.list");
    expect(markup).toContain('id="companyChoices"');
    expect(app).toContain("company.board.get");
    expect(app).toContain("company.workItems.lifecycle");
    expect(app).toContain("company.workItems.act");
    expect(app).toContain("company.employees.bind");
    expect(markup).toContain('id="bindForm"');
    expect(markup).toContain('id="bindSkills"');
    expect(markup).toContain('id="bindWorkspaces"');
    expect(app).toContain("suggestedSkills");
    expect(app).toContain("data-workspace");
    expect(app).toContain("data-workspace-mode");
    expect(app).toContain("data-workspace-page");
    expect(markup).toContain('id="reader"');
    expect(app).toContain("data-read");
    expect(app).toContain("data-drag-item");
    expect(app).toContain("data-drop-step");
    expect(app).toContain("mountFlowcharts");
    expect(app).toContain("./flowchart.js");
    expect(app).toContain("data-edit-employee");
    expect(app).toMatch(/async function openItem[\s\S]*?showPage\("board"\)/);
  });

  it("escapes data written into markup and renders outputs through the sanitizing preview", () => {
    expect(markup).toContain("markdown-preview.bundle.js");
    expect(app).toMatch(/function esc\(value\)/);
    expect(app).toMatch(/ForgeMarkdownPreview/);
    expect(css).toMatch(/\.md-preview\s*\{/);
    expect(css).toMatch(/\.md-preview table\s*\{/);
  });

  it("sends every action with the step seq so a moved item rejects stale clicks", () => {
    expect(app).toMatch(/expectedSeq: d\.seq/);
  });

  it("asks for a reason before sending work back", () => {
    expect(app).toContain("退回或打回要先在上面写原因");
  });

  it("does not offer L3 or L4 autonomy when hiring", () => {
    expect(markup).not.toMatch(/<option[^>]+value=["'](?:3|4)["']/);
  });

  it("closes the org loop with open seat, offboard, and L0-L2 autonomy", () => {
    expect(markup).toContain('id="seatForm"');
    expect(markup).toContain('id="hireAutonomy"');
    expect(markup).toContain('id="bindAutonomy"');
    expect(markup).toContain('id="offboardEmployee"');
    expect(app).toContain("company.organization.openSeat");
    expect(app).toContain("company.employees.offboard");
    expect(app).toContain("company.employees.setAutonomy");
  });

  it("lets operators create departments and move employees between them", () => {
    expect(markup).toContain('id="departmentForm"');
    expect(markup).toContain('id="bindDepartment"');
    expect(app).toContain("company.organization.createDepartment");
    expect(app).toContain("company.employees.moveDepartment");
  });

  it("splits organization into people and staffing panels", () => {
    expect(markup).toContain('data-org-tab="people"');
    expect(markup).toContain('data-org-tab="staffing"');
    expect(markup).not.toContain('data-org-tab="projects"');
    expect(markup).toContain('data-org-panel="people"');
    expect(app).toContain("setOrgTab");
  });

  it("keeps publish accounts under company settings and a summary on organization", () => {
    expect(markup).toContain('data-page="publishAccounts"');
    expect(markup).toContain('data-nav="publishAccounts"');
    expect(markup).toContain('id="publishAccounts"');
    expect(markup).toContain('id="orgPublishSummary"');
    expect(markup).toContain("管理发布账号");
    expect(app).toContain("company.publish.listAccounts");
    expect(app).toContain("company.publish.beginXiaohongshuLogin");
    expect(app).toContain("去连接账号");
    expect(app).toContain('showPage("publishAccounts")');
  });

  it("offers connect-publish-account quick action like Figma auth", () => {
    expect(app).toContain("data-connect-publish");
    expect(app).toMatch(/去连接账号/);
  });

  it("gives projects their own page with flow and workspace on each card", () => {
    const nav = markup.slice(markup.indexOf('class="nav-list"'), markup.indexOf('class="rail-foot"'));
    const order = ["overview", "board", "projects", "organization", "publishAccounts", "flows"].map((page) => nav.indexOf(`data-nav="${page}"`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(markup).toContain('id="projectForm"');
    expect(markup).toContain('id="newProjectWorkspace"');
    expect(app).toContain("data-project-flow");
    expect(app).toContain("data-project-workspace");
    expect(app).toContain("company.projects.bindWorkspaces");
  });

  it("registers ideas on their own page instead of stacking a form over the current one", () => {
    const page = markup.slice(markup.indexOf('data-page="newItem"'), markup.indexOf('data-page="overview"'));
    expect(page).toContain('id="newItemForm"');
    expect(app).toContain('showPage("newItem")');
  });

  it("picks the flow per request and lets projects be searched", () => {
    expect(markup).toContain('id="flowChoices"');
    expect(markup).toContain('id="projectSearch"');
    expect(markup).toContain('id="boardFlow"');
    expect(app).toContain("templateId: chosen?.templateId");
    expect(app).toContain("data-new-flow");
  });

  it("lists flows on the left and creates new ones from a template picker", () => {
    expect(markup).toContain('id="flowList"');
    expect(markup).toContain('id="newFlowBtn"');
    expect(markup).toContain('id="templateChoices"');
    expect(markup).not.toContain('id="flowSelect"');
    expect(markup).not.toContain('id="templateSelect"');
    expect(app).toContain("selectFlowById");
    expect(app).toContain("createFlowFromTemplate");
    expect(app).toContain("confirmLeaveFlow");
  });
});
