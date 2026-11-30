import { readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { AutomationStore } from "./store.js";

function bootDb(): Database.Database {
  const db = new Database(":memory:");
  const sql = readFileSync(
    join(process.cwd(), "../../migrations/003_automations.sql"),
    "utf-8",
  );
  db.exec(sql);
  return db;
}

describe("AutomationStore", () => {
  it("fires a one-shot wakeup once, then disables it", () => {
    const store = new AutomationStore(bootDb());
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const row = store.create({
      name: "Wake",
      cwd: "/tmp/proj",
      trigger: { type: "wakeup", at, maxFires: 1, fired: 0 },
      prompt: "check CI",
      sessionMode: "resume",
      resumeSessionId: "s1",
      enabled: true,
    });
    expect(row.trigger).toEqual({ type: "wakeup", at, maxFires: 1, fired: 0 });
    expect(row.nextRunAt).toBe(at);
    expect(store.listEnabledScheduled().map((a) => a.id)).toContain(row.id);

    const fired = store.recordWakeupFire(row.id)!;
    expect(fired.enabled).toBe(false);
    expect(fired.nextRunAt).toBeUndefined();
    expect(store.listEnabledScheduled().map((a) => a.id)).not.toContain(row.id);
  });

  it("repeats a wakeup every N minutes until maxFires", () => {
    const store = new AutomationStore(bootDb());
    const at = new Date(Date.now() + 60_000).toISOString();
    const row = store.create({
      name: "Poll",
      cwd: "/tmp/proj",
      trigger: { type: "wakeup", at, everyMinutes: 10, maxFires: 3, fired: 0 },
      prompt: "check",
      enabled: true,
    });
    const t0 = new Date("2030-01-01T00:00:00Z");
    const first = store.recordWakeupFire(row.id, t0)!;
    expect(first.trigger).toMatchObject({ fired: 1, everyMinutes: 10 });
    expect(first.nextRunAt).toBe("2030-01-01T00:10:00.000Z");
    expect(first.enabled).toBe(true);
    store.recordWakeupFire(row.id, t0);
    const last = store.recordWakeupFire(row.id, t0)!;
    expect(last.trigger).toMatchObject({ fired: 3 });
    expect(last.enabled).toBe(false);
    expect(last.nextRunAt).toBeUndefined();
  });

  it("creates cron automation with next_run_at", () => {
    const store = new AutomationStore(bootDb());
    const row = store.create({
      name: "Morning",
      cwd: "/tmp/proj",
      trigger: { type: "cron", cron: "0 9 * * 1-5", timezone: "UTC" },
      prompt: "Summarize today",
      enabled: true,
    });
    expect(row.id).toBeTruthy();
    expect(row.nextRunAt).toBeTruthy();
    expect(row.trigger).toEqual({
      type: "cron",
      cron: "0 9 * * 1-5",
      timezone: "UTC",
    });
  });

  it("round-trips completion notification settings", () => {
    const store = new AutomationStore(bootDb());
    const created = store.create({
      name: "Push report",
      cwd: "/tmp/proj",
      trigger: { type: "cron", cron: "0 9 * * *", timezone: "UTC" },
      prompt: "Summarize today",
      notify: {
        enabled: true,
        channelKind: "ilink",
      },
    });

    expect(created.notify).toEqual({
      enabled: true,
      channelKind: "ilink",
    });

    const updated = store.update(created.id, {
      notify: { enabled: false },
    });

    expect(updated?.notify).toEqual({ enabled: false });
    expect(store.get(created.id)?.notify).toEqual({ enabled: false });
  });

  it("round-trips webhook notification channel kinds", () => {
    const store = new AutomationStore(bootDb());
    const created = store.create({
      name: "Push report",
      cwd: "/tmp/proj",
      trigger: { type: "manual" },
      prompt: "Summarize today",
      notify: {
        enabled: true,
        channelKind: "feishu",
        channelId: "channel-1",
      },
    });

    expect(store.get(created.id)?.notify).toEqual({
      enabled: true,
      channelKind: "feishu",
      channelId: "channel-1",
    });
  });

  it("CRUD and runs lifecycle", () => {
    const store = new AutomationStore(bootDb());
    const created = store.create({
      name: "Manual job",
      cwd: "/tmp/a",
      trigger: { type: "manual" },
      prompt: "Do work",
    });
    expect(store.get(created.id)?.name).toBe("Manual job");

    const updated = store.update(created.id, { enabled: true, name: "Renamed" });
    expect(updated?.name).toBe("Renamed");
    expect(updated?.enabled).toBe(true);

    const other = store.create({
      name: "Other",
      cwd: "/tmp/b",
      trigger: { type: "manual" },
      prompt: "Other",
    });
    expect(store.list({ cwd: "/tmp/a" })).toHaveLength(1);
    expect(store.list()).toHaveLength(2);

    const run = store.insertRun({
      automationId: created.id,
      sessionId: "sess-1",
      status: "running",
      trigger: "manual",
    });
    expect(store.hasRunningRun(created.id)).toBe(true);

    const finished = store.finishRun(run.id, {
      status: "success",
      preview: "done",
    });
    expect(finished?.status).toBe("success");
    expect(finished?.preview).toBe("done");
    expect(store.hasRunningRun(created.id)).toBe(false);

    const linked = store.updateRun(run.id, {
      workflowInstanceId: "workflow-instance-1",
      durableRunId: "durable-run-1",
    });
    expect(linked).toMatchObject({
      sessionId: "sess-1",
      workflowInstanceId: "workflow-instance-1",
      durableRunId: "durable-run-1",
    });

    store.touchLastRun(created.id, "2026-06-05T10:00:00.000Z");
    expect(store.get(created.id)?.lastRunAt).toBe("2026-06-05T10:00:00.000Z");

    store.setNextRunAt(other.id, "2026-06-06T09:00:00.000Z");
    expect(store.get(other.id)?.nextRunAt).toBe("2026-06-06T09:00:00.000Z");

    expect(store.delete(created.id)).toBe(true);
    expect(store.get(created.id)).toBeNull();
    expect(store.listRuns(created.id)).toHaveLength(0);
  });

  it("persists model from a draft create and can clear it later", () => {
    const store = new AutomationStore(bootDb());
    const created = store.create({
      name: "AI news",
      prompt: "发送ai新闻",
      cwd: "/tmp/proj",
      cron: "0 * * * *",
      timezone: "Asia/Shanghai",
      model: "deepseek-v4-flash",
    });
    expect(created.model).toBe("deepseek-v4-flash");
    expect(store.get(created.id)?.model).toBe("deepseek-v4-flash");

    const updated = store.update(created.id, { model: "qwen3.7-plus" });
    expect(updated?.model).toBe("qwen3.7-plus");

    const cleared = store.update(created.id, { model: "" });
    expect(cleared?.model).toBeUndefined();
  });

  it("persists a cursor runtime from a draft create", () => {
    const store = new AutomationStore(bootDb());
    const created = store.create({
      name: "AI news",
      prompt: "发送ai新闻",
      cwd: "/tmp/proj",
      cron: "0 * * * *",
      timezone: "Asia/Shanghai",
      runtime: "cursor",
      model: "composer",
    });
    expect(created.runtime).toBe("cursor");
    expect(created.model).toBe("composer");

    const updated = store.update(created.id, { runtime: "codex", model: "gpt-5" });
    expect(updated).toMatchObject({ runtime: "codex", model: "gpt-5" });

    const cleared = store.update(created.id, { runtime: "", model: "" });
    expect(cleared?.runtime).toBeUndefined();
    expect(cleared?.model).toBeUndefined();
  });

  it("updates prompt and cron schedule in place", () => {
    const store = new AutomationStore(bootDb());
    const created = store.create({
      name: "Game",
      prompt: "执行一次 写个新的小游戏",
      cwd: "/tmp/proj",
      cron: "*/5 * * * *",
      timezone: "Asia/Shanghai",
    });

    const updated = store.update(created.id, {
      prompt: "写一个横版跳跃小游戏",
      trigger: { type: "cron", cron: "0 * * * *", timezone: "Asia/Shanghai" },
    });
    expect(updated?.prompt).toBe("写一个横版跳跃小游戏");
    expect(updated?.trigger).toEqual({
      type: "cron",
      cron: "0 * * * *",
      timezone: "Asia/Shanghai",
    });
  });

  it("lists enabled cron automations", () => {
    const store = new AutomationStore(bootDb());
    store.create({
      name: "Cron on",
      cwd: "/tmp",
      trigger: { type: "cron", cron: "0 9 * * *", timezone: "UTC" },
      prompt: "x",
      enabled: true,
    });
    store.create({
      name: "Cron off",
      cwd: "/tmp",
      trigger: { type: "cron", cron: "0 10 * * *", timezone: "UTC" },
      prompt: "x",
      enabled: false,
    });
    store.create({
      name: "Manual",
      cwd: "/tmp",
      trigger: { type: "manual" },
      prompt: "x",
      enabled: true,
    });

    const enabled = store.listEnabledScheduled();
    expect(enabled).toHaveLength(1);
    expect(enabled[0].name).toBe("Cron on");
  });
});
