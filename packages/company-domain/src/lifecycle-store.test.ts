import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeStore } from "@forge/store";
import { afterEach, describe, expect, it } from "vitest";
import { CompanyService, LifecycleStore, OrganizationService, WorkService } from "./index.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "migrations");
const roots: string[] = [];
const stores: ForgeStore[] = [];
let tick = 0;
const clock = { now: () => new Date(Date.UTC(2026, 10, 27, 0, 0, tick++)).toISOString() };

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "forge-company-lifecycle-"));
  roots.push(root);
  const store = ForgeStore.open({ dbPath: join(root, "data.db"), migrationsDir, owner: "test" });
  stores.push(store);
  const db = store.db;
  const companies = new CompanyService(db, clock);
  const company = companies.create({ name: "曜石" });
  const other = companies.create({ name: "别家" });
  const org = new OrganizationService(db, clock);
  const work = new WorkService(db, clock);
  const dept = org.createDepartment({ companyId: company.id, name: "产品部" });
  const template = org.createPositionTemplate({ companyId: company.id, name: "产品助理", charter: "写需求" });
  const position = org.createPosition({ companyId: company.id, departmentId: dept.id, templateId: template.id, title: "产品助理" });
  const owner = org.hire({ companyId: company.id, displayName: "乔麦", positionId: position.id, autonomyLevel: 2 });
  const goal = work.createGoal({ companyId: company.id, title: "增长", ownerId: owner.id });
  const project = work.createProject({ companyId: company.id, goalId: goal.id, title: "错题本" });
  const item = work.createWorkItem({
    companyId: company.id,
    projectId: project.id,
    type: "implementation",
    title: "AI 错题本",
    problem: "孩子没时间抄错题",
    expectedOutcome: "错因诊断到步骤级",
    ownerId: owner.id,
  });
  return { lifecycle: new LifecycleStore(db, clock), company, other, owner, item };
}

describe("LifecycleStore", () => {
  it("versions a step's output: return, redo, accept", () => {
    const f = fixture();
    const base = { companyId: f.company.id, workItemId: f.item.id, stepId: "spec", stepSeq: 3, sourceKind: "artifact" as const, createdBy: f.owner.id };
    const v1 = f.lifecycle.addOutput({ ...base, status: "waiting", title: "需求文档", bodyMd: "## 背景\nv1" });
    expect(v1).toMatchObject({ version: 1, status: "waiting" });
    expect(f.lifecycle.returnOutput(f.item.id, "spec", "  验收标准写得太虚 ")).toMatchObject({ status: "returned", returnReason: "验收标准写得太虚" });
    const v2 = f.lifecycle.addOutput({ ...base, status: "waiting", title: "需求文档", bodyMd: "## 背景\nv2" });
    expect(v2.version).toBe(2);
    expect(f.lifecycle.acceptOutput(f.item.id, "spec")).toMatchObject({ version: 2, status: "accepted" });
    expect(() => f.lifecycle.acceptOutput(f.item.id, "spec")).toThrow("nothing is waiting");
    expect(f.lifecycle.listOutputs(f.item.id).map((o) => [o.version, o.status])).toEqual([[1, "returned"], [2, "accepted"]]);
  });

  it("continues from a waiting output as an accepted checkpoint with a note", () => {
    const f = fixture();
    const base = { companyId: f.company.id, workItemId: f.item.id, stepId: "spec", stepSeq: 3, sourceKind: "artifact" as const, createdBy: f.owner.id, title: "UI设计稿" };
    f.lifecycle.addOutput({ ...base, status: "waiting", bodyMd: "## 风格方案\nA/B" });
    const continued = f.lifecycle.continueWaitingOutput(f.item.id, "spec", "  选风格 A ");
    expect(continued).toMatchObject({ version: 1, status: "accepted", returnReason: "选风格 A" });
    expect(() => f.lifecycle.continueWaitingOutput(f.item.id, "spec", "再选")).toThrow(/没有待确认/);
    expect(() => f.lifecycle.continueWaitingOutput(f.item.id, "plan", "x")).toThrow(/没有待确认/);
  });

  it("revises waiting output in place without bumping version", () => {
    const f = fixture();
    const base = { companyId: f.company.id, workItemId: f.item.id, stepId: "spec", stepSeq: 3, sourceKind: "artifact" as const, createdBy: f.owner.id, title: "需求文档" };
    f.lifecycle.addOutput({ ...base, status: "waiting", bodyMd: "## 背景\nv1" });
    const edited = f.lifecycle.reviseWaitingOutput(f.item.id, "spec", "## 背景\nv1 小改");
    expect(edited).toMatchObject({ version: 1, status: "waiting", bodyMd: "## 背景\nv1 小改", sourceKind: "manual" });
    expect(f.lifecycle.listOutputs(f.item.id)).toHaveLength(1);
    expect(() => f.lifecycle.reviseWaitingOutput(f.item.id, "plan", "x")).toThrow(/没有待确认/);
  });

  it("supersedes a still-waiting version when a new one is handed in", () => {
    const f = fixture();
    const base = { companyId: f.company.id, workItemId: f.item.id, stepId: "plan", stepSeq: 4, sourceKind: "artifact" as const, createdBy: f.owner.id, title: "技术方案" };
    f.lifecycle.addOutput({ ...base, status: "waiting", bodyMd: "a" });
    f.lifecycle.addOutput({ ...base, status: "waiting", bodyMd: "b" });
    expect(f.lifecycle.listOutputs(f.item.id).map((o) => o.status)).toEqual(["returned", "waiting"]);
  });

  it("keeps outputs and materials inside the owning company", () => {
    const f = fixture();
    expect(() =>
      f.lifecycle.addOutput({ companyId: f.other.id, workItemId: f.item.id, stepId: "spec", stepSeq: 1, status: "waiting", title: "x", bodyMd: "", sourceKind: "manual", createdBy: "x" }),
    ).toThrow("work item not found");
    expect(() =>
      f.lifecycle.addMaterial({ companyId: f.other.id, workItemId: f.item.id, kind: "note", name: "x", addedByKind: "human", addedBy: "ceo" }),
    ).toThrow("work item not found");
    const material = f.lifecycle.addMaterial({ companyId: f.company.id, workItemId: f.item.id, kind: "file", name: "家长访谈记录.docx", addedByKind: "human", addedBy: "ceo", stepId: "research" });
    expect(() => f.lifecycle.removeMaterial(f.other.id, material.id)).toThrow("material not found");
    f.lifecycle.removeMaterial(f.company.id, material.id);
    expect(f.lifecycle.listMaterials(f.item.id)).toEqual([]);
  });

  it("validates materials", () => {
    const f = fixture();
    const add = (kind: string, name: string) => () =>
      f.lifecycle.addMaterial({ companyId: f.company.id, workItemId: f.item.id, kind: kind as never, name, addedByKind: "human", addedBy: "ceo" });
    expect(add("video", "x")).toThrow("file, link or note");
    expect(add("note", "   ")).toThrow("1-500");
    expect(add("link", "https://example.com/report")()).toMatchObject({ kind: "link", stepId: null });
  });
});
