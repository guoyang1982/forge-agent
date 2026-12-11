import type Database from "better-sqlite3";
import type { Clock } from "./clock.js";
import { newCompanyId } from "./ids.js";

export type WorkCommentKind = "comment" | "note" | "reply";

export type WorkComment = {
  id: string;
  workItemId: string;
  authorKind: "human" | "employee";
  authorId: string;
  kind: WorkCommentKind;
  body: string;
  /** Employees named with @, resolved by display name. */
  mentions: string[];
  replyTo: string | null;
  createdAt: string;
};

const MAX_BODY = 8_000;
const MAX_MENTIONS = 3;
const NOTE_PREFIX = /^\/note\b\s*/;

type Row = {
  id: string;
  workItemId: string;
  authorKind: "human" | "employee";
  authorId: string;
  kind: WorkCommentKind;
  body: string;
  mentionsJson: string;
  replyTo: string | null;
  createdAt: string;
};

function toComment(row: Row): WorkComment {
  return {
    id: row.id,
    workItemId: row.workItemId,
    authorKind: row.authorKind,
    authorId: row.authorId,
    kind: row.kind,
    body: row.body,
    mentions: JSON.parse(row.mentionsJson) as string[],
    replyTo: row.replyTo,
    createdAt: row.createdAt,
  };
}

/**
 * Discussion on a work item. `@名字` names an active employee and asks them to
 * answer; a body starting with `/note` is stored without notifying anyone.
 */
export class CommentService {
  constructor(
    private readonly db: Database.Database,
    private readonly clock: Clock,
  ) {}

  list(workItemId: string, limit = 200): WorkComment[] {
    // Keep the newest slice. Oldest-first LIMIT hid fresh replies once a
    // thread passed 200 comments, so the desk kept showing「正在回答」.
    const rows = this.db
      .prepare(
        `SELECT id, work_item_id AS workItemId, author_kind AS authorKind, author_id AS authorId,
                kind, body, mentions_json AS mentionsJson, reply_to AS replyTo, created_at AS createdAt
         FROM company_work_comments WHERE work_item_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(workItemId, limit) as Row[];
    return rows.reverse().map(toComment);
  }

  add(input: {
    workItemId: string;
    authorKind: "human" | "employee";
    authorId: string;
    body: string;
    replyTo?: string;
    kind?: "reply";
  }): WorkComment {
    const item = this.db
      .prepare(`SELECT company_id AS companyId FROM company_work_items WHERE id = ?`)
      .get(input.workItemId) as { companyId: string } | undefined;
    if (!item) throw new Error("work item not found");
    const isNote = NOTE_PREFIX.test(input.body);
    const body = (isNote ? input.body.replace(NOTE_PREFIX, "") : input.body).trim();
    if (!body) throw new Error("comment body is empty");
    if (body.length > MAX_BODY) throw new Error(`comment exceeds ${MAX_BODY} characters`);
    const kind: WorkCommentKind = input.kind ?? (isNote ? "note" : "comment");
    const mentions = kind === "comment" ? this.resolveMentions(item.companyId, body) : [];
    const id = newCompanyId("comment");
    const createdAt = this.clock.now();
    this.db
      .prepare(
        `INSERT INTO company_work_comments
          (id, company_id, work_item_id, author_kind, author_id, kind, body, mentions_json, reply_to, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        item.companyId,
        input.workItemId,
        input.authorKind,
        input.authorId,
        kind,
        body,
        JSON.stringify(mentions),
        input.replyTo ?? null,
        createdAt,
      );
    // Return the inserted row directly — do not re-list with LIMIT, or a busy
    // thread (>200 comments) loses the newest row and callers crash on `.mentions`.
    return {
      id,
      workItemId: input.workItemId,
      authorKind: input.authorKind,
      authorId: input.authorId,
      kind,
      body,
      mentions,
      replyTo: input.replyTo ?? null,
      createdAt,
    };
  }

  /** Longest display names first, so "@苏衡衡" does not match "苏衡". Self-mentions are kept; callers decide. */
  private resolveMentions(companyId: string, body: string): string[] {
    const employees = this.db
      .prepare(
        `SELECT e.id, e.display_name AS name FROM company_employees e
         JOIN company_employments m ON m.employee_id = e.id AND m.company_id = e.company_id
         WHERE e.company_id = ? AND m.status = 'active'`,
      )
      .all(companyId) as Array<{ id: string; name: string }>;
    const sorted = [...employees].sort((a, b) => b.name.length - a.name.length);
    const found: string[] = [];
    let rest = body;
    for (const employee of sorted) {
      const token = `@${employee.name}`;
      if (rest.includes(token)) {
        found.push(employee.id);
        rest = rest.split(token).join(" ");
      }
      if (found.length >= MAX_MENTIONS) break;
    }
    return found;
  }
}
