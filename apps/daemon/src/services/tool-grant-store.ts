import { randomUUID } from "node:crypto";
import { listDaemonExtensionTools } from "@forge/daemon-extensions";

export interface ToolGrantRecord {
  grantId: string;
  token: string;
  allowedTools: string[];
  expiresAtMs: number;
  runId?: string;
  sessionId?: string;
}

const DEFAULT_EXPIRES_IN_MS = 3_600_000;

export class ToolGrantStore {
  private readonly byToken = new Map<string, ToolGrantRecord>();
  private readonly byId = new Map<string, ToolGrantRecord>();

  create(input: {
    allowedTools: string[];
    expiresInMs?: number;
    runId?: string;
    sessionId?: string;
    nowMs?: number;
  }): ToolGrantRecord {
    const nowMs = input.nowMs ?? Date.now();
    const expiresInMs = input.expiresInMs ?? DEFAULT_EXPIRES_IN_MS;
    const catalogNames = new Set(listDaemonExtensionTools().map((t) => t.name));
    const allowedTools = input.allowedTools.filter((name) => catalogNames.has(name));
    const record: ToolGrantRecord = {
      grantId: randomUUID(),
      token: randomUUID(),
      allowedTools,
      expiresAtMs: nowMs + expiresInMs,
      ...(input.runId !== undefined ? { runId: input.runId } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
    };
    this.byToken.set(record.token, record);
    this.byId.set(record.grantId, record);
    return record;
  }

  getByToken(token: string, nowMs = Date.now()): ToolGrantRecord | null {
    const grant = this.byToken.get(token);
    if (!grant || grant.expiresAtMs <= nowMs) return null;
    return grant;
  }

  revoke(opts: { grantId?: string; token?: string }): boolean {
    const grant =
      (opts.token !== undefined ? this.byToken.get(opts.token) : undefined) ??
      (opts.grantId !== undefined ? this.byId.get(opts.grantId) : undefined);
    if (!grant) return false;
    this.byToken.delete(grant.token);
    this.byId.delete(grant.grantId);
    return true;
  }
}