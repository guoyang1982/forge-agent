import type { BrowserWindow } from "electron";
import { BROWSER_PUBLISH_EDITORS, type BrowserPublishEditor } from "@forge/protocol";

type Lock = {
  editor: BrowserPublishEditor;
  stage: number;
  busy: boolean;
  release: () => void;
};

const editors = Object.values(BROWSER_PUBLISH_EDITORS);
const locks = new WeakMap<BrowserWindow, Lock>();
const expired = new WeakSet<BrowserWindow>();

function matchesEditor(win: BrowserWindow, editor: BrowserPublishEditor): boolean {
  if (win.isDestroyed()) return false;
  try {
    const url = new URL(win.webContents.getURL());
    return url.origin + url.pathname.replace(/\/$/, "") === editor.publishUrl;
  } catch {
    return false;
  }
}

export function setPublishLock(win: BrowserWindow, locked: boolean, editorUrl: string, timeoutMs = 120_000) {
  const editor = editors.find((entry) => entry.publishUrl === editorUrl);
  if (!editor) throw new Error("不支持的发布平台");
  if (!locked) {
    const lock = locks.get(win);
    if (lock && lock.editor !== editor) throw new Error("发布平台不匹配");
    lock?.release();
    expired.delete(win);
    return;
  }
  if (!matchesEditor(win, editor) || expired.has(win) || locks.has(win) || !win.isEnabled()) {
    throw new Error(`无法锁定${editor.name}发布窗口`);
  }
  const preventTitleChange = (event: Electron.Event) => event.preventDefault();
  const release = () => {
    clearTimeout(timer);
    locks.delete(win);
    win.off("closed", release);
    win.off("page-title-updated", preventTitleChange);
    if (!win.isDestroyed()) {
      win.setEnabled(true);
      win.setTitle(win.webContents.getTitle() || "Forge Browser");
    }
  };
  // A lost daemon must not leave the window locked or permit late clicks.
  const timer = setTimeout(() => {
    expired.add(win);
    release();
  }, timeoutMs);
  locks.set(win, { editor, stage: 0, busy: false, release });
  win.once("closed", release);
  win.on("page-title-updated", preventTitleChange);
  try {
    win.setTitle(`${editor.name} · 自动发布中，请稍候（本窗口暂时只读）`);
    win.setEnabled(false);
    if (win.isEnabled()) throw new Error("发布窗口未锁定");
  } catch (error) {
    release();
    throw error;
  }
}

export function publishLocked(win: BrowserWindow): boolean {
  if (expired.has(win)) throw new Error("自动发布超时，窗口已解锁，请核对平台记录");
  const lock = locks.get(win);
  if (!lock) return false;
  if (!matchesEditor(win, lock.editor) || win.isEnabled()) {
    throw new Error("发布窗口状态已变化，已停止操作");
  }
  return true;
}

export function isSubmitLabel(label: string): boolean {
  return editors.some((editor) => editor.stages.some((stage) => stage.some((name) => name === label)));
}

// This function runs in the target frame. Use only the trusted editor origin,
// and check the center at every shadow root and frame boundary.
function locateButton(this: Node, label: string, origin: string) {
  if (window.origin !== origin) return null;
  const start = this instanceof Element ? this : this.parentElement;
  const excluded = "a,[contenteditable=true],input,textarea,[role=tab]";
  if (!start || start.closest(excluded)) return null;
  let button: Element | null = start.closest("button,[role=button]") ?? start;
  while (button) {
    if (button.matches("button,[role=button]") || getComputedStyle(button).cursor === "pointer") break;
    const root = button.getRootNode();
    button = button.parentElement || (root instanceof ShadowRoot ? root.host : null);
  }
  if (!button || button.closest(excluded)) return null;
  const name = button.getAttribute("aria-label") || (button as HTMLElement).innerText || button.textContent;
  if (name?.replace(/\s/g, "") !== label) return null;
  if (button.closest(":disabled,[disabled],[aria-disabled=true],[inert],.disabled,.is-disabled")) return null;
  if (!button.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  const style = getComputedStyle(button);
  if (style.pointerEvents === "none" || style.visibility !== "visible" || style.opacity === "0") return null;
  const rect = button.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;
  let x = rect.left + rect.width / 2;
  let y = rect.top + rect.height / 2;
  let current: Element = button;
  for (;;) {
    const root = current.getRootNode() as ShadowRoot | Document;
    const hit = root.elementFromPoint(x, y);
    if (!hit || !current.contains(hit)) return null;
    if ("host" in root) {
      current = root.host;
      continue;
    }
    const view = current.ownerDocument.defaultView;
    if (!view) return null;
    if (view === view.top) break;
    const frame = view.frameElement;
    if (!frame) return null;
    const box = frame.getBoundingClientRect();
    if (Math.abs(box.width - (frame as HTMLElement).offsetWidth) > 1
      || Math.abs(box.height - (frame as HTMLElement).offsetHeight) > 1) return null;
    x += box.left + frame.clientLeft;
    y += box.top + frame.clientTop;
    current = frame;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

type TreeNode = {
  backendNodeId: number;
  nodeName: string;
  nodeValue: string;
  attributes?: string[];
  children?: TreeNode[];
  shadowRoots?: TreeNode[];
  contentDocument?: TreeNode;
};

function candidates(root: TreeNode, label: string) {
  const ids: number[] = [];
  const pending = [root];
  const textOf = (node: TreeNode): string => node.nodeValue || (node.children ?? []).map(textOf).join("");
  while (pending.length) {
    const node = pending.pop()!;
    const attrs = node.attributes ?? [];
    const aria = attrs.findIndex((key, i) => i % 2 === 0 && key === "aria-label");
    const button = node.nodeName === "BUTTON"
      || attrs.some((key, i) => i % 2 === 0 && key === "role" && attrs[i + 1] === "button");
    if (node.nodeValue?.replace(/\s/g, "") === label || (aria >= 0 && attrs[aria + 1] === label)
      || (button && textOf(node).replace(/\s/g, "") === label)) {
      ids.push(node.backendNodeId);
    }
    if (node.contentDocument) pending.push(node.contentDocument);
    for (const child of node.children ?? []) pending.push(child);
    for (const shadow of node.shadowRoots ?? []) pending.push(shadow);
  }
  return ids;
}

export async function clickCreatorSubmit(win: BrowserWindow, label: string): Promise<void> {
  const lock = locks.get(win);
  if (!publishLocked(win) || !lock || lock.busy
    || !lock.editor.stages[lock.stage]?.some((name) => name === label)) {
    throw new Error("当前发布步骤不允许此操作，已停止点击");
  }
  lock.busy = true;
  try {
    await dispatchOnce(win, lock, label);
  } finally {
    lock.busy = false;
  }
}

async function dispatchOnce(win: BrowserWindow, lock: Lock, label: string) {
  const contents = win.webContents;
  const origin = new URL(lock.editor.publishUrl).origin;
  const checkLock = () => {
    if (!publishLocked(win) || locks.get(win) !== lock) throw new Error("发布窗口已解锁，已停止点击");
  };
  const cdp = contents.debugger;
  const attachedHere = !cdp.isAttached();
  if (attachedHere) cdp.attach("1.3");
  try {
    const targets = new Map<string, number>();
    const locate = async (backendNodeId: number) => {
      const { object } = await cdp.sendCommand("DOM.resolveNode", { backendNodeId });
      if (!object.objectId) return;
      try {
        const { result } = await cdp.sendCommand("Runtime.callFunctionOn", {
          objectId: object.objectId, functionDeclaration: locateButton.toString(),
          arguments: [{ value: label }, { value: origin }], returnByValue: true,
        });
        const point = result?.value;
        if (Number.isInteger(point?.x) && Number.isInteger(point?.y)) {
          return { x: Number(point.x), y: Number(point.y) };
        }
      } finally {
        await cdp.sendCommand("Runtime.releaseObject", { objectId: object.objectId }).catch(() => {});
      }
    };
    // Wait for the toolbar to hydrate, never retry a dispatched click.
    for (let attempt = 0; attempt < 9 && !targets.size; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 250));
      checkLock();
      const { root } = await cdp.sendCommand("DOM.getDocument", { depth: -1, pierce: true });
      const ids = candidates(root, label);
      if (ids.length > 24) throw new Error(`Browser element not found: ${label}`);
      for (const id of ids) {
        const point = await locate(id);
        if (point) targets.set(`${point.x}:${point.y}`, id);
      }
    }
    if (targets.size !== 1) throw new Error(`Browser element not found: ${label}`);
    const [[key, id]] = targets;
    const point = await locate(id);
    checkLock();
    if (!point || `${point.x}:${point.y}` !== key) throw new Error(`Browser element not found: ${label}`);
    // Consume the stage before dispatch, even if the renderer disappears mid-click.
    lock.stage++;
    contents.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount: 1 });
    contents.sendInputEvent({ type: "mouseUp", ...point, button: "left", clickCount: 1 });
  } finally {
    if (attachedHere && cdp.isAttached()) cdp.detach();
  }
}
