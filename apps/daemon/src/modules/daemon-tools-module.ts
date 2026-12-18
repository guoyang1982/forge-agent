import {
  getDaemonExtensionTool,
  listDaemonExtensionTools,
} from "@forge/daemon-extensions";
import { rpcFault } from "@forge/protocol";
import type { DaemonModule } from "../host/types.js";
import { RpcFaultError } from "../host/router.js";
import { ToolGrantValidationError } from "../services/tool-grant-store.js";
import type { ForgeDaemonContext } from "./context.js";

function invalidGrantRequest(message: string, detailsRef: string): RpcFaultError {
  return new RpcFaultError(
    rpcFault("INVALID_REQUEST", message, { detailsRef }),
  );
}

export function createDaemonToolsModule(): DaemonModule<ForgeDaemonContext> {
  return {
    id: "daemon-tools",
    featureId: "daemon.tools.bridge",
    feature: { version: 1, enabled: true },
    register(router, context) {
      router.register("daemon.tools.createGrant", async (params) => {
        let record;
        try {
          record = context.toolGrants.create({
            allowedTools: params.allowedTools,
            expiresInMs: params.expiresInMs,
            runId: params.runId,
            sessionId: params.sessionId,
          });
        } catch (error) {
          if (error instanceof ToolGrantValidationError) {
            throw invalidGrantRequest(error.message, error.detailsRef);
          }
          throw error;
        }
        return {
          grantId: record.grantId,
          token: record.token,
          expiresAt: new Date(record.expiresAtMs).toISOString(),
          allowedTools: record.allowedTools,
        };
      });
      router.register("daemon.tools.revokeGrant", async (params) => {
        const revoked = context.toolGrants.revoke({
          grantId: params.grantId,
          token: params.token,
        });
        return { ok: true as const, revoked };
      });
      router.register("daemon.tools.list", async (params) => {
        const grant = context.toolGrants.getByToken(params.token);
        if (!grant) return { tools: [] };
        const extensionTools = context.extensionTools ?? {};
        return {
          tools: listDaemonExtensionTools()
            .filter(
              (t) =>
                grant.allowedTools.includes(t.name) && t.isAvailable(extensionTools),
            )
            .map((t) => ({
              name: t.name,
              description: t.description,
              parameters: t.parameters,
            })),
        };
      });
      router.register("daemon.tools.call", async (params) => {
        const grant = context.toolGrants.getByToken(params.token);
        if (!grant) {
          throw invalidGrantRequest("tool grant is invalid or expired", "invalid_grant");
        }
        if (!grant.allowedTools.includes(params.name)) {
          throw invalidGrantRequest("tool is not allowed by grant", "tool_not_allowed");
        }
        const extensionTools = context.extensionTools ?? {};
        const tool = getDaemonExtensionTool(params.name);
        if (!tool || !tool.isAvailable(extensionTools)) {
          throw invalidGrantRequest("tool is not available", "tool_unavailable");
        }
        const rawArgs =
          params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
            ? { ...(params.arguments as Record<string, unknown>) }
            : {};
        delete rawArgs.workspaceRoot;
        delete rawArgs.cwd;
        const content = await tool.execute(
          {
            ...rawArgs,
            ...(grant.cwd ? { workspaceRoot: grant.cwd } : {}),
          },
          extensionTools,
        );
        return { content };
      });
    },
  };
}