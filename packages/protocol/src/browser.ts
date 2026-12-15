export type BrowserBackendId = "iab" | "chrome" | string;

// Trusted editor entry points. Each stage permits one click on one of its
// alternative labels. Never take submit labels or allowed origins from a page.
export const BROWSER_PUBLISH_EDITORS = {
  xiaohongshu: {
    name: "小红书",
    publishUrl: "https://creator.xiaohongshu.com/publish/publish",
    stages: [["发布", "立即发布"], ["确认发布"]],
  },
  toutiao: {
    name: "今日头条",
    publishUrl: "https://mp.toutiao.com/profile_v4/graphic/publish",
    stages: [["预览并发布"], ["确认发布", "立即发布"]],
  },
} as const;

export type BrowserPublishEditor = (typeof BROWSER_PUBLISH_EDITORS)[keyof typeof BROWSER_PUBLISH_EDITORS];

export interface NoteLookup {
  title: string;
  submittedAt: string;
}

export interface NoteReceipt {
  status: "reviewing" | "published" | "rejected";
  url?: string;
}

export interface BrowserBackendCapabilities {
  existingTabs: boolean;
  persistentSession: boolean;
  domSnapshot: boolean;
  screenshot: boolean;
  downloads: boolean;
}

export interface BrowserBackendSummary {
  id: BrowserBackendId;
  label: string;
  connected: boolean;
  capabilities: BrowserBackendCapabilities;
}

export interface BrowserTab {
  id: string;
  backendId: BrowserBackendId;
  title: string;
  url: string;
  active: boolean;
}

export interface BrowserElement {
  ref: string;
  role?: string;
  name?: string;
  value?: string;
  href?: string;
  disabled?: boolean;
}

export interface BrowserSnapshot {
  tabId: string;
  backendId: BrowserBackendId;
  url: string;
  title: string;
  text?: string;
  elements: BrowserElement[];
}

export interface BrowserScreenshot {
  tabId: string;
  backendId: BrowserBackendId;
  mime: "image/png" | "image/jpeg";
  data: string;
  width?: number;
  height?: number;
}

export interface BrowserOpenInput {
  backendId?: BrowserBackendId;
  url?: string;
}

export interface BrowserNavigateInput {
  backendId?: BrowserBackendId;
  tabId: string;
  url: string;
}

export interface BrowserElementActionInput {
  backendId?: BrowserBackendId;
  tabId: string;
  ref: string;
}

export interface BrowserTypeInput extends BrowserElementActionInput {
  text: string;
  clear?: boolean;
}
