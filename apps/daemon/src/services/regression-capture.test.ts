import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ForgeStore } from "@forge/store";
import { SessionStore } from "@forge/session";
import { captureSessionRegression, REGRESSIONS_RELATIVE_PATH } from "./regression-capture.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "..", "migrations");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "forge-regression-"));
  roots.push(root);
  const store = ForgeStore.open({ dbPath: join(root, "data.db"), migrationsDir, owner: "test" });
  const sessions = new SessionStore(store.db);
  const cwd = join(root, "project");
  const sessionId = sessions.createSession(cwd);
  return { sessions, cwd, sessionId };
}

describe("captureSessionRegression", () => {
  it("writes the failed turn's redacted prompt once into the project", () => {
    const { sessions, cwd, sessionId } = setup();
    sessions.appendMessage(sessionId, { role: "user", content: "第一轮" });
    sessions.appendEvent(sessionId, 0, { type: "done", sessionId, finalText: "ok" } as never);
    sessions.appendMessage(sessionId, { role: "user", content: "用 sk-abcdefghijklmnopqrstu 调接口" });
    sessions.appendEvent(sessionId, 1, { type: "error", message: "上下文超出", reason: "context_exceeded" });

    const first = captureSessionRegression(sessions, sessionId);
    expect(first.added).toBe(true);
    expect(first.path).toBe(join(cwd, REGRESSIONS_RELATIVE_PATH));
    const saved = JSON.parse(readFileSync(first.path, "utf8"));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ prompt: "用 [REDACTED] 调接口", expectNoFailure: "context_exceeded" });
    expect(captureSessionRegression(sessions, sessionId).added).toBe(false);
  });

  it("refuses sessions without a failure", () => {
    const { sessions, cwd, sessionId } = setup();
    sessions.appendMessage(sessionId, { role: "user", content: "x" });
    expect(() => captureSessionRegression(sessions, sessionId)).toThrow("no failed run");
    expect(existsSync(join(cwd, REGRESSIONS_RELATIVE_PATH))).toBe(false);
  });
});
