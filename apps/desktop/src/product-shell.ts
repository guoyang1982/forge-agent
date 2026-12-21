import { BrowserWindow, Menu, ipcMain, shell, type MenuItemConstructorOptions } from "electron";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { COMPANY_WINDOW_OPTIONS, resolveCompanyAssetPaths } from "@forge/company-desktop";
import { probeDevPorts, runDevAction, runDevCommandInTerminal } from "@forge/company-desktop/run-dev";
import { parseForgeDeepLink } from "@forge/forge-links";
import { DAEMON_COMPANY_METHODS } from "@forge/protocol";
import { routeForgeDeepLink } from "./product-shell-menu.js";

export { probeDevPorts, runDevAction, runDevCommandInTerminal } from "@forge/company-desktop/run-dev";

let companyWindow: BrowserWindow | null = null;

export type ProductShellDeps = {
  getWorkbenchWindow: () => BrowserWindow | null;
  createWorkbenchWindow: () => BrowserWindow;
  isPackaged: boolean;
  resourcesPath: string;
  requestDaemonMethod: (method: string, params?: unknown) => Promise<unknown>;
};

export function assertCompanyInvokeMethod(method: unknown): string {
  if (
    typeof method !== "string" ||
    !Object.values(DAEMON_COMPANY_METHODS).includes(method as never)
  ) {
    throw new Error(`blocked method: ${String(method)}`);
  }
  return method;
}

export type CompanyWindowPlacement = {
  bounds?: { x: number; y: number; width: number; height: number };
  maximize: boolean;
  fullScreen: boolean;
};

export function companyWindowPlacement(
  workbench: Pick<BrowserWindow, "isDestroyed" | "getNormalBounds" | "isMaximized" | "isFullScreen"> | null,
): CompanyWindowPlacement {
  if (!workbench || workbench.isDestroyed()) return { maximize: true, fullScreen: false };
  return {
    bounds: workbench.getNormalBounds(),
    maximize: workbench.isMaximized(),
    fullScreen: workbench.isFullScreen(),
  };
}

export function installProductShell(deps: ProductShellDeps): void {
  const openCompanyWindow = (url?: string) => {
    const workItemId = companyWorkItemIdFromLink(url);
    const reveal = (win: BrowserWindow) => {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (workItemId) {
        win.webContents.send("company:open-work", { workItemId });
      }
    };

    if (companyWindow && !companyWindow.isDestroyed()) {
      reveal(companyWindow);
      return;
    }

    const assets = resolveCompanyAssetPaths({
      packaged: deps.isPackaged,
      resourcesPath: deps.resourcesPath,
    });
    if (!existsSync(assets.html) || !existsSync(assets.preload)) {
      console.error("[forge-desktop] Company assets missing", assets);
      return;
    }

    const placement = companyWindowPlacement(deps.getWorkbenchWindow());
    const win = new BrowserWindow({
      width: COMPANY_WINDOW_OPTIONS.width,
      height: COMPANY_WINDOW_OPTIONS.height,
      ...placement.bounds,
      show: false,
      minWidth: COMPANY_WINDOW_OPTIONS.minWidth,
      minHeight: COMPANY_WINDOW_OPTIONS.minHeight,
      title: COMPANY_WINDOW_OPTIONS.title,
      backgroundColor: COMPANY_WINDOW_OPTIONS.backgroundColor,
      webPreferences: {
        contextIsolation: COMPANY_WINDOW_OPTIONS.webPreferences.contextIsolation,
        nodeIntegration: COMPANY_WINDOW_OPTIONS.webPreferences.nodeIntegration,
        sandbox: COMPANY_WINDOW_OPTIONS.webPreferences.sandbox,
        preload: assets.preload,
      },
    });
    win.on("closed", () => {
      if (companyWindow === win) companyWindow = null;
    });
    if (placement.fullScreen) win.setFullScreen(true);
    else if (placement.maximize) win.maximize();
    win.show();
    const query = workItemId ? { work: workItemId } : undefined;
    void win.loadFile(assets.html, query ? { query } : {}).then(() => {
      if (workItemId) win.webContents.send("company:open-work", { workItemId });
    });
    companyWindow = win;
  };

  const focusWorkbench = (payload?: {
    runId?: string;
    sessionId?: string;
    workItemId?: string;
    cwd?: string;
  }) => {
    const win = deps.getWorkbenchWindow() ?? deps.createWorkbenchWindow();
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (payload?.runId || payload?.sessionId || payload?.workItemId || payload?.cwd) {
      win.webContents.send("forge:open-run", payload);
    }
  };

  ipcMain.removeHandler("company:open-workbench");
  ipcMain.removeHandler("company:get-app-info");
  ipcMain.removeHandler("company:invoke");
  ipcMain.removeHandler("company:open-path");
  ipcMain.removeHandler("company:run-dev");
  ipcMain.removeHandler("company:dev-status");
  ipcMain.removeHandler("company:authorize-figma");
  ipcMain.removeHandler("forge:open-company");
  ipcMain.handle("company:open-workbench", (_event, url?: unknown, extras?: unknown) => {
    if (typeof url === "string" && url.length > 0) {
      if (routeForgeDeepLink(url) !== "workbench") {
        throw new Error("invalid deep link");
      }
    }
    focusWorkbench({
      ...readOpenWorkbenchExtras(extras),
      ...workbenchTargetFromLink(typeof url === "string" ? url : undefined),
    });
    return { ok: true };
  });
  ipcMain.handle("forge:open-company", (_event, url?: unknown) => {
    if (typeof url !== "string" || routeForgeDeepLink(url) !== "company") {
      throw new Error("invalid deep link");
    }
    openCompanyWindow(url);
    return { ok: true };
  });
  ipcMain.handle("company:get-app-info", () => ({
    name: "Forge Company",
    product: "company",
  }));
  ipcMain.handle("company:open-path", async (_event, filePath?: unknown) => {
    const raw = String(filePath ?? "").trim();
    if (/^https?:\/\//i.test(raw)) {
      await shell.openExternal(raw);
      return { ok: true };
    }
    const target = resolve(raw);
    if (!target || !existsSync(target)) {
      throw new Error(`路径不存在: ${raw}`);
    }
    const err = await shell.openPath(target);
    if (err) throw new Error(err);
    return { ok: true };
  });
  ipcMain.handle("company:dev-status", async (_event, payload?: unknown) => {
    const data = payload && typeof payload === "object" ? payload as { ports?: unknown } : {};
    const status = await probeDevPorts(data.ports);
    return { ok: true, status };
  });
  ipcMain.handle("company:run-dev", async (_event, payload?: unknown) => {
    const data = payload && typeof payload === "object"
      ? payload as { cwd?: unknown; command?: unknown; action?: unknown; ports?: unknown }
      : {};
    return runDevAction({
      action: String(data.action ?? "start"),
      cwd: String(data.cwd ?? ""),
      command: String(data.command ?? ""),
      ports: data.ports,
    });
  });
  ipcMain.handle("company:invoke", (event, method, params) => {
    const allowed = assertCompanyInvokeMethod(method);
    if (allowed === DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_DRAFT
      && (!companyWindow || event.sender !== companyWindow.webContents
        || event.senderFrame !== companyWindow.webContents.mainFrame)) {
      throw new Error("请在公司窗口内核对并确认发布");
    }
    return deps.requestDaemonMethod(allowed, params);
  });
  ipcMain.handle("company:authorize-figma", async (_event, payload?: unknown) => {
    const data = payload && typeof payload === "object" ? payload as {
      companyId?: unknown;
      workItemId?: unknown;
    } : {};
    const companyId = String(data.companyId ?? "").trim();
    const workItemId = String(data.workItemId ?? "").trim();
    if (!companyId) throw new Error("companyId required");
    if (!workItemId) throw new Error("workItemId required");
    // Daemon starts cursor-agent mcp login, opens the system browser, and waits
    // for the OAuth callback (or timeout).
    return deps.requestDaemonMethod(DAEMON_COMPANY_METHODS.FIGMA_BEGIN_AUTH, {
      companyId,
      workItemId,
    });
  });

  const isMac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" as const }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    {
      label: "窗口",
      submenu: [
        {
          label: "工作台",
          accelerator: "CmdOrCtrl+1",
          click: () => focusWorkbench(),
        },
        {
          label: "公司",
          accelerator: "CmdOrCtrl+2",
          click: () => openCompanyWindow(),
        },
        { type: "separator" },
        { role: "minimize" },
        ...(isMac ? [{ role: "front" as const }] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function companyWorkItemIdFromLink(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const link = parseForgeDeepLink(url);
    return link.app === "company" && link.kind === "work" ? link.id : undefined;
  } catch {
    return undefined;
  }
}

function workbenchTargetFromLink(url?: string): { runId?: string; sessionId?: string } {
  if (!url) return {};
  try {
    const link = parseForgeDeepLink(url);
    if (link.app !== "workbench") return {};
    return link.kind === "session" ? { sessionId: link.id } : { runId: link.id };
  } catch {
    return {};
  }
}

function readOpenWorkbenchExtras(extras: unknown): {
  workItemId?: string;
  sessionId?: string;
  cwd?: string;
} {
  if (!extras || typeof extras !== "object") return {};
  const rec = extras as { workItemId?: unknown; sessionId?: unknown; cwd?: unknown };
  const workItemId = typeof rec.workItemId === "string" ? rec.workItemId.trim() : "";
  const sessionId = typeof rec.sessionId === "string" ? rec.sessionId.trim() : "";
  const cwd = typeof rec.cwd === "string" ? rec.cwd.trim() : "";
  return {
    ...(workItemId ? { workItemId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(cwd ? { cwd } : {}),
  };
}
