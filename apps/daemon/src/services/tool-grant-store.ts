import { randomUUID } from "node:crypto";
import { listDaemonExtensionTools } from "@forge/daemon-extensions";

export interface ToolGrantRecord {
  grantId: string;
  token: string;
  allowedTools: string[];
  expiresAtMs: number;
  runId?: string;
  sessionId?: string;
  /** Trusted workspace cwd for this grant (e.g. media_generate output root). */
  cwd?: string;
}

const DEFAULT_EXPIRES_IN_MS = 3_600_000;
export const MAX_TOOL_GRANT_EXPIRES_IN_MS = 86_400_000;

export class ToolGrantValidationError extends Error {
  constructor(
    message: string,
    readonly detailsRef: string,
  ) {
    super(message);
    this.name = "ToolGrantValidationError";
  }
}

export class ToolGrantStore {
  private readonly byToken = new Map<string, ToolGrantRecord>();
  private readonly byId = new Map<string, ToolGrantRecord>();

  create(input: {
    allowedTools: unknown;
    expiresInMs?: unknown;
    runId?: string;
    sessionId?: string;
    cwd?: string;
    nowMs?: number;
  }): ToolGrantRecord {
    const nowMs = input.nowMs ?? Date.now();
    this.pruneExpired(nowMs);

    if (
      !Array.isArray(input.allowedTools) ||
      !input.allowedTools.every((item) => typeof item === "string")
    ) {
      throw new ToolGrantValidationError(
        "allowedTools must be a string array",
        "invalid_allowed_tools",
      );
    }

    let expiresInMs = DEFAULT_EXPIRES_IN_MS;
    if (input.expiresInMs !== undefined) {
      if (
        typeof input.expiresInMs !== "number" ||
        !Number.isFinite(input.expiresInMs) ||
        input.expiresInMs <= 0 ||
        input.expiresInMs > MAX_TOOL_GRANT_EXPIRES_IN_MS
      ) {
        throw new ToolGrantValidationError(
          `expiresInMs must be a finite number with 0 < expiresInMs <= ${MAX_TOOL_GRANT_EXPIRES_IN_MS}`,
          "invalid_expires_in_ms",
        );
      }
      expiresInMs = input.expiresInMs;
    }

    const catalogNames = new Set(listDaemonExtensionTools().map((t) => t.name));
    const allowedTools = input.allowedTools.filter((name) => catalogNames.has(name));
    const cwd = typeof input.cwd === "string" ? input.cwd.trim() : "";
    const record: ToolGrantRecord = {
      grantId: randomUUID(),
      token: randomUUID(),
      allowedTools,
      expiresAtMs: nowMs + expiresInMs,
      ...(input.runId !== undefined ? { runId: input.runId } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
      ...(cwd ? { cwd } : {}),
    };
    this.byToken.set(record.token, record);
    this.byId.set(record.grantId, record);
    return record;
  }

  getByToken(token: string, nowMs = Date.now()): ToolGrantRecord | null {
    this.pruneExpired(nowMs);
    const grant = this.byToken.get(token);
    if (!grant || grant.expiresAtMs <= nowMs) {
      if (grant && grant.expiresAtMs <= nowMs) {
        this.byToken.delete(grant.token);
        this.byId.delete(grant.grantId);
      }
      return null;
    }
    return grant;
  }

  /** @internal Exposed for tests. */
  size(): number {
    return this.byToken.size;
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

  private pruneExpired(nowMs: number): void {
    for (const grant of this.byToken.values()) {
      if (grant.expiresAtMs <= nowMs) {
        this.byToken.delete(grant.token);
        this.byId.delete(grant.grantId);
      }
    }
  }
}