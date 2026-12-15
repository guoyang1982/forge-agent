import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("./app.js", import.meta.url), "utf8");
const handler = source.slice(source.indexOf("async function confirmReviewedPost"), source.indexOf("function askReviseFromDiscussion"));

function fixture() {
  const review = {
    platform: "小红书", accountName: "创作者账号", accountId: "xiaohongshu-browser-account",
    version: 1, text: "原稿 <b>不作为 HTML</b>", fingerprint: "review-1", connected: true,
  };
  const state = { detail: { id: "work-1", publishReview: review }, draft: "确认发布" };
  const dialog = new EventTarget();
  dialog.showModal = vi.fn();
  const fields = { "#publishReview": dialog, "#draftInput": { value: state.draft } };
  const invoke = vi.fn(async () => ({ published: true, passed: true, message: "发布成功" }));
  const send = runInNewContext(`${handler}\nsendComment`, {
    state, invoke, METHODS: { publishConfirmDraft: "company.publish.confirmDraft" },
    $: (selector) => fields[selector] ??= {}, toast: vi.fn(), refreshItemView: vi.fn(), loadAll: vi.fn(),
  });
  function close(value) {
    dialog.returnValue = value;
    dialog.dispatchEvent(new Event("close"));
  }
  return { state, fields, send, close, invoke, dialog };
}

describe("company publish preview", () => {
  it.each(["submitted", "reviewing", "published"])("hides publish actions and ignores a typed confirmation after %s", async (status) => {
    const f = fixture();
    f.state.detail.publishReview = null;
    f.state.detail.publication = { platform: "小红书", status, canSync: true };
    f.state.detail.status = status;
    const replies = runInNewContext(`(${source.slice(source.indexOf("function quickReplyOptions"), source.indexOf("\n}", source.indexOf("function quickReplyOptions")) + 2)})`);
    expect(replies(f.state.detail, { role: "custom" })).toEqual([]);
    await f.send("确认发布");
    expect(f.dialog.showModal).not.toHaveBeenCalled();
    expect(f.invoke).not.toHaveBeenCalled();
  });

  it("previews the exact text and sends only the confirmed fingerprint, never a chat message", async () => {
    const f = fixture();
    const pending = f.send();
    expect(f.dialog.showModal).toHaveBeenCalledOnce();
    expect(f.fields["#publishReviewText"].textContent).toBe(f.state.detail.publishReview.text);
    expect(f.invoke).not.toHaveBeenCalled();
    f.close("publish");
    await pending;
    expect(f.invoke).toHaveBeenCalledWith("company.publish.confirmDraft", {
      workItemId: "work-1", fingerprint: "review-1",
    });
    expect(f.invoke).toHaveBeenCalledOnce();
  });

  it.each([["小红书", "笔记管理"], ["今日头条", "作品管理"]])("requires a fresh %s check for an earlier attempt without a receipt", async (platform, management) => {
    const f = fixture();
    f.state.detail.publishReview.platform = platform;
    f.state.detail.publishReview.verifyPreviousId = "action-1";
    const first = f.send();
    expect(f.fields["#publishVerified"].required).toBe(true);
    expect(f.fields["#publishVerifyLabel"].textContent).toContain(`${platform}「${management}」`);
    f.close("publish");
    await first;
    expect(f.invoke).not.toHaveBeenCalled();
    const second = f.send();
    f.fields["#publishVerified"].checked = true;
    f.close("publish");
    await second;
    expect(f.invoke).toHaveBeenCalledWith("company.publish.confirmDraft", {
      workItemId: "work-1", fingerprint: "review-1", verifiedUnpublishedId: "action-1",
    });
  });

  it("does not publish after cancellation, escape or an intervening refresh with edits", async () => {
    for (const value of ["cancel", "", "publish"]) {
      const f = fixture();
      const pending = f.send("确认发布");
      if (value === "publish") f.state.detail = { id: "work-1", publishReview: { fingerprint: "review-2" } };
      f.close(value);
      await pending;
      expect(f.invoke).not.toHaveBeenCalled();
    }
  });
});
