// After build: pnpm --filter @forge/company-desktop exec electron scripts/test-reader-versions.mjs
import { app, BrowserWindow } from "electron";
import { fileURLToPath } from "node:url";

async function test() {
  await app.whenReady();
  const win = new BrowserWindow({
    show: false, width: 900, height: 650,
    webPreferences: { partition: "reader-versions-test", sandbox: true, contextIsolation: true },
  });
  await win.loadFile(fileURLToPath(new URL("../src/renderer/index.html", import.meta.url)));
  await win.webContents.executeJavaScript(`(() => {
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    const versions = Array.from({ length: 11 }, (_, i) => ({
      id: "output-" + i, version: i + 1, stepId: "draft", status: i === 10 ? "waiting" : "delivered",
      title: "文稿 " + (i + 1), by: "员工 " + (i + 1), bodyMd: "正文 " + (i + 1),
      createdAt: new Date(2026, 11, i + 1).toISOString(),
    }));
    const step = { id: "draft", name: "处理", role: "custom", confirm: true };
    const d = state.detail = { id: "test", title: "测试", stepId: "draft", flow: { steps: [step] },
      status: "wait_you", outputs: versions };
    const card = document.createElement("div");
    document.body.append(card);
    card.innerHTML = outputCard({ d, stepMeta: step, versions, latest: versions.at(-1),
      key: "test:draft", waiting: true, editable: true });
    card.querySelector('[data-output-id="output-2"]').click();
    const read = () => $("#reader .reader-body").textContent.trim();
    check(read() === "正文 3" && $("#readerTitle").textContent.includes("只读"), "card opened wrong version");
    check(!$("#reader [data-edit-doc]"), "history must be read-only");
    $('#reader [data-output-id="output-0"]').click();
    check(read() === "正文 1" && $("#reader .hint").textContent.includes("员工 1"), "stale body or metadata");
    check($("#reader .ver-mark.on").dataset.outputId === "output-0", "selection not highlighted");
    check($(".reader-versions").scrollWidth <= $(".reader-versions").clientWidth, "horizontal overflow");
    $('#reader [data-output-id="output-10"]').click();
    check(read() === "正文 11", "latest was not restored");
    $("#reader [data-edit-doc]").click();
    check($("#readerEditBody").value === "正文 11" && !$(".reader-versions"), "editor must use latest");
    $("[data-cancel-reader-edit]").click();
    $('#reader [data-output-id="output-1"]').click();
    $("[data-close-reader]").click();
    card.querySelector(".doc-card-main").click();
    check(read() === "正文 11", "history selection leaked into next open");
  })()`);
  console.log("PASS: version selection, read-only history, latest editing, wrap and reopen");
}

test().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
