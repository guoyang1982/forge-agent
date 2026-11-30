import { randomUUID } from "node:crypto";
import type { Database } from "@forge/store";
import type { InboxItem, InboxItemKind, ListInboxResult } from "@forge/protocol";

interface InboxRow {
  id: string;
  session_id: string;
  kind: string;
  title: string;
  detail: string | null;
  count: number;
  created_at: string;
  updated_at: string;
  read_at: string | null;
}

const MAX_TITLE = 200;
const MAX_DETAIL = 1_000;

function toItem(row: InboxRow): InboxItem {
  return {
    id: row.id,
    sessionId: row.session_id,
    kind: row.kind as InboxItemKind,
    title: row.title,
    ...(row.detail ? { detail: row.detail } : {}),
    count: row.count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.read_at ? { readAt: row.read_at } : {}),
  };
}

/**
 * Things that need the user, not a full activity log. Repeated events of the
 * same kind on the same session fold into one unread row with a count.
 */
export class InboxStore {
  constructor(
    private readonly db: Database,
    private readonly now: () => Date = () => new Date(),
  ) {}

  record(input: { sessionId: string; kind: InboxItemKind; title: string; detail?: string }): InboxItem {
    const at = this.now().toISOString();
    const title = input.title.slice(0, MAX_TITLE);
    const detail = input.detail ? input.detail.slice(0, MAX_DETAIL) : null;
    const record = this.db.transaction(() => {
      const existing = this.db
        .prepare(
          `SELECT * FROM inbox_items WHERE session_id = ? AND kind = ? AND read_at IS NULL LIMIT 1`,
        )
        .get(input.sessionId, input.kind) as InboxRow | undefined;
      if (existing) {
        this.db
          .prepare(
            `UPDATE inbox_items SET count = count + 1, title = ?, detail = ?, updated_at = ? WHERE id = ?`,
          )
          .run(title, detail, at, existing.id);
        return existing.id;
      }
      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO inbox_items (id, session_id, kind, title, detail, count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(id, input.sessionId, input.kind, title, detail, at, at);
      return id;
    });
    const id = record();
    return toItem(this.db.prepare(`SELECT * FROM inbox_items WHERE id = ?`).get(id) as InboxRow);
  }

  list(opts: { unreadOnly?: boolean; limit?: number } = {}): ListInboxResult {
    const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50), 1), 200);
    const rows = this.db
      .prepare(
        `SELECT * FROM inbox_items ${opts.unreadOnly ? "WHERE read_at IS NULL" : ""}
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(limit) as InboxRow[];
    const { c } = this.db
      .prepare(`SELECT COUNT(*) AS c FROM inbox_items WHERE read_at IS NULL`)
      .get() as { c: number };
    return { items: rows.map(toItem), unread: c };
  }

  /** Mark rows read by id, by session, or all when neither is given. Returns rows changed. */
  markRead(opts: { ids?: string[]; sessionId?: string } = {}): number {
    const at = this.now().toISOString();
    if (opts.ids) {
      const stmt = this.db.prepare(`UPDATE inbox_items SET read_at = ? WHERE id = ? AND read_at IS NULL`);
      return this.db.transaction(() =>
        opts.ids!.reduce((n, id) => n + stmt.run(at, id).changes, 0),
      )();
    }
    if (opts.sessionId) {
      return this.db
        .prepare(`UPDATE inbox_items SET read_at = ? WHERE session_id = ? AND read_at IS NULL`)
        .run(at, opts.sessionId).changes;
    }
    return this.db.prepare(`UPDATE inbox_items SET read_at = ? WHERE read_at IS NULL`).run(at).changes;
  }
}
