import { createHash } from "node:crypto";
import { CommentService, LifecycleError, type StepOutput } from "@forge/company-domain";
import type { NoteReceipt } from "@forge/protocol";
import {
  TOUTIAO_BROWSER_ACCOUNT, XIAOHONGSHU_BROWSER_ACCOUNT, BROWSER_NO_SUBMIT, BROWSER_NO_RECEIPT, TOUTIAO_NO_RECEIPT,
  type PublishRequest, type PublishResult,
} from "@forge/connectors";
import type { ForgeDaemonContext } from "./context.js";

const channels = [XIAOHONGSHU_BROWSER_ACCOUNT, TOUTIAO_BROWSER_ACCOUNT];
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Both browser adapters report this exact error before filling or submitting the post.
const EXPIRED_LOGIN = "创作者登录已失效";
const LEGACY_NO_RECEIPT = "正文已经写进编辑框，发布没有离开这一页，笔记还停在草稿里。";
const LEGACY_SUBMITTED = "笔记已经发布，但页面上没有笔记链接。";
type Submission = {
  id: string;
  status: "submitted" | NoteReceipt["status"];
  submittedAt: string;
  canSync: boolean;
  url?: string;
};

/** Only the reviewed post goes to the adapter, never the report or model-supplied tool arguments. */
export function parsePublishDraft(markdown: string, task: string) {
  const targets = channels.filter((channel) => markdown.includes(channel.accountId));
  if (targets.length !== 1) return null;
  const [channel] = targets;
  const xhs = channel === XIAOHONGSHU_BROWSER_ACCOUNT;
  if (!(xhs ? /小红书|xiaohongshu/i : /头条|toutiao/i).test(task)) return null;
  const blocks = [...markdown.matchAll(/^```json[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gim)];
  if (blocks.length !== 1) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(blocks[0][1]);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const keys = Object.keys(data).sort().join(",");
  if (xhs ? keys !== "note" : keys !== "body,title" && keys !== "content,title") return null;
  const text = xhs ? data.note : data.body ?? data.content;
  if (typeof text !== "string" || !text.trim()) return null;
  const title = typeof data.title === "string" ? data.title.trim() : "";
  if (!xhs && ([...title].length < 2 || [...title].length > 30)) return null;
  // Older reports contain both a human-readable copy and a JSON block.
  // The renderer can split "##" into two "#" lines. Hashtags are not headings.
  const visible = markdown.split(/^#{1,6}[ \t]+待审正文[ \t]*\r?$/m);
  if (visible.length > 2) return null;
  if (visible.length === 2) {
    const copy = visible[1].split(/^#{1,6}(?:[ \t]|$)|^```/m)[0].trim();
    if (copy.replace(/\r\n/g, "\n") !== text.trim().replace(/\r\n/g, "\n")) return null;
  }
  return {
    connectorId: channel.connectorId, accountId: channel.accountId,
    platform: channel.connectorName, title, text,
  };
}

export function publishReview(context: ForgeDaemonContext, output: StepOutput, task: string) {
  const draft = parsePublishDraft(output.bodyMd, task);
  if (!draft) return null;
  const account = context.localPublish?.listAccounts().find((entry) =>
    entry.connectorId === draft.connectorId && entry.accountId === draft.accountId);
  const binding = account && context.store.db.prepare(
    "SELECT updated_at FROM core_connector_accounts WHERE connector_id = ? AND id = ?",
  ).get(draft.connectorId, draft.accountId) as { updated_at: string } | undefined;
  const attempt = publishAttempt(context, output.workItemId, draft);
  const submission = attempt.submission;
  if (submission && (!binding || output.updatedAt > submission.submittedAt)) submission.canSync = false;
  return {
    ...draft, version: output.version, accountName: account?.name, connected: Boolean(binding),
    verifyPreviousId: binding ? attempt.verifyPreviousId : undefined, submission,
    // A manual edit changes the body without incrementing the output version.
    fingerprint: digest([output.workItemId, output.stepSeq, output.id, output.bodyMd,
      output.createdBy, account?.name, binding?.updated_at]),
  };
}

type Review = NonNullable<ReturnType<typeof publishReview>>;
const publishing = new Set<string>();

function publishAttempt(context: ForgeDaemonContext, workItemId: string,
  review: NonNullable<ReturnType<typeof parsePublishDraft>>,
): { key: string; verifyPreviousId?: string; submission?: Submission } {
  const base = `company-${digest([workItemId, review.accountId, review.title, review.text])}`;
  // Keep the original history, including retries after a login refresh.
  const last = context.store.db.prepare(`
    SELECT a.id, a.idempotency_key, a.state, a.result_json, a.created_at, a.approval_id,
      a.subject_kind, a.subject_id, c.updated_at > a.updated_at AS reconnected
    FROM core_connector_actions a
    JOIN core_connector_accounts c ON c.id = a.connector_account_id AND c.connector_id = a.connector_id
    WHERE a.connector_account_id = ? AND a.connector_id = ? AND a.action = 'publish'
      AND (a.idempotency_key = ? OR a.idempotency_key GLOB ?)
    ORDER BY a.rowid DESC LIMIT 1
  `).get(review.accountId, review.connectorId, base, `${base}:*`) as {
    id: string; idempotency_key: string; state: string; result_json: string | null; reconnected: number;
    created_at: string; approval_id: string | null; subject_kind: string; subject_id: string;
  } | undefined;
  if (!last) return { key: base };
  if (last.result_json) {
    const result = JSON.parse(last.result_json);
    const xhs = review.connectorId === XIAOHONGSHU_BROWSER_ACCOUNT.connectorId;
    const legacy = xhs && last.state === "failed" && result?.error === LEGACY_SUBMITTED;
    const accepted = last.state === "succeeded" && result?.ok === true;
    const rejected = last.state === "failed" && result?.summary === "rejected";
    if (legacy || accepted || rejected) {
      const url = accepted && typeof result.url === "string" ? publicLink(result.url, xhs) : undefined;
      const subject = context.extensionTools?.publish?.subject;
      return { key: last.idempotency_key, submission: {
        id: last.id, submittedAt: last.created_at, url: url || undefined,
        status: rejected ? "rejected" : url || result?.summary === "published_verified" ? "published"
          : result?.summary === "reviewing" ? "reviewing" : "submitted",
        canSync: xhs && !last.reconnected && !!last.approval_id && last.subject_kind === "human"
          && subject?.kind === "human" && subject.id === last.subject_id,
      } };
    }
    if (last.state === "failed" && result?.ok === false && !result.externalId && !result.url) {
      if (last.reconnected && result.error === EXPIRED_LOGIN) return { key: `${base}:auth:${last.id}` };
      const key = `${base}:retry:${last.id}`;
      if (result.error === BROWSER_NO_SUBMIT) return { key };
      if (result.error === BROWSER_NO_RECEIPT
        || (review.connectorId === XIAOHONGSHU_BROWSER_ACCOUNT.connectorId && result.error === LEGACY_NO_RECEIPT)
        || (review.connectorId === TOUTIAO_BROWSER_ACCOUNT.connectorId && result.error === TOUTIAO_NO_RECEIPT)) {
        return { key, verifyPreviousId: last.id };
      }
    }
  }
  return { key: last.idempotency_key };
}

function receipt(result: PublishResult, review: Review): string | null {
  if (result.status !== "succeeded" || !result.url || result.connectorId !== review.connectorId
    || result.connectorAccountId !== review.accountId) return null;
  return publicLink(result.url, review.connectorId === XIAOHONGSHU_BROWSER_ACCOUNT.connectorId);
}

function publicLink(raw: string, xhs: boolean): string | null {
  try {
    const url = new URL(raw);
    // A creator-console success page is not a public note link.
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const valid = xhs
      ? (url.hostname === "www.xiaohongshu.com" && /^\/(?:explore|discovery\/item)\/[\w-]+\/?$/.test(url.pathname))
        || (url.hostname === "xhslink.com" && url.pathname !== "/")
      : url.hostname === "www.toutiao.com" && /^\/(?:item|article|group|i|a)\/\d+\/?$/.test(url.pathname);
    if (!valid) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Update only the approved action. No publish call is made during reconciliation. */
export async function syncNoteReceipt(
  context: ForgeDaemonContext, workItemId: string, employeeId: string, review: Review,
  stillCurrent: () => boolean, finish: () => Promise<void>,
) {
  const previous = review.submission;
  if (!previous?.canSync || previous.status === "rejected" || !context.localPublish?.lookupNote
    || publishing.has(review.accountId)) return;
  const match = previous.url ? { status: "published" as const, url: previous.url }
    : await context.localPublish.lookupNote({ title: review.text.trim().slice(0, 160), submittedAt: previous.submittedAt });
  if (!match || !stillCurrent() || publishing.has(review.accountId)) return;
  const url = match.status === "published" && match.url ? publicLink(match.url, true) : null;
  if (previous.status === "published" && match.status !== "published") return;
  if (previous.status === match.status && !url) return;
  const rejected = match.status === "rejected";
  const result = {
    ok: !rejected, summary: match.status === "published" ? "published_verified" : match.status,
    ...(url ? { url, externalId: url } : {}),
    ...(rejected ? { error: "小红书审核未通过" } : {}),
  };
  const changed = context.store.db.prepare(`UPDATE core_connector_actions
    SET state = ?, result_json = ?, updated_at = ?
    WHERE id = ? AND connector_account_id = ? AND connector_id = ? AND state IN ('failed','succeeded')`)
    .run(rejected ? "failed" : "succeeded", JSON.stringify(result), new Date().toISOString(),
      previous.id, review.accountId, review.connectorId);
  if (!changed.changes) return;
  const body = rejected ? "小红书审核未通过，请在笔记管理查看原因，修改后再提交。"
    : match.status === "reviewing" ? "小红书已收到投稿，正在审核。无需重复发布。"
    : url ? `小红书已审核通过，发布成功：${url}` : "小红书已审核通过，笔记已发布。正在同步公开链接，无需重复发布。";
  if (url) await finish();
  new CommentService(context.store.db, { now: () => new Date().toISOString() }).add({
    workItemId, authorKind: "employee", authorId: employeeId, body,
  });
}

/** The local owner approves a specific preview. Never infer consent from discussion history. */
export async function publishReviewedPost(
  context: ForgeDaemonContext,
  workItemId: string,
  employeeId: string,
  review: Review,
  finishIfCurrent: () => Promise<boolean>,
  verifiedUnpublishedId?: string,
) {
  const publish = context.extensionTools?.publish;
  if (!publish || publish.subject.kind !== "human") throw new LifecycleError("本机发布服务不可用");
  const attempt = publishAttempt(context, workItemId, review);
  if (attempt.submission) throw new LifecycleError(`该稿已提交${review.platform}，请勿重复发布`);
  if (attempt.verifyPreviousId !== verifiedUnpublishedId) {
    throw new LifecycleError(`请刷新待审稿，并在${review.platform}创作者后台核实上一次既未发布也不在审核中`);
  }
  const comments = new CommentService(context.store.db, { now: () => new Date().toISOString() });
  const request: PublishRequest = {
    connectorId: review.connectorId, connectorAccountId: review.accountId,
    payload: review.title ? { title: review.title, body: review.text } : { note: review.text },
    idempotencyKey: attempt.key,
  };
  if (publishing.has(review.accountId)) throw new LifecycleError("该账号正在发布，请等待回执");
  publishing.add(review.accountId);
  try {
    const comment = comments.add({
      workItemId, authorKind: "human", authorId: "ceo",
      body: `${verifiedUnpublishedId ? "已核实上次未发布且不在审核中，" : ""}确认发布第 ${review.version} 版到${review.platform}（${review.accountId}）`,
    });
    let result: PublishResult;
    try {
      result = await publish.service.publish(request, publish.subject);
    } catch {
      result = { status: "unknown", connectorId: review.connectorId, connectorAccountId: review.accountId };
    }
    const url = receipt(result, review);
    let passed = false;
    if (url) {
      // The post may have succeeded even if a concurrent edit prevents advancing.
      passed = await finishIfCurrent().catch(() => false);
    }
    const needsLogin = result.status === "needs_auth" || (result.status === "failed" && result.reason === EXPIRED_LOGIN);
    const submitted = result.status === "submitted" || (result.status === "succeeded" && !url);
    const reason = result.status === "require_approval" ? "连接器仍需审批"
      : result.status === "denied" ? "连接器拒绝了发布请求"
      : result.status === "succeeded" || result.status === "submitted" ? ""
      : result.reason?.slice(0, 300) || "未取得有效的发布链接";
    const message = url
      ? `${review.platform}发布成功：${url}${passed ? "" : "\n工作项未自动完成，请核对当前版本，不要重复发布。"}`
      : submitted
      ? `${review.platform}提交成功，等待平台审核。${review.platform === "小红书" ? "审核通过后自动同步链接。" : "请在作品管理查看进度。"}无需重复发布。`
      : needsLogin
      ? `${review.platform}登录已失效，本次未提交。请在「发布账号」重新登录并点「我已登录」，再回到原稿确认发布。`
      : `${review.platform}未确认发布成功：${reason}。已保留待审稿，请先到创作者后台核实，避免重复发布。`;
    const reply = comments.add({
      workItemId, authorKind: "employee", authorId: employeeId, kind: "reply",
      replyTo: comment.id, body: message,
    });
    return { comment, replies: [reply], passed, published: Boolean(url), submitted, url, message };
  } finally {
    publishing.delete(review.accountId);
  }
}
