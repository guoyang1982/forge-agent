import { BROWSER_PUBLISH_EDITORS, type SubjectRef } from "@forge/protocol";
import type { Database } from "@forge/store";
import type { InMemoryCredentialProvider } from "../credentials.js";
import type {
  AdapterResult,
  ApprovedConnectorAction,
  ConnectorActionInput,
  ConnectorAdapter,
  ConnectorProposalPreview,
  ResolvedCredential,
} from "../types.js";
import { connectPublishAccount } from "./accounts.js";
import { BrowserPublisher, NO_SUBMIT, type BrowserPublishPage, type BrowserPublishSession } from "./browser-publish.js";

const editor = BROWSER_PUBLISH_EDITORS.toutiao;

export const TOUTIAO_BROWSER_ACCOUNT = {
  connectorId: "toutiao-browser",
  connectorName: editor.name,
  adapterKind: "toutiao-browser",
  accountId: "toutiao-browser-account",
  accountName: "创作者账号",
  credentialRef: "cred://toutiao-browser",
  loginUrl: "https://mp.toutiao.com/profile_v4/index",
  publishUrl: editor.publishUrl,
} as const;

const SESSION_MARKER = "browser-session";
const ARTICLE_URL = /^https:\/\/www\.toutiao\.com\/(?:item|article|group|i|a)\/\d+(?=[/?#\s]|$)/;
export const TOUTIAO_NO_RECEIPT = "发布后没有确认成功";

export function toutiaoLoginState(page: Pick<BrowserPublishPage, "url" | "title" | "text">):
  | "logged_in"
  | "logged_out"
  | "unknown" {
  let url: URL;
  try {
    url = new URL(page.url);
  } catch {
    return "unknown";
  }
  if (url.protocol !== "https:") return "unknown";
  if (url.hostname === "sso.toutiao.com") return "logged_out";
  if (url.hostname !== "mp.toutiao.com") return "unknown";
  if (url.pathname.startsWith("/auth") || url.pathname.includes("/login")) return "logged_out";
  const hay = `${page.title ?? ""}\n${page.text ?? ""}`;
  if (/扫码登录|短信登录|验证码登录|密码登录|手机号登录/.test(hay)) return "logged_out";
  if (/内容管理|创作首页|作品管理|头条号首页|发布文章|预览并发布|请输入正文|请输入文章标题/.test(hay)) {
    return "logged_in";
  }
  return "unknown";
}

export function toutiaoArticle(payload: Record<string, unknown>): { title: string; body: string } | AdapterResult {
  if (Array.isArray(payload.images) && payload.images.length > 0) {
    return { ok: false, error: "创作者页面的图片和封面上传还没有接上" };
  }
  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  if ([...title].length < 2 || [...title].length > 30) {
    return { ok: false, error: "今日头条标题需要 2 到 30 个字" };
  }
  for (const key of ["content", "body", "text", "note"]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return { title, body: value };
  }
  return { ok: false, error: "今日头条文章需要正文" };
}

export class ToutiaoBrowserAdapter extends BrowserPublisher implements ConnectorAdapter {
  readonly kind = TOUTIAO_BROWSER_ACCOUNT.adapterKind;
  protected readonly site = { ...editor, loginState: toutiaoLoginState, ready: publishSurfaceReady };

  async propose(input: ConnectorActionInput): Promise<ConnectorProposalPreview> {
    return { action: input.action, summary: "toutiao browser publish", risk: "low" };
  }

  async execute(
    input: ApprovedConnectorAction,
    _credential: ResolvedCredential,
  ): Promise<AdapterResult> {
    const article = toutiaoArticle(input.payload);
    if (!("title" in article)) return article;
    try {
      return await this.withPublishWindow(input.connectorAccountId, (page) => this.publishArticle(page, article));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("Browser element is disabled")) {
        return { ok: false, error: "发布按钮还不能点。文章可能还缺封面或必填项。" };
      }
      if (message === "Browser element not found: 预览并发布") return { ok: false, error: NO_SUBMIT };
      if (/^Browser element not found: (确认发布|立即发布)$/.test(message)) return { ok: false, error: TOUTIAO_NO_RECEIPT };
      return { ok: false, error: message };
    }
  }

  private async publishArticle(page: BrowserPublishPage, article: { title: string; body: string }): Promise<AdapterResult> {
    if (page.text?.includes("我知道了")) {
      await this.browser.clickText(page.tabId, "我知道了");
      page = await this.snapshot(page.tabId);
    }
    const title = titleField(page);
    const body = bodyField(page);
    if (!title) return { ok: false, error: "创作者发布页上没有可填写的标题" };
    if (!body) return { ok: false, error: "创作者发布页上没有可填写的正文" };
    await this.browser.type(page.tabId, title.ref, article.title);
    await this.browser.type(page.tabId, body.ref, article.body);
    page = await this.snapshot(page.tabId);
    if (page.text?.includes("无封面")) {
      try {
        await this.browser.clickText(page.tabId, "无封面");
        page = await this.snapshot(page.tabId);
      } catch (error) {
        if (!(error instanceof Error && error.message.includes("Browser element not found: 无封面"))) throw error;
      }
    }
    if (coverRequired(page)) return { ok: false, error: "文章还缺封面，封面上传还没有接上" };
    return this.submit(page, article.body);
  }

  private async submit(page: BrowserPublishPage, body: string): Promise<AdapterResult> {
    const previous = toutiaoResultUrl(page);
    const receipt = (next: BrowserPublishPage) => {
      const url = toutiaoResultUrl(next);
      return url && url !== previous && !body.includes(url) ? url : undefined;
    };
    await this.browser.clickText(page.tabId, "预览并发布");
    page = await this.poll(page.tabId, (next) => Boolean(confirmButton(next) || receipt(next)), 30);
    if (!receipt(page)) {
      const button = confirmButton(page);
      if (!button) return { ok: false, error: TOUTIAO_NO_RECEIPT };
      await this.browser.clickText(page.tabId, button);
      page = await this.poll(page.tabId, (next) => Boolean(receipt(next)), 45);
    }
    const url = receipt(page);
    if (!url) return { ok: false, error: TOUTIAO_NO_RECEIPT };
    if (!ARTICLE_URL.test(url)) return { ok: true, summary: "submitted" };
    return { ok: true, externalId: url, url, summary: "published" };
  }
}

export async function beginToutiaoLogin(browser: BrowserPublishSession) {
  const existing = await findLoggedInCreatorPage(browser);
  if (!existing) await browser.open(TOUTIAO_BROWSER_ACCOUNT.loginUrl);
  return { status: "needs_auth" as const, loginUrl: TOUTIAO_BROWSER_ACCOUNT.loginUrl };
}

export async function confirmToutiaoLogin(
  browser: BrowserPublishSession,
  db: Database,
  credentials: InMemoryCredentialProvider,
  subject: SubjectRef,
) {
  const page = (await findLoggedInCreatorPage(browser)) ?? (await openAndRead(browser));
  const state = toutiaoLoginState(page);
  if (state !== "logged_in") {
    throw new Error(
      state === "logged_out"
        ? "还没有登录。请在创作者页面完成登录后再确认。"
        : "无法确认已经登录。请在创作者页面完成登录后再确认。",
    );
  }
  credentials.put(TOUTIAO_BROWSER_ACCOUNT.credentialRef, SESSION_MARKER);
  connectPublishAccount(db, { ...TOUTIAO_BROWSER_ACCOUNT, subject });
  return {
    connectorId: TOUTIAO_BROWSER_ACCOUNT.connectorId,
    accountId: TOUTIAO_BROWSER_ACCOUNT.accountId,
    name: TOUTIAO_BROWSER_ACCOUNT.accountName,
  };
}

async function findLoggedInCreatorPage(browser: BrowserPublishSession): Promise<BrowserPublishPage | null> {
  const tabs = await browser.listTabs();
  for (const tab of tabs) {
    let url: URL;
    try {
      url = new URL(tab.url);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || url.hostname !== "mp.toutiao.com") continue;
    if (url.pathname.startsWith("/auth") || url.pathname.includes("/login")) continue;
    const page = await browser.snapshot(tab.tabId);
    if (toutiaoLoginState(page) === "logged_in") return page;
  }
  return null;
}

async function openAndRead(browser: BrowserPublishSession): Promise<BrowserPublishPage> {
  const opened = await browser.open(TOUTIAO_BROWSER_ACCOUNT.loginUrl);
  return browser.snapshot(opened.tabId);
}

function publishSurfaceReady(page: BrowserPublishPage): boolean {
  const state = toutiaoLoginState(page);
  if (state === "logged_out") return true;
  if (state !== "logged_in") return false;
  return Boolean(titleField(page) && bodyField(page));
}

function titleField(page: BrowserPublishPage) {
  return page.elements.find((element) => element.role === "textbox" && /标题/.test(element.name ?? ""));
}

function bodyField(page: BrowserPublishPage) {
  const candidates = page.elements.filter((element) => {
    const name = element.name ?? "";
    return /正文/.test(name) && !/标题/.test(name);
  });
  return candidates.find((element) => element.role === "textbox")
    ?? candidates.find((element) => !element.role && (element.name ?? "").length <= 40);
}

function confirmButton(page: BrowserPublishPage) {
  const buttons = page.elements.filter((element) => element.role === "button" && !element.disabled
    && editor.stages[1].some((label) => label === element.name?.replace(/\s/g, "")));
  return buttons.length === 1 ? buttons[0].name?.replace(/\s/g, "") : undefined;
}

function coverRequired(page: BrowserPublishPage): boolean {
  return /请上传封面|请设置封面|封面不能为空|封面为必填|至少上传一张封面/.test(page.text ?? "");
}

function toutiaoResultUrl(page: BrowserPublishPage): string | undefined {
  const publicUrl = page.url.match(ARTICLE_URL)?.[0];
  if (publicUrl) return publicUrl;
  if (titleField(page) || bodyField(page) || confirmButton(page)) return undefined;
  // A dashboard redirect, a quoted article URL, or another article's review
  // status does not establish that this article was accepted.
  const success = page.text?.match(/(?:^|\s)(?:发布成功|提交成功)(?=\s|[！!。]|$)(?:\s+(https:\/\/\S+))?/);
  if (!success) return undefined;
  try {
    const url = new URL(page.url);
    if (url.origin !== "https://mp.toutiao.com") return undefined;
    const article = success[1]?.match(ARTICLE_URL)?.[0];
    if (article) return article;
    const links = page.elements.filter((entry) => entry.name?.trim() === "查看文章" && entry.href?.match(ARTICLE_URL));
    if (links.length === 1) return links[0].href?.match(ARTICLE_URL)?.[0];
    return url.pathname.includes("/publish") ? undefined : url.href;
  } catch {
    return undefined;
  }
}
