import { app, BrowserWindow, ipcMain, shell } from "electron";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { COMPANY_WINDOW_OPTIONS, resolveCompanyAssetPaths } from "./host.js";
import { probeDevPorts, runDevAction } from "./run-dev.js";

function createWindow(): BrowserWindow {
  const assets = resolveCompanyAssetPaths({
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  });
  const win = new BrowserWindow({
    width: COMPANY_WINDOW_OPTIONS.width,
    height: COMPANY_WINDOW_OPTIONS.height,
    minWidth: COMPANY_WINDOW_OPTIONS.minWidth,
    minHeight: COMPANY_WINDOW_OPTIONS.minHeight,
    title: COMPANY_WINDOW_OPTIONS.title,
    backgroundColor: COMPANY_WINDOW_OPTIONS.backgroundColor,
    webPreferences: {
      ...COMPANY_WINDOW_OPTIONS.webPreferences,
      preload: assets.preload,
    },
  });
  void win.loadFile(assets.html);
  return win;
}

function installLocalCompanyIpc(): void {
  ipcMain.removeHandler("company:open-path");
  ipcMain.removeHandler("company:run-dev");
  ipcMain.removeHandler("company:dev-status");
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
    const data = payload && typeof payload === "object"
      ? payload as { ports?: unknown }
      : {};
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
}

app.whenReady().then(() => {
  installLocalCompanyIpc();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
