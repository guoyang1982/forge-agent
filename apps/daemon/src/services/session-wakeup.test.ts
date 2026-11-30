import { describe, expect, it, vi } from "vitest";
import type { AutomationRecord } from "@forge/protocol";

vi.mock("@forge/config", () => ({
  loadConfig: () => ({ permissions: { automation: { enabled: true, create: "confirm", run: "allow", delete: "confirm" } } }),
}));

const { cancelSessionWakeups, createSessionWakeup, resolveWakeupTime, attachWakeupTool } = await import(
  "./session-wakeup.js"
);

const NOW = new Date("2026-11-27T10:00:00Z");

function fakeDeps() {
  const rows: AutomationRecord[] = [];
  const store = {
    list: () => rows,
    update: vi.fn((id: string, patch: { enabled?: boolean }) => {
      const row = rows.find((r) => r.id === id)!;
      Object.assign(row, patch);
      return row;
    }),
    create: vi.fn((input: Omit<AutomationRecord, "id" | "createdAt" | "updatedAt" | "memoryEnabled" | "sessionMode"> & Partial<AutomationRecord>) => {
      const row = {
        ...input,
        id: `a${rows.length}`,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
        memoryEnabled: false,
        sessionMode: input.sessionMode ?? "new",
      } as AutomationRecord;
      rows.push(row);
      return row;
    }),
  };
  const reschedule = vi.fn(async () => undefined);
  const authorize = vi.fn();
  return {
    rows,
    store,
    reschedule,
    authorize,
    deps: {
      store: store as never,
      scheduler: () => ({ reschedule }) as never,
      governance: { authorize } as never,
      now: () => NOW,
    },
  };
}

const base = { sessionId: "s1", cwd: "/tmp/p", instruction: "看 CI 是否结束", confirmed: true };

describe("createSessionWakeup", () => {
  it("creates an authorized one-shot automation resuming the session", async () => {
    const f = fakeDeps();
    const at = new Date(NOW.getTime() + 10 * 60_000);
    const row = await createSessionWakeup({ ...base, at }, f.deps);
    expect(row.trigger).toEqual({ type: "wakeup", at: at.toISOString(), maxFires: 1, fired: 0 });
    expect(row.resumeSessionId).toBe("s1");
    expect(row.prompt).toContain("看 CI 是否结束");
    expect(f.authorize).toHaveBeenCalledWith(row);
    expect(f.reschedule).toHaveBeenCalledWith(row.id);
  });

  it("rejects times too soon or too far", async () => {
    const f = fakeDeps();
    await expect(createSessionWakeup({ ...base, at: new Date(NOW.getTime() + 1000) }, f.deps)).rejects.toThrow("1 分钟");
    await expect(
      createSessionWakeup({ ...base, at: new Date(NOW.getTime() + 40 * 86_400_000) }, f.deps),
    ).rejects.toThrow("30 天");
  });

  it("requires confirmation when automation.create is confirm", async () => {
    const f = fakeDeps();
    await expect(
      createSessionWakeup({ ...base, confirmed: false, at: new Date(NOW.getTime() + 600_000) }, f.deps),
    ).rejects.toThrow("requires confirmation");
    expect(f.store.create).not.toHaveBeenCalled();
  });

  it("caps pending wake-ups per session", async () => {
    const f = fakeDeps();
    const at = new Date(NOW.getTime() + 600_000);
    for (let i = 0; i < 3; i += 1) await createSessionWakeup({ ...base, at }, f.deps);
    await expect(createSessionWakeup({ ...base, at }, f.deps)).rejects.toThrow("待触发");
    // Another session is unaffected.
    await expect(createSessionWakeup({ ...base, sessionId: "s2", at }, f.deps)).resolves.toBeTruthy();
  });

  it("stops a self-rescheduling loop after the hourly budget", async () => {
    const f = fakeDeps();
    const at = new Date(NOW.getTime() + 600_000);
    for (let i = 0; i < 6; i += 1) {
      await createSessionWakeup({ ...base, at }, f.deps);
      f.rows[f.rows.length - 1].enabled = false; // fired
    }
    await expect(createSessionWakeup({ ...base, at }, f.deps)).rejects.toThrow("过多");
  });
});

describe("repeating wake-ups", () => {
  it("stores the repeat and tells the agent how to stop", async () => {
    const f = fakeDeps();
    const at = new Date(NOW.getTime() + 600_000);
    const row = await createSessionWakeup({ ...base, at, everyMinutes: 15, maxFires: 4 }, f.deps);
    expect(row.trigger).toMatchObject({ type: "wakeup", everyMinutes: 15, maxFires: 4, fired: 0 });
    expect(row.prompt).toContain("cancel_wakeup");
  });

  it("rejects too-frequent or too-many repeats", async () => {
    const f = fakeDeps();
    const at = new Date(NOW.getTime() + 600_000);
    await expect(createSessionWakeup({ ...base, at, everyMinutes: 1 }, f.deps)).rejects.toThrow("5 分钟");
    await expect(createSessionWakeup({ ...base, at, everyMinutes: 10, maxFires: 50 }, f.deps)).rejects.toThrow("20");
  });

  it("cancels only this session's enabled wake-ups", async () => {
    const f = fakeDeps();
    const at = new Date(NOW.getTime() + 600_000);
    await createSessionWakeup({ ...base, at }, f.deps);
    await createSessionWakeup({ ...base, at }, f.deps);
    await createSessionWakeup({ ...base, sessionId: "other", at }, f.deps);
    const n = await cancelSessionWakeups({ sessionId: "s1", cwd: "/tmp/p" }, f.deps);
    expect(n).toBe(2);
    expect(f.rows.filter((r) => r.enabled).map((r) => r.resumeSessionId)).toEqual(["other"]);
  });
});

describe("schedule_wakeup tool", () => {
  it("does not schedule when the user declines", async () => {
    const handlers = new Map<string, (args: Record<string, unknown>) => Promise<string>>();
    const schedule = vi.fn();
    attachWakeupTool({ register: (def: { name: string }, h: never) => handlers.set(def.name, h) } as never, {
      sessionId: "s1",
      cwd: "/tmp/p",
      confirm: async () => false,
      schedule,
      cancel: vi.fn(),
    });
    const out = JSON.parse(await handlers.get("schedule_wakeup")!({ delay_minutes: 5, instruction: "x" }));
    expect(out.ok).toBe(false);
    expect(schedule).not.toHaveBeenCalled();
  });

  it("resolves delay_minutes before at", () => {
    expect(resolveWakeupTime({ delay_minutes: 5, at: "2030-01-01T00:00:00Z" }, NOW).toISOString()).toBe(
      "2026-11-27T10:05:00.000Z",
    );
    expect(() => resolveWakeupTime({}, NOW)).toThrow();
  });
});
