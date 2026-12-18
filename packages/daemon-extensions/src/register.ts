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
      async (args, toolCtx) => {
        // Never trust model-supplied workspace paths; bind to the active run cwd.
        const safeArgs = { ...args };
        delete safeArgs.workspaceRoot;
        delete safeArgs.cwd;
        return tool.execute(
          {
            ...safeArgs,
            workspaceRoot: toolCtx.guard.cwdPath,
          },
          ctx,
        );
      },
    );
    n++;
  }
  return n;
}