import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, resolve, sep } from "node:path";
import { applyRequestedModel, loadConfig } from "@forge/config";
import { handleCreateAutomation } from "../services/automation-service.js";
import { handleGetTalentTemplate, handleListTalentTemplates } from "../services/talent-service.js";
import {
  acceptBrief,
  bindProjectWorkspaceGroup,
  buildCeoBrief,
  buildCompanyDashboard,
  buildCompanyRunHeadline,
  buildCompanyRunMessage,
  buildDeliveryTrace,
  capabilityNeedsTemplateFill,
  companyBudgetAllowsRun,
  companyRunAutoApply,
  composeArtifactDrafts,
  composeReviewPreview,
  decodeReviewPreviewReason,
  encodeReviewPreviewReason,
  employeeChatRuntime,
  employeeRunRuntime,
  ensureCompanyBudgetAccount,
  filterDaemonToolsForVideoRoute,
  forgeDraftModelId,
  formatEmployeeRuntime,
  getCompanyBudgetAccountId,
  getProjectWorkspaceGroupId,
  isEmployeeRuntimeProvider,
  newCompanyId,
  parseEmployeeRuntime,
  persistWorkArtifactFile,
  pickDefaultReviewerId,
  pickProjectWriteGrant,
  previewWorkspaceFile,
  REVIEW_PREVIEW_SCHEMA,
  type EmployeeWorkspaceGrant,
  practiceNote,
  recallEmployeePractice,
  rememberEmployeePractice,
  resolveEmployeeCapability,
  StageGateService,
  StageGateCoordinator,
  CommentService,
  GatheringError,
  LifecycleStore,
  buildEmployeeScorecards,
  employeeAccessDenial,
  getEmployeeAccess,
  setEmployeeAccess,
  FLOW_TEMPLATES,
  FlowError,
  FlowService,
  GatheringService,
  FlowStepMovedError,
  LifecycleError,
  type FlowMoveResult,
  type FlowSplitStatus,
  type FlowStep,
  OPERATING_SEATS,
  PERSONA_OPTIONS,
  personaPromptBlock,
  hasUiRestoreFigmaSkill,
  parseSelectedStyleTheme,
  talentTemplateIdForSeatTitle,
  toDraftTalentPack,
  type DecideStageGateInput,
  type StageGateKind,
} from "@forge/company-domain";
import { isTerminalRunState, runRequestToRunSpec } from "@forge/execution";
import { LlmClient } from "@forge/llm";
import {
  COMPANY_RESEARCH_WORKFLOW_ID,
  DAEMON_COMPANY_METHODS,
  rpcFault,
  type CompanyWorkflowStartRequest,
} from "@forge/protocol";
import { RpcFaultError } from "../host/router.js";
import type { DaemonModule } from "../host/types.js";
import type { ForgeDaemonContext } from "./context.js";
import { getCompanyWorkflowCapabilities } from "../services/company-workflow-capabilities.js";
import {
  CompanyWorkflowStartError,
  startCompanyResearchWorkflow,
} from "../services/company-workflow-dispatch.js";
import { getCompanyResearchWorkflowStatus } from "../services/company-workflow-status.js";
import { researchGateWaitRef, resumeWaitsByRef } from "../services/company-workflow-executors.js";
import { companyRunAnchorOptions, createLinkedCompanyRun } from "./execution-module.js";
import { registerGatheringMethods } from "./company-gatherings.js";
import { buildRoutingPrompt, parseRoutingDecision, parseRoutingPlan } from "../services/company-flow-routing.js";
import { ensureCursorDraftPrewarm, generateCursorAskDraft } from "../services/cursor-runtime.js";
import { listRuntimes } from "../services/runtime-service.js";
import {
  LifecycleRequestError,
  confirmPublishDraft,
  extractRunFailureReason,
  lifecycleAct,
  lifecycleAddMaterial,
  lifecycleBoard,
  DOC_META_RULES,
  SPEC_DRAFT_RULES,
  discussionRespondent,
  employeeLoopSchedule,
  lifecycleCreate,
  lifecycleDetail,
  lifecycleOnEnter,
  lifecycleOnRunTerminal,
  lifecycleRemove,
  lifecycleRemoveMaterial,
  lifecycleUpdate,
  syncResearchSteps,
  syncSubmittedNotes,
  type LifecycleAction,
  type LifecycleDeps,
} from "./company-lifecycle.js";
import {
  GENERATE_PENDING_ASSETS_REASON,
  describePassConsequence,
  HTML_INTERACTION_CONTINUE_REASON,
  UI_RERUN_REJECT_REASON,
  clarifyOwnerBuildEdit,
  clarifyQuickRepliesForQuestion,
  encodeClarifyOptions,
  expandBuildCodeTweakReason,
  expandUiDesignTweakReason,
  formatEmployeeReport,
  formatFailureReport,
  formatSplitProgressSummary,
  isBuildCodePureQuestion,
  isUiDesignPureQuestion,
  parseHtmlInteractionContinue,
  parsePassRequest,
  parseRerunRequest,
  parseUiDesignTweak,
  pickPendingSplitChildrenForTweak,
  resolveBuildCodeTweakInstruction,
  resolveBuildStackScope,
  resolveStageEditDispatch,
  resolveUiDesignTweakInstruction,
  scopeBuildDirectiveForRole,
  splitChildStackRole,
  parseShellSourceChoice,
  shouldContinueForFigmaAuth,
  shouldContinueForPendingAssets,
  shouldContinueForShellSource,
  waitingForFigmaAuth,
  waitingForPendingAssets,
  waitingForShellSourceChoice,
  waitingForStyleChoice,
} from "./company-chat-intent.js";
import {
  beginCursorFigmaAuth,
  buildFigmaAuthGateBody,
  probeCursorFigmaAuth,
} from "../services/figma-mcp-auth.js";

type Params = Record<string, unknown>;
type SharedProject = { id: string; name: string; cwd: string };
type ModelProfileOption = { id: string; name: string; provider?: string };

let listSharedProjects: () => SharedProject[] = defaultSharedProjects;
let listModelProfiles: () => ModelProfileOption[] = defaultModelProfiles;

function defaultSharedProjects(): SharedProject[] {
  try {
    const projects = loadConfig().ui?.projects;
    if (!Array.isArray(projects)) return [];
    return projects.filter((project): project is SharedProject =>
      Boolean(project) &&
      typeof project.id === "string" &&
      Boolean(project.id) &&
      typeof project.name === "string" &&
      Boolean(project.name) &&
      typeof project.cwd === "string" &&
      Boolean(project.cwd),
    );
  } catch {
    return [];
  }
}

function defaultModelProfiles(): ModelProfileOption[] {
  try {
    const profiles = loadConfig().profiles;
    if (!profiles) return [];
    return Object.entries(profiles).map(([id, profile]) => ({
      id,
      name: profile.name,
      provider: profile.provider,
    }));
  } catch {
    return [];
  }
}

export function createCompanyModule(options: {
  generateDraft?: (prompt: string, model?: string) => Promise<string>;
  listSharedProjects?: () => SharedProject[];
  listModelProfiles?: () => ModelProfileOption[];
} = {}): DaemonModule<ForgeDaemonContext> {
  listSharedProjects = options.listSharedProjects ?? defaultSharedProjects;
  listModelProfiles = options.listModelProfiles ?? defaultModelProfiles;
  let noteSync: NodeJS.Timeout | undefined;
  return {
    id: "company",
    feature: { version: 1, enabled: true },
    start(context) {
      if (!context.localPublish?.lookupNote) return;
      const check = async () => {
        try {
          await syncSubmittedNotes(lifecycleDeps(context, options.generateDraft));
        } catch {
          // The desktop may be offline; retain the submission for the next check.
        }
        if (noteSync) noteSync = setTimeout(check, 60_000).unref();
      };
      noteSync = setTimeout(check, 5_000).unref();
    },
    stop() {
      clearTimeout(noteSync);
      noteSync = undefined;
    },
    register(router, context) {
      const register = (
        method: string,
        handler: (params: Params) => unknown,
      ) => {
        router.registerProduct(method, async (params) => {
          try {
            return await handler(recordParams(params));
          } catch (error) {
            throw companyRpcError(error);
          }
        });
      };

      register(DAEMON_COMPANY_METHODS.WORKFLOW_CAPABILITIES, () =>
        context.companyWorkflowCapabilities?.() ?? getCompanyWorkflowCapabilities());
      register(DAEMON_COMPANY_METHODS.WORKFLOWS_RESEARCH_STATUS, (params) =>
        getCompanyResearchWorkflowStatus(
          { db: context.store.db, executionStore: context.executionStore },
          {
            companyId: companyIdParam(params),
            projectId: stringParam(params, "projectId"),
            briefId: optionalStringParam(params, "briefId"),
          },
        ));
      register(DAEMON_COMPANY_METHODS.WORKFLOWS_START, (params) => {
        const companyId = companyIdParam(params);
        const company = context.company.companies.get(companyId);
        ensureCompanyGrantedWorkspaces(context, companyId);
        return startCompanyResearchWorkflow(
          {
            db: context.store.db,
            executionStore: context.executionStore,
            validations: context.validations,
            clock: context.executionClock,
            wakeExecutor: context.wakeExecutor,
            budgetLedger: context.budgetLedger,
            companyName: company?.name,
          },
          {
            companyId,
            projectId: stringParam(params, "projectId"),
            workflowId: stringParam(params, "workflowId") as CompanyWorkflowStartRequest["workflowId"],
            briefId: stringParam(params, "briefId"),
            idempotencyKey: stringParam(params, "idempotencyKey"),
            assignments: assignmentsParam(params),
          },
        );
      });
      register(DAEMON_COMPANY_METHODS.CREATE, (params) =>
        createCompany(context, stringParam(params, "name"), optionalStringParam(params, "starter")));
      register(DAEMON_COMPANY_METHODS.GET, (params) =>
        context.company.companies.get(companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.LIST, () =>
        context.company.companies.list());
      register(DAEMON_COMPANY_METHODS.ORGANIZATION_TREE, (params) => {
        const tree = organizationTree(context, companyIdParam(params));
        void Promise.resolve(tree).then((resolved) => {
          for (const employee of resolved.employees || []) {
            const runtime = parseEmployeeRuntime(employee.profile?.modelProfileId);
            if (runtime.provider === "cursor") ensureCursorDraftPrewarm({ model: runtime.model });
          }
        });
        return tree;
      });
      register(DAEMON_COMPANY_METHODS.ORGANIZATION_ENSURE_CREW, (params) =>
        ensureOperatingCrew(context, params));
      register(DAEMON_COMPANY_METHODS.ORGANIZATION_OPEN_SEAT, (params) =>
        openOperatingSeat(context, params));
      register(DAEMON_COMPANY_METHODS.ORGANIZATION_CREATE_DEPARTMENT, (params) =>
        createOrganizationDepartment(context, params));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_HIRE, (params) =>
        context.company.org.hire({
          companyId: companyIdParam(params),
          displayName: stringParam(params, "displayName"),
          positionId: stringParam(params, "positionId"),
          managerEmployeeId: optionalStringParam(params, "managerEmployeeId"),
          autonomyLevel: autonomyParam(params),
        }));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_ONBOARD_OPTIONS, (params) =>
        onboardOptions(context, companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_ONBOARD, (params) =>
        onboardEmployee(context, params));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_BIND, (params) =>
        bindEmployee(context, params));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_OFFBOARD, (params) =>
        offboardEmployee(context, params));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_SET_AUTONOMY, (params) =>
        setEmployeeAutonomy(context, params));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_SET_PERSONA, (params) =>
        setEmployeePersona(context, params));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_MOVE_DEPARTMENT, (params) =>
        moveEmployeeDepartment(context, params));
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_GRANT_DEFAULT_WORKSPACE, (params) =>
        grantDefaultWorkspace(context, params));
      register(DAEMON_COMPANY_METHODS.GOALS_CREATE, (params) =>
        context.company.work.createGoal({
          companyId: companyIdParam(params),
          title: stringParam(params, "title"),
          ownerId: stringParam(params, "ownerId"),
        }));
      register(DAEMON_COMPANY_METHODS.PROJECTS_CREATE, (params) =>
        context.company.work.createProject({
          companyId: companyIdParam(params),
          goalId: stringParam(params, "goalId"),
          title: stringParam(params, "title"),
        }));
      register(DAEMON_COMPANY_METHODS.PROJECTS_BIND_WORKSPACES, (params) =>
        bindProjectWorkspaces(context, params));
      register(DAEMON_COMPANY_METHODS.CEO_BRIEF, (params) =>
        ceoBrief(context, companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_CREATE, (params) =>
        createWorkItemWithBrief(context, params));
      register(DAEMON_COMPANY_METHODS.WORK_ARTIFACTS_UPSERT, (params) =>
        context.company.gates.upsertDraft({
          workItemId: stringParam(params, "workItemId"),
          kind: artifactKindParam(params),
          content: stringParam(params, "content"),
          actorId: stringParam(params, "actorId"),
        }));
      register(DAEMON_COMPANY_METHODS.WORK_ARTIFACTS_ACCEPT, (params) =>
        context.company.gates.acceptArtifact({
          artifactId: stringParam(params, "artifactId"),
          actorId: stringParam(params, "actorId"),
        }));
      register(DAEMON_COMPANY_METHODS.WORK_ARTIFACTS_DRAFT, (params) =>
        draftWorkArtifacts(context, params, options.generateDraft));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_DISPATCH, (params) => {
        const workItemId = stringParam(params, "workItemId");
        const assigneeId = stringParam(params, "assigneeId");
        const actorId = stringParam(params, "actorId");
        const companyId = getWorkItem(context, workItemId).companyId;
        const denied = employeeAccessDenied(context, companyId, assigneeId, actorEmployee(context, companyId, actorId));
        if (denied) throw new RpcFaultError(rpcFault("POLICY_DENIED", denied));
        return context.company.work.dispatch({ workItemId, assigneeId, actorId });
      });
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_ACCESS_GET, (params) => {
        const companyId = companyIdParam(params);
        return context.company.org.tree(companyId).employees.map((employee) => ({
          employeeId: employee.id,
          mode: getEmployeeAccess(context.store.db, companyId, employee.id),
        }));
      });
      register(DAEMON_COMPANY_METHODS.EMPLOYEES_ACCESS_SET, (params) => ({
        employeeId: stringParam(params, "employeeId"),
        mode: setEmployeeAccess(context.store.db, flowClock, {
          companyId: companyIdParam(params),
          employeeId: stringParam(params, "employeeId"),
          mode: stringParam(params, "mode"),
        }),
      }));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_PAUSE_FOR_FIX, (params) =>
        pauseWorkItemForFix(context, params));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_PREVIEW_APPROVAL, (params) =>
        previewApproval(context, stringParam(params, "workItemId"), options.generateDraft));

      register(DAEMON_COMPANY_METHODS.EMPLOYEES_LIST, (params) =>
        listEmployees(context, companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.GOALS_LIST, (params) =>
        listGoals(context, companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.PROJECTS_LIST, (params) =>
        listProjects(context, companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_LIST, (params) =>
        listWorkItems(context, companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_GET, (params) =>
        getWorkItem(context, stringParam(params, "workItemId")));
      register(DAEMON_COMPANY_METHODS.WORK_OUTPUTS_READ, async (params) => {
        const companyId = companyIdParam(params);
        const item = getWorkItem(context, stringParam(params, "workItemId"));
        if (item.companyId !== companyId) throw new Error("work item not found");
        const output = item.trace.outputs.find((row) => row.id === stringParam(params, "outputId"));
        if (!output) throw new Error("artifact not found");
        if (output.content !== undefined) return { ...output, previewable: true };
        if (output.kind === "report") return { ...output, previewable: false, reason: "执行正文未保存，请在工作台查看会话。" };
        const artifact = context.artifacts.get(output.id);
        if (!/^(text\/|application\/(json|xml))/.test(artifact.mediaType)) {
          return { ...output, previewable: false, reason: "此文件不支持文本预览，请在工作台查看。" };
        }
        if (artifact.sizeBytes > 2 * 1024 * 1024) {
          return { ...output, previewable: false, reason: "文件超过 2 MB，请在工作台查看。" };
        }
        const content = await context.artifacts.readContent(output.id, { companyId });
        return { ...output, content: content.toString("utf8"), previewable: true };
      });
      register(DAEMON_COMPANY_METHODS.WORK_FILES_READ, (params) => {
        const companyId = companyIdParam(params);
        const item = getWorkItem(context, stringParam(params, "workItemId"));
        if (item.companyId !== companyId) throw new Error("work item not found");
        return previewWorkspaceFile(
          context.store.db,
          item.id,
          stringParam(params, "path"),
          { readFile: readCompanyWorkspaceText },
        );
      });
      register(DAEMON_COMPANY_METHODS.DASHBOARD_GET, (params) =>
        dashboard(context, companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_REQUEST_RUN, (params) =>
        requestRun(context, stringParam(params, "workItemId")));
      register(DAEMON_COMPANY_METHODS.APPROVALS_LIST, (params) =>
        listApprovals(context, companyIdParam(params)));
      register(DAEMON_COMPANY_METHODS.APPROVALS_DECIDE, (params) =>
        decideApproval(context, params, options.generateDraft));
      register(DAEMON_COMPANY_METHODS.DELIVERY_GATES_SNAPSHOT, (params) =>
        new StageGateCoordinator(context.store.db).snapshot(companyIdParam(params), stringParam(params, "projectId"), stageGateKindParam(params)));
      register(DAEMON_COMPANY_METHODS.DELIVERY_GATES_DECIDE, (params) => {
        const request = { ...stageGateDecisionParam(params), projectId: stringParam(params, "projectId") };
        const decision = new StageGateCoordinator(context.store.db).decide(request);
        // Idempotent re-decides re-run this: a prior crash between commit and resume self-heals.
        if (request.gate === "research" && context.executor) {
          const resumed = resumeWaitsByRef(
            { db: context.store.db, executor: context.executor },
            researchGateWaitRef(request.projectId),
            { decisionId: decision.id, outcome: decision.outcome },
          );
          if (resumed > 0) context.wakeExecutor?.();
        }
        return decision;
      });
      register(DAEMON_COMPANY_METHODS.FLOWS_LIST, (params) => ({
        flows: flowService(context).listFlows(companyIdParam(params)),
        templates: FLOW_TEMPLATES,
      }));
      register(DAEMON_COMPANY_METHODS.FLOWS_CREATE, (params) =>
        flowService(context).createFlow({
          companyId: companyIdParam(params),
          name: stringParam(params, "name"),
          steps: flowStepsParam(params),
        }));
      register(DAEMON_COMPANY_METHODS.FLOWS_UPDATE, (params) => {
        const companyId = companyIdParam(params);
        const flowId = stringParam(params, "flowId");
        if (flowService(context).getFlow(flowId).companyId !== companyId) invalidRequest("flow not found");
        return flowService(context).updateFlow({
          flowId,
          expectedVersion: integerParam(params, "expectedVersion"),
          name: optionalStringParam(params, "name"),
          steps: flowStepsParam(params),
        });
      });
      register(DAEMON_COMPANY_METHODS.PROJECTS_SET_FLOW, (params) => {
        const flowId = params.flowId === null ? null : stringParam(params, "flowId");
        flowService(context).setProjectFlow({
          companyId: companyIdParam(params),
          projectId: stringParam(params, "projectId"),
          flowId,
        });
        return { ok: true as const };
      });
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_FLOW_START, async (params) => {
        const workItemId = companyWorkItemId(context, params);
        const moved = flowService(context).start({ workItemId, actorId: stringParam(params, "actorId") });
        return applyFlowMove(context, moved, options.generateDraft);
      });
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_FLOW_MOVE, async (params) => {
        const workItemId = companyWorkItemId(context, params);
        const moved = flowService(context).moveTo({
          workItemId,
          stepId: stringParam(params, "stepId"),
          actorId: stringParam(params, "actorId"),
          expectedSeq: optionalIntegerParam(params, "expectedSeq"),
          reason: optionalReasonParam(params) ?? undefined,
        });
        return applyFlowMove(context, moved, options.generateDraft);
      });
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_FLOW_ADVANCE, async (params) => {
        const workItemId = companyWorkItemId(context, params);
        const outcome = params.outcome === "reject" ? "reject" : params.outcome === "pass" ? "pass" : invalidRequest("outcome must be pass or reject");
        const actorId = stringParam(params, "actorId");
        const reason = outcome === "reject" ? stringParam(params, "reason") : optionalReasonParam(params) ?? undefined;
        const item = getWorkItem(context, workItemId);
        if (outcome === "reject" || reason) {
          rememberAssigneeLesson(context, item, outcome === "reject" ? "gate" : "lesson", reason || item.title);
        }
        const moved = flowService(context).advance({
          workItemId,
          outcome,
          actorId,
          expectedSeq: integerParam(params, "expectedSeq"),
          reason,
        });
        if (moved) return applyFlowMove(context, moved, options.generateDraft);
        // No onReject configured: fall back to the existing fix task.
        const fix = context.company.work.pauseForFix({
          workItemId,
          reason: reason || item.title,
          ownerId: item.assigneeId || item.ownerId,
        });
        return { workItemId, state: "blocked", fixWorkItemId: fix.id };
      });
      register(DAEMON_COMPANY_METHODS.COMMENTS_LIST, (params) =>
        ({ comments: commentService(context).list(companyWorkItemId(context, params)) }));
      const lifecycle = () => lifecycleDeps(context, options.generateDraft);
      register(DAEMON_COMPANY_METHODS.COMMENTS_ADD, async (params) =>
        addWorkComment(context, params, options.generateDraft, lifecycle));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_FLOW_HISTORY, (params) =>
        ({ events: flowService(context).history(companyWorkItemId(context, params)) }));
      register(DAEMON_COMPANY_METHODS.DELIVERY_GATES_LATEST, (params) =>
        new StageGateService(context.store.db).getLatest(
          stringParam(params, "projectId"),
          stageGateKindParam(params),
        ));
      lifecycleTerminalHandler = async (runId, outcome) => {
        await lifecycleOnRunTerminal(lifecycle(), runId, outcome);
        // Split children are ignored by lifecycleOnRunTerminal; still notify the
        // parent thread and start waiting siblings once this child's lease is free.
        await notifySplitChildRunOutcome(context, runId, outcome);
        await wakeSplitSiblingsAfterRun(context, runId);
      };
      startCompanyLoop = async (workItemId) => {
        const started = await requestRun(context, workItemId, {
          ownerDirective: "这是到点的下一轮。按原任务再做一次，交出这一轮结果。不要停下来问确认。",
        });
        if (!("runId" in started) || !started.runId) throw new Error("loop round did not start");
        return { runId: started.runId };
      };
      register(DAEMON_COMPANY_METHODS.BOARD_GET, async (params) => {
        const companyId = companyIdParam(params);
        await syncResearchSteps(lifecycle(), companyId);
        return lifecycleBoard(lifecycle(), companyId);
      });
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_LIFECYCLE, (params) => {
        const workItemId = companyWorkItemId(context, params);
        try {
          healStaleSplitChildren(context, workItemId);
        } catch {
          /* ignore */
        }
        return lifecycleDetail(lifecycle(), companyIdParam(params), workItemId);
      });
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_UPDATE, (params) =>
        lifecycleUpdate(lifecycle(), {
          companyId: companyIdParam(params),
          workItemId: companyWorkItemId(context, params),
          title: stringParam(params, "title"),
          problem: stringParam(params, "problem"),
          expectedOutcome: stringParam(params, "expectedOutcome"),
        }));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_REMOVE, (params) =>
        lifecycleRemove(lifecycle(), {
          companyId: companyIdParam(params),
          workItemId: companyWorkItemId(context, params),
        }));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_ACT, (params) =>
        lifecycleAct(lifecycle(), {
          companyId: companyIdParam(params),
          workItemId: companyWorkItemId(context, params),
          action: lifecycleActionParam(params),
          actorId: stringParam(params, "actorId"),
          expectedSeq: integerParam(params, "expectedSeq"),
          reason: optionalStringParam(params, "reason"),
          employeeId: optionalStringParam(params, "employeeId"),
          stepId: optionalStringParam(params, "stepId"),
          childId: optionalStringParam(params, "childId"),
          bodyMd: optionalStringParam(params, "bodyMd"),
          checked: Array.isArray(params.checked) ? params.checked.filter((n): n is number => Number.isInteger(n)) : undefined,
        }));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_ASSIGN, (params) =>
        assignEmployeeWork(context, lifecycle(), params, "solo"));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_LOOP, (params) =>
        assignEmployeeWork(context, lifecycle(), params, "loop"));
      register(DAEMON_COMPANY_METHODS.WORK_ITEMS_REGISTER, (params) => {
        const companyId = companyIdParam(params);
        const projectId = stringParam(params, "projectId");
        const ownerId = stringParam(params, "ownerId");
        return lifecycleCreate(lifecycle(), {
          companyId,
          projectId,
          title: stringParam(params, "title"),
          problem: optionalStringParam(params, "problem"),
          expectedOutcome: optionalStringParam(params, "expectedOutcome"),
          targetUser: optionalStringParam(params, "targetUser"),
          startStepId: optionalStringParam(params, "startStepId"),
          flowId: optionalStringParam(params, "flowId"),
          templateId: optionalStringParam(params, "templateId"),
          materials: materialsParam(params),
          actorId: stringParam(params, "actorId"),
          ownerId,
          createItem: (item) =>
            createWorkItemWithBrief(context, {
              companyId,
              projectId,
              ownerId,
              type: item.type,
              title: item.title,
              problem: item.problem,
              expectedOutcome: item.expectedOutcome,
              targetUser: item.targetUser,
              constraints: ["全程只读"],
            }) as { id: string },
        });
      });
      register(DAEMON_COMPANY_METHODS.MATERIALS_ADD, (params) =>
        lifecycleAddMaterial(context, {
          companyId: companyIdParam(params),
          workItemId: companyWorkItemId(context, params),
          kind: materialKindParam(params.kind),
          name: stringParam(params, "name"),
          actorId: stringParam(params, "actorId"),
        }));
      register(DAEMON_COMPANY_METHODS.MATERIALS_REMOVE, (params) => {
        lifecycleRemoveMaterial(context, { companyId: companyIdParam(params), materialId: stringParam(params, "materialId") });
        return { removed: true };
      });
      register(DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_DRAFT, (params) =>
        confirmPublishDraft(lifecycle(), companyIdParam(params), companyWorkItemId(context, params),
          stringParam(params, "fingerprint"), optionalStringParam(params, "verifiedUnpublishedId")));
      register(DAEMON_COMPANY_METHODS.PUBLISH_LIST_ACCOUNTS, () => {
        if (!context.localPublish) throw new Error("local publish is unavailable");
        return {
          accounts: context.localPublish.listAccounts(),
          states: context.localPublish.listStates(),
        };
      });
      register(DAEMON_COMPANY_METHODS.PUBLISH_BEGIN_XIAOHONGSHU_LOGIN, async () => {
        if (!context.localPublish) throw new Error("local publish is unavailable");
        return context.localPublish.beginXiaohongshuLogin();
      });
      register(DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_XIAOHONGSHU_LOGIN, async () => {
        if (!context.localPublish) throw new Error("local publish is unavailable");
        return { account: await context.localPublish.confirmXiaohongshuLogin() };
      });
      register(DAEMON_COMPANY_METHODS.PUBLISH_BEGIN_TOUTIAO_LOGIN, async () => {
        if (!context.localPublish) throw new Error("local publish is unavailable");
        return context.localPublish.beginToutiaoLogin();
      });
      register(DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_TOUTIAO_LOGIN, async () => {
        if (!context.localPublish) throw new Error("local publish is unavailable");
        return { account: await context.localPublish.confirmToutiaoLogin() };
      });
      register(DAEMON_COMPANY_METHODS.PUBLISH_DISCONNECT_ACCOUNT, (params) => {
        if (!context.localPublish?.disconnectAccount) {
          throw new Error("local publish is unavailable");
        }
        const id = stringParam(params, "connectorAccountId");
        context.localPublish.disconnectAccount(id);
        return { ok: true as const };
      });
      registerGatheringMethods(register, context, {
        createDraft: (input) => {
          const { companyId, ownerId: employeeId } = input;
          const denied = employeeAccessDenied(context, companyId, employeeId, null);
          if (denied) throw new RpcFaultError(rpcFault("POLICY_DENIED", denied));
          const flow = ensureSoloFlow(context, companyId);
          const { id: workItemId } = context.company.work.createWorkItem({ ...input, type: "intent" });
          const service = flowService(context);
          service.setItemFlow({ companyId, workItemId, flowId: flow.id });
          // Enter the workflow without dispatching the move. Board reads must not start this draft.
          service.start({ workItemId, actorId: "ceo" });
          context.store.db.prepare(
            "UPDATE company_work_items SET assignee_id = ?, state = 'draft', paused_at = ? WHERE id = ? AND company_id = ?",
          ).run(employeeId, flowClock.now(), workItemId, companyId);
          return workItemId;
        },
        generateDraft: (prompt, modelProfileId) =>
          options.generateDraft
            ? options.generateDraft(prompt, modelProfileId)
            : generateEmployeeDraft(prompt, modelProfileId, { purpose: "discussion", timeoutMs: 180_000 }),
        employeeCapability: (employee) => employeeCapabilityFor(context, employee as Parameters<typeof employeeCapabilityFor>[1]),
      });
      register(DAEMON_COMPANY_METHODS.FIGMA_AUTH_STATUS, (params) =>
        figmaAuthStatus(context, companyWorkItemId(context, params)));
      register(DAEMON_COMPANY_METHODS.FIGMA_BEGIN_AUTH, (params) =>
        figmaBeginAuth(context, companyWorkItemId(context, params)));
    },
  };
}

function openExternalUrl(url: string): void {
  if (process.platform === "darwin") {
    spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  if (process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
}

async function figmaAuthContext(context: ForgeDaemonContext, workItemId: string) {
  const item = getWorkItem(context, workItemId);
  const employee = context.company.org.tree(item.companyId).employees
    .find((entry) => entry.id === item.assigneeId);
  const capability = await employeeCapabilityFor(context, employee);
  const runtime = parseEmployeeRuntime(capability.modelProfileId);
  const cwd = resolveWorkItemWorkspaceRootForAuth(
    context,
    item.projectId ?? null,
    item.assigneeId,
  );
  const needed = hasUiRestoreFigmaSkill(capability.skills);
  if (!needed) {
    return {
      needed: false,
      provider: runtime.provider,
      cwd,
      status: "unsupported" as const,
      detail: "当前负责人不是严格档 Figma 还原",
    };
  }
  if (runtime.provider !== "cursor") {
    return {
      needed: true,
      provider: runtime.provider,
      cwd,
      status: "unsupported" as const,
      detail: "公司端一键授权目前仅支持 Cursor 员工；请改用 Cursor 或换 HTML 档",
    };
  }
  if (!cwd || !existsSync(cwd)) {
    return {
      needed: true,
      provider: runtime.provider,
      cwd,
      status: "unsupported" as const,
      detail: "找不到工作目录，无法拉起授权",
    };
  }
  const status = await probeCursorFigmaAuth(cwd);
  return { needed: true, provider: runtime.provider, cwd, status };
}

async function figmaAuthStatus(context: ForgeDaemonContext, workItemId: string) {
  return figmaAuthContext(context, workItemId);
}

async function figmaBeginAuth(context: ForgeDaemonContext, workItemId: string) {
  const ctx = await figmaAuthContext(context, workItemId);
  if (!ctx.needed) return { ok: true, message: "本步不需要 Figma 授权", ...ctx };
  // Always open OAuth even when already authorized — users switch seats/accounts.
  if (ctx.status === "unsupported" || ctx.status === "missing_cli" || !ctx.cwd) {
    return { ok: false, message: ctx.detail || "无法在本环境授权 Figma", ...ctx };
  }
  const result = await beginCursorFigmaAuth({
    cwd: ctx.cwd,
    openUrl: openExternalUrl,
    timeoutMs: 180_000,
  });
  const switchedHint = ctx.status === "authorized"
    ? "（已强制重新打开授权页；请在浏览器切换到有编辑席位的账号后再点 Allow）"
    : "";
  return {
    ...result,
    ...ctx,
    status: result.ok ? "authorized" : ctx.status,
    message: result.message + switchedHint,
  };
}

function resolveWorkItemWorkspaceRootForAuth(
  context: ForgeDaemonContext,
  projectId: string | null,
  assigneeId: string | null,
): string | null {
  if (projectId && context.workspaceGroups) {
    const groupId = getProjectWorkspaceGroupId(context.store.db, projectId);
    if (groupId) {
      const bound = context.workspaceGroups.listBindings(groupId)[0]?.rootPath?.trim();
      if (bound) return bound;
    }
  }
  if (!assigneeId) return null;
  const row = context.store.db
    .prepare(
      `SELECT w.root_path AS rootPath
       FROM company_employee_workspaces ew
       JOIN core_workspaces w ON w.id = ew.workspace_id
       WHERE ew.employee_id = ?
       ORDER BY ew.is_default DESC, ew.created_at ASC
       LIMIT 1`,
    )
    .get(assigneeId) as { rootPath?: string } | undefined;
  return row?.rootPath?.trim() || null;
}

let lifecycleTerminalHandler: ((runId: string, outcome: "succeeded" | "failed") => Promise<void>) | null = null;
let startCompanyLoop: ((workItemId: string) => Promise<{ runId: string }>) | null = null;

export function companyLoopWorkItemId(description: string | null | undefined): string | null {
  const match = String(description || "").match(/公司循环任务\s+(work_[0-9a-f-]+)/i);
  return match?.[1] ?? null;
}

export function startScheduledCompanyLoop(workItemId: string): Promise<{ runId: string }> {
  if (!startCompanyLoop) return Promise.reject(new Error("company loop runner is not ready"));
  return startCompanyLoop(workItemId);
}

/** Called by the run broadcaster: lets a finished run hand in its step's output. */
export function notifyCompanyLifecycleRunTerminal(runId: string, outcome: "succeeded" | "failed"): Promise<void> {
  return lifecycleTerminalHandler ? lifecycleTerminalHandler(runId, outcome) : Promise.resolve();
}

function lifecycleDeps(
  context: ForgeDaemonContext,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
): LifecycleDeps {
  return {
    context,
    generate: (prompt, modelProfileId) =>
      generateDraft
        ? generateDraft(prompt, modelProfileId)
        : generateEmployeeDraft(prompt, modelProfileId, { purpose: "document" }),
    requestRun: (workItemId, options) => requestRun(context, workItemId, options),
    applyFlowMove: (moved) => applyFlowMove(context, moved, generateDraft),
    runOutputs: (workItemId) =>
      (getWorkItem(context, workItemId).trace?.outputs || [])
        .map((output: { content?: string }) => String(output.content ?? "").trim())
        .filter(Boolean),
    startResearch: async ({ companyId, projectId, briefId, workItemId }) => {
      const company = context.company.companies.get(companyId);
      ensureCompanyGrantedWorkspaces(context, companyId);
      return startCompanyResearchWorkflow(
        {
          db: context.store.db,
          executionStore: context.executionStore,
          validations: context.validations,
          clock: context.executionClock,
          wakeExecutor: context.wakeExecutor,
          budgetLedger: context.budgetLedger,
          companyName: company?.name,
        },
        {
          companyId,
          projectId,
          workflowId: COMPANY_RESEARCH_WORKFLOW_ID,
          briefId,
          idempotencyKey: `lifecycle:${workItemId}:${briefId}:${Date.now()}`,
        },
      );
    },
    researchStatus: ({ companyId, projectId, briefId }) =>
      getCompanyResearchWorkflowStatus({ db: context.store.db, executionStore: context.executionStore }, { companyId, projectId, briefId }),
    // The lifecycle keeps its own decision record; only the waiting research run is released here.
    // The project-level stage gate is not used: it completes research items, which would end the lifecycle.
    decideResearchGate: ({ projectId, outcome }) => {
      if (!context.executor) return;
      const resumed = resumeWaitsByRef(
        { db: context.store.db, executor: context.executor },
        researchGateWaitRef(projectId),
        { decisionId: newCompanyId("lifecycle_decision"), outcome },
      );
      if (resumed > 0) context.wakeExecutor?.();
    },
    accessDenied: (companyId, employeeId, actor) => employeeAccessDenied(context, companyId, employeeId, actor),
  };
}

function lifecycleActionParam(params: Params): LifecycleAction {
  const value = stringParam(params, "action");
  if (!["pass", "reject", "continue", "drop", "pause", "resume", "reassign", "reopen", "rewind", "revise", "retryChild"].includes(value)) {
    invalidRequest("invalid action");
  }
  return value as LifecycleAction;
}

function materialKindParam(value: unknown): "file" | "link" | "note" {
  if (value !== "file" && value !== "link" && value !== "note") invalidRequest("material kind must be file, link or note");
  return value;
}

function materialsParam(params: Params): Array<{ kind: "file" | "link" | "note"; name: string }> {
  const value = params.materials;
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalidRequest("materials must be an array");
  return value.slice(0, 20).map((entry) => {
    const record = recordParams(entry);
    return { kind: materialKindParam(record.kind), name: stringParam(record, "name") };
  });
}

async function draftWorkArtifacts(
  context: ForgeDaemonContext,
  params: Params,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
) {
  const workItemId = stringParam(params, "workItemId");
  const item = getWorkItem(context, workItemId);
  const tree = context.company.org.tree(String(item.companyId));
  const drafterId = optionalDrafterId(params);
  const employee = drafterId
    ? tree.employees.find((entry) => entry.id === drafterId)
    : undefined;
  if (drafterId && !employee) invalidRequest("drafter not found");
  const position = employee
    ? tree.positions.find((entry) => entry.id === employee.positionId)
    : undefined;
  const drafter = employee
    ? {
        id: employee.id,
        displayName: employee.displayName,
        title: position?.title,
      }
    : null;
  const actorId =
    optionalStringParam(params, "actorId") ?? drafterId ?? item.ownerId;
  if (!actorId) invalidRequest("actorId must be a non-empty string");

  const composed = await composeArtifactDrafts({
    type: item.type,
    title: item.title,
    problem: item.problem,
    expectedOutcome: item.expectedOutcome,
    drafter,
    talent: employee ? await employeeTalentPack(context, employee) : undefined,
    memories: employee
      ? recallEmployeePractice(context.store.db, item.companyId, employee.id)
      : [],
    generate: async (prompt) => {
      const modelProfileId = employee?.profile?.modelProfileId;
      return generateDraft
        ? generateDraft(prompt, modelProfileId)
        : generateEmployeeDraft(prompt, modelProfileId, { purpose: "document" });
    },
  });

  if (item.specVersion == null) {
    context.company.gates.upsertDraft({
      workItemId,
      kind: "spec",
      content: composed.spec,
      actorId,
    });
  }
  if (item.planVersion == null) {
    context.company.gates.upsertDraft({
      workItemId,
      kind: "plan",
      content: composed.plan,
      actorId,
    });
  }

  const latest = getWorkItem(context, workItemId);
  return {
    spec: latest.specDraft ?? composed.spec,
    plan: latest.planDraft ?? composed.plan,
    source: composed.source,
    drafterId: composed.drafterId,
    talentRole: composed.talentRole,
    ...(composed.error ? { error: composed.error } : {}),
  };
}

function draftTimeoutMessage(purpose: "discussion" | "document", timeoutMs: number): string {
  return purpose === "document"
    ? `交稿超时（>${Math.round(timeoutMs / 1000)}s）。可点「重试」，或换一位负责人。`
    : `讨论回复超时（>${Math.round(timeoutMs / 1000)}s）。请稍后再 @，或换一位员工。`;
}

async function generateCompanyDraft(
  prompt: string,
  model?: string,
  timeoutMs = 600_000,
): Promise<string> {
  const config = applyRequestedModel(loadConfig(), model);
  if (!config.model?.apiKey) {
    throw new Error("Model API key not set");
  }
  try {
    const result = await new LlmClient(config.model).chat({
      messages: [{ role: "user", content: prompt }],
      tools: [],
      signal: AbortSignal.timeout(timeoutMs),
    });
    return result.text ?? "";
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/abort|timeout|超时/i.test(detail)) {
      throw new Error(draftTimeoutMessage("document", timeoutMs));
    }
    throw error;
  }
}

/** Discussion / draft text follows the employee runtime (Cursor ask, Forge LLM, …). */
async function generateEmployeeDraft(
  prompt: string,
  modelProfileId?: string,
  options?: { purpose?: "discussion" | "document"; timeoutMs?: number },
): Promise<string> {
  const purpose = options?.purpose ?? "document";
  const timeoutMs = options?.timeoutMs ?? (purpose === "discussion" ? 180_000 : 600_000);
  const runtime = parseEmployeeRuntime(modelProfileId);
  if (runtime.provider === "cursor") {
    ensureCursorDraftPrewarm({ model: runtime.model });
    return generateCursorAskDraft({
      prompt,
      model: runtime.model,
      purpose,
      timeoutMs,
    });
  }
  try {
    return await generateCompanyDraft(
      prompt,
      runtime.provider === "forge" ? runtime.model : forgeDraftModelId(modelProfileId),
      timeoutMs,
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/abort|timeout|超时/i.test(detail) && !detail.includes("超时")) {
      throw new Error(draftTimeoutMessage(purpose, timeoutMs));
    }
    if (runtime.provider === "forge") throw error;
    throw new Error(
      `${runtime.provider} 员工的草稿暂走 Forge 默认模型，但调用失败：${detail}`,
    );
  }
}

function optionalDrafterId(params: Params): string | undefined {
  const value = params.drafterId;
  if (value === undefined || value === null || value === "" || value === "model") {
    return undefined;
  }
  if (typeof value !== "string" || value.trim() === "") {
    invalidRequest("drafterId must be a string");
  }
  return value.trim();
}

/** Display names + models for seeded crew; talent packs come from OPERATING_SEATS by title. */
const OPERATING_CREW = [
  { title: "总裁助理", displayName: "程晚", modelProfileId: "deepseek" },
  { title: "研发负责人", displayName: "林川", modelProfileId: "deepseek" },
  { title: "执行工程师", displayName: "苏衡", modelProfileId: "deepseek-pro" },
  { title: "前端工程师", displayName: "江澄", modelProfileId: "deepseek-pro" },
  { title: "质量负责人", displayName: "沈清", modelProfileId: "deepseek-pro" },
  { title: "产品助理", displayName: "乔麦", modelProfileId: "deepseek" },
  { title: "市场调查员", displayName: "闻启", modelProfileId: "deepseek" },
  { title: "设计师", displayName: "顾言", modelProfileId: "cursor:auto" },
  { title: "高保真还原设计师", displayName: "温砚", modelProfileId: "cursor:auto" },
  { title: "增长运营", displayName: "韩舟", modelProfileId: "deepseek" },
  { title: "客户支持", displayName: "叶宁", modelProfileId: "deepseek" },
  { title: "财务合规", displayName: "沈律", modelProfileId: "deepseek" },
  { title: "视频制作专员", displayName: "映像", modelProfileId: "happywan" },
] as const;

const seedingCrew = new Map<string, Promise<void>>();

async function organizationTree(context: ForgeDaemonContext, companyId: string) {
  return context.company.org.tree(companyId);
}

async function ensureOperatingCrew(context: ForgeDaemonContext, params: Params) {
  const companyId = companyIdParam(params);
  await seedOperatingCrew(context, companyId);
  const workspaceId = optionalStringParam(params, "workspaceId");
  if (workspaceId) {
    grantDefaultWorkspace(context, { companyId, workspaceId });
  }
  return context.company.org.tree(companyId);
}

async function onboardOptions(context: ForgeDaemonContext, companyId: string) {
  context.company.org.ensureOperatingSeats(companyId);
  const tree = context.company.org.tree(companyId);
  const occupied = new Set(
    tree.employees
      .filter((employee) => employee.status === "active")
      .map((employee) => employee.positionId),
  );
  const forgeModels = listModelProfiles().map((model) => ({
    id: model.id,
    name: model.name || model.id,
  }));
  const runtimeModels = await listExternalRuntimeModels(context);
  return {
    positions: tree.positions.map((position) => ({
      id: position.id,
      title: position.title,
      departmentId: position.departmentId,
      occupied: occupied.has(position.id),
      talentTemplateId: talentTemplateIdForSeatTitle(position.title),
    })),
    departments: tree.departments.map((department) => ({
      id: department.id,
      name: department.name,
    })),
    seatCatalog: OPERATING_SEATS.map((seat) => ({
      title: seat.title,
      department: seat.department,
      talentTemplateId: seat.talentTemplateId,
    })),
    talents: await listOnboardTalents(context),
    models: listModelProfiles(),
    runtimes: [
      { id: "forge", label: "Forge 模型", models: forgeModels },
      { id: "cursor", label: "Cursor", models: runtimeModels.cursor },
      { id: "codex", label: "Codex", models: runtimeModels.codex },
      { id: "claude", label: "Claude Code", models: runtimeModels.claude },
    ],
    workspaces: listCoreWorkspaces(context),
    persona: PERSONA_OPTIONS,
  };
}

async function listExternalRuntimeModels(
  context: ForgeDaemonContext,
): Promise<Record<"cursor" | "codex" | "claude", Array<{ id: string; name: string }>>> {
  const empty = { cursor: [], codex: [], claude: [] } as Record<
    "cursor" | "codex" | "claude",
    Array<{ id: string; name: string }>
  >;
  const cwd =
    listCoreWorkspaces(context)[0]?.rootPath
    || process.cwd();
  try {
    const listed = await listRuntimes(cwd);
    for (const provider of listed.providers || []) {
      if (provider.id !== "cursor" && provider.id !== "codex" && provider.id !== "claude") continue;
      empty[provider.id] = (provider.models || [])
        .map((model) => {
          const id = String(model.model || model.id || "").trim();
          if (!id) return null;
          return { id, name: String(model.displayName || model.model || model.id || id) };
        })
        .filter((row): row is { id: string; name: string } => Boolean(row));
    }
  } catch {
    // Keep the runtime selectable even if model probing fails.
  }
  return empty;
}

function openOperatingSeat(context: ForgeDaemonContext, params: Params) {
  const companyId = companyIdParam(params);
  context.company.org.ensureOperatingSeats(companyId);
  return context.company.org.openSeat({
    companyId,
    departmentId: stringParam(params, "departmentId"),
    title: stringParam(params, "title"),
  });
}

function createOrganizationDepartment(context: ForgeDaemonContext, params: Params) {
  const companyId = companyIdParam(params);
  const name = stringParam(params, "name").trim();
  if (!name || name.length > 40) {
    invalidRequest("department name must be 1-40 characters");
  }
  const existing = context.company.org.tree(companyId).departments
    .find((department) => department.name === name);
  if (existing) {
    invalidRequest("department already exists");
  }
  return context.company.org.createDepartment({
    companyId,
    name,
    parentId: optionalStringParam(params, "parentId"),
  });
}

function offboardEmployee(context: ForgeDaemonContext, params: Params) {
  return context.company.org.endEmployment({
    companyId: companyIdParam(params),
    employeeId: stringParam(params, "employeeId"),
  });
}

function setEmployeeAutonomy(context: ForgeDaemonContext, params: Params) {
  return context.company.org.setAutonomyLevel({
    companyId: companyIdParam(params),
    employeeId: stringParam(params, "employeeId"),
    autonomyLevel: desktopAutonomyParam(params),
  });
}

function setEmployeePersona(context: ForgeDaemonContext, params: Params) {
  const raw = params.persona;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalidRequest("persona must be an object");
  const companyId = companyIdParam(params);
  const employeeId = stringParam(params, "employeeId");
  try {
    const persona = context.company.org.setPersona({ companyId, employeeId, persona: raw });
    return { employeeId, persona };
  } catch (error) {
    if (error instanceof Error && error.message === "employee not found") invalidRequest("employee not found");
    throw error;
  }
}

function moveEmployeeDepartment(context: ForgeDaemonContext, params: Params) {
  return context.company.org.moveEmployeeDepartment({
    companyId: companyIdParam(params),
    employeeId: stringParam(params, "employeeId"),
    departmentId: stringParam(params, "departmentId"),
  });
}

async function onboardEmployee(context: ForgeDaemonContext, params: Params) {
  const companyId = companyIdParam(params);
  const talent = await resolveTalentTemplate(
    context,
    stringParam(params, "talentTemplateId"),
  );
  const modelProfileId = resolveModelProfile(optionalModelProfileId(params));
  const workspaces = workspaceGrantsParam(context, params);
  const autonomyLevel = optionalDesktopAutonomyParam(params) ?? 2;
  return context.store.db.transaction(() => {
    const hired = context.company.org.hire({
      companyId,
      displayName: stringParam(params, "displayName"),
      positionId: stringParam(params, "positionId"),
      managerEmployeeId: optionalStringParam(params, "managerEmployeeId"),
      autonomyLevel,
      persona: params.persona,
    });
    const binding = bindEmployeeKit(context, {
      companyId,
      employeeId: hired.id,
      talent,
      modelProfileId,
      workspaces,
    });
    return { ...hired, ...binding };
  })();
}

async function bindEmployee(context: ForgeDaemonContext, params: Params) {
  const companyId = companyIdParam(params);
  const talent = await resolveTalentTemplate(
    context,
    stringParam(params, "talentTemplateId"),
  );
  return bindEmployeeKit(context, {
    companyId,
    employeeId: stringParam(params, "employeeId"),
    talent,
    modelProfileId: resolveModelProfile(optionalModelProfileId(params)),
    workspaces: workspaceGrantsParam(context, params),
  });
}

function bindEmployeeKit(
  context: Pick<ForgeDaemonContext, "company" | "agentProfiles">,
  input: {
    companyId: string;
    employeeId: string;
    talent: ResolvedTalentKit;
    modelProfileId?: string;
    workspaces: ReturnType<typeof workspaceGrantsParam>;
  },
) {
  const published = context.agentProfiles?.createFromTalent({
    source: {
      templateId: input.talent.id,
      name: input.talent.role,
      suggestedSkills: input.talent.skills,
      suggestedTools: input.talent.tools,
      knowledgeRefs: input.talent.knowledgeRefs,
      connectors: input.talent.connectors,
    },
    hired: { skills: input.talent.skills, tools: input.talent.tools },
    model: input.modelProfileId,
  });
  return context.company.org.bindCapability({
    companyId: input.companyId,
    employeeId: input.employeeId,
    talentTemplateId: input.talent.id,
    talentRole: input.talent.role,
    skills: input.talent.skills,
    tools: input.talent.tools,
    modelProfileId: input.modelProfileId,
    systemPrompt: input.talent.systemPrompt,
    methodology: input.talent.methodology,
    qualityGates: input.talent.qualityGates,
    knowledgeRefs: input.talent.knowledgeRefs,
    connectors: input.talent.connectors,
    agentProfileId: published?.profileId,
    agentProfileVersionId: published?.id,
    workspaces: input.workspaces,
  });
}

async function listOnboardTalents(context: ForgeDaemonContext) {
  if (!context.dataDir) return [];
  try {
    const result = await handleListTalentTemplates({}, { dataDir: context.dataDir });
    return result.templates.map((template) => ({
      id: template.id,
      role: template.role,
      category: template.category,
      description: template.description,
      suggestedSkills: template.suggestedSkills ?? [],
      suggestedTools: template.suggestedTools ?? [],
    }));
  } catch {
    return [];
  }
}

type ResolvedTalentKit = {
  id: string;
  role: string;
  skills: string[];
  tools: string[];
  systemPrompt: string;
  methodology: string[];
  qualityGates: string[];
  knowledgeRefs: string[];
  connectors: string[];
};

async function resolveTalentTemplate(
  context: ForgeDaemonContext,
  talentTemplateId: string,
): Promise<ResolvedTalentKit> {
  const talents = await listOnboardTalents(context);
  const found = talents.find((talent) => talent.id === talentTemplateId);
  if (talents.length > 0 && !found) {
    invalidRequest("talent template not found");
  }
  if (context.dataDir) {
    try {
      const result = await handleGetTalentTemplate(
        { templateId: talentTemplateId },
        { dataDir: context.dataDir },
      );
      const template = result.template;
      if (template) {
        return {
          id: template.id,
          role: template.role || talentTemplateId,
          skills: template.suggestedSkills ?? [],
          tools: template.suggestedTools ?? [],
          systemPrompt: template.systemPrompt || "",
          methodology: template.methodology || [],
          qualityGates: template.qualityGates || [],
          knowledgeRefs: template.knowledgeRefs || [],
          connectors: template.connectors || [],
        };
      }
    } catch {
      /* fall through to the list snapshot */
    }
  }
  return {
    id: talentTemplateId,
    role: found?.role || talentTemplateId,
    skills: found?.suggestedSkills ?? [],
    tools: found?.suggestedTools ?? [],
    systemPrompt: "",
    methodology: [],
    qualityGates: [],
    knowledgeRefs: [],
    connectors: [],
  };
}

function optionalModelProfileId(params: Params): string | undefined {
  const value = params.modelProfileId;
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    invalidRequest("modelProfileId must be a string");
  }
  return value.trim();
}

function resolveModelProfile(modelProfileId?: string): string | undefined {
  if (!modelProfileId) return undefined;
  const runtime = parseEmployeeRuntime(modelProfileId);
  if (runtime.provider !== "forge") {
    if (!isEmployeeRuntimeProvider(runtime.provider)) invalidRequest("runtime provider not supported");
    return formatEmployeeRuntime(runtime);
  }
  if (!runtime.model) return undefined;
  const models = listModelProfiles();
  if (
    models.length > 0 &&
    !models.some((model) => model.id === runtime.model || model.name === runtime.model)
  ) {
    invalidRequest("model profile not found");
  }
  return formatEmployeeRuntime(runtime);
}

function listCoreWorkspaces(context: ForgeDaemonContext) {
  const registered = context.store.db.prepare(
    `SELECT id, root_path AS rootPath, label
    FROM core_workspaces
    ORDER BY created_at, id`,
  ).all() as Array<{ id: string; rootPath: string; label: string | null }>;
  const registeredByPath = new Map(
    registered.map((workspace) => [workspace.rootPath, workspace]),
  );
  const byPath = new Map<string, {
    id: string;
    rootPath: string;
    label: string;
  }>();
  for (const project of listSharedProjects()) {
    const cwd = project.cwd.trim();
    if (!isAssignableProjectPath(cwd)) continue;
    const match = registeredByPath.get(cwd);
    byPath.set(cwd, {
      id: match?.id ?? project.id,
      rootPath: cwd,
      label: workspaceDisplayName(cwd, project.name || match?.label || null),
    });
  }
  return [...byPath.values()];
}

function workspaceDisplayName(rootPath: string, label: string | null): string {
  if (label && !label.startsWith("Automation ")) return label;
  return basename(rootPath) || rootPath;
}

function isAssignableProjectPath(rootPath: string): boolean {
  const path = rootPath.trim();
  if (!path || path === ".") return false;
  return !path.includes("/.worktrees/");
}

function resolveListedWorkspaceId(context: ForgeDaemonContext, workspaceId: string) {
  const listed = listCoreWorkspaces(context);
  const direct = listed.find((item) => item.id === workspaceId);
  if (direct) return direct.id;
  const byPath = listed.find((item) => item.rootPath === workspaceId)?.id;
  if (byPath) return byPath;
  // Already-granted automation / core rows can appear in the picker as extras
  // even when they are not in ui.projects — still allow re-saving them.
  return resolveWorkspaceRecord(context, workspaceId)?.id;
}

function resolveWorkspaceRecord(context: ForgeDaemonContext, workspaceId: string) {
  const listed = listCoreWorkspaces(context);
  const hit = listed.find((item) => item.id === workspaceId || item.rootPath === workspaceId);
  if (hit) return hit;
  const row = context.store.db.prepare(
    `SELECT id, root_path AS rootPath, label
    FROM core_workspaces
    WHERE id = ? OR root_path = ?`,
  ).get(workspaceId, workspaceId) as
    | { id: string; rootPath: string; label: string | null }
    | undefined;
  if (!row || !isAssignableProjectPath(row.rootPath)) return undefined;
  return {
    id: row.id,
    rootPath: row.rootPath,
    label: workspaceDisplayName(row.rootPath, row.label),
  };
}

/**
 * Shared Forge projects can be granted/bound by id before they exist in core_workspaces.
 * Research governance, leases, and workspace bindings only accept core rows,
 * so materialize on grant/start/project bind.
 */
function materializeWorkspaceId(context: ForgeDaemonContext, workspaceId: string): string {
  const existing = context.store.db
    .prepare(`SELECT id FROM core_workspaces WHERE id = ?`)
    .get(workspaceId) as { id: string } | undefined;
  if (existing) return existing.id;

  const record = resolveWorkspaceRecord(context, workspaceId);
  if (!record) return workspaceId;
  const byPath = context.store.db
    .prepare(
      `SELECT id FROM core_workspaces
      WHERE root_path = ? OR canonical_root_path = ?
      ORDER BY created_at, id LIMIT 1`,
    )
    .get(record.rootPath, record.rootPath) as { id: string } | undefined;
  if (byPath) return byPath.id;
  if (!context.workspaceGroups || !existsSync(record.rootPath)) return record.id;
  try {
    context.workspaceGroups.registerWorkspace({
      id: record.id,
      rootPath: record.rootPath,
      label: record.label,
    });
    return record.id;
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error);
    const conflict = message.match(/already registered to workspace (\S+)/);
    if (conflict?.[1]) return conflict[1];
    throw error;
  }
}

function ensureCompanyGrantedWorkspaces(context: ForgeDaemonContext, companyId: string): void {
  const grants = context.store.db
    .prepare(
      `SELECT DISTINCT workspace_id AS workspaceId
      FROM company_employee_workspaces
      WHERE company_id = ?`,
    )
    .all(companyId) as Array<{ workspaceId: string }>;
  for (const grant of grants) {
    const materialized = materializeWorkspaceId(context, grant.workspaceId);
    if (materialized === grant.workspaceId) continue;
    context.store.db
      .prepare(
        `UPDATE company_employee_workspaces
        SET workspace_id = ?
        WHERE company_id = ? AND workspace_id = ?`,
      )
      .run(materialized, companyId, grant.workspaceId);
  }
}

function workspaceGrantsParam(context: ForgeDaemonContext, params: Params) {
  const value = params.workspaces;
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalidRequest("workspaces must be an array");
  return value.map((entry) => {
    if (!entry || typeof entry !== "object") {
      invalidRequest("workspace grant must be an object");
    }
    const grant = entry as Record<string, unknown>;
    const workspaceId = typeof grant.workspaceId === "string"
      ? grant.workspaceId.trim()
      : "";
    if (!workspaceId) invalidRequest("workspaceId must be a non-empty string");
    const resolved = resolveListedWorkspaceId(context, workspaceId);
    if (!resolved) invalidRequest("workspace not found");
    const writable = grant.mode === "write" || grant.isDefault === true;
    const env = grant.env === "staging" || grant.env === "prod" ? grant.env : "dev";
    const row: EmployeeWorkspaceGrant = {
      workspaceId: materializeWorkspaceId(context, resolved),
      mode: writable ? "write" : "read",
      isDefault: grant.isDefault === true,
    };
    if (env !== "dev") row.env = env;
    return row;
  });
}

const STARTERS = new Map<string, { roles: string[]; project: string; topic: string }>([
  ["software", { roles: ["产品助理", "研发负责人", "执行工程师", "质量负责人"], project: "数据导出", topic: "评审 CSV 导出需求，明确字段范围、边界条件和验收用例" }],
  ["media", { roles: ["市场调查员", "设计师", "视频制作专员", "增长运营"], project: "首期短视频", topic: "为一分钟产品介绍确定脚本、分镜和交付清单" }],
  ["marketing", { roles: ["市场调查员", "增长运营", "客户支持"], project: "新品推广", topic: "讨论首批目标用户、推广渠道和效果衡量方法" }],
  ["research", { roles: ["市场调查员", "产品助理", "财务合规"], project: "市场研究", topic: "制定竞品调研提纲，列明数据来源与待验证假设" }],
  ["personal", { roles: ["总裁助理", "产品助理"], project: "每周计划", topic: "为本周制定优先级清单和复盘计划" }],
]);

async function createCompany(context: ForgeDaemonContext, name: string, starter?: string) {
  const preset = starter ? STARTERS.get(starter) : undefined;
  if (starter && !preset && starter !== "custom") invalidRequest("unknown starter");
  const created = context.company.companies.create({ name });
  if (context.budgetLedger) {
    ensureCompanyBudgetAccount(context.store.db, {
      companyId: created.id,
      companyName: created.name,
      createdAt: new Date().toISOString(),
      createAccount: (account) => context.budgetLedger!.createAccount(account),
    });
  }
  if (starter === "custom") return created;
  if (!preset) await seedOperatingCrew(context, created.id);
  else {
    await seedOperatingCrewOnce(context, created.id, preset.roles);
    const companyId = created.id;
    const ids = context.company.org.tree(companyId).employees.map((e) => e.id);
    if (ids.length >= 2) {
      context.store.db.transaction(() => {
        const goal = context.company.work.createGoal({ companyId, ownerId: ids[0]!, title: "首次交付" });
        context.company.work.createProject({ companyId, goalId: goal.id, title: preset.project });
        new GatheringService(context.store.db, flowClock).create({
          companyId, place: "meeting_room", topicMode: "fixed", topic: preset.topic,
          hostKind: "human", hostId: "ceo", participantIds: ids, maxRounds: 6,
        });
      })();
    }
  }
  return created;
}

function seedOperatingCrew(context: ForgeDaemonContext, companyId: string) {
  const pending = seedingCrew.get(companyId);
  if (pending) return pending;
  const done = seedOperatingCrewOnce(context, companyId).finally(() => {
    if (seedingCrew.get(companyId) === done) seedingCrew.delete(companyId);
  });
  seedingCrew.set(companyId, done);
  return done;
}

async function seedOperatingCrewOnce(
  context: ForgeDaemonContext,
  companyId: string,
  roles?: string[],
) {
  context.company.org.ensureOperatingSeats(companyId);
  const tree = context.company.org.tree(companyId);
  const occupied = new Set(
    tree.employees
      .filter((employee) => employee.status === "active")
      .map((employee) => employee.positionId),
  );
  const takenNames = new Set(tree.employees.map((employee) => employee.displayName));
  let ownerId = tree.employees.find((employee) => {
    const title = tree.positions.find((position) => position.id === employee.positionId)?.title;
    return title === "研发负责人";
  })?.id;
  const workspaces = defaultCrewWorkspaces(tree);

  for (const crew of OPERATING_CREW) {
    if (roles && !roles.includes(crew.title)) continue;
    const position = tree.positions.find((entry) => entry.title === crew.title);
    if (!position || occupied.has(position.id)) continue;
    const talentTemplateId = talentTemplateIdForSeatTitle(crew.title);
    if (!talentTemplateId) continue;
    const displayName = uniqueCrewName(crew.displayName, takenNames);
    const talent = await resolveTalentTemplate(context, talentTemplateId);
    const modelProfileId = pickCrewModel(crew.modelProfileId);
    let hired: { id: string };
    try {
      hired = context.store.db.transaction(() => {
        const created = context.company.org.hire({
          companyId,
          displayName,
          positionId: position.id,
          managerEmployeeId: crew.title === "研发负责人" || crew.title === "总裁助理" ? undefined : ownerId,
          autonomyLevel: 2,
        });
        bindEmployeeKit(context, {
          companyId,
          employeeId: created.id,
          talent,
          modelProfileId,
          workspaces,
        });
        return created;
      })();
    } catch (error) {
      if (String(error instanceof Error ? error.message : error).includes("occupied")) {
        continue;
      }
      throw error;
    }
    occupied.add(position.id);
    takenNames.add(displayName);
    if (crew.title === "研发负责人") ownerId = hired.id;
  }
}

function uniqueCrewName(preferred: string, taken: Set<string>): string {
  if (!taken.has(preferred)) return preferred;
  for (let index = 2; index < 10; index += 1) {
    const candidate = `${preferred}${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${preferred}-${Date.now().toString(36)}`;
}

function pickCrewModel(preferred: string): string | undefined {
  const runtime = parseEmployeeRuntime(preferred);
  // Keep Cursor/Codex/Claude bindings as-is (e.g. designers need image tools).
  if (runtime.provider !== "forge") {
    return formatEmployeeRuntime(runtime);
  }
  const models = listModelProfiles();
  if (models.length === 0) return undefined;
  const needle = runtime.model || preferred;
  const hit = models.find((model) => model.id === needle || model.name === needle);
  return hit?.id ?? models[0].id;
}

function defaultCrewWorkspaces(
  tree: ReturnType<ForgeDaemonContext["company"]["org"]["tree"]>,
): EmployeeWorkspaceGrant[] {
  for (const employee of tree.employees) {
    const grant = (employee.workspaces || []).find(
      (item) => item.isDefault && item.mode === "write",
    );
    if (grant) return [{ ...grant }];
  }
  return [];
}

function grantDefaultWorkspace(context: ForgeDaemonContext, params: Params) {
  const companyId = companyIdParam(params);
  const workspaceId = stringParam(params, "workspaceId");
  const resolved = resolveListedWorkspaceId(context, workspaceId)
    ?? resolveWorkspaceRecord(context, workspaceId)?.id;
  if (!resolved) invalidRequest("workspace not found");
  const grant: EmployeeWorkspaceGrant = {
    workspaceId: materializeWorkspaceId(context, resolved),
    mode: "write",
    isDefault: true,
  };
  const tree = context.company.org.tree(companyId);
  let updated = 0;
  for (const employee of tree.employees) {
    if (employee.status !== "active") continue;
    const hasDefaultWrite = (employee.workspaces || []).some(
      (item) => item.isDefault && item.mode === "write",
    );
    if (hasDefaultWrite) continue;
    context.company.org.grantWorkspaces({
      companyId,
      employeeId: employee.id,
      workspaces: [...(employee.workspaces || []), grant],
    });
    updated += 1;
  }
  return {
    workspaceId: resolved,
    updated,
    tree: context.company.org.tree(companyId),
  };
}

function bindProjectWorkspaces(context: ForgeDaemonContext, params: Params) {
  const companyId = companyIdParam(params);
  const projectId = stringParam(params, "projectId");
  const workspaceIds = params.workspaceIds;
  if (!Array.isArray(workspaceIds) || workspaceIds.length === 0) {
    invalidRequest("workspaceIds must be a non-empty array");
  }
  const project = context.store.db.prepare(
    `SELECT id, title FROM company_projects WHERE company_id = ? AND id = ?`,
  ).get(companyId, projectId) as { id: string; title: string } | undefined;
  if (!project) invalidRequest("project not found");
  if (!context.workspaceGroups) {
    throw new Error("workspace groups unavailable");
  }
  const group = context.workspaceGroups.createGroup({ name: project.title });
  const boundWorkspaceIds: string[] = [];
  for (const raw of workspaceIds) {
    const workspaceId = typeof raw === "string" ? raw.trim() : "";
    if (!workspaceId) invalidRequest("workspaceIds must be strings");
    const workspace = resolveWorkspaceRecord(context, workspaceId);
    if (!workspace) invalidRequest("workspace not found");
    // Shared Forge projects appear in the picker before core_workspaces has a row.
    // Bindings FK core_workspaces(id), so materialize first (same as employee grants).
    const coreWorkspaceId = materializeWorkspaceId(context, workspace.id);
    const coreRow = context.store.db
      .prepare(`SELECT id FROM core_workspaces WHERE id = ?`)
      .get(coreWorkspaceId) as { id: string } | undefined;
    if (!coreRow) {
      invalidRequest(
        `workspace not registered in core_workspaces: ${workspace.rootPath}`,
      );
    }
    context.workspaceGroups.bindWorkspace({
      groupId: group.id,
      workspaceId: coreWorkspaceId,
      rootPath: workspace.rootPath,
      mode: "write",
    });
    boundWorkspaceIds.push(coreWorkspaceId);
  }
  bindProjectWorkspaceGroup(context.store.db, {
    companyId,
    projectId,
    groupId: group.id,
    createdAt: new Date().toISOString(),
  });
  // Research / requestRun require employee grants inside the project group.
  // Binding the group is the CEO authorization to work there — merge write access.
  const granted = grantProjectGroupWorkspaces(context, companyId, boundWorkspaceIds);
  return { projectId, groupId: group.id, grantedEmployees: granted };
}

function grantProjectGroupWorkspaces(
  context: ForgeDaemonContext,
  companyId: string,
  workspaceIds: string[],
): number {
  const uniqueIds = [...new Set(workspaceIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return 0;
  const tree = context.company.org.tree(companyId);
  let updated = 0;
  for (const employee of tree.employees) {
    if (employee.status !== "active") continue;
    const existing = employee.workspaces || [];
    const byId = new Map(existing.map((grant) => [grant.workspaceId, { ...grant }]));
    let changed = false;
    for (const workspaceId of uniqueIds) {
      const prev = byId.get(workspaceId);
      if (prev?.mode === "write") continue;
      byId.set(workspaceId, {
        workspaceId,
        mode: "write",
        isDefault: prev?.isDefault ?? false,
        ...(prev?.env ? { env: prev.env } : {}),
      });
      changed = true;
    }
    if (!changed && existing.length > 0) continue;
    if (existing.length === 0) {
      const first = byId.get(uniqueIds[0]!);
      if (first) first.isDefault = true;
      changed = true;
    }
    if (!changed) continue;
    context.company.org.grantWorkspaces({
      companyId,
      employeeId: employee.id,
      workspaces: [...byId.values()],
    });
    updated += 1;
  }
  return updated;
}

function ceoBrief(context: ForgeDaemonContext, companyId: string) {
  const company = context.company.companies.get(companyId);
  const snapshot = dashboard(context, companyId);
  const employees = context.company.org.tree(companyId).employees;
  return buildCeoBrief({
    companyName: company.name,
    dashboard: snapshot,
    employees,
  });
}

async function requestRun(
  context: ForgeDaemonContext,
  workItemId: string,
  options?: { ownerDirective?: string },
) {
  if (context.store.db.prepare(`SELECT 1 FROM company_work_items w JOIN company_projects p ON p.id = w.project_id WHERE w.id = ? AND p.state = 'completed'`).get(workItemId)) throw new Error("project is completed");
  const anchor = context.company.gates.assertLinkedRunAllowed(
    workItemId,
    companyRunAnchorOptions(context, workItemId),
  );
  const item = getWorkItem(context, workItemId);
  if (!item.assigneeId) {
    throw new Error("work item has no assignee");
  }
  assertNoActiveRun(context, workItemId);
  const employee = context.company.org.tree(item.companyId).employees
    .find((entry) => entry.id === item.assigneeId);
  let grant = employee?.workspaces.find((row) => row.isDefault && row.mode === "write");
  if (item.projectId && context.workspaceGroups) {
    const groupId = getProjectWorkspaceGroupId(context.store.db, item.projectId);
    if (groupId) {
      const groupIds = context.workspaceGroups.listBindings(groupId)
        .map((binding) => binding.workspaceId);
      const picked = pickProjectWriteGrant(employee?.workspaces || [], groupIds);
      if (!picked) {
        throw new Error("assignee has no write workspace in the project group");
      }
      grant = picked;
    }
  }
  if (!grant) {
    throw new Error("assignee has no default write workspace");
  }
  const workspace = resolveWorkspaceRecord(context, grant.workspaceId);
  if (!workspace) {
    throw new Error("workspace not found");
  }
  const artifacts = context.company.work.listArtifacts(workItemId);
  const accepted = (kind: "intent" | "spec" | "plan") =>
    artifacts.find((row) => row.kind === kind && row.status === "accepted")?.content;
  const capability = await employeeCapabilityFor(context, employee);
  const figmaGate = await maybeGateFigmaAuth(context, item, capability, workspace.rootPath);
  if (figmaGate) return figmaGate;
  const memories = recallEmployeePractice(
    context.store.db,
    item.companyId,
    item.assigneeId,
  );
  const flowStep = currentFlowStepBrief(context, workItemId);
  const discussion = discussionLines(context, workItemId, 10);
  const acceptedPlan = accepted("plan");
  const ownerDirective = String(options?.ownerDirective || "").trim();
  const requestedDaemonTools = filterDaemonToolsForVideoRoute(
    (capability.tools ?? []).filter(
      (name): name is string => typeof name === "string" && name.trim().length > 0,
    ),
    capability.modelProfileId,
  );
  const capabilityForRun = {
    ...capability,
    tools: requestedDaemonTools,
  };
  const runMessageInput = {
    workType: item.type,
    title: item.title,
    assigneeName: employee?.displayName ?? item.assigneeId,
    talentRole: capability.role || employee?.profile?.talentRole,
    intent: accepted("intent") ?? item.problem,
    spec: accepted("spec") ?? "",
    plan: acceptedPlan ?? (anchor?.kind === "plan" ? anchor.content : ""),
    capability: capabilityForRun,
    memories,
    ...(flowStep ? { flowStep } : {}),
    ...(discussion.length ? { discussion } : {}),
    ...(ownerDirective ? { ownerDirective } : {}),
  };
  const runHeadline = buildCompanyRunHeadline(runMessageInput);
  const persona = buildCompanyEmployeePersona({
    displayName: employee?.displayName,
    capability: capabilityForRun,
  });
  const chatRuntime = employeeChatRuntime(capability.modelProfileId);
  const spec = runRequestToRunSpec(
    {
      cwd: workspace.rootPath,
      message: buildCompanyRunMessage(runMessageInput),
      autoApply: companyRunAutoApply(employee?.autonomyLevel, grant.env),
      companyWorkItemId: workItemId,
      automationRun: { name: item.title, preview: runHeadline },
      // Always digital-employee identity for company runs — never the「租用人才」path.
      personaExpected: true,
      ...(persona.prompt ? { personaPrompt: persona.prompt } : {}),
      ...(persona.label ? { personaLabel: persona.label } : {}),
      ...(chatRuntime ? { runtime: chatRuntime } : {}),
      ...(requestedDaemonTools.length ? { requestedDaemonTools } : {}),
    },
    { runId: () => randomUUID(), correlationId: () => randomUUID() },
  );
  spec.objective = ownerDirective
    ? `按负责人要求：${ownerDirective}`.slice(0, 200)
    : item.title;
  spec.requestedBy = { kind: "employee", id: item.assigneeId };
  spec.actingSubject = {
    kind: "agent_profile",
    id: capability.agentProfileId || "forge-default",
  };
  spec.policyContext = {
    companyWorkItemId: workItemId,
    employeeId: item.assigneeId,
    ...(capability.agentProfileVersionId
      ? { profileVersionId: capability.agentProfileVersionId }
      : {}),
  };
  const accountId = getCompanyBudgetAccountId(context.store.db, item.companyId);
  if (accountId && context.budgetLedger) {
    if (!companyBudgetAllowsRun(context.budgetLedger.balance(accountId))) {
      throw new Error("company budget exhausted");
    }
    spec.budgetAccountId = accountId;
  }
  if (existsSync(workspace.rootPath)) {
    for (const artifact of artifacts) {
      persistWorkArtifactFile({ workspaceRoot: workspace.rootPath }, artifact, context.store.db);
    }
  }
  // Take the write lease before the run exists: on a conflict nothing is
  // queued, so two runs never write the same workspace.
  let leased = false;
  if (context.workspaceLeases && existsSync(workspace.rootPath)) {
    try {
      context.workspaceLeases.acquire({
        workspaceId: workspace.id,
        runId: spec.id,
        mode: "write",
        rootPath: workspace.rootPath,
        expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
      });
      leased = true;
    } catch (caught) {
      if (
        caught instanceof Error &&
        caught.name === "WorkspaceConflictError" &&
        !caught.message.includes("does not match registered")
      ) {
        throw new Error("workspace write lease conflict");
      }
    }
  }
  let created: ReturnType<typeof createLinkedCompanyRun>;
  try {
    created = createLinkedCompanyRun(spec, context, spec.correlationId);
  } catch (error) {
    if (leased) context.workspaceLeases?.releaseByRunId(spec.id, "run not created");
    throw error;
  }
  if (
    capability.agentProfileId &&
    capability.agentProfileVersionId &&
    context.agentProfiles
  ) {
    context.agentProfiles.resolveSnapshot({
      profileId: capability.agentProfileId,
      profileVersionId: capability.agentProfileVersionId,
      runId: created.runId,
    });
  }
  return {
    workItemId,
    ...(anchor ? { planArtifactId: anchor.id } : {}),
    runId: created.runId,
  };
}

async function maybeGateFigmaAuth(
  context: ForgeDaemonContext,
  item: WorkItemRow,
  capability: { skills?: string[]; modelProfileId?: string },
  workspaceRoot: string,
): Promise<{ workItemId: string; gated: true; reason: string } | null> {
  if (!hasUiRestoreFigmaSkill(capability.skills)) return null;
  const runtime = parseEmployeeRuntime(capability.modelProfileId);
  if (runtime.provider !== "cursor") return null;
  if (!workspaceRoot || !existsSync(workspaceRoot)) return null;
  const status = await probeCursorFigmaAuth(workspaceRoot);
  if (status === "authorized") return null;

  const binding = flowService(context).binding(item.id);
  const flow = flowService(context).itemFlow(item.id);
  const step = flow?.steps.find((entry) => entry.id === binding?.stepId);
  if (!binding || !step) return null;

  const lifecycle = new LifecycleStore(context.store.db, flowClock);
  const latest = lifecycle.latest(item.id, step.id);
  if (!(latest?.status === "waiting" && waitingForFigmaAuth(latest.bodyMd || ""))) {
    const style = latest?.returnReason
      ? parseSelectedStyleTheme(latest.returnReason)
      : null;
    lifecycle.addOutput({
      companyId: item.companyId,
      workItemId: item.id,
      stepId: step.id,
      stepSeq: binding.seq,
      status: "waiting",
      title: step.output?.name || step.name || "UI设计稿",
      bodyMd: buildFigmaAuthGateBody({ style }),
      sourceKind: "manual",
      createdBy: "system",
    });
  }
  context.store.db
    .prepare(`UPDATE company_work_items SET state = 'waiting_approval', updated_at = ? WHERE id = ?`)
    .run(flowClock.now(), item.id);
  return { workItemId: item.id, gated: true, reason: "figma_auth_required" };
}

function assertNoActiveRun(context: ForgeDaemonContext, workItemId: string) {
  const links = context.store.db
    .prepare(
      `SELECT run_id AS runId FROM company_run_links
      WHERE work_item_id = ? AND TRIM(run_id) <> ''`,
    )
    .all(workItemId) as Array<{ runId: string }>;
  for (const { runId } of links) {
    const run = context.executionStore.getRun(runId);
    if (run && !isTerminalRunState(run.state)) {
      throw new Error("work item already has an active run");
    }
  }
}

export async function previewCompanyApprovalForRun(
  context: Pick<ForgeDaemonContext, "store" | "company"> & { dataDir?: string },
  runId: string,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
): Promise<{
  workItemId: string;
  reviewerId: string;
  reviewerName?: string;
  runId?: string;
  recommendation: "approved" | "rejected" | null;
  summary: string;
  findings: string[];
  source: "employee" | "unavailable";
  talentRole: string;
  createdAt?: string;
} | null> {
  const link = context.store.db.prepare(
    `SELECT work_item_id AS workItemId FROM company_run_links
    WHERE run_id = ? AND TRIM(run_id) <> ''
    ORDER BY created_at DESC, id DESC LIMIT 1`,
  ).get(runId) as { workItemId: string } | undefined;
  if (!link) return null;
  const item = getWorkItem(context, link.workItemId);
  if (!["submitted", "waiting_approval", "verifying"].includes(item.state)) {
    return null;
  }
  return previewApproval(context, link.workItemId, generateDraft);
}

async function previewApproval(
  context: Pick<ForgeDaemonContext, "store" | "company"> & { dataDir?: string },
  workItemId: string,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
) {
  const item = getWorkItem(context, workItemId);
  if (!["submitted", "waiting_approval", "verifying"].includes(item.state)) {
    throw new Error("work item is not a submission");
  }
  const runId = item.runIds?.[item.runIds.length - 1];
  const existing = readLatestPreview(context, workItemId);
  if (
    existing
    && existing.schemaVersion === REVIEW_PREVIEW_SCHEMA
    && (!runId || existing.runId === runId)
  ) {
    return { workItemId, ...existing };
  }
  const tree = context.company.org.tree(item.companyId);
  const reviewerId = pickDefaultReviewerId({
    employees: tree.employees,
    positions: tree.positions,
    assigneeId: item.assigneeId,
    ownerId: item.ownerId,
  });
  if (!reviewerId || reviewerId === item.assigneeId) {
    throw new Error("executor cannot approve own work");
  }
  const employee = tree.employees.find((entry) => entry.id === reviewerId);
  if (!employee) throw new Error("reviewer not found");
  const position = tree.positions.find((entry) => entry.id === employee.positionId);
  const artifacts = context.company.work.listArtifacts(workItemId);
  const accepted = (kind: "intent" | "spec" | "plan") =>
    artifacts.find((row) => row.kind === kind && row.status === "accepted")?.content ?? "";
  const composed = await composeReviewPreview({
    title: item.title,
    problem: item.problem,
    expectedOutcome: item.expectedOutcome,
    spec: accepted("spec"),
    plan: accepted("plan"),
    workType: item.type,
    resultExcerpt: reviewResultExcerpt(item),
    workspaceFiles: item.trace?.workspaceFiles?.map((file) => file.path) || [],
    runId,
    reviewer: {
      id: employee.id,
      displayName: employee.displayName,
      title: position?.title,
    },
    talent: await employeeTalentPack(context, employee),
    memories: recallEmployeePractice(context.store.db, item.companyId, employee.id),
    generate: async (prompt) => {
      const modelProfileId = employee.profile?.modelProfileId;
      return generateDraft
        ? generateDraft(prompt, modelProfileId)
        : generateEmployeeDraft(prompt, modelProfileId, { purpose: "document" });
    },
  });
  const decision = composed.recommendation === "rejected"
    ? "preview_reject"
    : composed.recommendation === "approved"
      ? "preview_approve"
      : "preview_failed";
  context.store.db.prepare(
    `INSERT INTO company_decisions
      (id, company_id, work_item_id, employee_id, decision, reason, version,
        created_at, updated_at)
    VALUES
      (@id, @companyId, @workItemId, @employeeId, @decision, @reason, @version,
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
  ).run({
    id: newCompanyId("decision"),
    companyId: item.companyId,
    workItemId,
    employeeId: reviewerId,
    decision,
    reason: encodeReviewPreviewReason({ ...composed, runId }),
    version: 1,
  });
  return {
    ...composed,
    workItemId,
    reviewerName: employee.displayName,
    runId,
  };
}

type EmployeeCapabilityContext = Pick<ForgeDaemonContext, "store" | "company"> & {
  dataDir?: string;
  agentProfiles?: ForgeDaemonContext["agentProfiles"];
};

async function employeeTalentPack(
  context: EmployeeCapabilityContext,
  employee: {
    id?: string;
    companyId?: string;
    profile?: Parameters<typeof resolveEmployeeCapability>[0];
  },
) {
  return toDraftTalentPack(await employeeCapabilityFor(context, employee));
}

/** Persona block for company runs — same shape research branches inject. */
export function buildCompanyEmployeePersona(input: {
  displayName?: string | null;
  capability: {
    role?: string;
    skills?: string[];
    methodology?: string[];
    qualityGates?: string[];
    systemPrompt?: string;
  };
}): { prompt?: string; label?: string } {
  const name = String(input.displayName || "").trim();
  const role = String(input.capability.role || "").trim();
  const skills = (input.capability.skills || []).map((s) => String(s || "").trim()).filter(Boolean);
  const methodology = (input.capability.methodology || []).map((s) => String(s || "").trim()).filter(Boolean);
  const qualityGates = (input.capability.qualityGates || []).map((s) => String(s || "").trim()).filter(Boolean);
  const systemPrompt = String(input.capability.systemPrompt || "").trim();
  const parts = [
    role ? `人才包角色：${role}` : "",
    skills.length ? `技能包：${skills.join("、")}` : "",
    qualityGates.length ? `质量门：${qualityGates.join("；")}` : "",
    methodology.length ? `方法论：${methodology.join("；")}` : "",
    systemPrompt ? `\n${systemPrompt}` : "",
  ].filter(Boolean);
  const prompt = parts.join("\n").trim();
  const label = [name, role].filter(Boolean).join(" · ") || undefined;
  return { ...(prompt ? { prompt } : {}), ...(label ? { label } : {}) };
}

async function employeeCapabilityFor(
  context: EmployeeCapabilityContext,
  employee?: {
    id?: string;
    companyId?: string;
    profile?: Parameters<typeof resolveEmployeeCapability>[0];
  } | null,
) {
  const capability = resolveEmployeeCapability(employee?.profile);
  if (!capabilityNeedsTemplateFill(capability) || !employee?.profile?.talentTemplateId) {
    return ensureEmployeeAgentProfile(context, employee, capability);
  }
  if (!context.dataDir) {
    return ensureEmployeeAgentProfile(context, employee, capability);
  }
  try {
    const result = await handleGetTalentTemplate(
      { templateId: employee.profile.talentTemplateId },
      { dataDir: context.dataDir },
    );
    const template = result.template;
    if (!template) return ensureEmployeeAgentProfile(context, employee, capability);
    return ensureEmployeeAgentProfile(context, employee, {
      ...capability,
      role: template.role || capability.role,
      skills: capability.skills.length ? capability.skills : template.suggestedSkills || [],
      tools: capability.tools.length ? capability.tools : template.suggestedTools || [],
      qualityGates: template.qualityGates || [],
      methodology: template.methodology || [],
      systemPrompt: template.systemPrompt || "",
      knowledgeRefs: template.knowledgeRefs || capability.knowledgeRefs,
      connectors: template.connectors || capability.connectors,
    });
  } catch {
    return ensureEmployeeAgentProfile(context, employee, capability);
  }
}

function ensureEmployeeAgentProfile(
  context: Pick<ForgeDaemonContext, "company"> & {
    agentProfiles?: ForgeDaemonContext["agentProfiles"];
  },
  employee: {
    id?: string;
    companyId?: string;
    profile?: { talentTemplateId?: string } | null;
  } | null | undefined,
  capability: ReturnType<typeof resolveEmployeeCapability>,
) {
  if (capability.agentProfileId || !employee?.id || !employee.companyId || !context.agentProfiles) {
    return capability;
  }
  if (!employee.profile?.talentTemplateId) return capability;
  const published = context.agentProfiles.createFromTalent({
    source: {
      templateId: employee.profile.talentTemplateId,
      name: capability.role || employee.profile.talentTemplateId,
      suggestedSkills: capability.skills,
      suggestedTools: capability.tools,
      knowledgeRefs: capability.knowledgeRefs,
      connectors: capability.connectors,
    },
    hired: { skills: capability.skills, tools: capability.tools },
    model: capability.modelProfileId,
  });
  const current = context.company.org.tree(employee.companyId).employees
    .find((entry) => entry.id === employee.id);
  context.company.org.bindCapability({
    companyId: employee.companyId,
    employeeId: employee.id,
    talentTemplateId: employee.profile.talentTemplateId,
    talentRole: capability.role || employee.profile.talentTemplateId,
    skills: capability.skills,
    tools: capability.tools,
    modelProfileId: capability.modelProfileId,
    systemPrompt: capability.systemPrompt,
    methodology: capability.methodology,
    qualityGates: capability.qualityGates,
    agentProfileId: published.profileId,
    agentProfileVersionId: published.id,
    workspaces: current?.workspaces || [],
  });
  return {
    ...capability,
    agentProfileId: published.profileId,
    agentProfileVersionId: published.id,
  };
}

function pauseWorkItemForFix(context: ForgeDaemonContext, params: Params) {
  const workItemId = stringParam(params, "workItemId");
  const reason = stringParam(params, "reason");
  const item = getWorkItem(context, workItemId);
  const fix = context.company.work.pauseForFix({
    workItemId,
    reason,
    ownerId: stringParam(params, "ownerId"),
  });
  rememberAssigneeLesson(context, item, "gate", reason);
  return fix;
}

function rememberAssigneeLesson(
  context: Pick<ForgeDaemonContext, "store">,
  item: { companyId: string; id: string; assigneeId?: string | null; title?: string },
  kind: "lesson" | "gate",
  content: string,
) {
  if (!item.assigneeId) return;
  const note = practiceNote(item.title, content);
  if (!note) return;
  rememberEmployeePractice(context.store.db, { now: () => new Date().toISOString() }, {
    companyId: item.companyId,
    employeeId: item.assigneeId,
    kind,
    content: note,
    sourceWorkItemId: item.id,
  });
}

function readLatestPreview(
  context: Pick<ForgeDaemonContext, "store" | "company">,
  workItemId: string,
) {
  const row = context.store.db.prepare(
    `SELECT employee_id AS reviewerId, reason, created_at AS createdAt
    FROM company_decisions
    WHERE work_item_id = ? AND decision LIKE 'preview_%'
    ORDER BY created_at DESC, id DESC
    LIMIT 1`,
  ).get(workItemId) as { reviewerId: string; reason: string; createdAt: string } | undefined;
  if (!row) return null;
  const decoded = decodeReviewPreviewReason(row.reason);
  if (!decoded) return null;
  const treeEmployee = (() => {
    try {
      const item = context.store.db.prepare(
        "SELECT company_id AS companyId FROM company_work_items WHERE id = ?",
      ).get(workItemId) as { companyId: string } | undefined;
      if (!item) return undefined;
      return context.company.org.tree(item.companyId).employees
        .find((entry) => entry.id === row.reviewerId);
    } catch {
      return undefined;
    }
  })();
  return {
    reviewerId: row.reviewerId,
    reviewerName: treeEmployee?.displayName,
    runId: decoded.runId ?? undefined,
    schemaVersion: decoded.schemaVersion,
    recommendation: decoded.recommendation,
    summary: decoded.summary,
    findings: decoded.findings,
    source: decoded.source,
    talentRole: decoded.talentRole,
    createdAt: row.createdAt,
  };
}

function reviewResultExcerpt(item: ReturnType<typeof getWorkItem>): string {
  const reports = (item.trace?.outputs || [])
    .filter((output) => output.content?.trim())
    .map((output) => String(output.content).trim().slice(0, 4000));
  return reports.join("\n\n").slice(0, 8000);
}

async function decideApproval(
  context: ForgeDaemonContext,
  params: Params,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
) {
  const workItemId = stringParam(params, "workItemId");
  const actorId = stringParam(params, "actorId");
  const item = getWorkItem(context, workItemId);
  if (!["submitted", "waiting_approval", "verifying"].includes(item.state)) {
    throw new Error("work item is not a submission");
  }
  if (item.assigneeId === actorId) {
    throw new Error("executor cannot approve own work");
  }
  const decision = approvalDecisionParam(params);
  const reason = decision === "rejected"
    ? stringParam(params, "reason")
    : optionalReasonParam(params);
  const result = {
    id: newCompanyId("decision"),
    companyId: item.companyId,
    workItemId,
    employeeId: actorId,
    decision,
    reason,
    version: 1,
  };
  const decidedRunId = item.runIds?.[item.runIds.length - 1] ?? null;
  context.store.db.transaction(() => {
    context.store.db.prepare(
      `INSERT INTO company_decisions
        (id, company_id, work_item_id, employee_id, decision, reason, version, run_id,
          created_at, updated_at)
      VALUES
        (@id, @companyId, @workItemId, @employeeId, @decision, @reason, @version, @runId,
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`,
    ).run({ ...result, runId: decidedRunId });
    if (decision === "rejected" || reason) {
      rememberAssigneeLesson(
        context,
        item,
        decision === "approved" ? "lesson" : "gate",
        reason || item.title,
      );
    }
  })();
  const latestRunId = item.runIds?.[item.runIds.length - 1];
  const flowRunSeq = latestRunId ? context.company.gates.runStepSeq(latestRunId) : null;
  if (flowRunSeq !== null) {
    if (decision === "approved" && latestRunId) {
      context.company.gates.recordAcceptance(latestRunId, reason || "独立验收通过");
    }
    // The decision applies to the step the run belonged to; a moved item rejects it.
    const moved = flowService(context).advance({
      workItemId,
      outcome: decision === "approved" ? "pass" : "reject",
      actorId,
      expectedSeq: flowRunSeq,
      reason: reason ?? undefined,
    });
    if (moved) {
      return { ...result, flow: await applyFlowMove(context, moved, generateDraft) };
    }
  } else if (decision === "approved") {
    const runId = latestRunId;
    if (runId) {
      context.company.gates.recordAcceptance(
        runId,
        reason || "独立验收通过",
      );
    }
    await completeAndWakeParents(context, workItemId);
    return { ...result, state: getWorkItem(context, workItemId).state };
  }
  const fixWorkItem = context.company.work.pauseForFix({
    workItemId,
    reason: reason || item.title,
    ownerId: item.assigneeId || item.ownerId,
  });
  return {
    ...result,
    state: "blocked",
    fixWorkItem: {
      id: fixWorkItem.id,
      title: fixWorkItem.title,
      parentId: workItemId,
    },
  };
}

function listApprovals(context: ForgeDaemonContext, companyId: string) {
  const pending = context.store.db.prepare(
    `${workItemSelect()}
    WHERE company_id = ? AND state = 'waiting_approval'
    ORDER BY updated_at DESC LIMIT 20`,
  ).all(companyId) as Array<{ id: string }>;
  const decisions = context.store.db.prepare(
    `SELECT decision.id, decision.company_id AS companyId,
      decision.work_item_id AS workItemId, decision.employee_id AS employeeId,
      decision.decision, decision.reason, decision.version,
      decision.created_at AS createdAt, item.title
    FROM company_decisions AS decision
    JOIN company_work_items AS item ON item.id = decision.work_item_id
    WHERE decision.company_id = ? AND decision.decision IN ('approved', 'rejected')
    ORDER BY decision.created_at DESC LIMIT 20`,
  ).all(companyId);
  return {
    pending: pending.map((item) => ({
      ...item,
      preview: readLatestPreview(context, item.id),
    })),
    decisions,
  };
}

function dashboard(context: ForgeDaemonContext, companyId: string) {
  return {
    ...baseDashboard(context, companyId),
    employeeScorecards: buildEmployeeScorecards(context.store.db, companyId),
  };
}

function baseDashboard(context: ForgeDaemonContext, companyId: string) {
  context.company.companies.get(companyId);
  // Gate labels only. Skip the per-run event scan that recovers written file paths.
  const workItems = listWorkItems(context, companyId, { includeWorkspaceFiles: false });
  const goals = listGoals(context, companyId);
  const projects = listProjects(context, companyId);
  const pendingApprovals = (context.store.db.prepare(
    `SELECT COUNT(*) AS count FROM company_work_items
    WHERE company_id = ? AND state = 'waiting_approval'`,
  ).get(companyId) as { count: number }).count;
  const accountId = getCompanyBudgetAccountId(context.store.db, companyId);
  const balance = accountId && context.budgetLedger
    ? context.budgetLedger.balance(accountId)
    : undefined;
  return buildCompanyDashboard({
    companyId,
    employees: context.company.org.tree(companyId).employees.length,
    goals,
    projects,
    workItems,
    pendingApprovals,
    ...(accountId && balance
      ? {
        budget: {
          accountId,
          currency: balance.currency,
          ...(balance.availableMinor != null
            ? { availableMinor: Number(balance.availableMinor) }
            : {}),
          ...(balance.hardLimitMinor != null
            ? { hardLimitMinor: Number(balance.hardLimitMinor) }
            : {}),
        },
      }
      : {}),
  });
}

function listEmployees(context: ForgeDaemonContext, companyId: string) {
  context.company.companies.get(companyId);
  return context.store.db.prepare(
    `SELECT employee.id, employee.company_id AS companyId,
      employee.display_name AS displayName, employee.version,
      employment.position_id AS positionId, employment.status,
      employment.autonomy_level AS autonomyLevel
    FROM company_employees AS employee
    JOIN company_employments AS employment
      ON employment.company_id = employee.company_id
      AND employment.employee_id = employee.id
    WHERE employee.company_id = ?
    ORDER BY employee.created_at, employee.id`,
  ).all(companyId);
}

function listGoals(context: ForgeDaemonContext, companyId: string) {
  context.company.companies.get(companyId);
  return context.store.db.prepare(
    `SELECT id, company_id AS companyId, title, owner_id AS ownerId, version
    FROM company_goals WHERE company_id = ? ORDER BY created_at, id`,
  ).all(companyId) as Array<{ id: string; title: string }>;
}

function listProjects(context: ForgeDaemonContext, companyId: string) {
  context.company.companies.get(companyId);
  return context.store.db.prepare(
    `SELECT id, company_id AS companyId, goal_id AS goalId, title, version, state, flow_id AS flowId
    FROM company_projects WHERE company_id = ? ORDER BY created_at, id`,
  ).all(companyId) as Array<{ id: string }>;
}

function listWorkItems(
  context: ForgeDaemonContext,
  companyId: string,
  options?: { includeWorkspaceFiles?: boolean },
) {
  context.company.companies.get(companyId);
  const items = context.store.db.prepare(
    `${workItemSelect()} WHERE company_id = ? ORDER BY updated_at DESC, created_at DESC, id DESC`,
  ).all(companyId) as WorkItemRow[];
  return items.map((item) => enrichWorkItem(context, item, options));
}

function getWorkItem(context: Pick<ForgeDaemonContext, "store">, workItemId: string) {
  const item = context.store.db.prepare(
    `${workItemSelect()} WHERE id = ?`,
  ).get(workItemId) as WorkItemRow | undefined;
  if (!item) throw new Error("work item not found");
  return enrichWorkItem(context, item);
}

function workItemSelect(): string {
  return `SELECT id, company_id AS companyId, goal_id AS goalId,
    project_id AS projectId, parent_id AS parentId, type, title, problem,
    expected_outcome AS expectedOutcome, owner_id AS ownerId,
    assignee_id AS assigneeId, state, risk,
    autonomy_level AS autonomyLevel, version,
    created_at AS createdAt, updated_at AS updatedAt
  FROM company_work_items`;
}

type WorkItemRow = {
  type?: string;
  id: string;
  companyId: string;
  goalId?: string | null;
  projectId?: string | null;
  parentId?: string | null;
  title: string;
  problem: string;
  expectedOutcome: string;
  ownerId: string;
  assigneeId: string | null;
  state: string;
  runIds?: string[];
};

type CurrentGate =
  | "缺 spec"
  | "缺 plan"
  | "执行中"
  | "待验收"
  | "已完成"
  | "已驳回待修"
  | "执行失败待修"
  | "等待输入";

function enrichWorkItem(
  context: Pick<ForgeDaemonContext, "store">,
  item: WorkItemRow,
  options?: { includeWorkspaceFiles?: boolean },
) {
  const trace = buildDeliveryTrace(context.store.db, item.id, {
    includeWorkspaceFiles: options?.includeWorkspaceFiles !== false,
  });
  const { specVersion, planVersion, runIds } = trace;
  const specDraft = latestArtifactContent(context, item.id, "spec");
  const planDraft = latestArtifactContent(context, item.id, "plan");
  const openFix = findOpenFixChild(context, item.id);
  const researchBriefId = item.type === "research"
    ? latestReadyBriefId(context, item.companyId, item.id)
    : undefined;

  return {
    ...item,
    ...(researchBriefId ? { researchBriefId } : {}),
    ...(specVersion === undefined ? {} : { specVersion }),
    ...(planVersion === undefined ? {} : { planVersion }),
    ...(specDraft === undefined ? {} : { specDraft }),
    ...(planDraft === undefined ? {} : { planDraft }),
    ...(openFix ? { openFix } : {}),
    currentGate: currentGate(context, { ...item, specVersion, planVersion }, trace),
    ...flowView(context, item),
    runIds,
    trace,
  };
}

/** Where the item sits in its project's flow, for the board and step actions. */
function flowView(context: Pick<ForgeDaemonContext, "store">, item: WorkItemRow) {
  if (!item.projectId) return {};
  const flows = flowService(context);
  // Subtasks follow their parent's step and are not moved through the flow.
  if (flows.isSplitChild(item.id)) return { splitOf: item.parentId ?? null };
  const flow = flows.itemFlow(item.id);
  if (!flow) return {};
  const binding = flows.binding(item.id);
  const step = binding ? flow.steps.find((entry) => entry.id === binding.stepId) : undefined;
  const split = binding ? flows.splitStatus(item.id) : null;
  return {
    flow: {
      ...(split ? { split } : {}),
      flowId: flow.id,
      flowName: flow.name,
      flowVersion: flow.version,
      stepId: step?.id ?? null,
      stepName: step?.name ?? null,
      seq: binding?.seq ?? 0,
      handoff: step?.handoff.kind ?? null,
      canReject: Boolean(step?.onReject),
      terminal: Boolean(step?.terminal),
      steps: flow.steps.map((entry) => ({ id: entry.id, name: entry.name, terminal: Boolean(entry.terminal) })),
    },
  };
}

/** Latest ready research brief for a work item; lets the UI start a feasibility workflow. */
function latestReadyBriefId(
  context: Pick<ForgeDaemonContext, "store">,
  companyId: string,
  workItemId: string,
): string | undefined {
  const row = context.store.db
    .prepare(
      `SELECT id FROM company_research_briefs
        WHERE company_id = ? AND work_item_id = ? AND ready = 1
        ORDER BY version DESC LIMIT 1`,
    )
    .get(companyId, workItemId) as { id: string } | undefined;
  return row?.id;
}

function latestArtifactContent(
  context: Pick<ForgeDaemonContext, "store">,
  workItemId: string,
  kind: "spec" | "plan",
): string | undefined {
  const row = context.store.db
    .prepare(
      `SELECT content
      FROM company_work_artifacts
      WHERE work_item_id = ? AND kind = ?
      ORDER BY CASE status WHEN 'draft' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END,
        version DESC
      LIMIT 1`,
    )
    .get(workItemId, kind) as { content: string } | undefined;
  return row?.content;
}

function currentGate(
  context: Pick<ForgeDaemonContext, "store">,
  item: WorkItemRow & { specVersion?: number; planVersion?: number },
  trace?: { runs?: Array<{ state?: string }> },
): CurrentGate {
  if (item.state === "accepted" || item.state === "completed") return "已完成";
  if (item.state === "blocked") {
    const rejected = context.store.db.prepare(
      `SELECT 1 AS ok FROM company_decisions
      WHERE work_item_id = ? AND decision = 'rejected' LIMIT 1`,
    ).get(item.id) as { ok: number } | undefined;
    return rejected ? "已驳回待修" : "执行失败待修";
  }
  if (item.specVersion === undefined) return "缺 spec";
  if (item.planVersion === undefined) return "缺 plan";
  if (["submitted", "waiting_approval", "verifying"].includes(item.state)) {
    return "待验收";
  }
  // Split parents stay in_progress while children work; gate must follow children,
  // not fall through to「执行中」after every child run has already stopped.
  try {
    const split = flowService(context).splitStatus(item.id);
    if (split?.children.length) {
      if (split.children.some((child) => child.state === "in_progress")) return "执行中";
      if (split.children.some((child) => child.state === "ready")) return "执行中";
      if (split.children.some((child) => child.state === "blocked")) return "执行失败待修";
      if (split.children.some((child) =>
        child.state === "waiting_approval" || child.state === "submitted" || child.state === "verifying")) {
        return "待验收";
      }
    }
  } catch {
    // flow lookup can fail for non-project items; fall through
  }
  const latestRun = trace?.runs?.[trace.runs.length - 1];
  if (item.state === "waiting_input" || latestRun?.state === "waiting") {
    return "等待输入";
  }
  if (latestRun && ["succeeded", "failed", "cancelled"].includes(String(latestRun.state || ""))) {
    // Parent run finished but item not yet waiting_approval (e.g. mid-split).
    if (String(latestRun.state) === "succeeded") return "待验收";
    return "执行失败待修";
  }
  return "执行中";
}

function findOpenFixChild(
  context: Pick<ForgeDaemonContext, "store">,
  parentId: string,
): { id: string; title: string } | undefined {
  return context.store.db.prepare(
    `SELECT id, title FROM company_work_items
    WHERE parent_id = ? AND type = 'fix'
      AND state NOT IN ('completed', 'cancelled', 'accepted')
    ORDER BY created_at DESC, id DESC
    LIMIT 1`,
  ).get(parentId) as { id: string; title: string } | undefined;
}

function recordParams(params: unknown): Params {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    invalidRequest("params must be an object");
  }
  return params as Params;
}

function stringParam(params: Params, name: string): string {
  const value = params[name];
  if (typeof value !== "string" || value.trim() === "") {
    invalidRequest(`${name} must be a non-empty string`);
  }
  return value;
}

/** Constraints may arrive as a string array or a comma/newline separated string from the UI. */
function constraintsParam(params: Params): string[] {
  const value = params.constraints;
  if (value === undefined || value === null || value === "") return [];
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,，;；\n]/)
      : invalidRequest("constraints must be an array of strings or a string");
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") invalidRequest("constraints must contain only strings");
    const trimmed = entry.trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

/**
 * Creates a work item; research items also persist a ready research brief
 * (atomically) so the feasibility workflow can start from `researchBriefId`.
 */
function createWorkItemWithBrief(context: ForgeDaemonContext, params: Params) {
  const type = workItemTypeParam(params);
  const input = {
    companyId: companyIdParam(params),
    goalId: optionalStringParam(params, "goalId"),
    projectId: optionalStringParam(params, "projectId"),
    type,
    title: stringParam(params, "title"),
    problem: stringParam(params, "problem"),
    expectedOutcome: stringParam(params, "expectedOutcome"),
    ownerId: stringParam(params, "ownerId"),
  };
  if (type !== "research") return context.company.work.createWorkItem(input);

  const targetUser = params.targetUser;
  if (typeof targetUser !== "string" || targetUser.trim() === "") {
    invalidRequest("targetUser is required for research work items");
  }
  const constraints = constraintsParam(params);
  const db = context.store.db;
  return db.transaction(() => {
    const item = context.company.work.createWorkItem(input);
    const brief = acceptBrief(db, { now: () => new Date().toISOString() }, {
      companyId: item.companyId,
      workItemId: item.id,
      problem: input.problem,
      targetUser: targetUser as string,
      expectedOutcome: input.expectedOutcome,
      constraints,
    });
    if (!brief.ready) {
      invalidRequest("research brief is not ready: check problem, target user, expected outcome and constraints");
    }
    return item;
  })();
}

function optionalStringParam(params: Params, name: string): string | undefined {
  const value = params[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    invalidRequest(`${name} must be a non-empty string`);
  }
  return value;
}

function optionalReasonParam(params: Params): string | null {
  const value = params.reason;
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    invalidRequest("reason must be a string");
  }
  return value;
}

function companyIdParam(params: Params): string {
  const value = params.companyId ?? params.id;
  if (typeof value !== "string" || value.trim() === "") {
    invalidRequest("companyId must be a non-empty string");
  }
  return value;
}

function autonomyParam(params: Params): 0 | 1 | 2 | 3 | 4 {
  const value = params.autonomyLevel;
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 4) {
    invalidRequest("autonomyLevel must be an integer from 0 to 4");
  }
  return value as 0 | 1 | 2 | 3 | 4;
}

/** Desktop hire/edit only opens L0–L2; L3/L4 stay out of that surface. */
function desktopAutonomyParam(params: Params): 0 | 1 | 2 {
  const value = params.autonomyLevel;
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 2) {
    invalidRequest("autonomyLevel must be an integer from 0 to 2");
  }
  return value as 0 | 1 | 2;
}

function optionalDesktopAutonomyParam(params: Params): 0 | 1 | 2 | undefined {
  if (params.autonomyLevel === undefined || params.autonomyLevel === null || params.autonomyLevel === "") {
    return undefined;
  }
  return desktopAutonomyParam(params);
}

function workItemTypeParam(params: Params) {
  const value = stringParam(params, "type");
  if (!["intent", "implementation", "fix", "research"].includes(value)) {
    invalidRequest("invalid work item type");
  }
  return value as "intent" | "implementation" | "fix" | "research";
}

function artifactKindParam(params: Params) {
  const value = stringParam(params, "kind");
  if (value !== "spec" && value !== "plan") {
    invalidRequest("kind must be spec or plan");
  }
  return value;
}

function stageGateDecisionParam(params: Params): DecideStageGateInput {
  return {
    id: stringParam(params, "id"),
    companyId: companyIdParam(params),
    projectId: optionalStringParam(params, "projectId"),
    gate: stageGateKindParam(params),
    outcome: stageGateOutcomeParam(params),
    inputVersionRefs: stringArrayParam(params, "inputVersionRefs"),
    decidedBy: stageGateDeciderParam(params),
    rationale: stringParam(params, "rationale"),
    impact: stringValueParam(params, "impact"),
    decidedAt: new Date().toISOString(),
  };
}

function stageGateKindParam(params: Params): StageGateKind {
  const value = stringParam(params, "gate");
  if (!["research", "scope", "technical", "release"].includes(value)) {
    invalidRequest("invalid stage gate");
  }
  return value as StageGateKind;
}

function stageGateOutcomeParam(
  params: Params,
): DecideStageGateInput["outcome"] {
  const value = stringParam(params, "outcome");
  if (!["approved", "rejected", "changes_requested", "stopped"].includes(value)) {
    invalidRequest("invalid stage gate outcome");
  }
  return value as DecideStageGateInput["outcome"];
}

function stageGateDeciderParam(
  params: Params,
): DecideStageGateInput["decidedBy"] {
  const value = params.decidedBy;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalidRequest("decidedBy must be an object");
  }
  const decider = value as Params;
  return {
    kind: stringParam(decider, "kind"),
    id: stringParam(decider, "id"),
  };
}

function stringArrayParam(params: Params, name: string): string[] {
  const value = params[name];
  if (
    !Array.isArray(value)
    || value.some((entry) => typeof entry !== "string" || entry.trim() === "")
  ) {
    invalidRequest(`${name} must be an array of non-empty strings`);
  }
  return [...value] as string[];
}

function stringValueParam(params: Params, name: string): string {
  const value = params[name];
  if (typeof value !== "string") {
    invalidRequest(`${name} must be a string`);
  }
  return value;
}

function approvalDecisionParam(params: Params): "approved" | "rejected" {
  const value = stringParam(params, "decision");
  if (value !== "approved" && value !== "rejected") {
    invalidRequest("decision must be approved or rejected");
  }
  return value;
}

function readCompanyWorkspaceText(cwd: string, relativePath: string): string | null {
  try {
    const root = realpathSync(cwd);
    const absolute = resolve(root, relativePath);
    if (!existsSync(absolute)) return null;
    const real = realpathSync(absolute);
    if (real !== root && !real.startsWith(root + sep)) return null;
    const stat = statSync(real);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return null;
    const buf = readFileSync(real);
    if (buf.includes(0)) return null;
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function invalidRequest(message: string): never {
  throw new RpcFaultError(rpcFault("INVALID_REQUEST", message));
}

function assignmentsParam(params: Params): Record<string, string> | undefined {
  const value = params.assignments;
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.values(value).some((entry) => typeof entry !== "string")) {
    throw new RpcFaultError(rpcFault("INVALID_REQUEST", "assignments must map step ids to employee ids"));
  }
  return value as Record<string, string>;
}

function companyRpcError(error: unknown): RpcFaultError {
  if (error instanceof RpcFaultError) return error;
  if (error instanceof FlowStepMovedError) {
    return new RpcFaultError(rpcFault("VERSION_CONFLICT", error.message));
  }
  if (
    error instanceof FlowError
    || error instanceof LifecycleRequestError
    || error instanceof LifecycleError
    || error instanceof GatheringError
  ) {
    return new RpcFaultError(rpcFault("INVALID_REQUEST", error.message));
  }
  if (error instanceof CompanyWorkflowStartError) {
    const code = error.code === "WORKFLOW_NOT_RUNNABLE" ? "POLICY_DENIED" : error.code;
    return new RpcFaultError(rpcFault(code, error.message));
  }
  const message = error instanceof Error ? error.message : String(error);
  if (
    message === "spec not accepted"
    || message === "plan not accepted"
    || message === "executor cannot approve own work"
    || message === "work item is not a submission"
    || message === "position already occupied"
    || message === "employee can have at most one default workspace"
    || message === "work item has no assignee"
    || message === "assignee has no default write workspace"
    || message === "work item already has an active run"
    || message === "gate inputs changed"
  ) {
    return new RpcFaultError(rpcFault("POLICY_DENIED", message));
  }
  if (
    message.endsWith("not found")
    || message.startsWith("artifact not ")
    || message.includes("constraint failed")
  ) {
    return new RpcFaultError(rpcFault("INVALID_REQUEST", message));
  }
  return new RpcFaultError(rpcFault("INTERNAL_ERROR", message));
}

const SOLO_FLOW_NAME = "单独处理";

async function assignEmployeeWork(
  context: ForgeDaemonContext,
  deps: LifecycleDeps,
  params: Params,
  mode: "solo" | "loop",
) {
  const companyId = companyIdParam(params);
  const projectId = stringParam(params, "projectId");
  const employeeId = stringParam(params, "employeeId");
  const actorId = stringParam(params, "actorId");
  const title = stringParam(params, "title").trim();
  const brief = (optionalStringParam(params, "brief") || title).trim();
  if (!title) invalidRequest("title is required");
  const employee = context.company.org.tree(companyId).employees
    .find((entry) => entry.id === employeeId && entry.status === "active");
  if (!employee) invalidRequest("employee not found");
  const denied = employeeAccessDenied(context, companyId, employeeId, actorEmployee(context, companyId, actorId));
  if (denied) throw new RpcFaultError(rpcFault("POLICY_DENIED", denied));
  const loop = mode === "loop" ? employeeLoopSchedule(stringParam(params, "every")) : null;
  if (mode === "loop" && !loop) invalidRequest("unknown loop schedule");

  const flow = ensureSoloFlow(context, companyId);
  const created = await lifecycleCreate(deps, {
    companyId,
    projectId,
    title,
    problem: brief,
    expectedOutcome: loop?.label || "按交代单独完成",
    flowId: flow.id,
    actorId,
    ownerId: employeeId,
    createItem: (item) => createWorkItemWithBrief(context, {
      companyId,
      projectId,
      ownerId: employeeId,
      type: "intent",
      title: item.title,
      problem: item.problem,
      expectedOutcome: item.expectedOutcome,
    }) as { id: string },
  }) as { workItemId: string };
  context.store.db
    .prepare(`UPDATE company_work_items SET assignee_id = ?, updated_at = ? WHERE id = ?`)
    .run(employeeId, new Date().toISOString(), created.workItemId);

  let automationId: string | undefined;
  if (loop) {
    const cwd = employeeWriteRoot(context, companyId, employeeId, projectId);
    if (!cwd) throw new Error("这位员工没有可写的工作目录，不能开循环任务");
    const automation = await handleCreateAutomation({
      skipConfirm: true,
      draft: {
        name: `${employee.displayName} · ${title}`.slice(0, 80),
        description: `公司循环任务 ${created.workItemId}`,
        prompt: [
          `你是数字员工「${employee.displayName}」。这是负责人安排的循环任务，到点执行一次并写清结果。`,
          personaPromptBlock(employee.persona),
          "不要停下来问确认。",
          `任务：${title}`,
          brief === title ? "" : brief,
        ].filter(Boolean).join("\n\n"),
        cwd,
        cron: loop.cron,
        timezone: "Asia/Shanghai",
        enabled: true,
      },
    }, {
      sessions: context.sessions,
      getStore: () => context.automationStore,
      getChannelStore: () => context.channelStore,
      getScheduler: () => context.schedulerHost,
      getDurable: () => ({
        db: context.store.db,
        executionStore: context.executionStore,
        executor: context.executor,
        clock: context.executionClock,
        governance: context.automationGovernance,
      }),
    });
    automationId = automation.automation.id;
  }

  let startError: string | undefined;
  try {
    await requestRun(context, created.workItemId, { ownerDirective: brief });
  } catch (error) {
    startError = error instanceof Error ? error.message : String(error);
  }
  return { workItemId: created.workItemId, automationId, cadence: loop?.label, startError };
}

function ensureSoloFlow(context: ForgeDaemonContext, companyId: string) {
  const flows = flowService(context);
  const existing = flows.listFlows(companyId).find((flow) => flow.name === SOLO_FLOW_NAME);
  if (existing) return existing;
  return flows.createFlow({
    companyId,
    name: SOLO_FLOW_NAME,
    steps: [
      {
        id: "do",
        name: "处理",
        role: "custom",
        phase: "交付",
        confirm: true,
        handoff: { kind: "none" },
        onPass: "done",
        output: { name: "处理结果" },
        instructions: "按负责人交代单独完成这项工作，做完交出结果。不要拆给其他人。",
      },
      { id: "done", name: "完成", phase: "完成", handoff: { kind: "none" }, terminal: true },
    ],
  });
}

function employeeWriteRoot(
  context: ForgeDaemonContext,
  companyId: string,
  employeeId: string,
  projectId: string,
): string | null {
  const person = context.company.org.tree(companyId).employees.find((entry) => entry.id === employeeId);
  let grant = person?.workspaces.find((row) => row.isDefault && row.mode === "write");
  if (projectId && context.workspaceGroups && person) {
    const groupId = getProjectWorkspaceGroupId(context.store.db, projectId);
    if (groupId) {
      const groupIds = context.workspaceGroups.listBindings(groupId).map((binding) => binding.workspaceId);
      grant = pickProjectWriteGrant(person.workspaces || [], groupIds) ?? undefined;
    }
  }
  if (!grant) return null;
  return resolveWorkspaceRecord(context, grant.workspaceId)?.rootPath ?? null;
}

const flowClock = { now: () => new Date().toISOString() };

function flowService(context: Pick<ForgeDaemonContext, "store">): FlowService {
  return new FlowService(context.store.db, flowClock);
}

/** Resolve `workItemId` and require it to belong to the request's `companyId`. */
function companyWorkItemId(context: ForgeDaemonContext, params: Params): string {
  const companyId = companyIdParam(params);
  const workItemId = stringParam(params, "workItemId");
  const row = context.store.db
    .prepare(`SELECT company_id AS companyId FROM company_work_items WHERE id = ?`)
    .get(workItemId) as { companyId: string } | undefined;
  if (!row || row.companyId !== companyId) invalidRequest("work item not found");
  return workItemId;
}

function integerParam(params: Params, name: string): number {
  const value = params[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    invalidRequest(`${name} must be a non-negative integer`);
  }
  return value;
}

function optionalIntegerParam(params: Params, name: string): number | undefined {
  return params[name] === undefined ? undefined : integerParam(params, name);
}

function flowStepsParam(params: Params): FlowStep[] {
  const steps = params.steps;
  if (!Array.isArray(steps) || steps.some((step) => !step || typeof step !== "object")) {
    invalidRequest("steps must be an array of step objects");
  }
  return steps as FlowStep[];
}

/** Context for a run started inside a flow step, including why it came back after a reject. */
function currentFlowStepBrief(
  context: ForgeDaemonContext,
  workItemId: string,
): {
  name: string;
  role?: string;
  instructions?: string;
  output?: { name: string; sections?: string[] };
  returnedFrom?: { stepName: string; reason?: string };
  continuedWith?: { reason: string };
  subtasks?: string[];
} | undefined {
  const flows = flowService(context);
  // Split children are not on the flow themselves; inherit the parent's step brief.
  let binding = flows.binding(workItemId);
  if (!binding) {
    const parentId = (
      context.store.db
        .prepare(`SELECT parent_id AS parentId FROM company_work_items WHERE id = ?`)
        .get(workItemId) as { parentId: string | null } | undefined
    )?.parentId;
    if (parentId) binding = flows.binding(parentId);
  }
  if (!binding) return undefined;
  const flow = flows.getFlow(binding.flowId);
  const step = flow.steps.find((entry) => entry.id === binding.stepId);
  if (!step) return undefined;
  const briefItemId = flows.binding(workItemId) ? workItemId : (
    context.store.db
      .prepare(`SELECT parent_id AS parentId FROM company_work_items WHERE id = ?`)
      .get(workItemId) as { parentId: string | null } | undefined
  )?.parentId || workItemId;
  const entered = flows
    .history(briefItemId)
    .filter((event) => event.seq === binding.seq && event.cause !== "route")
    .at(-1);
  const returnedFrom = entered?.cause === "reject" && entered.fromStepId
    ? {
        stepName: flow.steps.find((entry) => entry.id === entered.fromStepId)?.name ?? entered.fromStepId,
        ...(entered.reason ? { reason: entered.reason } : {}),
      }
    : undefined;
  const latestOutput = new LifecycleStore(context.store.db, flowClock).latest(briefItemId, step.id);
  const continuedWith =
    !returnedFrom && latestOutput?.status === "accepted" && latestOutput.returnReason
      ? { reason: latestOutput.returnReason }
      : undefined;
  const split = flows.splitStatus(briefItemId);
  const subtasks = split?.settled
    ? split.children.map((child) => {
        const employee = context.company.org.tree(flow.companyId).employees.find((entry) => entry.id === child.assigneeId);
        return `${child.title} — ${employee?.displayName ?? child.assigneeId} — ${child.state}`;
      })
    : undefined;
  return {
    name: step.name,
    ...(step.role ? { role: step.role } : {}),
    ...(step.instructions ? { instructions: step.instructions } : {}),
    ...(step.output ? { output: step.output } : {}),
    ...(returnedFrom ? { returnedFrom } : {}),
    ...(continuedWith ? { continuedWith } : {}),
    ...(subtasks ? { subtasks } : {}),
  };
}

/** Cancel runs started under an earlier step instance; they no longer own the item. */
function cancelRunsFromEarlierSteps(context: ForgeDaemonContext, workItemId: string, seq: number): string[] {
  const links = context.store.db
    .prepare(
      `SELECT run_id AS runId, flow_step_seq AS stepSeq FROM company_run_links
       WHERE work_item_id = ? AND TRIM(run_id) <> ''`,
    )
    .all(workItemId) as Array<{ runId: string; stepSeq: number | null }>;
  const cancelled: string[] = [];
  for (const { runId, stepSeq } of links) {
    if (stepSeq === seq) continue;
    const run = context.executionStore.getRun(runId);
    if (run && !isTerminalRunState(run.state)) {
      context.executor?.cancelRun(runId, "work item moved to another flow step");
      cancelled.push(runId);
    }
  }
  return cancelled;
}

/**
 * Department step: the lead picks one member. A model answer that does not
 * name a department member keeps the item with the lead.
 */
async function routeFlowStep(
  context: ForgeDaemonContext,
  moved: FlowMoveResult,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
): Promise<{
  result: FlowMoveResult;
  routing: { employeeId: string; reason: string; fallback: boolean };
  split?: FlowSplitStatus;
}> {
  const handoff = moved.step.handoff;
  if (handoff.kind !== "department" || !moved.assigneeId) {
    throw new FlowError("current step is not a department step");
  }
  const flows = flowService(context);
  const item = getWorkItem(context, moved.workItemId);
  const tree = context.company.org.tree(item.companyId);
  // The lead can only route to members who accept work from them.
  const memberIds = flows
    .departmentMembers(item.companyId, handoff.departmentId)
    .filter((id) => !employeeAccessDenied(context, item.companyId, id, moved.assigneeId));
  const openCounts = new Map(
    (context.store.db
      .prepare(
        `SELECT assignee_id AS id, COUNT(*) AS n FROM company_work_items
         WHERE company_id = ? AND state IN ('ready', 'in_progress', 'waiting_input', 'blocked')
         GROUP BY assignee_id`,
      )
      .all(item.companyId) as Array<{ id: string | null; n: number }>).map((row) => [row.id, row.n]),
  );
  const members = memberIds.map((id) => {
    const employee = tree.employees.find((entry) => entry.id === id);
    const position = tree.positions.find((entry) => entry.id === employee?.positionId);
    return {
      id,
      name: employee?.displayName ?? id,
      title: position?.title,
      talentRole: employee?.profile?.talentRole,
      openWorkItems: openCounts.get(id) ?? 0,
    };
  });
  const lead = tree.employees.find((entry) => entry.id === moved.assigneeId);
  let decision: { employeeId: string; reason: string } | null = null;
  let splitPlan: { assignments: Array<{ employeeId: string; task: string }>; reason: string } | null = null;
  if (members.length === 1) {
    decision = { employeeId: members[0]!.id, reason: "部门只有一位成员" };
  } else {
    try {
      const prompt = buildRoutingPrompt({
        leadName: lead?.displayName ?? moved.assigneeId,
        departmentName: tree.departments.find((entry) => entry.id === handoff.departmentId)?.name ?? "部门",
        stepName: moved.step.name,
        stepInstructions: moved.step.instructions,
        title: item.title,
        problem: item.problem,
        expectedOutcome: item.expectedOutcome,
        members,
      }, { split: handoff.split });
      const modelProfileId = lead?.profile?.modelProfileId;
      const text = generateDraft
        ? await generateDraft(prompt, modelProfileId)
        : await generateEmployeeDraft(prompt, modelProfileId, { purpose: "discussion", timeoutMs: 120_000 });
      if (handoff.split) {
        splitPlan = parseRoutingPlan(text, memberIds);
        if (splitPlan?.assignments.length === 1) {
          decision = { employeeId: splitPlan.assignments[0]!.employeeId, reason: splitPlan.reason };
          splitPlan = null;
        }
      } else {
        decision = parseRoutingDecision(text, memberIds);
      }
    } catch {
      decision = null;
      splitPlan = null;
    }
  }
  if (splitPlan) {
    const split = flows.splitWithinStep({
      workItemId: moved.workItemId,
      expectedSeq: moved.seq,
      actorId: moved.assigneeId,
      assignments: splitPlan.assignments,
      reason: splitPlan.reason || undefined,
    });
    return {
      result: { ...moved, state: "in_progress", needsRouting: false, autoStart: false },
      routing: { employeeId: moved.assigneeId, reason: splitPlan.reason, fallback: false },
      split,
    };
  }
  const fallback = !decision;
  const chosen = decision ?? { employeeId: moved.assigneeId, reason: "路由未给出有效成员，由负责人处理" };
  const result = flows.routeWithinStep({
    workItemId: moved.workItemId,
    expectedSeq: moved.seq,
    employeeId: chosen.employeeId,
    actorId: moved.assigneeId,
    reason: chosen.reason,
  });
  return { result, routing: { ...chosen, fallback } };
}

/**
 * Follow-through after a step change: cancel runs from the step the item
 * left, route inside a department step, start the assignee's run, and close
 * out a terminal step. A run that cannot start (e.g. plan not accepted)
 * leaves the item ready and reports why.
 */
async function applyFlowMove(
  context: ForgeDaemonContext,
  moved: FlowMoveResult,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
) {
  const cancelledRunIds = cancelRunsFromEarlierSteps(context, moved.workItemId, moved.seq);
  let current = moved;
  let routing: { employeeId: string; reason: string; fallback: boolean } | undefined;
  let split: FlowSplitStatus | undefined;
  const subtaskRuns: Array<{ workItemId: string; runId?: string; startError?: string }> = [];
  if (moved.needsRouting) {
    const routed = await routeFlowStep(context, moved, generateDraft);
    current = routed.result;
    routing = routed.routing;
    split = routed.split;
  }
  if (split && moved.step.handoff.kind === "department" && moved.step.handoff.autoStart !== false) {
    subtaskRuns.push(...(await startReadySubtasks(context, split.children)));
  }
  if (current.step.terminal) {
    await completeAndWakeParents(context, current.workItemId);
  }
  let run: unknown;
  let startError: string | undefined;
  const handled = current.step.terminal ? false : await lifecycleOnEnter(lifecycleDeps(context, generateDraft), current);
  if (!handled && current.autoStart) {
    try {
      run = await requestRun(context, current.workItemId);
    } catch (error) {
      startError = error instanceof Error ? error.message : String(error);
    }
  }
  return {
    ...current,
    ...(routing ? { routing } : {}),
    ...(split ? { split, subtaskRuns } : {}),
    ...(cancelledRunIds.length ? { cancelledRunIds } : {}),
    ...(run ? { run } : {}),
    ...(startError ? { startError } : {}),
  };
}

/**
 * Complete a work item, then wake a split parent whose subtasks have all
 * settled: its lead gets a run to integrate the parts. Walks one level past a
 * fix task, since completing a fix completes the subtask it repairs.
 */
async function completeAndWakeParents(context: ForgeDaemonContext, workItemId: string) {
  context.company.work.completeDelivery(workItemId);
  const parentOf = (id: string) =>
    (context.store.db.prepare(`SELECT parent_id AS parentId FROM company_work_items WHERE id = ?`).get(id) as
      | { parentId: string | null }
      | undefined)?.parentId ?? null;
  const first = parentOf(workItemId);
  for (const candidate of [first, first ? parentOf(first) : null]) {
    if (candidate) await wakeSplitParent(context, candidate);
  }
}

/**
 * Start subtasks that are ready and idle. Subtasks sharing a workspace cannot
 * write at once: one that hits the write lease stays ready and is started when
 * a sibling completes.
 */
async function startReadySubtasks(
  context: ForgeDaemonContext,
  children: FlowSplitStatus["children"],
): Promise<Array<{ workItemId: string; runId?: string; startError?: string; waiting?: boolean }>> {
  const results: Array<{ workItemId: string; runId?: string; startError?: string; waiting?: boolean }> = [];
  for (const child of children) {
    if (child.state !== "ready") continue;
    try {
      const started = await requestRun(context, child.id);
      results.push({
        workItemId: child.id,
        ...("runId" in started && started.runId
          ? { runId: started.runId }
          : "gated" in started && started.gated
            ? { waiting: true }
            : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push(
        message === "workspace write lease conflict"
          ? { workItemId: child.id, waiting: true }
          : { workItemId: child.id, startError: message },
      );
    }
  }
  return results;
}

/** After a split child run ends, try to start any sibling still sitting in ready. */
async function wakeSplitSiblingsAfterRun(context: ForgeDaemonContext, runId: string) {
  const link = context.store.db
    .prepare(
      `SELECT work_item_id AS workItemId FROM company_run_links
       WHERE run_id = ? AND TRIM(run_id) <> ''
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .get(runId) as { workItemId?: string } | undefined;
  const workItemId = String(link?.workItemId || "").trim();
  if (!workItemId) return;
  const row = context.store.db
    .prepare(
      `SELECT parent_id AS parentId, flow_split_seq AS splitSeq
       FROM company_work_items WHERE id = ?`,
    )
    .get(workItemId) as { parentId: string | null; splitSeq: number | null } | undefined;
  if (!row?.parentId || row.splitSeq == null) return;
  healStaleSplitChildren(context, row.parentId);
  await wakeSplitParent(context, row.parentId);
}

/**
 * Split child runs never go through lifecycle hand-in. Mirror a short result + next
 * steps onto the parent discussion so the owner is not left staring at「执行中」.
 */
async function notifySplitChildRunOutcome(
  context: ForgeDaemonContext,
  runId: string,
  outcome: "succeeded" | "failed",
): Promise<void> {
  const link = context.store.db
    .prepare(
      `SELECT work_item_id AS workItemId FROM company_run_links
       WHERE run_id = ? AND TRIM(run_id) <> ''
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .get(runId) as { workItemId?: string } | undefined;
  const childId = String(link?.workItemId || "").trim();
  if (!childId) return;
  const child = context.store.db
    .prepare(
      `SELECT id, parent_id AS parentId, title, assignee_id AS assigneeId, state, company_id AS companyId
       FROM company_work_items WHERE id = ?`,
    )
    .get(childId) as {
      id: string;
      parentId: string | null;
      title: string;
      assigneeId: string | null;
      state: string;
      companyId: string;
    } | undefined;
  if (!child?.parentId) return;
  const parent = getWorkItem(context, child.parentId);
  const who = parent.assigneeId || child.assigneeId || parent.ownerId;
  if (!who) return;
  const childName = employeeName(context, child.companyId, child.assigneeId || "") || "子任务执行人";
  const taskBit = String(child.title || "").replace(/\s+/g, " ").trim().slice(0, 36);
  const marker = `split-child-terminal:${runId}`;
  const already = context.store.db
    .prepare(
      `SELECT 1 AS ok FROM company_work_comments
       WHERE work_item_id = ? AND body LIKE ? LIMIT 1`,
    )
    .get(parent.id, `%${marker}%`) as { ok: number } | undefined;
  if (already) return;

  const status = flowService(context).splitStatus(parent.id);
  const pending = status?.children.filter((entry) =>
    entry.state === "waiting_approval" || entry.state === "submitted" || entry.state === "verifying"
  ) ?? [];
  const blocked = status?.children.filter((entry) => entry.state === "blocked") ?? [];
  const live = status?.children.filter((entry) => entry.state === "in_progress" || entry.state === "ready") ?? [];

  const dashboard = formatSplitProgressSummary(
    (status?.children || []).map((entry) => ({
      title: entry.title,
      state: entry.state,
      assigneeName: employeeName(context, child.companyId, entry.assigneeId || ""),
    })),
  );
  let body: string;
  if (outcome === "succeeded") {
    const outputs = (getWorkItem(context, childId).trace?.outputs || [])
      .map((output: { content?: string }) => String(output.content ?? "").trim())
      .filter(Boolean);
    const summary = outputs.at(-1)?.replace(/\s+/g, " ").trim().slice(0, 120) || "详见子任务执行记录";
    const next = live.length
      ? `还有 ${live.length} 个子任务在执行/排队，完成后会再通知你。`
      : blocked.length
        ? `另有 ${blocked.length} 个子任务失败待修；修好或回「改下吧」重跑后，再点「验收子任务并汇总」。`
        : pending.length
          ? `核对改动 → 回「确认」或点「验收子任务并汇总」→ 进入审查/验收。`
          : `回「确认」推进，或继续在此说明要改什么。`;
    body = formatEmployeeReport({
      headline: `「${childName}」子任务已跑完并交稿（${taskBit || "开发子任务"}）`,
      summary: [summary, dashboard].filter(Boolean).join(" "),
      verify: "先启动后端再前端 → 打开预览走主路径 → 对照交付说明核对改动点。",
      next,
      marker,
    });
  } else {
    const reason = extractRunFailureReason(context, runId);
    body = formatFailureReport({
      headline: `「${childName}」子任务这一轮我没能做完（${taskBit || "开发子任务"}）`,
      reason,
      extra: [`这个子任务已标为待修。`, dashboard].filter(Boolean).join(" "),
      actions: ["回「改下吧」让我重跑该子任务", "说明怎么处理", "点「重试／退回重写」"],
      marker,
    });
  }

  try {
    commentService(context).add({
      workItemId: parent.id,
      authorKind: "employee",
      authorId: who,
      body,
    });
  } catch (error) {
    console.warn(
      `[forge:company] split child notify failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Children left in_progress with no live run confuse the board into「执行中」forever. */
function healStaleSplitChildren(context: ForgeDaemonContext, parentId: string): void {
  const status = flowService(context).splitStatus(parentId);
  if (!status?.children.length) return;
  for (const child of status.children) {
    if (child.state !== "in_progress") continue;
    const links = context.store.db
      .prepare(
        `SELECT run_id AS runId FROM company_run_links
         WHERE work_item_id = ? AND TRIM(run_id) <> ''
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .all(child.id) as Array<{ runId: string }>;
    let live = false;
    let lastTerminal: string | null = null;
    for (const { runId } of links) {
      const run = context.executionStore.getRun(runId);
      if (!run) continue;
      if (!isTerminalRunState(run.state)) {
        live = true;
        break;
      }
      if (!lastTerminal) lastTerminal = String(run.state);
    }
    if (live) continue;
    const next = lastTerminal === "succeeded" ? "waiting_approval" : "blocked";
    context.store.db
      .prepare(`UPDATE company_work_items SET state = ?, updated_at = ? WHERE id = ? AND state = 'in_progress'`)
      .run(next, flowClock.now(), child.id);
  }
}

async function wakeSplitParent(context: ForgeDaemonContext, parentId: string) {
  const status = flowService(context).splitStatus(parentId);
  if (!status) return;
  if (!status.settled) {
    await startReadySubtasks(context, status.children);
    return;
  }
  // One consolidation run per step instance.
  const already = context.store.db
    .prepare(`SELECT 1 FROM company_run_links WHERE work_item_id = ? AND flow_step_seq = ? AND TRIM(run_id) <> ''`)
    .get(parentId, status.seq);
  if (already) return;
  try {
    await requestRun(context, parentId);
  } catch (error) {
    console.warn(`[forge:company] could not wake split parent ${parentId}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function commentService(context: Pick<ForgeDaemonContext, "store">): CommentService {
  return new CommentService(context.store.db, flowClock);
}

function employeeName(context: ForgeDaemonContext, companyId: string, id: string): string {
  return context.company.org.tree(companyId).employees.find((entry) => entry.id === id)?.displayName ?? id;
}

/** Recent discussion as "author: text" lines for run and reply prompts. */
function discussionLines(context: ForgeDaemonContext, workItemId: string, limit: number): string[] {
  const comments = commentService(context).list(workItemId);
  if (!comments.length) return [];
  const companyId = getWorkItem(context, workItemId).companyId;
  return comments.slice(-limit).map((comment) => {
    const who = comment.authorKind === "employee" ? employeeName(context, companyId, comment.authorId) : "负责人";
    const tag = comment.kind === "note" ? "（备注）" : comment.kind === "reply" ? "（回复）" : "";
    const body = comment.body.length > 500 ? `${comment.body.slice(0, 500)}…` : comment.body;
    return `${who}${tag}: ${body.replace(/\s+/g, " ")}`;
  });
}

/** Verb forms that mean "edit the waiting doc now", including spoken shortenings like「改下」. */
const REVISE_VERB = String.raw`(?:修改|改)\s*(?:一?下|一下|稿|改)?`;
const REVISE_PREFIX = String.raw`(?:好的?|行|可以|那就这样|那就|ok|OK)?\s*(?:请)?(?:直接)?(?:按(?:讨论|你说的|刚才说的|上面|这个)\s*)?`;
/**
 * Detect an explicit "apply the agreed edits now" request.
 * `/改` still works; short natural cues like「修改吧」「可以 改下吧」also trigger revise.
 * Bare「确认」is pass when the draft is ready; if images are still pending it continues instead.
 */
function parseReviseRequest(body: string): { revise: boolean; instruction: string } {
  const text = String(body || "").trim();
  if (!text) return { revise: false, instruction: "" };
  const slash = text.match(/^\/(?:改|revise)\b\s*([\s\S]*)$/i);
  if (slash) return { revise: true, instruction: String(slash[1] || "").trim() };

  const plain = text.replace(/@[^\s@]+/g, " ").replace(/\s+/g, " ").trim();
  if (!plain) return { revise: false, instruction: "" };

  const reviseCue = new RegExp(`^${REVISE_PREFIX}${REVISE_VERB}(?:吧|了)?[.!。！]*$`, "i");
  const questionLike = /(?:怎么|如何|怎样|要不要|能不能|可不可以|是否|吗|？|\?)/.test(plain);
  if (questionLike && !reviseCue.test(plain)) return { revise: false, instruction: "" };

  if (reviseCue.test(plain)) return { revise: true, instruction: "" };
  if (/^(?:请)?按讨论修改[.!。！]*$/i.test(plain)) return { revise: true, instruction: "" };

  const withInstruction = plain.match(new RegExp(`^${REVISE_PREFIX}${REVISE_VERB}(?:吧)?[：:\\s]+([\\s\\S]{1,800})$`, "i"));
  if (withInstruction) return { revise: true, instruction: String(withInstruction[1] || "").trim() };
  return { revise: false, instruction: "" };
}

function parseRejectRequest(body: string): { reject: boolean; reason: string } {
  const plain = String(body || "").replace(/@[^\s@]+/g, " ").replace(/\s+/g, " ").trim();
  if (!plain) return { reject: false, reason: "" };
  const withReason = plain.match(/^(?:请)?(?:退回重写|退回|打回|重写)(?:吧|了)?[：:\s]+([\s\S]{1,800})$/i);
  if (withReason) return { reject: true, reason: String(withReason[1] || "").trim() };
  if (/^(?:请)?(?:退回重写|退回|打回|重写)(?:吧|了)?[.!。！]*$/i.test(plain)) {
    return { reject: true, reason: "" };
  }
  return { reject: false, reason: "" };
}

/**
 * Post a comment. An @name asks that employee. A message with no @ asks the
 * current assignee, so a question in the drawer gets an answer instead of
 * sitting as a note. `/note` posts without asking anyone. On UI设计稿 / 开发,
 * 「改下吧」starts a same-step workspace run. On other confirm steps, `/改`
 * may still revise the waiting markdown from the discussion.
 */
async function addWorkComment(
  context: ForgeDaemonContext,
  params: Params,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
  getLifecycle?: () => LifecycleDeps,
) {
  const workItemId = companyWorkItemId(context, params);
  const item = getWorkItem(context, workItemId);
  const authorId = stringParam(params, "authorId");
  const tree = context.company.org.tree(item.companyId);
  const authorIsEmployee = tree.employees.some((entry) => entry.id === authorId);
  const comments = commentService(context);
  const rawBody = stringParam(params, "body");
  // Plain comments (including old clients) cannot authorize an external post.
  if (!authorIsEmployee && /^确认发布[。！!]*$/.test(rawBody.trim())) {
    throw new LifecycleRequestError("没有可直接发布的已核对稿件。请刷新，核对待审账号和正文后点击「确认发布」。仅留言不会发布。");
  }
  const waitingDoc = !authorIsEmployee ? currentWaitingOutput(context, item.id) : null;
  const waitingBody = waitingDoc?.output?.bodyMd || "";
  const styleWaiting = Boolean(waitingDoc && waitingForStyleChoice(waitingBody));
  const assetsPending = Boolean(waitingDoc && waitingForPendingAssets(waitingBody));
  const figmaAuthPending = Boolean(waitingDoc && waitingForFigmaAuth(waitingBody));
  const shellSourcePending = Boolean(waitingDoc && waitingForShellSourceChoice(waitingBody));
  // When shell-source is pending, do not treat bare 选A as style theme.
  const styleContinue = !authorIsEmployee && waitingDoc && !shellSourcePending
    && parseSelectedStyleTheme(rawBody)
    ? rawBody.trim()
    : null;
  const shellContinue = !authorIsEmployee && waitingDoc && !styleContinue
    ? shouldContinueForShellSource({ body: rawBody, waitingBody })
    : { continue: false, reason: "" };
  const revisePreview = !authorIsEmployee && waitingDoc && !styleContinue && !shellContinue.continue
    ? parseReviseRequest(rawBody)
    : { revise: false, instruction: "" };
  const assetContinue = !authorIsEmployee && waitingDoc && !styleContinue && !shellContinue.continue
    ? shouldContinueForPendingAssets({
      body: rawBody,
      waitingBody,
      reviseRequested: revisePreview.revise,
    })
    : { continue: false, reason: "" };
  const figmaAuthContinue = !authorIsEmployee && waitingDoc
    && !styleContinue && !shellContinue.continue && !assetContinue.continue
    ? shouldContinueForFigmaAuth({ body: rawBody, waitingBody })
    : { continue: false, reason: "" };
  const htmlInteractionContinue = !authorIsEmployee && waitingDoc
    && !styleContinue && !shellContinue.continue && !assetContinue.continue && !figmaAuthContinue.continue
    && parseHtmlInteractionContinue(rawBody)
    ? { continue: true, reason: HTML_INTERACTION_CONTINUE_REASON }
    : { continue: false, reason: "" };
  const flowForIntent = flowService(context).itemFlow(workItemId);
  const bindingForIntent = flowService(context).binding(workItemId);
  const currentStepForIntent = flowForIntent?.steps.find((entry) => entry.id === bindingForIntent?.stepId);
  const uiDesignStep = /设计|原型|UI|稿/i.test(String(currentStepForIntent?.name || ""));
  const buildCodeStep = currentStepForIntent?.role === "build"
    || /^(?:开发|实现|编码|研发)$/i.test(String(currentStepForIntent?.name || ""));
  const splitForIntent = buildCodeStep && !uiDesignStep
    ? flowService(context).splitStatus(workItemId)
    : null;
  const recentDiscussion = !authorIsEmployee
    ? discussionLines(context, workItemId, 8).join("\n")
    : "";
  const splitPendingChildren = splitForIntent?.children.length
    ? pickPendingSplitChildrenForTweak(splitForIntent.children, rawBody, recentDiscussion)
    : [];
  const uiTweakInstruction = !authorIsEmployee && waitingDoc && uiDesignStep
    && !styleContinue && !shellContinue.continue && !assetContinue.continue
    && !figmaAuthContinue.continue && !htmlInteractionContinue.continue
    ? resolveUiDesignTweakInstruction(rawBody)
    : null;
  const uiTweakContinue = uiTweakInstruction
    ? { continue: true, reason: expandUiDesignTweakReason(uiTweakInstruction) }
    : { continue: false, reason: "" };
  // Build edit cues: unclear asks become a clarification question (no run yet).
  const rawBuildCue = !authorIsEmployee && buildCodeStep && !uiDesignStep
    && !styleContinue && !shellContinue.continue && !assetContinue.continue
    && !figmaAuthContinue.continue && !htmlInteractionContinue.continue
    && !uiTweakContinue.continue
    ? resolveBuildCodeTweakInstruction(rawBody)
    : null;
  const buildClarify = rawBuildCue
    ? clarifyOwnerBuildEdit(rawBuildCue, recentDiscussion)
    : { clearInstruction: null, question: null };
  const buildTweakInstruction = buildClarify.clearInstruction;
  const buildClarifyQuestion = buildClarify.question;
  const buildTweakContinue = buildTweakInstruction && waitingDoc
    ? { continue: true, reason: expandBuildCodeTweakReason(buildTweakInstruction) }
    : { continue: false, reason: "" };
  const buildSplitRework = Boolean(
    buildTweakInstruction && !waitingDoc && splitPendingChildren.length > 0,
  );
  const continueChoice = styleContinue
    || (shellContinue.continue ? shellContinue.reason : null)
    || (assetContinue.continue ? assetContinue.reason : null)
    || (figmaAuthContinue.continue ? figmaAuthContinue.reason : null)
    || (htmlInteractionContinue.continue ? htmlInteractionContinue.reason : null)
    || (uiTweakContinue.continue ? uiTweakContinue.reason : null)
    || (buildTweakContinue.continue ? buildTweakContinue.reason : null);
  const rejectRequest = !authorIsEmployee && waitingDoc && !continueChoice
    ? parseRejectRequest(rawBody)
    : { reject: false, reason: "" };
  const passRequest = !authorIsEmployee && waitingDoc && !continueChoice && !rejectRequest.reject && !styleWaiting
    ? parsePassRequest(rawBody, { assetsPending, figmaAuthPending, shellSourcePending })
    : false;
  // UI设计稿 / 开发: never markdown-only revise — edits must be continue/run that touch files.
  const reviseRequest = !authorIsEmployee && waitingDoc && !continueChoice && !rejectRequest.reject && !passRequest
    && !uiDesignStep && !buildCodeStep
    ? revisePreview
    : { revise: false, instruction: "" };
  const rerunRequested = !authorIsEmployee
    && !continueChoice
    && !rejectRequest.reject
    && !passRequest
    && !reviseRequest.revise
    && parseRerunRequest(rawBody);
  const comment = comments.add({
    workItemId,
    authorKind: authorIsEmployee ? "employee" : "human",
    authorId,
    body: rawBody,
  });
  const mentions = Array.isArray(comment.mentions) ? comment.mentions : [];
  const replies: unknown[] = [];
  const failures: Array<{ employeeId: string; error: string }> = [];
  const asked = mentions.filter((id) => id !== authorId);
  if (comment.kind !== "note" && !authorIsEmployee && asked.length === 0) {
    const respondent = discussionRespondent(context, item.companyId, workItemId);
    if (respondent && respondent !== authorId) asked.push(respondent);
  }
  const who = asked[0] || item.assigneeId;
  // Re-pick after @mentions resolve: @执行人 → 只开跑该子任务；跨端/曾前后端配合 → 两边分开开跑。
  const stackScope = !authorIsEmployee
    ? resolveBuildStackScope({
      text: rawBody,
      recentDiscussion,
      children: splitForIntent?.children || [],
    })
    : "unknown";
  const splitEditTargets = splitForIntent?.children.length
    ? pickPendingSplitChildrenForTweak(
      splitForIntent.children,
      rawBody,
      recentDiscussion,
      mentions,
    )
    : [];
  const allPendingSplitCount = splitForIntent?.children.length
    ? pickPendingSplitChildrenForTweak(
      splitForIntent.children,
      "改下吧",
      recentDiscussion,
      [],
    ).length
    : 0;
  const stageEditDispatch = buildTweakInstruction || (uiDesignStep && uiTweakContinue.continue)
    ? resolveStageEditDispatch({
      buildCodeStep,
      uiDesignStep,
      hasWaitingDoc: Boolean(waitingDoc),
      pendingSplitCount: allPendingSplitCount,
      mentionedPendingCount: mentions.length
        ? pickPendingSplitChildrenForTweak(splitForIntent?.children || [], rawBody, "", mentions).length
        : 0,
      topicMatchedPendingCount: splitEditTargets.length,
      stackScope,
    })
    : { kind: "none" as const };

  const runLifecycle = async (action: LifecycleAction, reason?: string) => {
    if (!getLifecycle) throw new Error("lifecycle unavailable");
    const binding = flowService(context).binding(workItemId);
    if (!binding) throw new Error("这项工作还没有进入流程");
    await lifecycleAct(getLifecycle(), {
      companyId: item.companyId,
      workItemId,
      action,
      actorId: authorId,
      expectedSeq: binding.seq,
      ...(reason ? { reason } : {}),
    });
  };

  // 需求不明确：先讨论确认，再开跑（避免图1那种仍跑整包原子任务）。
  if (buildClarifyQuestion && !continueChoice && !rejectRequest.reject && !passRequest && !rerunRequested) {
    if (who) {
      const clarifyOpts = clarifyQuickRepliesForQuestion(buildClarifyQuestion);
      const clarifyMarker = encodeClarifyOptions(clarifyOpts);
      replies.push(comments.add({
        workItemId,
        authorKind: "employee",
        authorId: who,
        body: clarifyMarker
          ? `${buildClarifyQuestion}\n\n（也可点上方「点选回复」）\n${clarifyMarker}`
          : buildClarifyQuestion,
        replyTo: comment.id,
        kind: "reply",
      }));
    }
    return { comment, replies, needsClarification: true };
  }
  const ownerBuildDirective = buildTweakInstruction || "";

  // 开发调度：拆分子任务 → 路由到执行人开跑；否则 continue 本步；再否则直接 requestRun 本步执行人。
  if (ownerBuildDirective && stageEditDispatch.kind === "split-children" && splitEditTargets.length) {
    const started: string[] = [];
    const scopedBits: string[] = [];
    try {
      for (const child of splitEditTargets) {
        const role = splitChildStackRole(child.title);
        const childDirective = role
          ? scopeBuildDirectiveForRole(ownerBuildDirective, role)
          : ownerBuildDirective;
        const instruction = expandBuildCodeTweakReason(childDirective);
        context.store.db
          .prepare(
            `UPDATE company_work_items
             SET state = 'in_progress', paused_at = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(flowClock.now(), child.id);
        comments.add({
          workItemId: child.id,
          authorKind: "human",
          authorId,
          body: `负责人要求改代码（来自父任务讨论）：\n${instruction}`,
        });
        await requestRun(context, child.id, { ownerDirective: childDirective });
        started.push(child.id);
        const emp = context.company.org.tree(item.companyId).employees
          .find((entry) => entry.id === child.assigneeId);
        const whoName = emp?.displayName || child.assigneeId || child.id;
        scopedBits.push(
          role === "frontend"
            ? `${whoName}·前端（页面/调用）`
            : role === "backend"
              ? `${whoName}·后端（API/服务）`
              : whoName,
        );
      }
      if (who) {
        const how = stageEditDispatch.reason === "mention"
          ? `已按 @ 路由到具体执行人开跑（${scopedBits.join("、")}）`
          : stageEditDispatch.reason === "stack"
            ? `已按跨端需求拆开前后端并行开跑（${scopedBits.join("、")}）；各自只做本侧范围`
            : stageEditDispatch.reason === "topic"
              ? `已按改动主题路由到子任务开跑（${scopedBits.join("、")}）`
              : `已让待验收子任务重新开跑（${scopedBits.join("、")}）`;
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: formatEmployeeReport({
            headline: `收到。${how}`,
            summary: `本轮交付：${scopedBits.join("；") || ownerBuildDirective}。不会只回计划。`,
            next: `同目录有写锁时会排队，完成后各自交稿；仍在「${currentStepForIntent?.name || "开发"}」。`,
          }),
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, continued: true, reworkedChildIds: started, dispatch: stageEditDispatch };
    } catch (error) {
      failures.push({ employeeId: who || "system", error: error instanceof Error ? error.message : String(error) });
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `想按你的说明改代码并开跑子任务，但没成功：${error instanceof Error ? error.message : String(error)}。可 @具体执行人 再发「改下吧」，或点「重新跑一下」。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, ...(failures.length ? { failures } : {}) };
    }
  }

  // 开发无拆分、也无交稿等待：直接调用本步执行人开跑。
  if (ownerBuildDirective && stageEditDispatch.kind === "step-run" && item.assigneeId) {
    const instruction = expandBuildCodeTweakReason(ownerBuildDirective);
    try {
      comments.add({
        workItemId,
        authorKind: "human",
        authorId,
        body: `负责人要求改代码：\n${instruction}`,
        kind: "reply",
        replyTo: comment.id,
      });
      await requestRun(context, workItemId, { ownerDirective: ownerBuildDirective });
      if (who) {
        const emp = context.company.org.tree(item.companyId).employees
          .find((entry) => entry.id === item.assigneeId);
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `收到。已直接让本步执行人「${emp?.displayName || item.assigneeId}」开跑改代码（不会只回计划）。仍在「${currentStepForIntent?.name || "开发"}」。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, continued: true, dispatch: stageEditDispatch };
    } catch (error) {
      failures.push({ employeeId: who || "system", error: error instanceof Error ? error.message : String(error) });
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `想直接开跑本步执行人改代码，但没成功：${error instanceof Error ? error.message : String(error)}。请再发一次「改下吧」或点「重新跑一下」。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, ...(failures.length ? { failures } : {}) };
    }
  }

  //「重新跑一下」must start a run — never fall through to free-form Q&A.
  if (rerunRequested && getLifecycle) {
    try {
      const binding = flowService(context).binding(workItemId);
      const flow = flowService(context).itemFlow(workItemId);
      const current = flow?.steps.find((entry) => entry.id === binding?.stepId);
      const currentName = current?.name || "本步";
      const pausedRow = context.store.db
        .prepare(`SELECT paused_at AS pausedAt FROM company_work_items WHERE id = ?`)
        .get(workItemId) as { pausedAt: string | null } | undefined;
      const paused = Boolean(pausedRow?.pausedAt);
      const waiting = Boolean(waitingDoc);
      const uiStrict = /设计|原型|UI|稿/i.test(currentName);
      if (waiting) {
        await runLifecycle("reject", uiStrict ? UI_RERUN_REJECT_REASON : "负责人要求重新跑本步。");
      } else {
        await runLifecycle("resume");
      }
      if (who) {
        const how = waiting
          ? (uiStrict
            ? "已按新流程退回重做：先可点 HTML 验交互 → 再 Figma 定稿并挂 Prototype（Dev Mode 看样式 + Prototype 看交互）。"
            : "已退回并重新开跑本步。")
          : (paused
            ? "已清除暂停并重新开跑本步。"
            : "已停止当前执行并重新开跑本步。");
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `收到「重新跑一下」。${how}仍在「${currentName}」，不会跳到流程下一步。跑完会再交一版给你核对。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, resumed: !waiting, rejected: waiting };
    } catch (error) {
      failures.push({ employeeId: who || "system", error: error instanceof Error ? error.message : String(error) });
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `收到「重新跑一下」，但没能开跑：${error instanceof Error ? error.message : String(error)}。也可点绿色「继续／按打回原因重新开跑」。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, ...(failures.length ? { failures } : {}) };
    }
  }

  if (continueChoice && getLifecycle) {
    try {
      const binding = flowService(context).binding(workItemId);
      const flow = flowService(context).itemFlow(workItemId);
      const current = flow?.steps.find((entry) => entry.id === binding?.stepId);
      const currentName = current?.name || "本步";
      await runLifecycle("continue", continueChoice);
      if (who) {
        const styleTheme = parseSelectedStyleTheme(continueChoice);
        const shellPick = parseShellSourceChoice(rawBody);
        const ack = shellContinue.continue && shellPick
          ? `收到壳层真源裁定。以对应页为品牌/导航真源，开始在「${currentName}」继续严格档；仍在本步。若还缺 Figma 授权，会先请你点「去授权」。`
          : figmaAuthContinue.continue
            ? `收到「已授权」。开始在「${currentName}」按严格档继续：可点 HTML → 人工确认 → Figma 定稿 + Prototype；仍在本步，不会进入方案/开发。做完会再交一版给你核对。`
            : htmlInteractionContinue.continue
              ? `收到交互确认。开始在「${currentName}」做 Phase B：按已确认 HTML 出 Figma 高保真并挂 Prototype 蓝线；仍在本步，不会进入方案/开发。做完再交一版。`
              : uiTweakContinue.continue
                ? `收到调整要求。开始在「${currentName}」按你的说明改可点 HTML / Figma / Prototype（仍在本步）。改完刷新文件或「打开交互原型」查看，再交一版说明改动。`
                : buildTweakContinue.continue
                  ? `收到。开始在「${currentName}」按讨论真正改代码并落盘（不会只回计划）。改完再交一版说明改动与验证方式；仍在本步。`
                  : assetContinue.continue
                    ? `收到。开始在「${currentName}」出高保真图并写入工作区；出完会再交一版给你核对。不会离开本步，也不会开始写方案/开发。`
                    : styleTheme
                      ? `收到「选${styleTheme.toUpperCase()}」。先按风格 ${styleTheme.toUpperCase()} 出可点 HTML（Phase A）并停住等你确认交互——仍在「${currentName}」，确认前不做 Figma。`
                      : `收到。按「${continueChoice}」继续「${currentName}」的下一阶段；仍在本步，不会跳到流程下一步。`;
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: ack,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, continued: true };
    } catch (error) {
      failures.push({ employeeId: who || "system", error: error instanceof Error ? error.message : String(error) });
      return { comment, replies, ...(failures.length ? { failures } : {}) };
    }
  }

  if (rejectRequest.reject && getLifecycle) {
    if (!rejectRequest.reason) {
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: "退回可以，请补一句原因，例如「退回：初批审核页和风格A高保真不一致」。",
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies };
    }
    try {
      await runLifecycle("reject", rejectRequest.reason);
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `好的，已按「${rejectRequest.reason}」退回，我重做。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, rejected: true };
    } catch (error) {
      failures.push({ employeeId: who || "system", error: error instanceof Error ? error.message : String(error) });
      return { comment, replies, ...(failures.length ? { failures } : {}) };
    }
  }

  if (passRequest && getLifecycle) {
    try {
      const binding = flowService(context).binding(workItemId);
      const flow = flowService(context).itemFlow(workItemId);
      const stepIndex = flow?.steps.findIndex((entry) => entry.id === binding?.stepId) ?? -1;
      const current = stepIndex >= 0 ? flow?.steps[stepIndex] : null;
      const nextStep = stepIndex >= 0
        ? flow?.steps.find((entry) => entry.id === (current?.onPass ?? flow.steps[stepIndex + 1]?.id))
        : null;
      const passWhat = describePassConsequence({
        currentStepName: current?.name,
        nextStepName: nextStep?.name,
        nextStepRole: nextStep?.role,
      });
      await runLifecycle("pass");
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `已确认「${current?.name || "本步"}」通过。接下来：${passWhat}。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, passed: true };
    } catch (error) {
      failures.push({ employeeId: who || "system", error: error instanceof Error ? error.message : String(error) });
      return { comment, replies, ...(failures.length ? { failures } : {}) };
    }
  }

  //「确认」while still choosing a style — nudge instead of revising or passing.
  if (!authorIsEmployee && waitingDoc && styleWaiting && parsePassRequest(rawBody) && who) {
    const binding = flowService(context).binding(workItemId);
    const flow = flowService(context).itemFlow(workItemId);
    const stepIndex = flow?.steps.findIndex((entry) => entry.id === binding?.stepId) ?? -1;
    const current = stepIndex >= 0 ? flow?.steps[stepIndex] : null;
    const nextStep = stepIndex >= 0
      ? flow?.steps.find((entry) => entry.id === (current?.onPass ?? flow.steps[stepIndex + 1]?.id))
      : null;
    const passWhat = describePassConsequence({
      currentStepName: current?.name,
      nextStepName: nextStep?.name,
      nextStepRole: nextStep?.role,
    });
    replies.push(comments.add({
      workItemId,
      authorKind: "employee",
      authorId: who,
      body: `还在「${current?.name || "本步"}」等你选风格，不能直接过关。回「选A/B/C」→ 按该风格继续本步；图与风格满意后再回「确认」→ ${passWhat}。`,
      replyTo: comment.id,
      kind: "reply",
    }));
    return { comment, replies };
  }

  // Soft「确认」while images are pending but continue could not run — explain, don't pass.
  if (!authorIsEmployee && waitingDoc && assetsPending && parsePassRequest(rawBody) && who) {
    const binding = flowService(context).binding(workItemId);
    const flow = flowService(context).itemFlow(workItemId);
    const stepIndex = flow?.steps.findIndex((entry) => entry.id === binding?.stepId) ?? -1;
    const current = stepIndex >= 0 ? flow?.steps[stepIndex] : null;
    const nextStep = stepIndex >= 0
      ? flow?.steps.find((entry) => entry.id === (current?.onPass ?? flow.steps[stepIndex + 1]?.id))
      : null;
    const nextName = nextStep?.name || "下一步";
    replies.push(comments.add({
      workItemId,
      authorKind: "employee",
      authorId: who,
      body: `图片还没落盘，普通「确认」不会进入「${nextName}」。回「生成图片」→ 本步出图；只有想跳过出图硬进「${nextName}」时才回「确认通过」。`,
      replyTo: comment.id,
      kind: "reply",
    }));
    return { comment, replies };
  }

  // UI设计稿 hard rule: edit-like messages must continue/run and change HTML/Figma — never chat-only.
  if (
    !authorIsEmployee
    && waitingDoc
    && uiDesignStep
    && getLifecycle
    && !continueChoice
    && !rejectRequest.reject
    && !passRequest
    && !rerunRequested
    && comment.kind !== "note"
    && !isUiDesignPureQuestion(rawBody)
  ) {
    const instruction = resolveUiDesignTweakInstruction(rawBody)
      || String(rawBody || "").trim()
      || "按负责人刚才的对话要求改可点 HTML 与 Figma/Prototype，必须落盘生效。";
    try {
      const currentName = currentStepForIntent?.name || "本步";
      await runLifecycle("continue", expandUiDesignTweakReason(instruction));
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `收到。开始在「${currentName}」按你的说明改可点 HTML / Figma / Prototype（必须落盘生效，不会只聊天）。改完请刷新文件或「打开交互原型」查看，我会再交一版。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, continued: true };
    } catch (error) {
      failures.push({ employeeId: who || "system", error: error instanceof Error ? error.message : String(error) });
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `想按你的说明改 HTML/Figma，但没开跑成功：${error instanceof Error ? error.message : String(error)}。请再发一次「改交互：…」或点「重新跑一下」。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, ...(failures.length ? { failures } : {}) };
    }
  }

  // 开发 hard rule: edit-like messages must continue/run and change product code — never plan-only chat.
  if (
    !authorIsEmployee
    && buildCodeStep
    && !uiDesignStep
    && (waitingDoc || splitPendingChildren.length > 0)
    && !continueChoice
    && !buildSplitRework
    && !rejectRequest.reject
    && !passRequest
    && !rerunRequested
    && comment.kind !== "note"
    && !isBuildCodePureQuestion(rawBody)
  ) {
    const instruction = resolveBuildCodeTweakInstruction(rawBody)
      || String(rawBody || "").trim()
      || "按负责人刚才的对话要求改产品代码，必须落盘生效。";
    try {
      const currentName = currentStepForIntent?.name || "本步";
      if (waitingDoc && getLifecycle) {
        await runLifecycle("continue", expandBuildCodeTweakReason(instruction));
      } else {
        const fallbackTargets = pickPendingSplitChildrenForTweak(
          splitPendingChildren,
          rawBody,
          recentDiscussion,
          mentions,
        );
        const targets = fallbackTargets.length ? fallbackTargets : splitPendingChildren;
        const scopedBits: string[] = [];
        for (const child of targets) {
          const role = splitChildStackRole(child.title);
          const childDirective = role
            ? scopeBuildDirectiveForRole(instruction, role)
            : instruction;
          const reason = expandBuildCodeTweakReason(childDirective);
          context.store.db
            .prepare(
              `UPDATE company_work_items
               SET state = 'in_progress', paused_at = NULL, updated_at = ?
               WHERE id = ?`,
            )
            .run(flowClock.now(), child.id);
          comments.add({
            workItemId: child.id,
            authorKind: "human",
            authorId,
            body: `负责人要求改代码（来自父任务讨论）：\n${reason}`,
          });
          await requestRun(context, child.id, { ownerDirective: childDirective });
          const emp = context.company.org.tree(item.companyId).employees
            .find((entry) => entry.id === child.assigneeId);
          scopedBits.push(
            role === "frontend"
              ? `${emp?.displayName || child.assigneeId || child.id}·前端`
              : role === "backend"
                ? `${emp?.displayName || child.assigneeId || child.id}·后端`
                : (emp?.displayName || child.assigneeId || child.id),
          );
        }
        if (who) {
          const joint = targets.length >= 2
            && targets.some((c) => splitChildStackRole(c.title) === "frontend")
            && targets.some((c) => splitChildStackRole(c.title) === "backend");
          replies.push(comments.add({
            workItemId,
            authorKind: "employee",
            authorId: who,
            body: formatEmployeeReport({
              headline: joint
                ? `收到。已拆开前后端并行开跑（${scopedBits.join("、")}）；各自只做本侧范围`
                : `收到。已让待验收子任务重新开跑（${scopedBits.join("、")}）`,
              summary: "不会只回计划。",
              next: `改完各自交稿；仍在「${currentName}」。`,
            }),
            replyTo: comment.id,
            kind: "reply",
          }));
        }
        return { comment, replies, continued: true };
      }
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `收到。开始在「${currentName}」按你的说明改代码并落盘（不会只回计划）。改完我会再交一版说明改动与验证方式。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, continued: true };
    } catch (error) {
      failures.push({ employeeId: who || "system", error: error instanceof Error ? error.message : String(error) });
      if (who) {
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: who,
          body: `想按你的说明改代码，但没开跑成功：${error instanceof Error ? error.message : String(error)}。请再发一次「改下吧」或点「重新跑一下」。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      }
      return { comment, replies, ...(failures.length ? { failures } : {}) };
    }
  }

  // Last guard: edit cues must never fall through to plan-only chat on 开发.
  if (
    !authorIsEmployee
    && buildCodeStep
    && !uiDesignStep
    && comment.kind !== "note"
    && !isBuildCodePureQuestion(rawBody)
    && resolveBuildCodeTweakInstruction(rawBody)
    && who
  ) {
    replies.push(comments.add({
      workItemId,
      authorKind: "employee",
      authorId: who,
      body: "这条是改代码要求，但我这边没能开跑（可能没有待确认交稿、也没有可重做的子任务）。请点「重新跑一下」，或先让子任务交稿后再回「改下吧」。",
      replyTo: comment.id,
      kind: "reply",
    }));
    return { comment, replies };
  }

  let revised = false;
  for (const employeeId of asked) {
    const denied = employeeAccessDenied(context, item.companyId, employeeId, authorIsEmployee ? authorId : null);
    if (denied) {
      failures.push({ employeeId, error: denied });
      continue;
    }
    try {
      if (reviseRequest.revise) {
        const result = await employeeReviseWaitingDocument(
          context,
          item,
          employeeId,
          reviseRequest.instruction,
          generateDraft,
        );
        revised = result.revised;
        let replyBody = result.reply;
        let continuedAfterRevise = false;
        if (result.revised && result.assetsPending && getLifecycle) {
          try {
            await runLifecycle("continue", GENERATE_PENDING_ASSETS_REASON);
            continuedAfterRevise = true;
            const note = reviseRequest.instruction
              ? `（${reviseRequest.instruction.slice(0, 40)}）`
              : "";
            const passWhat = describePassConsequence(nextStepContext(context, workItemId));
            replyBody = `已按讨论改好文案${note}，并开始本步出图（不会跳流程）。出图后再交一版；满意后回「确认」→ ${passWhat}。`;
          } catch (error) {
            failures.push({
              employeeId,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: employeeId,
          body: replyBody,
          replyTo: comment.id,
          kind: "reply",
        }));
        if (continuedAfterRevise) {
          return { comment, replies, revised: true, continued: true, ...(failures.length ? { failures } : {}) };
        }
      } else {
        const body = await employeeReply(context, item, employeeId, comment.body, generateDraft);
        replies.push(comments.add({ workItemId, authorKind: "employee", authorId: employeeId, body, replyTo: comment.id, kind: "reply" }));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ employeeId, error: message });
      // Leave a visible reply so the thread does not look like "没人回复".
      try {
        const short = message.length > 240 ? `${message.slice(0, 240)}…` : message;
        replies.push(comments.add({
          workItemId,
          authorKind: "employee",
          authorId: employeeId,
          body: `这次没能完成：${short}\n请检查该员工的运行时/模型（Cursor 登录或 Forge 余额），或换一位员工再 @ 一次。`,
          replyTo: comment.id,
          kind: "reply",
        }));
      } catch {
        /* ignore secondary comment failure */
      }
    }
  }
  return { comment, replies, ...(revised ? { revised: true } : {}), ...(failures.length ? { failures } : {}) };
}

async function employeeReply(
  context: ForgeDaemonContext,
  item: ReturnType<typeof getWorkItem>,
  employeeId: string,
  question: string,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
): Promise<string> {
  const tree = context.company.org.tree(item.companyId);
  const employee = tree.employees.find((entry) => entry.id === employeeId);
  const capability = await employeeCapabilityFor(context, employee);
  const position = tree.positions.find((entry) => entry.id === employee?.positionId);
  const artifacts = context.company.work.listArtifacts(item.id);
  const accepted = (kind: "spec" | "plan") =>
    artifacts.find((row) => row.kind === kind && row.status === "accepted")?.content ?? "（尚未确认）";
  const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
  const waiting = currentWaitingOutput(context, item.id);
  const prompt = [
    `你是数字员工「${employee?.displayName ?? employeeId}」，岗位：${position?.title ?? capability.role ?? "员工"}。`,
    ...(capability.role ? [`人才包角色：${capability.role}`] : []),
    ...(capability.skills.length ? [`技能包：${capability.skills.join("、")}`] : []),
    ...(capability.systemPrompt ? ["", "## 你的工作要求", clip(capability.systemPrompt, 2_000)] : []),
    ...(employee ? ["", personaPromptBlock(employee.persona)].filter((part) => part !== "") : []),
    "",
    "## 工作项",
    `标题：${item.title}`,
    `问题：${clip(item.problem, 1_500)}`,
    `预期结果：${clip(item.expectedOutcome, 800)}`,
    `已确认规格：${clip(accepted("spec"), 2_000)}`,
    `已确认计划：${clip(accepted("plan"), 2_000)}`,
    ...handedDocuments(context, item.id).flatMap((text) => ["", text]),
    "",
    "## 讨论记录",
    ...discussionLines(context, item.id, 15),
    "",
    "## 要回答的消息",
    clip(question, 2_000),
    "",
    "用中文简洁回答，只基于上面的信息和你的岗位经验。不要声称已经改好了文档、代码或完成了工作。",
    waiting
      ? [
        "当前有待确认稿：最多 3 句对齐改法；禁止贴修改清单、全文草稿、diff，也不要让对方「落实/补填」一堆事项。",
        "不要声称系统正在改稿或已经改好；对方要改稿时应说「改吧」或点「按讨论修改」。缺信息时用一句话问一个关键问题即可。",
      ].join("")
      : "需要动手时，用一两句说明建议的下一步即可。",
  ].join("\n");
  const modelProfileId = employee?.profile?.modelProfileId;
  const text = (
    generateDraft
      ? await generateDraft(prompt, modelProfileId)
      : await generateEmployeeDraft(prompt, modelProfileId, { purpose: "discussion", timeoutMs: 180_000 })
  ).trim();
  if (!text) throw new Error("empty reply");
  return text.slice(0, 400);
}

function currentWaitingOutput(
  context: ForgeDaemonContext,
  workItemId: string,
): { step: FlowStep; output: NonNullable<ReturnType<LifecycleStore["latest"]>> } | null {
  const flows = flowService(context);
  const binding = flows.binding(workItemId);
  if (!binding?.stepId) return null;
  const flow = flows.itemFlow(workItemId);
  const step = flow?.steps.find((entry) => entry.id === binding.stepId);
  if (!step?.confirm || step.role === "decision" || step.role === "acceptance") return null;
  const lifecycle = new LifecycleStore(context.store.db, flowClock);
  const output = lifecycle.latest(workItemId, step.id);
  if (!output || output.status !== "waiting") return null;
  return { step, output };
}

/** Apply agreed discussion edits onto the waiting confirmable document. */
async function employeeReviseWaitingDocument(
  context: ForgeDaemonContext,
  item: ReturnType<typeof getWorkItem>,
  employeeId: string,
  instruction: string,
  generateDraft?: (prompt: string, model?: string) => Promise<string>,
): Promise<{ revised: boolean; reply: string; assetsPending: boolean }> {
  const waiting = currentWaitingOutput(context, item.id);
  if (!waiting) {
    return {
      revised: false,
      reply: "现在没有待你确认的产出物可改。先等员工交稿，或确认这一步后再说。",
      assetsPending: false,
    };
  }
  const tree = context.company.org.tree(item.companyId);
  const employee = tree.employees.find((entry) => entry.id === employeeId);
  const capability = await employeeCapabilityFor(context, employee);
  const position = tree.positions.find((entry) => entry.id === employee?.positionId);
  const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
  const talent = toDraftTalentPack(capability);
  const sections = waiting.step.output?.sections || [];
  const prompt = [
    `你是数字员工「${employee?.displayName ?? employeeId}」（${position?.title ?? talent.role ?? "员工"}）。负责人已确认讨论内容，请直接改写当前待确认的「${waiting.output!.title}」。`,
    ...(talent.role ? [`人才包角色：${talent.role}`] : []),
    ...((talent.skills || []).length ? [`技能包：${(talent.skills || []).join("、")}`] : []),
    ...((talent.qualityGates || []).length ? [`质量门：${(talent.qualityGates || []).join("；")}`] : []),
    ...((talent.methodology || []).length ? [`方法论：${(talent.methodology || []).join("；")}`] : []),
    ...(talent.systemPrompt ? ["", "## 人才包要求", clip(talent.systemPrompt, 2_000)] : []),
    "",
    "## 工作",
    `标题：${item.title}`,
    `问题：${clip(item.problem, 1_200)}`,
    `预期结果：${clip(item.expectedOutcome, 600)}`,
    ...(waiting.step.instructions ? ["", "## 本步骤要求", waiting.step.instructions] : []),
    ...(sections.length
      ? ["", "## 必须保留的小节（二级标题，按顺序）", ...sections.map((section) => `- ${section}`)]
      : []),
    "",
    "## 当前待确认稿",
    clip(waiting.output!.bodyMd, 16_000),
    "",
    "## 讨论记录（按此修改）",
    ...discussionLines(context, item.id, 20),
    ...(instruction ? ["", "## 本次额外修改说明", clip(instruction, 2_000)] : []),
    "",
    "## 输出要求",
    "只输出改好后的完整 Markdown 正文，不要寒暄、不要 diff、不要用代码围栏包裹全文。",
    "保留原有正确内容；只改讨论里达成一致的部分。不确定的仍写「待确认」。",
    "若讨论要求补新风格高保真/图片且工作区尚未写入对应文件：必须在「当前阶段与结论」写明「图片文件尚未落盘」「未生成不得视为已交付」，并点名待生成的 theme 路径（如 theme-d / theme-e）。不要写成已交付。",
    "流程规定的小节结构优先于文风习惯；原稿小节与上面不一致时，按上面的小节重排。",
    ...DOC_META_RULES,
    ...(waiting.step.role === "spec" ? SPEC_DRAFT_RULES : []),
  ].join("\n");
  const modelProfileId = employee?.profile?.modelProfileId;
  const body = (
    generateDraft
      ? await generateDraft(prompt, modelProfileId)
      : await generateEmployeeDraft(prompt, modelProfileId, { purpose: "document" })
  ).trim();
  if (!body) throw new Error("empty revise");
  const lifecycle = new LifecycleStore(context.store.db, flowClock);
  lifecycle.reviseWaitingOutput(item.id, waiting.step.id, body);
  // Fixed short ack — a second model call was producing long "落实清单" noise.
  const pending = waitingForPendingAssets(body);
  const passWhat = describePassConsequence(nextStepContext(context, item.id));
  const stepName = waiting.step.name || waiting.output!.title;
  const reply = pending
    ? (
      instruction
        ? `已按讨论改好「${waiting.output!.title}」文案（${clip(instruction, 40)}）。图还没齐：回「生成图片」→ 本步出图（不会${passWhat}）；不要回「确认」以为能出图。`
        : `已按讨论改好「${waiting.output!.title}」文案。图还没齐：回「生成图片」→ 本步出图（不会${passWhat}）；不要回「确认」以为能出图。`
    )
    : (
      instruction
        ? `已按讨论改好「${waiting.output!.title}」（${clip(instruction, 40)}）。请放大阅读核对；回「确认」→ ${passWhat}；回「改下吧」→ 继续改「${stepName}」，不跳流程。`
        : `已按讨论改好「${waiting.output!.title}」。请放大阅读核对；回「确认」→ ${passWhat}；回「改下吧」→ 继续改「${stepName}」，不跳流程。「确认」不是再出图。`
    );
  return { revised: true, reply, assetsPending: pending };
}

function nextStepContext(context: ForgeDaemonContext, workItemId: string): {
  currentStepName?: string;
  nextStepName?: string;
  nextStepRole?: string | null;
} {
  const binding = flowService(context).binding(workItemId);
  const flow = flowService(context).itemFlow(workItemId);
  const stepIndex = flow?.steps.findIndex((entry) => entry.id === binding?.stepId) ?? -1;
  const current = stepIndex >= 0 ? flow?.steps[stepIndex] : null;
  const nextStep = stepIndex >= 0
    ? flow?.steps.find((entry) => entry.id === (current?.onPass ?? flow.steps[stepIndex + 1]?.id))
    : null;
  return {
    currentStepName: current?.name,
    nextStepName: nextStep?.name,
    nextStepRole: nextStep?.role,
  };
}

/** Latest document from each step, so a reply can see a spec that is still waiting for confirmation. */
function handedDocuments(context: ForgeDaemonContext, workItemId: string): string[] {
  const outputs = new LifecycleStore(context.store.db, { now: () => new Date().toISOString() }).listOutputs(workItemId);
  const latest = new Map<string, (typeof outputs)[number]>();
  for (const output of outputs) latest.set(output.stepId, output);
  const clip = (text: string) => (text.length > 2_500 ? `${text.slice(0, 2_500)}…` : text);
  return [...latest.values()].map((output) => `## 已交出：${output.title}（${output.status}）\n${clip(output.bodyMd)}`);
}

function employeeAccessDenied(
  context: ForgeDaemonContext,
  companyId: string,
  employeeId: string,
  actorEmployeeId: string | null,
): string | null {
  return employeeAccessDenial(context.store.db, companyId, employeeId, actorEmployeeId);
}

/** An actor id names an employee only when it is one; otherwise it is the human owner. */
function actorEmployee(context: ForgeDaemonContext, companyId: string, actorId: string | undefined): string | null {
  if (!actorId) return null;
  return context.company.org.tree(companyId).employees.some((entry) => entry.id === actorId) ? actorId : null;
}
