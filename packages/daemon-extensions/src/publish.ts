import {
  listPublishAccounts,
  type PublishRequest,
} from "@forge/connectors";
import type { DaemonExtensionTool } from "./types.js";

function isPayload(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const connectorListPublishAccounts: DaemonExtensionTool = {
  name: "connector_list_publish_accounts",
  description:
    "List connected accounts that declare publish. Returns connector id, account id, and name only.",
  parameters: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  scopes: [],
  isAvailable: (ctx) => Boolean(ctx.publish),
  async execute(_args, ctx) {
    const publish = ctx.publish!;
    const accounts = listPublishAccounts(publish.db, publish.subject);
    return JSON.stringify({ ok: true, accounts });
  },
};

const connectorPublish: DaemonExtensionTool = {
  name: "connector_publish",
  description:
    "Publish through one connected account. A submitted result means accepted for review, not publicly visible yet. Do not resend.",
  parameters: {
    type: "object",
    properties: {
      connectorId: { type: "string" },
      connectorAccountId: { type: "string" },
      idempotencyKey: { type: "string" },
      payload: { type: "object" },
    },
    required: ["connectorId", "connectorAccountId", "idempotencyKey", "payload"],
  },
  scopes: [],
  isAvailable: (ctx) => Boolean(ctx.publish),
  async execute(args, ctx) {
    const publish = ctx.publish!;
    if (!isPayload(args.payload)) {
      return JSON.stringify({
        ok: false,
        status: "invalid_request",
        reason: "payload_must_be_object",
      });
    }
    const request: PublishRequest = {
      connectorId: String(args.connectorId ?? ""),
      connectorAccountId: String(args.connectorAccountId ?? ""),
      idempotencyKey: String(args.idempotencyKey ?? ""),
      payload: args.payload,
    };
    const published = await publish.service.publish(request, publish.subject);
    return JSON.stringify({ ok: published.status === "succeeded" || published.status === "submitted", ...published });
  },
};

export const publishExtensionTools: DaemonExtensionTool[] = [
  connectorListPublishAccounts,
  connectorPublish,
];