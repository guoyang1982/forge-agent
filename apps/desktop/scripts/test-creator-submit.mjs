// Run with `pnpm --filter @forge/desktop exec electron scripts/test-creator-submit.mjs` after build.
import assert from "node:assert/strict";
import { app, BrowserWindow, session } from "electron";
import { clickCreatorSubmit, setPublishLock } from "../dist/browser/creator-submit.js";

async function test() {
  await app.whenReady();
  const isolated = session.fromPartition("test-creator-submit");
  isolated.protocol.handle("https", () => new Response(`<!doctype html><meta charset="utf-8">
  <button>定时发布</button><button>发布笔记</button><div contenteditable>发布</div>
  <div id="host"></div><script>
    window.clicks = [];
    const shadow = document.querySelector('#host').attachShadow({mode:'closed'});
    shadow.innerHTML = '<button><span>发 布</span></button>';
    window.button = shadow.querySelector('button');
    document.addEventListener('click', e => clicks.push([e.target.id, e.isTrusted]));
  </script>`, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
  const win = new BrowserWindow({ webPreferences: { session: isolated, sandbox: true } });
  const xhs = "https://creator.xiaohongshu.com/publish/publish";
  const toutiao = "https://mp.toutiao.com/profile_v4/graphic/publish";
  await win.loadURL(xhs);
  const run = (code) => win.webContents.executeJavaScript(code);
  assert.throws(() => setPublishLock(win, true, toutiao), /无法锁定/);
  setPublishLock(win, true, xhs);
  assert.equal(win.isEnabled(), false);
  await run("document.querySelector('[contenteditable]').focus()");
  await win.webContents.insertText("待审稿");
  assert.match(await run("document.querySelector('[contenteditable]').innerText"), /待审稿/);
  await clickCreatorSubmit(win, "发布");
  assert.deepEqual(await run("clicks"), [["host", true]]);
  await assert.rejects(clickCreatorSubmit(win, "发布"), /步骤/);
  setPublishLock(win, false, xhs);
  setPublishLock(win, true, xhs);
  for (const change of [
    "button.disabled = true",
    "button.disabled = false; document.body.insertAdjacentHTML('beforeend','<button>发布</button>')",
    "document.body.lastChild.remove(); document.body.insertAdjacentHTML('beforeend','<div style=\"position:fixed;inset:0\"></div>')",
  ]) {
    await run(change);
    await assert.rejects(clickCreatorSubmit(win, "发布"), /not found/);
  }
  assert.deepEqual(await run("clicks"), [["host", true]]);
  await run(`document.body.innerHTML = '<iframe style="margin:80px" srcdoc="<button onclick=parent.clicks.push(1)>发布</button>"></iframe>';
    new Promise(resolve => document.querySelector('iframe').onload = () => resolve(true))`);
  await clickCreatorSubmit(win, "发布");
  assert.deepEqual(await run("clicks"), [["host", true], 1]);
  setPublishLock(win, false, xhs);
  assert.equal(win.isEnabled(), true);
  await win.loadURL(toutiao);
  await run(`document.body.innerHTML = '<button id="preview">预览并发布</button><button id="confirm">确认发布</button>'`);
  setPublishLock(win, true, toutiao);
  assert.equal(win.isEnabled(), false);
  assert.match(win.getTitle(), /今日头条/);
  const other = new BrowserWindow({ webPreferences: { session: isolated, sandbox: true } });
  await other.loadURL("about:blank");
  other.focus();
  const focusedBefore = other.isFocused();
  assert.equal(other.isEnabled(), true);
  await assert.rejects(clickCreatorSubmit(win, "确认发布"), /步骤/);
  const preview = clickCreatorSubmit(win, "预览并发布");
  await assert.rejects(clickCreatorSubmit(win, "预览并发布"), /步骤/);
  await preview;
  await clickCreatorSubmit(win, "确认发布");
  await assert.rejects(clickCreatorSubmit(win, "立即发布"), /步骤/);
  assert.deepEqual(await run("clicks"), [["preview", true], ["confirm", true]]);
  assert.equal(other.isEnabled(), true);
  if (focusedBefore) assert.equal(other.isFocused(), true);
  other.destroy();
  setPublishLock(win, false, toutiao);
  assert.equal(win.isEnabled(), true);
  setPublishLock(win, true, toutiao, 20);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(win.isEnabled(), true);
  await assert.rejects(clickCreatorSubmit(win, "预览并发布"), /超时/);
  setPublishLock(win, false, toutiao);
  setPublishLock(win, true, toutiao);
  await win.loadURL(xhs);
  await assert.rejects(clickCreatorSubmit(win, "发布"), /状态已变化/);
  setPublishLock(win, false, toutiao);
  assert.equal(win.isEnabled(), true);
  console.log("PASS: both editors, native input, ordered single clicks, disabled, duplicate, covered, iframe, unlock, timeout and redirect");
}
test().then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
