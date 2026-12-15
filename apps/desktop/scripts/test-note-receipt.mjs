// Run after build: pnpm --filter @forge/desktop exec electron scripts/test-note-receipt.mjs
import assert from "node:assert/strict";
import { app, session } from "electron";
import { lookupNote, publicNoteUrl } from "../dist/browser/note-receipt.js";

async function test() {
  app.on("window-all-closed", () => {});
  await app.whenReady();
  const isolated = session.fromPartition("test-note-receipt");
  const url = "https://www.xiaohongshu.com/explore/0123456789abcdef01234567";
  const title = "这是一条用于核对发布时间和标题的测试笔记";
  const query = { title, submittedAt: new Date(2026, 11, 15, 15, 25, 23).toISOString() };
  let rows = "";
  isolated.protocol.handle("https", () => new Response(`<!doctype html><meta charset="utf-8">
    <div>全部 1</div><div onclick="this.className='active'">已发布</div><div>审核中</div><div>未通过</div>
    ${rows}`, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
  const card = `<section><div style="cursor:pointer" onclick="window.open('${url}?source=manager')">${title}</div>
    <div>2026-12-15 15:25</div><div>0</div></section>`;
  rows = `<div>审核中</div>${card}`;
  assert.deepEqual(await lookupNote(query, isolated), { status: "reviewing" });
  rows = `<div>未通过</div>${card}`;
  assert.deepEqual(await lookupNote(query, isolated), { status: "rejected" });
  rows = card + card;
  assert.equal(await lookupNote(query, isolated), null);
  rows = card + card.replace("15:25", "11:20");
  assert.equal((await lookupNote(query, isolated))?.status, "published");
  rows = card;
  assert.deepEqual(await lookupNote(query, isolated), { status: "published", url });
  rows = `<section><img alt="封面"><div><div>${title}</div><div>2026-12-15 15:25</div></div>
    <button onclick="window.open('https://creator.xiaohongshu.com/new/comments?noteId=0123456789abcdef01234567')">评论管理</button></section>`;
  assert.deepEqual(await lookupNote(query, isolated), { status: "published", url });
  assert.equal(publicNoteUrl(url.replace(".com/", ".com.invalid/")), undefined);
  assert.equal(publicNoteUrl("https://creator.xiaohongshu.com/new/note-manager"), undefined);
  console.log("PASS: pending, rejected, ambiguous, older duplicate, public link, URL filtering");
}
test().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
