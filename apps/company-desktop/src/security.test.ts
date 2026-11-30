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

  it("exposes only invoke subscribe openWorkbench getAppInfo onOpenWork", () => {
    expect(Object.keys(createCompanyPreloadApi(fakeIpc()))).toEqual([
      "invoke",
      "subscribe",
      "openWorkbench",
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

  it("lays out the board, drawer, overview, organization and flow settings", () => {
    for (const page of ["board", "overview", "organization", "flows"]) {
      expect(markup).toMatch(new RegExp(`data-page="${page}"`));
      expect(markup).toMatch(new RegExp(`data-nav="${page}"`));
    }
    expect(markup).toContain('id="drawer"');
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
});
