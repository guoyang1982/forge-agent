import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { shell } from "electron";

const execFileAsync = promisify(execFile);

const ALLOWED_DEV_COMMAND =
  /^(npm run (dev|dev:stack|start|preview)|pnpm (run )?(dev|dev:stack|start|preview)|yarn (run )?(dev|dev:stack|start|preview)|python3? -m [\w.]+(?:\s+--port\s+\d+)?)$/;

/** Only local product ports the preview card may start/stop. */
export const ALLOWED_DEV_PORTS = new Set([5173, 8100]);

export type DevRunAction = "start" | "stop" | "restart";

function normalizePorts(raw: unknown): number[] {
  const list = Array.isArray(raw) ? raw : [];
  const ports = [...new Set(
    list
      .map((value) => Number(value))
      .filter((port) => Number.isInteger(port) && ALLOWED_DEV_PORTS.has(port)),
  )];
  return ports;
}

/** Probe whether allowlisted localhost ports are listening. */
export async function probeDevPorts(ports: unknown): Promise<Record<string, boolean>> {
  const wanted = normalizePorts(ports);
  const status: Record<string, boolean> = {};
  for (const port of wanted) status[String(port)] = false;
  if (!wanted.length) return status;
  if (process.platform === "darwin" || process.platform === "linux") {
    for (const port of wanted) {
      try {
        // Fixed argv only — never shell-interpolate into sh -c.
        const { stdout } = await execFileAsync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"], {
          timeout: 4000,
          maxBuffer: 256 * 1024,
        });
        status[String(port)] = /LISTEN/.test(stdout);
      } catch (error) {
        const err = error as { code?: string | number; stdout?: string };
        // lsof exits 1 when nothing matches.
        if (err.code === 1 || err.code === "1") {
          status[String(port)] = false;
          continue;
        }
        status[String(port)] = typeof err.stdout === "string" && /LISTEN/.test(err.stdout);
      }
    }
    return status;
  }
  return status;
}

async function pidsListeningOnPort(port: number): Promise<number[]> {
  if (!ALLOWED_DEV_PORTS.has(port)) return [];
  if (process.platform !== "darwin" && process.platform !== "linux") return [];
  try {
    const { stdout } = await execFileAsync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
      timeout: 4000,
      maxBuffer: 64 * 1024,
    });
    return [...new Set(
      String(stdout || "")
        .split(/\s+/)
        .map((part) => Number(part))
        .filter((pid) => Number.isInteger(pid) && pid > 0),
    )];
  } catch (error) {
    const err = error as { code?: string | number };
    if (err.code === 1 || err.code === "1") return [];
    throw error;
  }
}

/** Stop listeners on allowlisted ports (local product stack only). */
export async function stopDevPorts(ports: unknown): Promise<{ ok: true; stopped: number[] }> {
  const wanted = normalizePorts(ports);
  const stopped: number[] = [];
  for (const port of wanted) {
    const pids = await pidsListeningOnPort(port);
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGTERM");
        stopped.push(port);
      } catch {
        // already gone
      }
    }
  }
  return { ok: true, stopped: [...new Set(stopped)] };
}

/** Open a local Terminal window and run a trusted start command in cwd. */
export async function runDevCommandInTerminal(input: {
  cwd: string;
  command: string;
}): Promise<{ ok: true; opened: "terminal" }> {
  const cwd = resolve(String(input.cwd || "").trim());
  const command = String(input.command || "").trim();
  if (!cwd || !existsSync(cwd)) throw new Error(`工作目录不存在: ${cwd || "(空)"}`);
  if (!command) throw new Error("启动命令不能为空");
  // Only allow common local-dev starters — never arbitrary shell from the UI.
  if (!ALLOWED_DEV_COMMAND.test(command)) {
    throw new Error(`不支持的启动命令: ${command}`);
  }
  if (process.platform === "darwin") {
    const q = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const script = `tell application "Terminal"\nactivate\ndo script "cd ${q(cwd)} && ${q(command)}"\nend tell`;
    await execFileAsync("osascript", ["-e", script]);
    return { ok: true, opened: "terminal" };
  }
  const err = await shell.openPath(cwd);
  if (err) throw new Error(err);
  throw new Error(`当前系统请在终端手动执行：cd ${cwd} && ${command}`);
}

/**
 * start | stop | restart for the preview card.
 * stop/restart only touch allowlisted localhost ports.
 */
export async function runDevAction(input: {
  action?: DevRunAction | string;
  cwd?: string;
  command?: string;
  ports?: unknown;
}): Promise<{ ok: true; opened?: "terminal"; stopped?: number[]; status?: Record<string, boolean> }> {
  const action = (String(input.action || "start").trim().toLowerCase() || "start") as DevRunAction;
  const ports = normalizePorts(input.ports);
  if (action === "stop") {
    const result = await stopDevPorts(ports);
    const status = await probeDevPorts(ports);
    return { ok: true, stopped: result.stopped, status };
  }
  if (action === "restart") {
    await stopDevPorts(ports);
    // Brief pause so the port frees before Terminal relaunches the same binder.
    await new Promise((resolveWait) => setTimeout(resolveWait, 400));
    const started = await runDevCommandInTerminal({
      cwd: String(input.cwd || ""),
      command: String(input.command || ""),
    });
    return { ok: true, opened: started.opened, stopped: ports };
  }
  const started = await runDevCommandInTerminal({
    cwd: String(input.cwd || ""),
    command: String(input.command || ""),
  });
  return { ok: true, opened: started.opened };
}
