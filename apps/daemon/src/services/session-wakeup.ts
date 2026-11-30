import type { AutomationRecord } from "@forge/protocol";
import type { AutomationStore } from "@forge/automation";
import { loadConfig } from "@forge/config";
import type { ToolRegistry } from "@forge/tools";
import { assertAutomationPermission } from "./automation-service.js";
import type { AutomationGovernanceService } from "./automation-governance.js";
import type { AutomationSchedulerHost } from "./automation-scheduler-host.js";

const MIN_DELAY_MS = 60_000;
const MAX_DELAY_MS = 30 * 24 * 3_600_000;
const MAX_INSTRUCTION_BYTES = 12_000;
/** Pending wake-ups one session may hold at once. */
const MAX_PENDING_PER_SESSION = 3;
/**
 * Wake-ups one session may create per rolling hour. A wake run can schedule
 * the next one, so this is what stops a self-rescheduling loop.
 */
const MAX_CREATED_PER_HOUR = 6;
/** Repeating checks: at most every 5 minutes, at most 20 times. */
const MIN_REPEAT_MINUTES = 5;
const MAX_REPEAT_MINUTES = 24 * 60;
const MAX_FIRES = 20;

export interface SessionWakeupRequest {
  sessionId: string;
  cwd: string;
  at: Date;
  instruction: string;
  /** Repeat every N minutes after the first fire, up to `maxFires` total. */
  everyMinutes?: number;
  maxFires?: number;
  runtime?: string;
  /** The user approved this wake-up interactively. */
  confirmed: boolean;
}

export interface SessionWakeupDeps {
  store: AutomationStore;
  scheduler: () => AutomationSchedulerHost;
  governance: AutomationGovernanceService;
  now?: () => Date;
}

export const WAKEUP_NAME_PREFIX = "会话唤醒";

function isSessionWakeup(automation: AutomationRecord, sessionId: string): boolean {
  return automation.trigger.type === "wakeup" && automation.resumeSessionId === sessionId;
}

export function wakeupPrompt(instruction: string, at: Date, repeat?: { everyMinutes: number; maxFires: number }): string {
  return [
    repeat
      ? `[会话唤醒] 这是你在本会话中安排的定期检查（自 ${at.toISOString()} 起每 ${repeat.everyMinutes} 分钟一次，最多 ${repeat.maxFires} 次）。`
      : `[会话唤醒] 这是你在本会话中安排的定时检查（计划时间 ${at.toISOString()}）。`,
    "先确认当前状态，再按下面的指令继续；如果检查后没有需要做的事，简短说明情况后结束，不要重复之前的工作。",
    ...(repeat ? ["等待的条件已经满足、或已不需要继续检查时，调用 cancel_wakeup 停止后续检查。"] : []),
    "",
    instruction,
  ].join("\n");
}

function resolveRepeat(req: SessionWakeupRequest): { everyMinutes: number; maxFires: number } | undefined {
  if (req.everyMinutes === undefined) return undefined;
  const everyMinutes = Math.round(req.everyMinutes);
  if (!Number.isFinite(everyMinutes) || everyMinutes < MIN_REPEAT_MINUTES || everyMinutes > MAX_REPEAT_MINUTES) {
    throw new Error(`重复间隔需在 ${MIN_REPEAT_MINUTES} 分钟到 24 小时之间`);
  }
  const maxFires = Math.round(req.maxFires ?? 10);
  if (!Number.isFinite(maxFires) || maxFires < 2 || maxFires > MAX_FIRES) {
    throw new Error(`重复次数需在 2 到 ${MAX_FIRES} 次之间`);
  }
  return { everyMinutes, maxFires };
}

export async function createSessionWakeup(
  req: SessionWakeupRequest,
  deps: SessionWakeupDeps,
): Promise<AutomationRecord> {
  const now = deps.now?.() ?? new Date();
  const delay = req.at.getTime() - now.getTime();
  if (!Number.isFinite(delay) || delay < MIN_DELAY_MS) {
    throw new Error("唤醒时间至少要在 1 分钟之后");
  }
  if (delay > MAX_DELAY_MS) {
    throw new Error("唤醒时间不能超过 30 天");
  }
  const instruction = req.instruction.trim();
  if (!instruction) throw new Error("instruction 不能为空");
  if (Buffer.byteLength(instruction, "utf8") > MAX_INSTRUCTION_BYTES) {
    throw new Error(`instruction 不能超过 ${MAX_INSTRUCTION_BYTES} 字节`);
  }

  const repeat = resolveRepeat(req);

  const mine = deps.store.list({ cwd: req.cwd }).filter((a) => isSessionWakeup(a, req.sessionId));
  if (mine.filter((a) => a.enabled).length >= MAX_PENDING_PER_SESSION) {
    throw new Error(`本会话已有 ${MAX_PENDING_PER_SESSION} 个待触发的唤醒，请先等待或在自动化页面关闭`);
  }
  const hourAgo = now.getTime() - 3_600_000;
  if (mine.filter((a) => Date.parse(a.createdAt) > hourAgo).length >= MAX_CREATED_PER_HOUR) {
    throw new Error("本会话 1 小时内创建的唤醒过多，已暂停自动安排以防循环");
  }

  assertAutomationPermission(loadConfig({ cwd: req.cwd }), "create", {
    skipConfirm: req.confirmed,
  });

  const automation = deps.store.create({
    name: `${WAKEUP_NAME_PREFIX} · ${instruction.replace(/\s+/g, " ").slice(0, 40)}`,
    cwd: req.cwd,
    trigger: {
      type: "wakeup",
      at: req.at.toISOString(),
      ...(repeat ? { everyMinutes: repeat.everyMinutes } : {}),
      maxFires: repeat?.maxFires ?? 1,
      fired: 0,
    },
    prompt: wakeupPrompt(instruction, req.at, repeat),
    runtime: req.runtime,
    sessionMode: "resume",
    resumeSessionId: req.sessionId,
    enabled: true,
  });
  deps.governance.authorize(automation);
  await deps.scheduler().reschedule(automation.id);
  return automation;
}

/** Turn off the session's pending wake-ups (all, or one by id). Returns how many were stopped. */
export async function cancelSessionWakeups(
  input: { sessionId: string; cwd: string; wakeupId?: string },
  deps: Pick<SessionWakeupDeps, "store" | "scheduler">,
): Promise<number> {
  const targets = deps.store
    .list({ cwd: input.cwd })
    .filter((a) => a.enabled && isSessionWakeup(a, input.sessionId))
    .filter((a) => !input.wakeupId || a.id === input.wakeupId);
  for (const automation of targets) {
    deps.store.update(automation.id, { enabled: false });
    await deps.scheduler().reschedule(automation.id);
  }
  return targets.length;
}

/** Resolve `delay_minutes` or `at` tool arguments to a fire time. */
export function resolveWakeupTime(args: Record<string, unknown>, now = new Date()): Date {
  if (typeof args.delay_minutes === "number" && Number.isFinite(args.delay_minutes)) {
    return new Date(now.getTime() + args.delay_minutes * 60_000);
  }
  if (typeof args.at === "string" && args.at.trim()) {
    const at = new Date(args.at);
    if (!Number.isNaN(at.getTime())) return at;
  }
  throw new Error("需要提供 delay_minutes（分钟数）或 at（ISO 时间）");
}

export function attachWakeupTool(
  registry: ToolRegistry,
  options: {
    sessionId: string;
    cwd: string;
    runtime?: string;
    /** Interactive approval; absent for unattended runs, which then need `automation.create: allow`. */
    confirm?: (summary: string) => Promise<boolean>;
    schedule: (req: SessionWakeupRequest) => Promise<AutomationRecord>;
    cancel: (input: { sessionId: string; cwd: string; wakeupId?: string }) => Promise<number>;
  },
): void {
  registry.register(
    {
      name: "schedule_wakeup",
      description:
        "Schedule this session to be resumed later to continue waiting work (e.g. check a CI run, a reply, or a long job). " +
        "The wake-up starts a new turn in this same session with your instruction. Use only when the work genuinely has to wait; " +
        "do not use it to retry immediately.",
      parameters: {
        type: "object",
        properties: {
          delay_minutes: { type: "number", description: "Minutes from now (>= 1)." },
          at: { type: "string", description: "Absolute ISO-8601 time; used when delay_minutes is absent." },
          instruction: {
            type: "string",
            description: "What to check and do when woken. Self-contained: state the goal and how to tell it is done.",
          },
          repeat_every_minutes: {
            type: "number",
            description: "Optional: keep checking every N minutes (>= 5) after the first wake-up; call cancel_wakeup once done.",
          },
          max_checks: {
            type: "number",
            description: "With repeat_every_minutes: total number of wake-ups, 2-20 (default 10).",
          },
        },
        required: ["instruction"],
        additionalProperties: false,
      },
    },
    async (args) => {
      try {
        const at = resolveWakeupTime(args);
        const instruction = String(args.instruction ?? "");
        const everyMinutes =
          typeof args.repeat_every_minutes === "number" ? args.repeat_every_minutes : undefined;
        const maxFires = typeof args.max_checks === "number" ? args.max_checks : undefined;
        let confirmed = false;
        if (options.confirm) {
          const when = everyMinutes
            ? `${at.toLocaleString()} 起每 ${Math.round(everyMinutes)} 分钟，最多 ${Math.round(maxFires ?? 10)} 次`
            : at.toLocaleString();
          confirmed = await options.confirm(
            `安排会话唤醒（${when}）：${instruction.slice(0, 200)}\n` +
              "唤醒后以自动化方式运行，命令不再逐条确认。",
          );
          if (!confirmed) return JSON.stringify({ ok: false, error: "用户拒绝了这次唤醒安排" });
        }
        const automation = await options.schedule({
          sessionId: options.sessionId,
          cwd: options.cwd,
          runtime: options.runtime,
          at,
          instruction,
          everyMinutes,
          maxFires,
          confirmed,
        });
        return JSON.stringify({ ok: true, wakeupId: automation.id, at: at.toISOString() });
      } catch (e) {
        return JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
  );

  registry.register(
    {
      name: "cancel_wakeup",
      description:
        "Stop this session's pending wake-ups (e.g. once the awaited condition is met). Omit wakeup_id to stop all of them.",
      parameters: {
        type: "object",
        properties: {
          wakeup_id: { type: "string", description: "Id returned by schedule_wakeup; omit to cancel all." },
        },
        additionalProperties: false,
      },
    },
    async (args) => {
      try {
        const cancelled = await options.cancel({
          sessionId: options.sessionId,
          cwd: options.cwd,
          wakeupId: typeof args.wakeup_id === "string" && args.wakeup_id.trim() ? args.wakeup_id.trim() : undefined,
        });
        return JSON.stringify({ ok: true, cancelled });
      } catch (e) {
        return JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
  );
}
