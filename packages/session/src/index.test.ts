import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { ForgeStore } from "@forge/store";
import { SessionStore } from "./index.js";

function openMigratedSessionStore(
  dbPath: string,
  migrationsDir: string,
): SessionStore {
  const owner = ForgeStore.open({ dbPath, migrationsDir, owner: "test" });
  return new SessionStore(owner.db);
}

describe("SessionStore", () => {
  it("counts failures by classified reason within the window", () => {
    const root = mkdtempSync(join(tmpdir(), "forge-session-stats-"));
    const store = openMigratedSessionStore(join(root, "data.db"), join(process.cwd(), "../../migrations"));
    const id = store.createSession("/tmp/work");
    const now = Date.now();
    store.appendEvent(id, 0, { type: "done", sessionId: id, finalText: "" } as never, now);
    store.appendEvent(id, 0, { type: "done", sessionId: id, finalText: "" } as never, now);
    store.appendEvent(id, 0, { type: "error", message: "429", reason: "rate_limited" }, now);
    store.appendEvent(id, 0, { type: "error", message: "429 again", reason: "rate_limited" }, now + 1);
    store.appendEvent(id, 0, { type: "error", message: "old style" }, now);
    store.appendEvent(id, 0, { type: "error", message: "too old", reason: "auth" }, now - 10 * 86_400_000);

    const stats = store.failureStats(now - 86_400_000);
    expect(stats.runs).toBe(2);
    expect(stats.failures).toEqual([
      expect.objectContaining({ reason: "rate_limited", count: 2, lastMessage: "429 again" }),
      expect.objectContaining({ reason: "unclassified", count: 1 }),
    ]);
    store.close();
  });

  it("uses the supplied database without applying migrations", () => {
    const db = new Database(":memory:");
    db.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
    `);

    const store = new SessionStore(db);
    const id = store.createSession("/tmp/work");
    expect(store.getSessionCwd(id)).toBe("/tmp/work");
    expect(
      db.prepare(
        "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
      ).get(),
    ).toEqual({ count: 0 });
    store.close();
  });

  it("lists sessions with message counts and compacts history", () => {
    const root = mkdtempSync(join(tmpdir(), "forge-session-"));
    const migrations = join(root, "migrations");
    mkdirSync(migrations, { recursive: true });
    writeFileSync(
      join(migrations, "001_init.sql"),
      `CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE workspace_checkpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, sha TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE session_dispatch_plans (session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (session_id, turn_index));
CREATE TABLE session_events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER, event_type TEXT NOT NULL, item_id TEXT, payload TEXT NOT NULL, emitted_at_ms INTEGER NOT NULL);`,
    );
    const store = openMigratedSessionStore(join(root, "data.db"), migrations);
    const id = store.createSession("/tmp/project");

    for (let i = 0; i < 5; i++) {
      store.appendMessage(id, { role: "user", content: `message ${i}` });
    }

    const sessions = store.listSessions();
    expect(sessions[0].id).toBe(id);
    expect(sessions[0].messageCount).toBe(5);
    expect(sessions[0].lastPreview).toBe("message 0");

    const compacted = store.compactSession(id, 2);
    expect(compacted.summarizedMessages).toBe(3);
    expect(compacted.keptMessages).toBe(2);
    expect(store.loadMessages(id, 10)).toHaveLength(3);

    store.close();
  });
});

describe("workspace checkpoints persistence", () => {
  function newStore() {
    const root = mkdtempSync(join(tmpdir(), "forge-checkpointdb-"));
    const migrations = join(root, "migrations");
    mkdirSync(migrations, { recursive: true });
    writeFileSync(
      join(migrations, "001_init.sql"),
      `CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE workspace_checkpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, sha TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE session_dispatch_plans (session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (session_id, turn_index));
CREATE TABLE session_events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER, event_type TEXT NOT NULL, item_id TEXT, payload TEXT NOT NULL, emitted_at_ms INTEGER NOT NULL);`,
    );
    return openMigratedSessionStore(join(root, "data.db"), migrations);
  }

  it("anchors checkpoints to the upcoming user turn", () => {
    const store = newStore();
    const id = store.createSession("/tmp/p");

    // Turn 0: snapshot recorded BEFORE the user message is appended.
    store.recordCheckpoint(id, "a".repeat(40));
    store.appendMessage(id, { role: "user", content: "first" });
    store.appendMessage(id, { role: "assistant", content: "ok" });
    // Turn 1
    store.recordCheckpoint(id, "b".repeat(40));
    store.appendMessage(id, { role: "user", content: "second" });

    expect(store.listCheckpoints(id)).toEqual([
      { turnIndex: 0, sha: "a".repeat(40) },
      { turnIndex: 1, sha: "b".repeat(40) },
    ]);
  });

  it("truncates the conversation at a turn and drops later checkpoints", () => {
    const store = newStore();
    const id = store.createSession("/tmp/p");
    // turn 0
    store.recordCheckpoint(id, "a".repeat(40));
    store.appendMessage(id, { role: "user", content: "u0" });
    store.appendMessage(id, { role: "assistant", content: "a0" });
    // turn 1
    store.recordCheckpoint(id, "b".repeat(40));
    store.appendMessage(id, { role: "user", content: "u1" });
    store.appendMessage(id, { role: "assistant", content: "a1" });
    // turn 2
    store.recordCheckpoint(id, "c".repeat(40));
    store.appendMessage(id, { role: "user", content: "u2" });

    const { removed } = store.truncateAfterTurn(id, 1);
    expect(removed).toBe(3); // u1, a1, u2
    const left = store.loadMessages(id, 100).map((m) => m.content);
    expect(left).toEqual(["u0", "a0"]);
    // Checkpoints at/after turn 1 are gone; turn 0 survives.
    expect(store.listCheckpoints(id)).toEqual([{ turnIndex: 0, sha: "a".repeat(40) }]);
  });

  it("drops checkpoints when history is compacted (ordinals shift)", () => {
    const store = newStore();
    const id = store.createSession("/tmp/p");
    for (let i = 0; i < 6; i++) {
      store.recordCheckpoint(id, String(i).repeat(40).slice(0, 40));
      store.appendMessage(id, { role: "user", content: `m${i}` });
    }
    store.compactSession(id, 2);
    expect(store.listCheckpoints(id)).toEqual([]);
  });
});

describe("session dispatch plans persistence", () => {
  function newStore() {
    const root = mkdtempSync(join(tmpdir(), "forge-dispatchdb-"));
    const migrations = join(root, "migrations");
    mkdirSync(migrations, { recursive: true });
    writeFileSync(
      join(migrations, "001_init.sql"),
      `CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);`,
    );
    writeFileSync(
      join(migrations, "006_session_dispatch_plans.sql"),
      `CREATE TABLE IF NOT EXISTS session_dispatch_plans (
  session_id TEXT NOT NULL,
  turn_index INTEGER NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, turn_index)
);`,
    );
    writeFileSync(
      join(migrations, "007_session_events.sql"),
      `CREATE TABLE session_events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER, event_type TEXT NOT NULL, item_id TEXT, payload TEXT NOT NULL, emitted_at_ms INTEGER NOT NULL);`,
    );
    return openMigratedSessionStore(join(root, "data.db"), migrations);
  }

  it("upserts and lists dispatch plans by turn index", () => {
    const store = newStore();
    const id = store.createSession("/tmp/p");
    store.appendMessage(id, { role: "user", content: "@a @b build" });
    const payload = {
      intent: "并行派活",
      source: "model" as const,
      runKind: "talent_dispatch" as const,
      waves: [
        {
          index: 0,
          steps: [
            {
              id: "talent-1",
              kind: "talent_background" as const,
              mention: "a",
              task: "design",
              status: "done" as const,
            },
          ],
        },
      ],
    };
    store.upsertDispatchPlan(id, 0, payload);
    store.upsertDispatchPlan(id, 0, {
      ...payload,
      waves: [
        {
          index: 0,
          steps: [{ ...payload.waves[0]!.steps[0]!, status: "done" }],
        },
      ],
    });
    expect(store.listDispatchPlans(id)).toHaveLength(1);
    expect(store.listDispatchPlans(id)[0]?.turnIndex).toBe(0);
    expect(store.listDispatchPlans(id)[0]?.intent).toBe("并行派活");
  });

  it("persists session events in sequence and truncates later turns", () => {
    const root = mkdtempSync(join(tmpdir(), "forge-eventdb-"));
    const migrations = join(root, "migrations");
    mkdirSync(migrations, { recursive: true });
    writeFileSync(
      join(migrations, "001_init.sql"),
      `CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE workspace_checkpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, sha TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE session_dispatch_plans (session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (session_id, turn_index));
CREATE TABLE session_events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER, event_type TEXT NOT NULL, item_id TEXT, payload TEXT NOT NULL, emitted_at_ms INTEGER NOT NULL);`,
    );
    const store = openMigratedSessionStore(join(root, "data.db"), migrations);
    const id = store.createSession("/tmp/p");
    store.appendMessage(id, { role: "user", content: "u0" });
    store.appendEvent(id, 0, { type: "status", phase: "model", message: "first" }, 10);
    store.appendMessage(id, { role: "user", content: "u1" });
    store.appendEvent(id, 1, { type: "status", phase: "model", message: "second" }, 20);
    expect(store.listEvents(id).map((row) => row.emittedAtMs)).toEqual([10, 20]);
    expect(store.listRecentEvents(id, 1).map((row) => row.emittedAtMs)).toEqual([20]);
    expect(store.listEventsBefore(id, 2, 10).map((row) => row.emittedAtMs)).toEqual([10]);
    expect(store.hasEventsBefore(id, 2)).toBe(true);
    expect(store.hasEventsBefore(id, 1)).toBe(false);
    store.truncateAfterTurn(id, 1);
    expect(store.listEvents(id)).toHaveLength(1);
  });

  it("lists events from the latest session_start forward for desktop restore", () => {
    const root = mkdtempSync(join(tmpdir(), "forge-evstart-"));
    const migrations = join(root, "migrations");
    mkdirSync(migrations, { recursive: true });
    writeFileSync(
      join(migrations, "001_init.sql"),
      `CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE workspace_checkpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, sha TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE session_dispatch_plans (session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (session_id, turn_index));
CREATE TABLE session_events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER, event_type TEXT NOT NULL, item_id TEXT, payload TEXT NOT NULL, emitted_at_ms INTEGER NOT NULL);`,
    );
    const store = openMigratedSessionStore(join(root, "data.db"), migrations);
    const id = store.createSession("/tmp/p");
    store.appendEvent(id, 0, { type: "session_start", sessionId: id, preview: "old" }, 1);
    store.appendEvent(id, 0, { type: "status", phase: "model", message: "old-work" }, 2);
    store.appendEvent(id, 1, { type: "session_start", sessionId: id, preview: "team" }, 10);
    store.appendEvent(id, 1, { type: "subagent_start", talent: { mention: "nina" } }, 11);
    for (let i = 0; i < 5; i += 1) {
      store.appendEvent(id, 1, { type: "thinking_delta", delta: "x" }, 12 + i);
    }
    store.appendEvent(id, 1, { type: "subagent_end", talent: { mention: "nina" } }, 20);
    store.appendEvent(id, 1, { type: "subagent_start", talent: { mention: "chengyan" } }, 21);

    // Recent-tail of 3 would drop Nina's start and only see the end — wrong for restore.
    const tail = store.listRecentEvents(id, 3);
    expect(tail.some((row) => row.event?.type === "session_start")).toBe(false);

    const fromStart = store.listEventsFromLatestSessionStart(id, 100);
    expect(fromStart[0]?.event?.type).toBe("session_start");
    expect(fromStart[0]?.emittedAtMs).toBe(10);
    expect(fromStart.some((row) => row.event?.type === "subagent_start" && row.event?.talent?.mention === "nina")).toBe(true);
    expect(fromStart.some((row) => row.event?.type === "subagent_start" && row.event?.talent?.mention === "chengyan")).toBe(true);
    expect(store.hasEventsAfter(id, fromStart[fromStart.length - 1].sequence)).toBe(false);

    const coalesced = SessionStore.coalesceEventsForRestore(fromStart);
    expect(coalesced.filter((row) => row.event?.type === "thinking_delta")).toHaveLength(1);
    expect(
      coalesced.find((row) => row.event?.type === "thinking_delta")?.event,
    ).toMatchObject({ delta: "xxxxx" });
  });

  it("pages message rows by id for mobile history windows", () => {
    const root = mkdtempSync(join(tmpdir(), "forge-msgpage-"));
    const migrations = join(root, "migrations");
    mkdirSync(migrations, { recursive: true });
    writeFileSync(
      join(migrations, "001_init.sql"),
      `CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE workspace_checkpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, sha TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE session_dispatch_plans (session_id TEXT NOT NULL, turn_index INTEGER NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (session_id, turn_index));
CREATE TABLE session_events (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, turn_index INTEGER, event_type TEXT NOT NULL, item_id TEXT, payload TEXT NOT NULL, emitted_at_ms INTEGER NOT NULL);`,
    );
    const store = openMigratedSessionStore(join(root, "data.db"), migrations);
    const id = store.createSession("/tmp/p");
    store.appendMessage(id, { role: "user", content: "a" });
    store.appendMessage(id, { role: "assistant", content: "b" });
    store.appendMessage(id, { role: "user", content: "c" });
    const recent = store.loadRecentMessageRows(id, 2);
    expect(recent.map((row) => row.message.content)).toEqual(["b", "c"]);
    const older = store.loadMessageRowsBefore(id, recent[0]!.id, 10);
    expect(older).toHaveLength(1);
    expect(older[0]?.message.content).toBe("a");
    expect(store.hasMessagesBefore(id, recent[0]!.id)).toBe(true);
    expect(store.hasMessagesBefore(id, older[0]!.id)).toBe(false);
  });
});
