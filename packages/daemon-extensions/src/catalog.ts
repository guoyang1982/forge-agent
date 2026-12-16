import { publishExtensionTools } from "./publish.js";
import { mediaExtensionTools } from "./media.js";
import type { DaemonExtensionTool } from "./types.js";

const ALL: DaemonExtensionTool[] = [...publishExtensionTools, ...mediaExtensionTools];

export function listDaemonExtensionTools(): DaemonExtensionTool[] {
  return ALL.slice();
}

export function getDaemonExtensionTool(name: string): DaemonExtensionTool | undefined {
  return ALL.find((t) => t.name === name);
}
