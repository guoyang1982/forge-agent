/** Upper bounds so a misbehaving client cannot grow a run's prompt without limit. */
const MAX_STEER_MESSAGES = 8;
const MAX_STEER_CHARS = 8_000;

export type SteerResult =
  | { ok: true; accepted: true }
  | { ok: true; accepted: false; reason: "no_active_run" | "unsupported_runtime" | "too_many" | "empty" | "too_long" };

export class CancelService {
  private runs = new Map<string, AbortController>();
  /** Mid-run user messages, keyed by session; present only while a steerable run is open. */
  private steers = new Map<string, { abort: AbortController; queue: string[] }>();

  /** Register a run for one session; only replaces an existing run for the same sessionId. */
  registerRun(sessionId: string): AbortController {
    this.runs.get(sessionId)?.abort();
    const abort = new AbortController();
    this.runs.set(sessionId, abort);
    return abort;
  }

  clearRun(sessionId: string, abort: AbortController): void {
    if (this.runs.get(sessionId) === abort) {
      this.runs.delete(sessionId);
    }
  }

  cancel(sessionId?: string): { ok: true; canceled: boolean } {
    if (sessionId) {
      const abort = this.runs.get(sessionId);
      if (!abort) return { ok: true, canceled: false };
      abort.abort();
      return { ok: true, canceled: true };
    }
    const canceled = this.runs.size > 0;
    for (const abort of this.runs.values()) {
      abort.abort();
    }
    return { ok: true, canceled };
  }

  hasActiveRun(): boolean {
    return this.runs.size > 0;
  }

  hasActiveRunForSession(sessionId: string): boolean {
    return this.runs.has(sessionId);
  }

  activeSessionIds(): string[] {
    return [...this.runs.keys()];
  }

  /** Mark the session's current run as accepting mid-run messages (Forge runtime only). */
  openSteer(sessionId: string, abort: AbortController): void {
    this.steers.set(sessionId, { abort, queue: [] });
  }

  steer(sessionId: string, message: string): SteerResult {
    const text = message.trim();
    if (!text) return { ok: true, accepted: false, reason: "empty" };
    if (text.length > MAX_STEER_CHARS) return { ok: true, accepted: false, reason: "too_long" };
    const entry = this.steers.get(sessionId);
    if (!entry || this.runs.get(sessionId) !== entry.abort) {
      return {
        ok: true,
        accepted: false,
        reason: this.runs.has(sessionId) ? "unsupported_runtime" : "no_active_run",
      };
    }
    if (entry.queue.length >= MAX_STEER_MESSAGES) return { ok: true, accepted: false, reason: "too_many" };
    entry.queue.push(text);
    return { ok: true, accepted: true };
  }

  drainSteer(sessionId: string): string[] {
    const entry = this.steers.get(sessionId);
    if (!entry || !entry.queue.length) return [];
    const drained = entry.queue;
    entry.queue = [];
    return drained;
  }

  /** Stop accepting steers; returns messages that arrived after the run's last drain. */
  closeSteer(sessionId: string, abort: AbortController): string[] {
    const entry = this.steers.get(sessionId);
    if (!entry || entry.abort !== abort) return [];
    this.steers.delete(sessionId);
    return entry.queue;
  }
}
