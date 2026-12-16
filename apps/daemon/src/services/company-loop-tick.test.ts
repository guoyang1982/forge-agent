import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutomationStore, computeNextRun } from "@forge/automation";
import { ForgeStore } from "@forge/store";
import { executeCompanyLoopTick } from "./automation-service.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "..", "migrations");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "forge-loop-tick-"));
  roots.push(root);
  const forge = ForgeStore.open({
    dbPath: join(root, "data.db"),
    migrationsDir,
    owner: "test",
  });
  const store = new AutomationStore(forge.db);
  forge.db
    .prepare(
      `INSERT INTO core_runs (id, state, spec_json, correlation_id, requested_by_json, created_at, updated_at)
       VALUES ('run-1', 'running', '{}', 'c', '{}', ?, ?)`,
    )
    .run("2026-12-16T01:00:00.000Z", "2026-12-16T01:00:00.000Z");
  const auto = store.create({
    name: "程晚 · 循环",
    description: "公司循环任务 work_test",
    cwd: root,
    prompt: "再跑一轮",
    enabled: true,
    trigger: { type: "cron", cron: "0 9 * * *", timezone: "Asia/Shanghai" },
  });
  store.setNextRunAt(auto.id, "2026-12-12T01:00:00.000Z");
  const reschedule = vi.fn(async () => {});
  return { store, auto, reschedule, occurrence: "2026-12-12T01:00:00.000Z", close: () => forge.close() };
}

describe("executeCompanyLoopTick", () => {
  it("records the work-item run without a fake workflow instance and advances cron", async () => {
    const fx = fixture();
    try {
      const result = await executeCompanyLoopTick(
        fx.auto.id,
        { store: fx.store, scheduler: { reschedule: fx.reschedule } },
        { occurrenceRef: fx.occurrence },
        async () => ({ runId: "run-1" }),
      );

      expect(result).toMatchObject({
        status: "success",
        durableRunId: "run-1",
        preview: "已按周期再跑一轮",
      });
      expect(result.workflowInstanceId == null).toBe(true);
      const saved = fx.store.get(fx.auto.id)!;
      expect(saved.lastRunAt).toBeTruthy();
      expect(saved.nextRunAt).not.toBe(fx.occurrence);
      expect(new Date(saved.nextRunAt!).getTime()).toBeGreaterThan(Date.now());
      expect(saved.nextRunAt).toBe(computeNextRun("0 9 * * *", "Asia/Shanghai", new Date(saved.lastRunAt!)));
      expect(fx.reschedule).toHaveBeenCalledWith(fx.auto.id);
    } finally {
      fx.close();
    }
  });

  it("retries a failed tick and does not leave next_run stuck on success", async () => {
    const fx = fixture();
    try {
      await expect(
        executeCompanyLoopTick(
          fx.auto.id,
          { store: fx.store, scheduler: { reschedule: fx.reschedule } },
          { occurrenceRef: fx.occurrence },
          async () => {
            throw new Error("temporary");
          },
        ),
      ).resolves.toMatchObject({ status: "failed", error: "temporary" });
      expect(fx.store.get(fx.auto.id)?.nextRunAt).toBe(fx.occurrence);

      await executeCompanyLoopTick(
        fx.auto.id,
        { store: fx.store, scheduler: { reschedule: fx.reschedule } },
        { occurrenceRef: fx.occurrence },
        async () => ({ runId: "run-1" }),
      );
      expect(fx.store.getRunByTriggerRef(fx.auto.id, `automation-schedule:${fx.occurrence}`)).toMatchObject({
        status: "success",
        durableRunId: "run-1",
      });
      expect(fx.store.get(fx.auto.id)!.nextRunAt).not.toBe(fx.occurrence);
    } finally {
      fx.close();
    }
  });
});
