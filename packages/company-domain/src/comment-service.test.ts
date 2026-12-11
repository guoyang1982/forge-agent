import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeStore } from "@forge/store";
import { afterEach, describe, expect, it } from "vitest";
import { CommentService, CompanyService, OrganizationService, WorkService } from "./index.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "migrations");
const roots: string[] = [];
const stores: ForgeStore[] = [];
const clock = { now: () => new Date().toISOString() };

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "forge-company-comments-"));
  roots.push(root);
  const store = ForgeStore.open({ dbPath: join(root, "data.db"), migrationsDir, owner: "test" });
  stores.push(store);
  const company = new CompanyService(store.db, clock).create({ name: "曜石" });
  const org = new OrganizationService(store.db, clock);
  const dept = org.createDepartment({ companyId: company.id, name: "工程部" });
  const hire = (name: string) => {
    const template = org.createPositionTemplate({ companyId: company.id, name, charter: name });
    const position = org.createPosition({ companyId: company.id, departmentId: dept.id, templateId: template.id, title: name });
    return org.hire({ companyId: company.id, displayName: name, positionId: position.id, autonomyLevel: 2 });
  };
  const su = hire("苏衡");
  const lin = hire("林川");
  const item = new WorkService(store.db, clock).createWorkItem({
    companyId: company.id,
    type: "implementation",
    title: "积分",
    problem: "p",
    expectedOutcome: "o",
    ownerId: lin.id,
  });
  return { comments: new CommentService(store.db, clock), su, lin, item };
}

describe("CommentService", () => {
  it("resolves @mentions to active employees", () => {
    const f = fixture();
    const c = f.comments.add({ workItemId: f.item.id, authorKind: "human", authorId: "ceo", body: "@苏衡 接口怎么设计？也问下 @林川" });
    expect(c.kind).toBe("comment");
    expect(c.mentions.sort()).toEqual([f.su.id, f.lin.id].sort());
  });

  it("stores /note without mentions", () => {
    const f = fixture();
    const c = f.comments.add({ workItemId: f.item.id, authorKind: "human", authorId: "ceo", body: "/note @苏衡 先别动" });
    expect(c).toMatchObject({ kind: "note", body: "@苏衡 先别动", mentions: [] });
  });

  it("keeps order and rejects empty bodies", () => {
    const f = fixture();
    f.comments.add({ workItemId: f.item.id, authorKind: "human", authorId: "ceo", body: "一" });
    f.comments.add({ workItemId: f.item.id, authorKind: "employee", authorId: f.su.id, body: "二", kind: "reply" });
    expect(f.comments.list(f.item.id).map((c) => c.body)).toEqual(["一", "二"]);
    expect(() => f.comments.add({ workItemId: f.item.id, authorKind: "human", authorId: "ceo", body: "/note   " })).toThrow("empty");
  });

  it("returns the inserted comment even when the thread already has 200+ rows", () => {
    const f = fixture();
    for (let i = 0; i < 200; i += 1) {
      f.comments.add({
        workItemId: f.item.id,
        authorKind: "human",
        authorId: "ceo",
        body: `历史 ${i}`,
      });
    }
    const newest = f.comments.add({
      workItemId: f.item.id,
      authorKind: "human",
      authorId: "ceo",
      body: "@苏衡 改下吧",
    });
    expect(newest).toMatchObject({
      body: "@苏衡 改下吧",
      mentions: [f.su.id],
      kind: "comment",
    });
    expect(newest.id).toBeTruthy();
    const listed = f.comments.list(f.item.id);
    expect(listed.at(-1)?.body).toBe("@苏衡 改下吧");
    expect(listed.some((comment) => comment.body === "历史 0")).toBe(false);
  });
});
