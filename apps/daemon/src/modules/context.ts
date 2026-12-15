import type { AgentProfileStore } from "@forge/agent-profile";
import type { AutomationStore } from "@forge/automation";
import type { ChannelStore } from "@forge/channel";
import type {
  CompanyService,
  OrganizationService,
  WorkGates,
  WorkService,
} from "@forge/company-domain";
import type { ArtifactService, ValidationService } from "@forge/evidence";
import type {
  DurableExecutor,
  ExecutionClock,
  ExecutionRecovery,
  ExecutionStore,
} from "@forge/execution";
import type { EventStore } from "@forge/event-store";
import type { ApprovalService } from "@forge/policy";
import type { DaemonExtensionContext } from "@forge/daemon-extensions";
import type { NoteLookup, NoteReceipt, ReloadRuntimeResult } from "@forge/protocol";
import type { ToolGrantStore } from "../services/tool-grant-store.js";
import type { SessionStore } from "@forge/session";
import type { BudgetLedgerService } from "@forge/usage-ledger";
import type { WorkspaceGroupService, WorkspaceLeaseService } from "@forge/workspace";
import type { ForgeRuntime } from "../runtime.js";
import type { AutomationSchedulerHost } from "../services/automation-scheduler-host.js";
import type { AutomationGovernanceService } from "../services/automation-governance.js";
import type { CancelService } from "../services/cancel-service.js";
import type { InboxStore } from "../services/inbox-service.js";
import type { ChannelGatewayHost } from "../services/channel-gateway-host.js";
import type { FirstPartyRunCoordinator } from "../services/first-party-run.js";
import type { DaemonContext } from "../host/types.js";

export type CompanyServices = {
  companies: CompanyService;
  org: OrganizationService;
  work: WorkService;
  gates: WorkGates;
};

export interface ForgeDaemonContext extends DaemonContext {
  dataDir: string;
  monorepoRoot: string;
  sessions: SessionStore;
  automationStore: AutomationStore;
  channelStore: ChannelStore;
  cancelService: CancelService;
  inbox: InboxStore;
  firstPartyRuns: FirstPartyRunCoordinator;
  schedulerHost: AutomationSchedulerHost;
  channelGatewayHost: ChannelGatewayHost;
  executionStore: ExecutionStore;
  eventStore: EventStore;
  executor: DurableExecutor;
  executionRecovery: ExecutionRecovery;
  executionClock: ExecutionClock;
  workspaceGroups: WorkspaceGroupService;
  workspaceLeases: WorkspaceLeaseService;
  approvals: ApprovalService;
  budgetLedger: BudgetLedgerService;
  agentProfiles: AgentProfileStore;
  artifacts: ArtifactService;
  validations: ValidationService;
  company: CompanyServices;
  companyWorkflowCapabilities?: () => import("@forge/protocol").CompanyWorkflowCapability[];
  automationGovernance: AutomationGovernanceService;
  wakeExecutor: () => void;
  getRuntime: () => Promise<ForgeRuntime>;
  reloadRuntime: () => Promise<ReloadRuntimeResult>;
  shutdownRuntime: () => Promise<void>;
  toolGrants: ToolGrantStore;
  extensionTools: DaemonExtensionContext;
  localPublish?: {
    lookupNote?(input: NoteLookup): Promise<NoteReceipt | null>;
    listAccounts(): Array<{ connectorId: string; accountId: string; name: string }>;
    listStates(): Array<{ connectorId: string; accountId: string; name: string; health: string }>;
    connect(): { connectorId: string; accountId: string; name: string };
    beginXiaohongshuLogin(): Promise<{ status: "needs_auth"; loginUrl: string }>;
    confirmXiaohongshuLogin(): Promise<{ connectorId: string; accountId: string; name: string }>;
    beginToutiaoLogin(): Promise<{ status: "needs_auth"; loginUrl: string }>;
    confirmToutiaoLogin(): Promise<{ connectorId: string; accountId: string; name: string }>;
    disconnectAccount?: (connectorAccountId: string) => void;
  };
}
