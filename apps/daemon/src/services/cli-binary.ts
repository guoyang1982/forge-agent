import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface ResolvedCli {
  /** Absolute path, or the bare name when it resolved through PATH. */
  path: string;
  version: string | null;
}

/**
 * Install locations that a GUI-launched daemon (Finder / Start menu) often
 * misses because it does not inherit the login shell's PATH.
 */
export function cliSearchDirs(home = homedir(), platform = process.platform): string[] {
  if (platform === "win32") return [];
  return [
    join(home, ".local/bin"),
    join(home, ".claude/local"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(home, ".npm-global/bin"),
    join(home, ".volta/bin"),
    join(home, ".bun/bin"),
    join(home, ".yarn/bin"),
    join(home, "n/bin"),
  ];
}

const VERSION_RE = /(\d+\.\d+\.\d+(?:[-+][\w.]+)?)/;

export function probeCliVersion(binary: string): string | null | undefined {
  if (binary.includes("/") && !existsSync(binary)) return undefined;
  const probe = spawnSync(binary, ["--version"], {
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (probe.error || probe.status !== 0) return undefined;
  return `${probe.stdout ?? ""}\n${probe.stderr ?? ""}`.match(VERSION_RE)?.[1] ?? null;
}

const cache = new Map<string, ResolvedCli | null>();

/**
 * Find a working agent CLI: the env override when set (and only it), else
 * PATH, else common install dirs. Hits are cached; a failed spawn should call
 * `invalidateCli` so the next run searches again (moved or upgraded install).
 */
export function resolveCli(
  name: string,
  options: {
    envVar?: string;
    refresh?: boolean;
    probe?: (binary: string) => string | null | undefined;
    dirs?: string[];
  } = {},
): ResolvedCli | null {
  if (!options.refresh && cache.has(name)) return cache.get(name)!;
  const probe = options.probe ?? probeCliVersion;
  const override = options.envVar ? process.env[options.envVar]?.trim() : undefined;
  const candidates = override
    ? [override]
    : [name, ...(options.dirs ?? cliSearchDirs()).map((dir) => join(dir, name))];
  let resolved: ResolvedCli | null = null;
  for (const path of candidates) {
    const version = probe(path);
    if (version !== undefined) {
      resolved = { path, version };
      break;
    }
  }
  // A miss is not cached: searching again is cheap, and the user may install the CLI meanwhile.
  if (resolved) cache.set(name, resolved);
  else cache.delete(name);
  return resolved;
}

export function invalidateCli(name: string): void {
  cache.delete(name);
}
