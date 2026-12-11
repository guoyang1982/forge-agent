import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DAEMON_COMPANY_METHODS } from "@forge/protocol";
import { TypedRouter } from "../host/router.js";
import type { ForgeDaemonContext } from "./context.js";
import { createCompanyModule } from "./company-module.js";

describe("company publish methods", () => {
  it("declares publish account RPCs on DAEMON_COMPANY_METHODS", () => {
    expect(DAEMON_COMPANY_METHODS.PUBLISH_LIST_ACCOUNTS).toBe("company.publish.listAccounts");
    expect(DAEMON_COMPANY_METHODS.PUBLISH_BEGIN_XIAOHONGSHU_LOGIN).toBe(
      "company.publish.beginXiaohongshuLogin",
    );
    expect(DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_XIAOHONGSHU_LOGIN).toBe(
      "company.publish.confirmXiaohongshuLogin",
    );
    expect(DAEMON_COMPANY_METHODS.PUBLISH_BEGIN_TOUTIAO_LOGIN).toBe(
      "company.publish.beginToutiaoLogin",
    );
    expect(DAEMON_COMPANY_METHODS.PUBLISH_CONFIRM_TOUTIAO_LOGIN).toBe(
      "company.publish.confirmToutiaoLogin",
    );
    expect(DAEMON_COMPANY_METHODS.PUBLISH_DISCONNECT_ACCOUNT).toBe(
      "company.publish.disconnectAccount",
    );
  });

  it("forwards listAccounts to localPublish", async () => {
    const listAccounts = vi.fn(() => [
      { connectorId: "xiaohongshu-browser", accountId: "xiaohongshu-browser-account", name: "x" },
    ]);
    const listStates = vi.fn(() => [
      {
        connectorId: "xiaohongshu-browser",
        accountId: "xiaohongshu-browser-account",
        name: "x",
        health: "ok",
      },
    ]);
    const router = new TypedRouter();
    const root = mkdtempSync(join(tmpdir(), "forge-company-publish-"));
    const context = {
      socketPath: join(root, "daemon.sock"),
      localPublish: { listAccounts, listStates },
    } as unknown as ForgeDaemonContext;
    createCompanyModule().register(router, context);
    const result = await router.handleUntyped(
      DAEMON_COMPANY_METHODS.PUBLISH_LIST_ACCOUNTS,
      {},
      { requestId: "r1", correlationId: "c1", emitAgentEvent: () => {} },
    );
    expect(listAccounts).toHaveBeenCalled();
    expect(listStates).toHaveBeenCalled();
    expect(result).toEqual({
      accounts: listAccounts.mock.results[0]?.value,
      states: listStates.mock.results[0]?.value,
    });
  });
});