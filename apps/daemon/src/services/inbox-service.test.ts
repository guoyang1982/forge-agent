import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ForgeStore } from "@forge/store";
import { InboxStore } from "./inbox-service.js";

const migrationsDir = resolve(__dirname, "../../../../migrations");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function boot() {
  const root = mkdtempSync(join(tmpdir(), "forge-inbox-"));
  roots.push(root);
  return ForgeStore.open({ dbPath: join(root, "data.db"), migrationsDir, owner: "test" }).db;
}

describe("InboxStore", () => {
  it("folds repeated events of one kind on one session into one unread row", () => {
    let tick = 0;
    const store = new InboxStore(boot(), () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)));
    store.record({ sessionId: "s1", kind: "run_failed", title: "运行失败", detail: "401" });
    const second = store.record({ sessionId: "s1", kind: "run_failed", title: "运行失败", detail: "429" });
    store.record({ sessionId: "s2", kind: "run_failed", title: "运行失败" });

    expect(second.count).toBe(2);
    expect(second.detail).toBe("429");
    const listed = store.list();
    expect(listed.unread).toBe(2);
    expect(listed.items[0].sessionId).toBe("s2");
  });

  it("starts a new row once the previous one was read", () => {
    const store = new InboxStore(boot());
    const first = store.record({ sessionId: "s1", kind: "wakeup_ran", title: "唤醒" });
    expect(store.markRead({ ids: [first.id] })).toBe(1);
    const next = store.record({ sessionId: "s1", kind: "wakeup_ran", title: "唤醒" });
    expect(next.id).not.toBe(first.id);
    expect(store.list({ unreadOnly: true }).items.map((i) => i.id)).toEqual([next.id]);
  });

  it("marks by session, never all when an empty id list is given", () => {
    const store = new InboxStore(boot());
    store.record({ sessionId: "s1", kind: "run_failed", title: "a" });
    store.record({ sessionId: "s2", kind: "run_failed", title: "b" });
    expect(store.markRead({ ids: [] })).toBe(0);
    expect(store.markRead({ sessionId: "s1" })).toBe(1);
    expect(store.list().unread).toBe(1);
    expect(store.markRead()).toBe(1);
  });
});
