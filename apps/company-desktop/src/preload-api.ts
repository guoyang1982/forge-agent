export const COMPANY_INVOKE_METHODS = new Set<string>([
  "company.get",
  "company.list",
  "company.workflows.capabilities",
  "company.workflows.start",
  "company.workflows.researchStatus",
  "company.dashboard.get",
  "company.create",
  "company.organization.tree",
  "company.organization.ensureCrew",
  "company.organization.openSeat",
  "company.organization.createDepartment",
  "company.employees.list",
  "company.employees.hire",
  "company.employees.onboardOptions",
  "company.employees.onboard",
  "company.employees.bind",
  "company.employees.offboard",
  "company.employees.setAutonomy",
  "company.employees.setPersona",
  "company.employees.moveDepartment",
  "company.employees.grantDefaultWorkspace",
  "company.goals.list",
  "company.goals.create",
  "company.projects.list",
  "company.projects.create",
  "company.workItems.list",
  "company.workItems.create",
  "company.workItems.get",
  "company.workOutputs.read",
  "company.workFiles.read",
  "company.workArtifacts.upsert",
  "company.workArtifacts.accept",
  "company.workArtifacts.draft",
  "company.workItems.dispatch",
  "company.workItems.requestRun",
  "company.workItems.pauseForFix",
  "company.workItems.previewApproval",
  "company.approvals.list",
  "company.approvals.decide",
  "company.ceo.brief",
  "company.projects.bindWorkspaces",
  "company.delivery.gates.snapshot",
  "company.delivery.gates.decide",
  "company.delivery.gates.latest",
  "company.flows.list",
  "company.flows.create",
  "company.flows.update",
  "company.projects.setFlow",
  "company.workItems.flowStart",
  "company.workItems.flowMove",
  "company.workItems.flowAdvance",
  "company.workItems.flowHistory",
  "company.comments.list",
  "company.comments.add",
  "company.employees.accessGet",
  "company.employees.accessSet",
  "company.board.get",
  "company.workItems.lifecycle",
  "company.workItems.act",
  "company.workItems.update",
  "company.workItems.remove",
  "company.workItems.register",
  "company.workItems.assign",
  "company.workItems.loop",
  "company.materials.add",
  "company.materials.remove",
  "company.figma.authStatus",
  "company.figma.beginAuth",
  "company.publish.listAccounts",
  "company.publish.confirmDraft",
  "company.publish.beginXiaohongshuLogin",
  "company.publish.confirmXiaohongshuLogin",
  "company.publish.beginToutiaoLogin",
  "company.publish.confirmToutiaoLogin",
  "company.publish.disconnectAccount",
  "company.gatherings.list",
  "company.gatherings.get",
  "company.gatherings.create",
  "company.gatherings.say",
  "company.gatherings.tick",
  "company.gatherings.stop",
  "company.gatherings.createWork",
  "company.gatherings.pause",
  "company.gatherings.resume",
  "company.gatherings.addRounds",
]);

export type CompanyIpc = {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  on: (channel: string, listener: (...args: unknown[]) => void) => void;
  off: (channel: string, listener: (...args: unknown[]) => void) => void;
};

export function createCompanyPreloadApi(ipc: CompanyIpc) {
  return {
    invoke(method: string, params?: unknown) {
      if (!COMPANY_INVOKE_METHODS.has(method)) {
        return Promise.reject(new Error(`blocked method: ${method}`));
      }
      return ipc.invoke("company:invoke", method, params);
    },
    subscribe(handler: (event: unknown) => void) {
      const wrapped = (_evt: unknown, data: unknown) => handler(data);
      ipc.on("company:event", wrapped);
      return () => ipc.off("company:event", wrapped);
    },
    openWorkbench(url?: string, extras?: { workItemId?: string; sessionId?: string; cwd?: string }) {
      return ipc.invoke("company:open-workbench", url, extras);
    },
    openPath(path: string) {
      return ipc.invoke("company:open-path", path) as Promise<{ ok?: boolean }>;
    },
    /** Open Terminal / stop / restart a local-dev command (ports allowlisted in main). */
    runDev(input: {
      cwd: string;
      command: string;
      action?: "start" | "stop" | "restart";
      ports?: number[];
    }) {
      return ipc.invoke("company:run-dev", input) as Promise<{
        ok?: boolean;
        opened?: string;
        stopped?: number[];
        status?: Record<string, boolean>;
      }>;
    },
    /** Probe whether local product ports (5173/8100) are listening. */
    devStatus(input: { ports: number[] }) {
      return ipc.invoke("company:dev-status", input) as Promise<{
        ok?: boolean;
        status?: Record<string, boolean>;
      }>;
    },
    /**
     * Open Figma MCP browser Allow for the work item's Cursor employee.
     * Keeps the OAuth callback listener until the user finishes or it times out.
     */
    authorizeFigma(input: { companyId: string; workItemId: string }) {
      return ipc.invoke("company:authorize-figma", input) as Promise<{
        ok?: boolean;
        message?: string;
        authorizeUrl?: string;
      }>;
    },
    getAppInfo() {
      return ipc.invoke("company:get-app-info");
    },
    onOpenWork(handler: (payload: { workItemId?: string; id?: string }) => void) {
      const wrapped = (_evt: unknown, data: unknown) => {
        handler((data && typeof data === "object" ? data : {}) as { workItemId?: string; id?: string });
      };
      ipc.on("company:open-work", wrapped);
      return () => ipc.off("company:open-work", wrapped);
    },
  };
}
