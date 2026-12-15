import type { BrowserPublishEditor, BrowserSnapshot } from "@forge/protocol";
import type { AdapterResult, ConnectorActionRecord, ResolvedCredential } from "../types.js";

export type BrowserPublishPage = Omit<BrowserSnapshot, "backendId">;
type BrowserPublishTab = Pick<BrowserPublishPage, "tabId" | "url" | "title">;

export interface BrowserPublishSession {
  listTabs(): Promise<BrowserPublishTab[]>;
  open(url: string): Promise<BrowserPublishPage>;
  snapshot(tabId: string): Promise<BrowserPublishPage>;
  type(tabId: string, ref: string, text: string): Promise<void>;
  click(tabId: string, ref: string): Promise<void>;
  clickText(tabId: string, text: string): Promise<void>;
  setPublishLock(tabId: string, locked: boolean, editorUrl: string): Promise<void>;
}

export const NO_SUBMIT = "没有找到唯一可用的发布按钮，本次未提交";
export const NO_RECEIPT = "已点击发布，但页面仍停在编辑器，未收到发布回执";

type PublishSite = BrowserPublishEditor & {
  loginState(page: BrowserPublishPage): "logged_in" | "logged_out" | "unknown";
  ready(page: BrowserPublishPage): boolean;
};

/** Login may reuse a tab. Publishing always opens a new window in the same browser profile. */
export abstract class BrowserPublisher {
  protected abstract readonly site: PublishSite;

  constructor(
    protected readonly browser: BrowserPublishSession,
    private readonly markNeedsAuth: (accountId: string) => void,
    protected readonly waitMs = 400,
  ) {}

  protected async withPublishWindow(
    accountId: string,
    publish: (page: BrowserPublishPage) => Promise<AdapterResult>,
  ): Promise<AdapterResult> {
    const { publishUrl, ready, loginState } = this.site;
    if (!this.browser.setPublishLock) throw new Error("当前浏览器无法锁定发布页，未提交");
    const { tabId } = await this.browser.open(publishUrl);
    const page = await this.poll(tabId, ready, 15, true);
    const state = loginState(page);
    if (state !== "logged_in") {
      if (state === "logged_out") this.markNeedsAuth(accountId);
      return { ok: false, error: state === "logged_out" ? "创作者登录已失效" : "无法确认创作者页面已登录" };
    }
    await this.browser.setPublishLock(tabId, true, publishUrl);
    try {
      return await publish(page);
    } finally {
      // Losing the unlock response must not turn a receipt into a retry.
      // The desktop also releases the window on timeout if the daemon exits.
      await this.browser.setPublishLock(tabId, false, publishUrl).catch(() => {});
    }
  }

  protected async snapshot(tabId: string, checkingLogin = false): Promise<BrowserPublishPage> {
    const page = await this.browser.snapshot(tabId);
    if (page.tabId !== tabId) throw new Error("发布窗口已变化，已停止操作");
    if (this.site.loginState(page) === "logged_out") {
      if (checkingLogin) return page;
      throw new Error(`${this.site.name}要求重新登录，已停止操作，请核对平台记录`);
    }
    if (/请完成安全验证|请完成滑块验证|请拖动滑块|请输入验证码|请完成账号验证/.test(page.text ?? "")) {
      throw new Error(`${this.site.name}要求人工验证，请核对平台记录后再操作`);
    }
    return page;
  }

  protected async poll(tabId: string, ready: (page: BrowserPublishPage) => boolean, attempts = 12, checkingLogin = false) {
    let page = await this.snapshot(tabId, checkingLogin);
    for (let attempt = 0; attempt < attempts && !ready(page); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, this.waitMs));
      page = await this.snapshot(tabId, checkingLogin);
    }
    return page;
  }

  async reconcile(input: ConnectorActionRecord, _credential: ResolvedCredential): Promise<AdapterResult | "unknown"> {
    if (input.state === "succeeded") return { ok: true, summary: "already succeeded" };
    return "unknown";
  }
}
