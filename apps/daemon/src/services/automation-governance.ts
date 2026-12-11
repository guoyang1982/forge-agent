import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import type { AgentProfileStore } from "@forge/agent-profile";
import { applyRequestedModel, loadConfig } from "@forge/config";
import type { ValidationService } from "@forge/evidence";
import type { AutomationRecord } from "@forge/protocol";
import type { Database } from "@forge/store";
import { assetVersionResourceId } from "@forge/asset-registry";
import type { BudgetLedgerService } from "@forge/usage-ledger";
import type { WorkspaceGroupService } from "@forge/workspace";
import type {
  DurableWorkflowDefinition,
  WorkflowQualityGateInput,
} from "@forge/workflows";

export class AutomationGrantRequiredError extends Error {
  constructor(message = "automation requires an external grant") {
    super(message);
    this.name = "AutomationGrantRequiredError";
  }
}

export interface PreparedAutomationGovernance {
  profileId: string;
  profileVersionId: string;
  policyContext: Record<string, unknown>;
  budgetAccountId: string;
  qualityGate?: WorkflowQualityGateInput;
}

export const LOCAL_DEFAULT_POLICY_ID = "policy:local-default";

export class AutomationGovernanceService {
  constructor(
    private readonly db: Database,
    private readonly profiles: AgentProfileStore,
    private readonly budgets: BudgetLedgerService,
    private readonly workspaces: WorkspaceGroupService,
    private readonly validations: ValidationService,
  ) {}

  /** Local-first daemon: create an active policy if the DB was never bootstrapped. */
  ensureLocalPolicy(): string {
    return this.ensurePolicyVersion();
  }

  async prepare(
    automation: AutomationRecord,
    definition: DurableWorkflowDefinition,
    options: { assetPublicationRequired?: boolean } = {},
  ): Promise<PreparedAutomationGovernance> {
    const policyVersionId = this.ensurePolicyVersion();
    const profile = this.ensureProfile(automation, policyVersionId);
    this.ensureSubject(profile.profileId, automation.name);
    const workspaceId = this.ensureWorkspace(automation);
    const budgetAccountId = this.ensureBudget(automation);
    const permissionReviewId = this.requireGrant(
      automation,
      profile.profileId,
      policyVersionId,
      workspaceId,
    );
    let qualityGate: WorkflowQualityGateInput | undefined;
    if (options.assetPublicationRequired !== false) {
      const assetVersionNumber =
        (this.db
          .prepare(
            "SELECT COALESCE(MAX(version), 0) AS max_version FROM core_asset_versions WHERE asset_id = ?",
          )
          .get(definition.id) as { max_version: number }).max_version + 1;
      const assetVersionId = assetVersionResourceId(
        definition.id,
        assetVersionNumber,
      );
      const assetPublishGrantId = this.requireAssetPublishGrant(
        automation,
        policyVersionId,
        definition.id,
        assetVersionId,
      );
      const definitionValidation = await this.validations.validateDelivery({
        runId: `automation-definition:${automation.id}:${automation.updatedAt}`,
        deliveryId: definition.id,
        artifactIds: [],
        evidenceIds: [assetPublishGrantId],
        context: {
          validationTarget: "automation.workflow.definition",
          definition,
          assetId: definition.id,
          assetVersionId,
          subjectKind: "human",
          subjectId: "local-user",
          action: "asset.publish",
          policyVersionId,
        },
      });
      if (
        !definitionValidation.accepted ||
        definitionValidation.validationIds.length === 0
      ) {
        throw new Error("automation workflow definition validation failed");
      }
      const securityValidationId = definitionValidation.validationIds[0]!;
      qualityGate = {
        validationIds: definitionValidation.validationIds,
        permissionReviewId: assetPublishGrantId,
        securityValidationId,
      };
    }
    return {
      profileId: profile.profileId,
      profileVersionId: profile.id,
      budgetAccountId,
      policyContext: {
        governance: {
          profileId: profile.profileId,
          profileVersionId: profile.id,
          action: "agent.run",
          resource: { kind: "workspace", id: workspaceId },
          risk: "low",
          workspace: {
            id: workspaceId,
            rootPath: automation.cwd,
            mode: "write",
          },
          budget: { accountId: budgetAccountId, amountMinor: 1 },
          delivery: { id: "agent" },
        },
        automationId: automation.id,
      },
      qualityGate,
    };
  }

  /** User authorization: issue workspace and asset-publish grants for this automation. */
  authorize(automation: AutomationRecord): string {
    const policyVersionId = this.ensurePolicyVersion();
    const profile = this.ensureProfile(automation, policyVersionId);
    this.ensureSubject(profile.profileId, automation.name);
    const workspaceId = this.ensureWorkspace(automation);
    this.ensureBudget(automation);
    return seedAutomationGrant(
      this.db,
      automation.id,
      profile.profileId,
      policyVersionId,
      workspaceId,
    );
  }

  /** Upgrade path: grant existing automations that have none. */
  migrateExisting(automations: AutomationRecord[]): number {
    let migrated = 0;
    for (const automation of automations) {
      const grantId = `grant:automation:${automation.id}`;
      const existing = this.db
        .prepare("SELECT id FROM core_grants WHERE id = ?")
        .get(grantId);
      if (existing) continue;
      try {
        this.authorize(automation);
        migrated += 1;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        console.error(
          `[forge] automation grant migrate failed for ${automation.id} (${automation.cwd}): ${detail}`,
        );
      }
    }
    return migrated;
  }

  private ensurePolicyVersion(): string {
    const active = this.db
      .prepare(
        `SELECT id FROM core_policy_versions
         WHERE is_active = 1
         ORDER BY version DESC, created_at DESC
         LIMIT 1`,
      )
      .get() as { id: string } | undefined;
    if (active) return active.id;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO core_policy_versions (
          id, name, version, rules_json, is_active, created_at
        ) VALUES (?, 'local-default', 1, '{}', 1, ?)`,
      )
      .run(LOCAL_DEFAULT_POLICY_ID, now);
    return LOCAL_DEFAULT_POLICY_ID;
  }

  private ensureProfile(automation: AutomationRecord, policyVersionId: string) {
    const profileId = `automation-profile:${automation.id}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO core_agent_profiles (
          id, name, source_kind, source_ref, created_at, updated_at
        ) VALUES (?, ?, 'automation', ?, ?, ?)`,
      )
      .run(profileId, automation.name, automation.id, now, now);
    const latest = this.profiles.getLatestVersion(profileId);
    const requestedModel = resolveAutomationModel(automation);
    if (latest?.snapshot.modelPolicy.model === requestedModel) return latest;
    return this.profiles.publishVersion({
      profileId,
      name: automation.name,
      sourceKind: "automation",
      sourceRef: automation.id,
      model: requestedModel,
      policyVersionId,
    });
  }

  private ensureSubject(profileId: string, displayName: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO core_subjects (
          kind, subject_id, display_name, created_at, updated_at
        ) VALUES ('agent_profile', ?, ?, ?, ?)`,
      )
      .run(profileId, displayName, now, now);
  }

  private ensureWorkspace(automation: AutomationRecord): string {
    const preferredId = `automation-workspace:${digest(automation.cwd)}`;
    const existingId = this.findWorkspaceIdForPath(automation.cwd);
    if (existingId) return existingId;
    this.workspaces.registerWorkspace({
      id: preferredId,
      rootPath: automation.cwd,
      label: `Automation ${automation.name}`,
    });
    return preferredId;
  }

  /** Reuse a company/shared workspace when the cwd is already registered. */
  private findWorkspaceIdForPath(rootPath: string): string | undefined {
    let canonical = rootPath;
    try {
      canonical = realpathSync.native(rootPath);
    } catch {
      // Path may be missing briefly; still match on the stored root_path.
    }
    const row = this.db
      .prepare(
        `SELECT id FROM core_workspaces
         WHERE canonical_root_path = ? OR root_path = ?
         ORDER BY CASE WHEN id LIKE 'automation-workspace:%' THEN 1 ELSE 0 END, id
         LIMIT 1`,
      )
      .get(canonical, rootPath) as { id: string } | undefined;
    return row?.id;
  }

  private ensureBudget(automation: AutomationRecord): string {
    const id = `automation-budget:${automation.id}`;
    const existing = this.db
      .prepare("SELECT id FROM core_budget_accounts WHERE id = ?")
      .get(id);
    if (!existing) {
      this.budgets.createAccount({
        id,
        name: `Automation ${automation.name}`,
        currency: "USD",
        hardLimitMinor: 100_000n,
      });
    }
    return id;
  }

  private requireGrant(
    automation: AutomationRecord,
    profileId: string,
    policyVersionId: string,
    workspaceId: string,
  ): string {
    const grantId = `grant:automation:${automation.id}`;
    const grant = this.db
      .prepare(
        `SELECT effect, expires_at, resource_scope_json FROM core_grants
         WHERE id = ? AND subject_kind = 'agent_profile' AND subject_id = ?
           AND policy_version_id = ? AND action = 'agent.run' AND resource_kind = 'workspace'`,
      )
      .get(grantId, profileId, policyVersionId) as
      | { effect: string; expires_at: string | null; resource_scope_json: string }
      | undefined;
    if (
      grant?.effect === "allow" &&
      grantAllowsWorkspace(grant.resource_scope_json, workspaceId)
    ) {
      if (grant.expires_at && grant.expires_at <= new Date().toISOString()) {
        throw new AutomationGrantRequiredError("automation grant expired");
      }
      return grantId;
    }
    throw new AutomationGrantRequiredError(
      "missing external grant for automation workspace access",
    );
  }

  private requireAssetPublishGrant(
    automation: AutomationRecord,
    policyVersionId: string,
    assetId: string,
    assetVersionId: string,
  ): string {
    const grantId = `grant:automation-asset:${automation.id}`;
    const grant = this.db
      .prepare(
        `SELECT effect, expires_at, resource_scope_json FROM core_grants
         WHERE id = ? AND subject_kind = 'human' AND subject_id = 'local-user'
           AND policy_version_id = ? AND action = 'asset.publish' AND resource_kind = 'asset'`,
      )
      .get(grantId, policyVersionId) as
      | { effect: string; expires_at: string | null; resource_scope_json: string }
      | undefined;
    if (
      grant?.effect === "allow" &&
      grantAllowsAssetPublication(grant.resource_scope_json, assetId, assetVersionId)
    ) {
      if (grant.expires_at && grant.expires_at <= new Date().toISOString()) {
        throw new AutomationGrantRequiredError("automation asset publish grant expired");
      }
      return grantId;
    }
    throw new AutomationGrantRequiredError(
      "missing external grant for automation asset publication",
    );
  }
}

function grantAllowsWorkspace(resourceScopeJson: string, workspaceId: string): boolean {
  return grantAllowsResources(resourceScopeJson, [workspaceId]);
}

/** An existing automation asset grant covers later published versions of the same workflow. */
function grantAllowsAssetPublication(
  resourceScopeJson: string,
  assetId: string,
  assetVersionId: string,
): boolean {
  try {
    const scope = JSON.parse(resourceScopeJson) as { resourceIds?: unknown };
    const grantedResourceIds = scope.resourceIds;
    return (
      Array.isArray(grantedResourceIds) &&
      grantedResourceIds.length > 0 &&
      (grantedResourceIds.includes(assetId) || grantedResourceIds.includes(assetVersionId))
    );
  } catch {
    return false;
  }
}

function grantAllowsResources(resourceScopeJson: string, resourceIds: string[]): boolean {
  try {
    const scope = JSON.parse(resourceScopeJson) as { resourceIds?: unknown };
    const grantedResourceIds = scope.resourceIds;
    return (
      Array.isArray(grantedResourceIds) &&
      grantedResourceIds.length > 0 &&
      resourceIds.every((resourceId) => grantedResourceIds.includes(resourceId))
    );
  } catch {
    return false;
  }
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function resolveAutomationModel(automation: AutomationRecord): string {
  const cfg = applyRequestedModel(
    loadConfig({ cwd: automation.cwd }),
    automation.model,
  );
  const candidates = [cfg.model.name, loadConfig().model.name];
  for (const raw of candidates) {
    const name = raw?.trim();
    if (name && name !== "forge-default") return name;
  }
  return "gpt-4o-mini";
}

/** Test and bootstrap helper for seeding an external automation grant. */
export function seedAutomationGrant(
  db: Database,
  automationId: string,
  profileId: string,
  policyVersionId: string,
  workspaceId: string,
): string {
  const grantId = `grant:automation:${automationId}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO core_subjects (
      kind, subject_id, display_name, created_at, updated_at
    ) VALUES ('agent_profile', ?, ?, ?, ?)`,
  ).run(profileId, profileId, now, now);
  db.prepare(
    `INSERT OR REPLACE INTO core_grants (
      id, subject_kind, subject_id, policy_version_id, action, resource_kind,
      resource_scope_json, effect, approval_class, expires_at, created_at
    ) VALUES (?, 'agent_profile', ?, ?, 'agent.run', 'workspace', ?, 'allow', NULL, NULL, ?)`,
  ).run(
    grantId,
    profileId,
    policyVersionId,
    JSON.stringify({ resourceIds: [workspaceId], minRisk: "low" }),
    now,
  );
  db.prepare(
    `INSERT OR IGNORE INTO core_subjects (
      kind, subject_id, display_name, created_at, updated_at
    ) VALUES ('human', 'local-user', 'Local User', ?, ?)`,
  ).run(now, now);
  const workflowId = `automation:${automationId}`;
  const assetPublishGrantId = `grant:automation-asset:${automationId}`;
  const nextVersion =
    (
      db
        .prepare(
          "SELECT COALESCE(MAX(version), 0) AS max_version FROM core_asset_versions WHERE asset_id = ?",
        )
        .get(workflowId) as { max_version: number }
    ).max_version + 1;
  db.prepare(
    `INSERT OR REPLACE INTO core_grants (
      id, subject_kind, subject_id, policy_version_id, action, resource_kind,
      resource_scope_json, effect, approval_class, expires_at, created_at
    ) VALUES (?, 'human', 'local-user', ?, 'asset.publish', 'asset', ?, 'allow', NULL, NULL, ?)`,
  ).run(
    assetPublishGrantId,
    policyVersionId,
    JSON.stringify({
      resourceIds: [workflowId, assetVersionResourceId(workflowId, nextVersion)],
      minRisk: "low",
    }),
    now,
  );
  return grantId;
}
