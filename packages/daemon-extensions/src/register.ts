import type { ToolRegistry } from "@forge/tools";
import { listDaemonExtensionTools } from "./catalog.js";
import type { DaemonExtensionContext } from "./types.js";

export function registerDaemonExtensionTools(
  registry: ToolRegistry,
  ctx: DaemonExtensionContext,
): number {
  let n = 0;
  for (const tool of listDaemonExtensionTools()) {
    if (!tool.isAvailable(ctx)) continue;
    registry.register(
      {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
      async (args) => tool.execute(args, ctx),
    );
    n++;
  }
  return n;
}