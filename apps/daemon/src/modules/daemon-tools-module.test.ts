import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  connectPublishAccount,
  type PublishRequest,
  type PublishResult,
} from "@forge/connectors";
import { DAEMON_TOOLS_METHODS } from "@forge/protocol";
import { ForgeStore } from "@forge/store";
import { RpcFaultError, TypedRouter } from "../host/router.js";
import type { RpcContext } from "../host/types.js";
import type { ForgeDaemonContext } from "./context.js";
import { createDaemonToolsModule } from "./daemon-tools-module.js";
import { ToolGrantStore } from "../services/tool-grant-store.js";

const migrationsDir = join(import.meta.dirname, "..", "..", "..", "..", "migrations");
const roots: string[] = [];
const stores: ForgeStore[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function rpcContext(): RpcContext {
  return {
    requestId: "req-1",
    correlationId: "corr-1",
    emitAgentEvent: () => {},
  };
}

function openStore(): ForgeStore {
  const root = mkdtempSync(join(tmpdir(), "forge-daemon-tools-module-"));
  roots.push(root);
  const store = ForgeStore.open({
    dbPath: join(root, "data.db"),
    migrationsDir,
    owner: "test",
  });
  stores.push(store);
  return store;
}

function registerModule(publish?: ForgeDaemonContext["extensionTools"]["publish"]) {
  const router = new TypedRouter();
  const toolGrants = new ToolGrantStore();
  const extensionTools = publish ? { publish } : {};
  const context = {
    socketPath: "/tmp/forge-daemon-tools.sock",
    toolGrants,
    extensionTools,
  } as unknown as ForgeDaemonContext;
  createDaemonToolsModule().register(router, context);
  const rpc = async (method: string, params: unknown) =>
    router.handleUntyped(method, params, rpcContext());
  return { router, toolGrants, rpc };
}

describe("daemon tools module", () => {
  it("createGrant + list returns only allowed catalog tools", async () => {
    const store = openStore();
    const subject = { kind: "human" as const, id: "local" };
    const now = new Date().toISOString();
    store.db
      .prepare(
        `INSERT INTO core_policy_versions (id, name, version, rules_json, is_active, created_at)
         VALUES ('policy-v1', 'default', 1, '{"rules":[]}', 1, ?)`,
      )
      .run(now);
    connectPublishAccount(store.db, {
      connectorId: "connector-1",
      connectorName: "Fixture",
      adapterKind: "mock",
      accountId: "account-1",
      accountName: "default",
      credentialRef: "cred://fixture",
      subject,
    });
    const { rpc } = registerModule({
      db: store.db,
      subject,
      service: {
        async publish(): Promise<PublishResult> {
          throw new Error("not used in list test");
        },
      } as never,
    });
    const grant = await rpc(DAEMON_TOOLS_METHODS.CREATE_GRANT, {
      allowedTools: ["connector_list_publish_accounts", "unknown_tool"],
    });
    expect(grant.allowedTools).toEqual(["connector_list_publish_accounts"]);
    const listed = await rpc(DAEMON_TOOLS_METHODS.LIST, { token: grant.token });
    expect(listed.tools.map((t: { name: string }) => t.name)).toEqual([
      "connector_list_publish_accounts",
    ]);
  });

  it("call rejects tools outside the grant", async () => {
    const { rpc } = registerModule();
    const grant = await rpc(DAEMON_TOOLS_METHODS.CREATE_GRANT, {
      allowedTools: ["connector_list_publish_accounts"],
    });
    const error = await rpc(DAEMON_TOOLS_METHODS.CALL, {
      token: grant.token,
      name: "connector_publish",
      arguments: {},
    }).catch((caught) => caught);
    expect(error).toBeInstanceOf(RpcFaultError);
    expect(error).toMatchObject({
      fault: {
        code: "INVALID_REQUEST",
        detailsRef: "tool_not_allowed",
      },
    });
  });

  it("call connector_publish with grant succeeds when publish ctx present", async () => {
    const store = openStore();
    const subject = { kind: "human" as const, id: "local" };
    const now = new Date().toISOString();
    store.db
      .prepare(
        `INSERT INTO core_policy_versions (id, name, version, rules_json, is_active, created_at)
         VALUES ('policy-v1', 'default', 1, '{"rules":[]}', 1, ?)`,
      )
      .run(now);
    connectPublishAccount(store.db, {
      connectorId: "connector-1",
      connectorName: "Fixture",
      adapterKind: "mock",
      accountId: "account-1",
      accountName: "default",
      credentialRef: "cred://fixture",
      subject,
    });
    const seen: PublishRequest[] = [];
    const { rpc } = registerModule({
      db: store.db,
      subject,
      service: {
        async publish(request: PublishRequest): Promise<PublishResult> {
          seen.push(request);
          return {
            connectorId: request.connectorId,
            connectorAccountId: request.connectorAccountId,
            status: "succeeded",
            url: "https://example.test/notes/1",
          };
        },
      } as never,
    });
    const grant = await rpc(DAEMON_TOOLS_METHODS.CREATE_GRANT, {
      allowedTools: ["connector_publish", "connector_list_publish_accounts"],
    });
    const payload = { note: "hello", images: [] };
    const called = await rpc(DAEMON_TOOLS_METHODS.CALL, {
      token: grant.token,
      name: "connector_publish",
      arguments: {
        connectorId: "connector-1",
        connectorAccountId: "account-1",
        idempotencyKey: "key-1",
        payload,
      },
    });
    const content = JSON.parse(called.content);
    expect(content.ok).toBe(true);
    expect(seen[0]?.payload).toEqual(payload);
  });

  it("expired or unknown token lists empty / call fails", async () => {
    const { rpc, toolGrants } = registerModule();
    const listed = await rpc(DAEMON_TOOLS_METHODS.LIST, { token: "bogus" });
    expect(listed.tools).toEqual([]);

    const expired = toolGrants.create({
      allowedTools: ["connector_list_publish_accounts"],
      expiresInMs: 1,
      nowMs: Date.now() - 10,
    });
    const listedExpired = await rpc(DAEMON_TOOLS_METHODS.LIST, { token: expired.token });
    expect(listedExpired.tools).toEqual([]);
    expect(toolGrants.size()).toBe(0);

    const error = await rpc(DAEMON_TOOLS_METHODS.CALL, {
      token: "bogus",
      name: "connector_list_publish_accounts",
      arguments: {},
    }).catch((caught) => caught);
    expect(error).toMatchObject({
      fault: { code: "INVALID_REQUEST", detailsRef: "invalid_grant" },
    });
  });

  it("createGrant rejects invalid allowedTools and expiresInMs", async () => {
    const { rpc, toolGrants } = registerModule();

    const badTools = await rpc(DAEMON_TOOLS_METHODS.CREATE_GRANT, {
      allowedTools: "connector_list_publish_accounts",
    }).catch((caught) => caught);
    expect(badTools).toBeInstanceOf(RpcFaultError);
    expect(badTools).toMatchObject({
      fault: { code: "INVALID_REQUEST", detailsRef: "invalid_allowed_tools" },
    });
    expect(toolGrants.size()).toBe(0);

    const badExpiry = await rpc(DAEMON_TOOLS_METHODS.CREATE_GRANT, {
      allowedTools: ["connector_list_publish_accounts"],
      expiresInMs: 86_400_001,
    }).catch((caught) => caught);
    expect(badExpiry).toMatchObject({
      fault: { code: "INVALID_REQUEST", detailsRef: "invalid_expires_in_ms" },
    });
    expect(toolGrants.size()).toBe(0);
  });

  it("prunes expired grants on create", async () => {
    const { rpc, toolGrants } = registerModule();
    const stale = toolGrants.create({
      allowedTools: ["connector_list_publish_accounts"],
      expiresInMs: 1_000,
      nowMs: Date.now() - 5_000,
    });
    expect(toolGrants.getByToken(stale.token, Date.now())).toBeNull();

    const grant = await rpc(DAEMON_TOOLS_METHODS.CREATE_GRANT, {
      allowedTools: ["connector_list_publish_accounts"],
    });
    expect(toolGrants.size()).toBe(1);
    expect(grant.token).not.toBe(stale.token);
  });
});