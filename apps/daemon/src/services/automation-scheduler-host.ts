import type { AutomationRecord, AutomationRunRecord, AutomationRunTrigger } from "@forge/protocol";
import {
  AutomationScheduler,
  TriggerScheduleClaimStore,
  processScheduledAutomationCatchUp,
  type AutomationStore,
  type ScheduledRunClaimStore,
} from "@forge/automation";
import type { Database } from "@forge/store";
import { TriggerStore } from "@forge/workflows";

/** Company loops only set durableRunId; durable automations set both ids. */
function scheduledAutomationSucceeded(result: AutomationRunRecord): boolean {
  return result.status === "success" || Boolean(result.workflowInstanceId && result.durableRunId);
}

export class AutomationSchedulerHost {
  private readonly scheduler: AutomationScheduler;
  private readonly claimStore: ScheduledRunClaimStore;

  constructor(
    private readonly deps: {
      store: AutomationStore;
      db: Database;
      executeAutomation: (
        id: string,
        trigger: AutomationRunTrigger,
        opts?: { occurrenceRef?: string },
      ) => Promise<AutomationRunRecord>;
      claimStore?: ScheduledRunClaimStore;
      /**
       * Return a delay in ms to postpone this occurrence instead of firing it now.
       * Starting a run on a session aborts the run already active there.
       */
      deferMs?: (automation: AutomationRecord) => number | null;
    },
  ) {
    this.claimStore =
      deps.claimStore ?? new TriggerScheduleClaimStore(new TriggerStore(deps.db));
    this.scheduler = new AutomationScheduler({
      listJobs: async () =>
        this.deps.store.listEnabledScheduled().map((a) => ({
          id: a.id,
          nextRunAt: a.nextRunAt,
        })),
      onFire: async (id) => {
        await this.executeScheduled(id);
      },
    });
  }

  async start(): Promise<void> {
    await processScheduledAutomationCatchUp(
      this.deps.store.listEnabledScheduled(),
      this.claimStore,
      async (id, occurrenceAt) => {
        const result = await this.deps.executeAutomation(id, "schedule", {
          occurrenceRef: occurrenceAt,
        });
        return scheduledAutomationSucceeded(result);
      },
    );
    await this.scheduler.reload();
  }

  async reschedule(id: string): Promise<void> {
    await this.scheduler.reschedule(id);
  }

  stop(): void {
    this.scheduler.stop();
  }

  private async executeScheduled(id: string): Promise<void> {
    const auto = this.deps.store.get(id);
    if (!auto?.nextRunAt) {
      return;
    }
    const defer = this.deps.deferMs?.(auto);
    if (defer && defer > 0) {
      this.deps.store.setNextRunAt(id, new Date(Date.now() + defer).toISOString());
      await this.scheduler.reschedule(id);
      return;
    }
    if (!this.claimStore.tryClaim(id, auto.nextRunAt)) {
      return;
    }
    const result = await this.deps.executeAutomation(id, "schedule", {
      occurrenceRef: auto.nextRunAt,
    });
    if (scheduledAutomationSucceeded(result)) {
      this.claimStore.complete(id, auto.nextRunAt);
    } else {
      this.claimStore.abandon(id, auto.nextRunAt);
    }
  }
}
