import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DAEMON_COMPANY_METHODS } from "@forge/protocol";
import { TypedRouter } from "../host/router.js";
import type { ForgeDaemonContext } from "./context.js";
import { createCompanyModule } from "./company-module.js";
import { parsePublishDraft } from "./company-publish.js";

describe("publish review payload", () => {
  it("keeps the Toutiao title separate from the body", () => {
    const report = 'toutiao-browser-account\n```json\n{"title":"AI 助手","body":"文章正文"}\n```';
    expect(parsePublishDraft(report, "发布到今日头条")).toMatchObject({
      connectorId: "toutiao-browser", title: "AI 助手", text: "文章正文",
    });
    expect(parsePublishDraft(report, "发到小红书")).toBeNull();
  });

  it("does not guess the target, send stale JSON, or forward arbitrary fields", () => {
    const report = 'xiaohongshu-browser-account\n## 待审正文\n已修改\n## 可发布 payload\n```json\n{"note":"原稿"}\n```';
    expect(parsePublishDraft(report, "小红书")).toBeNull();
    const valid = report.replace("已修改", "原稿");
    expect(parsePublishDraft(valid, "小红书")?.text).toBe("原稿");
    expect(parsePublishDraft(`toutiao-browser-account\n${valid}`, "小红书")).toBeNull();
    expect(parsePublishDraft(valid.replace('"原稿"', '"原稿","images":["file"]'), "小红书")).toBeNull();
    expect(parsePublishDraft(`${valid}\n${valid}`, "小红书")).toBeNull();
  });
});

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