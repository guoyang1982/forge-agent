import { BrowserWindow, type Session } from "electron";
import type { NoteLookup, NoteReceipt } from "@forge/protocol";

const manager = "https://creator.xiaohongshu.com/new/note-manager";

export function publicNoteUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.username || url.password) return;
    let id: string | undefined;
    if (url.origin === "https://www.xiaohongshu.com") {
      id = url.pathname.match(/^\/(?:explore|discovery\/item|user\/profile\/[a-f0-9]{24})\/([a-f0-9]{24})\/?$/i)?.[1];
    } else if (url.origin === "https://creator.xiaohongshu.com") {
      // The manager's per-note links sometimes point to a creator view instead
      // of the public page. Only a typed note id is portable, never its query.
      id = (url.searchParams.get("noteId") ?? url.searchParams.get("note_id"))?.match(/^[a-f0-9]{24}$/i)?.[0];
    }
    if (id) return `https://www.xiaohongshu.com/explore/${id}`;
  } catch { /* Not a public note. */ }
}

// Runs only on the fixed creator manager page, in a private background window.
// The platform uses a truncated first line as title for an untitled image note.
async function findNote(query: NoteLookup) {
  const valid = () => location.origin + location.pathname === "https://creator.xiaohongshu.com/new/note-manager";
  const wait = () => new Promise((resolve) => setTimeout(resolve, 300));
  const normalize = (s: string) => s.replace(/\s/g, "");
  const wanted = normalize(query.title);
  const start = new Date(query.submittedAt).getTime();
  const matches = () => {
    const lines = document.body.innerText.split(/\n/).map((s) => s.trim()).filter(Boolean);
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(lines[i])) continue;
      const delta = Date.parse(lines[i].replace(" ", "T") + ":00") - start;
      if (!(delta > -60_000 && delta <= 120_000)) continue;
      const title = normalize(lines[i - 1]).replace(/…$|\.{3}$/, "");
      if (title !== wanted && !(title.length >= 20 && wanted.startsWith(title))) continue;
      // Only a row badge counts. The filters themselves also say 审核中/未通过.
      const badge = lines[i - 2];
      rows.push({ title: lines[i - 1], date: lines[i], badge: lines[i - 3] === "审核中" && badge === "未通过" ? "" : badge });
    }
    return rows;
  };
  for (let i = 0; i < 16 && valid() && !matches().length; i++) await wait();
  if (!valid()) return null;
  const rows = matches();
  if (rows.length !== 1) return null;
  if (rows[0].badge === "审核中") return { status: "reviewing" };
  if (rows[0].badge === "未通过") return { status: "rejected" };
  const named = (label: string) => Array.from(document.querySelectorAll<HTMLElement>("div,span,button,a,p,h3,h4,[role=tab]"))
    .filter((el) => el.getClientRects().length && el.innerText.trim() === label
      && !Array.from(el.children).some((child) => (child as HTMLElement).innerText?.trim() === label));
  const tabs = named("已发布");
  if (tabs.length !== 1) return null;
  const appearance = (el: HTMLElement) => [el, el.parentElement].map((node) =>
    node && [node.className, getComputedStyle(node).color, getComputedStyle(node).fontWeight].join(":")).join("/");
  const before = appearance(tabs[0]);
  tabs[0].click();
  // Do not interpret the previous list while the filter request is in flight.
  await wait();
  await wait();
  if (!valid() || matches().length !== 1) return null;
  const tab = named("已发布")[0];
  const selected = tab?.closest('[aria-selected=true],.active,.selected,[class*="is-active"],[class*="tab-active"]');
  if (!tab || (!selected && appearance(tab) === before)) return null;
  const row = matches()[0];
  if (row.badge === "审核中" || row.badge === "未通过") return null;
  const titles = named(row.title).filter((el) => {
    let parent = el.parentElement;
    while (parent && !parent.innerText.includes(row.date)) parent = parent.parentElement;
    return parent && (parent.innerText.match(/\d{4}-\d\d-\d\d \d\d:\d\d/g) ?? []).length === 1;
  });
  if (titles.length !== 1) return { status: "published" };
  const title = titles[0];
  let card: HTMLElement | null = title.parentElement;
  while (card && !card.innerText.includes(row.date)) card = card.parentElement;
  if (!card || (card.innerText.match(/\d{4}-\d\d-\d\d \d\d:\d\d/g) ?? []).length !== 1) {
    return { status: "published" };
  }
  // The date and title share a text column. The cover and per-note menu
  // are siblings of that column, not children.
  while (!card.querySelector("img") && card.parentElement && !card.parentElement.contains(tab)
    && card.parentElement.innerText.match(/\d{4}-\d\d-\d\d \d\d:\d\d/g)?.length === 1) {
    card = card.parentElement;
  }
  const link = card.querySelector<HTMLAnchorElement>(
    'a[href^="https://www.xiaohongshu.com/explore/"],a[href^="https://www.xiaohongshu.com/discovery/item/"],a[href*="noteId="]',
  )?.href;
  if (link) return { status: "published", url: link };
  const noteId = card.getAttribute("data-note-id") ?? card.querySelector("[data-note-id]")?.getAttribute("data-note-id");
  if (noteId && /^[a-f0-9]{24}$/i.test(noteId)) return { status: "published", url: `https://www.xiaohongshu.com/explore/${noteId}` };
  // Some versions expose the public link only via window.open on the title.
  // The host intercepts that URL and denies navigation.
  const cover = card.querySelector("img");
  const target = [cover, title].find((el) => el && !el.closest("button,[role=button],form,[contenteditable=true]")
    && getComputedStyle(el).cursor === "pointer");
  if (target) {
    target.click();
    await wait();
  }
  if (!valid()) return { status: "published", url: location.href };
  const comments = Array.from(card.querySelectorAll<HTMLElement>("button,[role=button]"))
    .filter((el) => (el.getAttribute("aria-label") || el.innerText).trim() === "评论管理");
  if (comments.length === 1 && comments[0].isConnected) comments[0].click();
  await wait();
  return { status: "published", url: location.href };
}

let busy = false;

export async function lookupNote(query: NoteLookup, session?: Session): Promise<NoteReceipt | null> {
  if (busy || typeof query?.title !== "string" || !query.title.trim() || query.title.length > 200
    || typeof query.submittedAt !== "string" || !Number.isFinite(Date.parse(query.submittedAt))) return null;
  const win = new BrowserWindow({
    show: false, width: 1280, height: 840,
    webPreferences: { ...(session ? { session } : { partition: "persist:forge-browser" }),
      sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  busy = true;
  const timeout = setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 18_000);
  try {
    let publicUrl: string | undefined;
    const contents = win.webContents;
    contents.setWindowOpenHandler(({ url }) => {
      publicUrl ??= publicNoteUrl(url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, url) => {
      event.preventDefault();
      publicUrl ??= publicNoteUrl(url);
    });
    contents.on("will-redirect", (event) => event.preventDefault());
    await win.loadURL(manager);
    const cdp = contents.debugger;
    cdp.attach("1.3");
    const { result: doc } = await cdp.sendCommand("Runtime.evaluate", { expression: "document" });
    const { result } = await cdp.sendCommand("Runtime.callFunctionOn", {
      objectId: doc.objectId, functionDeclaration: findNote.toString(),
      arguments: [{ value: { title: query.title, submittedAt: query.submittedAt } }],
      awaitPromise: true, returnByValue: true,
    });
    const row = result?.value;
    if (row?.status === "reviewing" || row?.status === "rejected") return { status: row.status };
    if (row?.status !== "published") return null;
    if (!row.url && !publicUrl) await new Promise((resolve) => setTimeout(resolve, 400));
    return { status: "published", url: publicNoteUrl(row.url) ?? publicUrl };
  } finally {
    busy = false;
    clearTimeout(timeout);
    if (!win.isDestroyed()) win.destroy();
  }
}
