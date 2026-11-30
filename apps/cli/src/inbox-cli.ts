import { Command } from "commander";
import { connectDaemon } from "@forge/bus";
import { DAEMON_METHODS, type InboxItemKind, type ListInboxResult } from "@forge/protocol";
import { loadConfig } from "@forge/config";
import { ensureDaemon } from "./daemon-util.js";

const KIND_LABELS: Record<InboxItemKind, string> = {
  run_failed: "运行失败",
  approval_waiting: "等待确认",
  automation_failed: "自动化失败",
  wakeup_ran: "唤醒完成",
};

async function request<T>(method: string, params?: unknown): Promise<T> {
  const cfg = loadConfig();
  await ensureDaemon(cfg.daemon.socketPath);
  const client = await connectDaemon(cfg.daemon.socketPath);
  try {
    return (await client.request(method, params)) as T;
  } finally {
    client.close();
  }
}

export function formatInbox(result: ListInboxResult): string {
  if (!result.items.length) return "收件箱为空";
  const lines = result.items.map((item) => {
    const mark = item.readAt ? " " : "●";
    const count = item.count > 1 ? ` ×${item.count}` : "";
    const detail = item.detail ? `\n    ${item.detail.split("\n")[0]}` : "";
    return `${mark} [${KIND_LABELS[item.kind] ?? item.kind}]${count} ${item.title}  (session ${item.sessionId}, ${item.updatedAt})${detail}`;
  });
  return [`未读 ${result.unread}`, ...lines].join("\n");
}

export function registerInboxCommands(program: Command): void {
  const inbox = program.command("inbox").description("Things that need your attention");

  inbox
    .command("list", { isDefault: true })
    .description("List inbox items")
    .option("--all", "include read items")
    .option("--limit <n>", "max items", "30")
    .action(async (opts: { all?: boolean; limit: string }) => {
      try {
        const result = await request<ListInboxResult>(DAEMON_METHODS.LIST_INBOX, {
          unreadOnly: !opts.all,
          limit: Number(opts.limit) || 30,
        });
        console.log(formatInbox(result));
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });

  inbox
    .command("read")
    .description("Mark items read (all unread when no option is given)")
    .option("--session <id>", "only items of this session")
    .option("--id <id...>", "only these item ids")
    .action(async (opts: { session?: string; id?: string[] }) => {
      try {
        const result = await request<{ changed: number }>(DAEMON_METHODS.MARK_INBOX_READ, {
          ids: opts.id,
          sessionId: opts.session,
        });
        console.log(`已标为已读 ${result.changed} 条`);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
}

const REASON_LABELS: Record<string, string> = {
  auth: "鉴权失败",
  quota: "额度不足",
  rate_limited: "限流",
  context_exceeded: "上下文超长",
  unsupported_input: "输入不支持",
  model_not_found: "模型不存在",
  invalid_request: "请求无效",
  upstream_unavailable: "服务不可用",
  network: "网络中断",
  timeout: "超时",
  empty_response: "空响应",
  unknown: "未知",
  unclassified: "未分类（旧记录）",
};

interface FailureStatsResult {
  runs: number;
  failures: Array<{ reason: string; count: number; lastMessage: string }>;
}

export function formatFailureStats(result: FailureStatsResult, days: number): string {
  const total = result.failures.reduce((n, f) => n + f.count, 0);
  const lines = [`近 ${days} 天：完成运行 ${result.runs} 次，失败事件 ${total} 次`];
  for (const f of result.failures) {
    lines.push(`  ${REASON_LABELS[f.reason] ?? f.reason}  ×${f.count}  最近：${f.lastMessage.split("\n")[0].slice(0, 120)}`);
  }
  return lines.join("\n");
}

export function registerStatsCommands(program: Command): void {
  const stats = program.command("stats").description("Run statistics");
  stats
    .command("capture <sessionId>")
    .description("Save the session's latest failed turn as a regression case in .forge/eval/regressions.json")
    .action(async (sessionId: string) => {
      try {
        const result = await request<{ path: string; added: boolean; task: { name: string } }>(
          DAEMON_METHODS.CAPTURE_REGRESSION,
          { sessionId },
        );
        console.log(result.added ? `已保存回归用例 ${result.task.name} → ${result.path}` : `用例已存在：${result.task.name}`);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
  stats
    .command("failures")
    .description("Failures by classified reason")
    .option("--days <n>", "window in days (max 90)", "7")
    .action(async (opts: { days: string }) => {
      try {
        const days = Math.min(Math.max(Number(opts.days) || 7, 1), 90);
        const result = await request<FailureStatsResult>(DAEMON_METHODS.FAILURE_STATS, { days });
        console.log(formatFailureStats(result, days));
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
}
