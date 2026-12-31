import fs from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = fs.mkdtempSync(join(tmpdir(), "forge-company-test-"));
const sockets = [];
const child = spawn(
  process.argv[2],
  [
    "--user-data-dir=" + dir + "/ui",
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
  ],
  {
    env: {
      ...process.env,
      FORGE_DATA_DIR: dir,
      FORGE_CONFIG_PATH: dir + "/config.json",
    },
    stdio: ["ignore", "ignore", "pipe"],
  },
);
let port;
child.stderr.on("data", (data) => {
  port ??= String(data).match(
    /DevTools listening on ws:\/\/127.0.0.1:(\d+)/,
  )?.[1];
});
async function page(company) {
  for (let i = 0; i < 80; i++) {
    await delay(250);
    const active = join(dir, "ui", "DevToolsActivePort");
    if (!port && fs.existsSync(active))
      port = Number(fs.readFileSync(active, "utf8").split("\n")[0]);
    if (!port) continue;
    const list = await (
      await fetch("http://127.0.0.1:" + port + "/json/list")
    ).json();
    const target = list.find(
      (t) =>
        t.type === "page" &&
        t.url.startsWith("file:") &&
        t.url.includes("company-desktop") === company,
    );
    if (!target) continue;
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    sockets.push(socket);
    await new Promise((r) => (socket.onopen = r));
    let id = 0;
    return async (expression) =>
      new Promise((resolve, reject) => {
        socket.onmessage = (e) => {
          const x = JSON.parse(e.data);
          if (x.id !== id) return;
        if (x.error) return reject(Error(x.error.message));
          if (x.result?.exceptionDetails)
            return reject(Error(x.result.result.description));
          resolve(x.result.result.value);
        };
        socket.send(
          JSON.stringify({
            id: ++id,
            method: "Runtime.evaluate",
            params: { expression, awaitPromise: true, returnByValue: true },
          }),
        );
      });
  }
  throw Error("no page");
}
try {
  const desktop = await page(false);
  await delay(2400);
  console.log(
    await desktop("window.forgeDesktop.openCompany('forge://company/home')"),
  );
  const company = await page(true);
  await delay(1800);
  const preview =
    await company(`document.querySelector('#previewCompany').click();
 const demo=document.querySelector('#companyDemo');
 demo.querySelector('summary').click();
 const opened=demo.open && demo.querySelector('details').open;
 demo.close(); opened`);
  if (!preview) throw Error("offline preview failed");
  const recovered = await company(`(async()=>{
 const original=api;
 let calls=0;
 try {
   api=()=>++calls===1 ? {invoke:async()=>{throw Error("offline")}} : original();
   await loadAll({reason:'manual'});
   await new Promise(r=>setTimeout(r,2500));
   return calls===2 && document.querySelector("#globalStatus").textContent==="还没有公司";
 } finally { api=original }
 })()`);
  if (!recovered) throw Error("Company did not recover");
  const result = await company("window.forgeCompany.invoke('company.list',{})");
  if (!Array.isArray(result) || result.length) throw Error("not isolated");
  await company(
    "document.querySelector('#createCompanyForm [name=name]').value='验收公司';document.querySelector('#createCompanyForm').requestSubmit();true",
  );
  let data;
  for (let i = 0; i < 60; i++) {
    await delay(500);
    // Creation reloads the window. Wait for the new document to render.
    data = await company(
      `["globalStatus", "companyLabel", "navPeopleCount", "navGatheringCount"]
        .map(id => document.getElementById(id)?.textContent ?? "")`,
    );
    if (data[0].includes("已同步") && data[3] === "1") break;
  }
  console.log(data);
  if (
    !data[0].includes("已同步") ||
    data[1] !== "验收公司" ||
    data[2] !== "4" ||
    data[3] !== "1"
  )
    throw Error("starter failed");
  console.log("PASS");
} finally {
  for (const socket of sockets) socket.close();
  child.kill("SIGTERM");
  const pidFile = join(dir, "daemon.pid");
  if (fs.existsSync(pidFile)) {
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    if (Number.isSafeInteger(pid) && pid > 1) {
      try {
        process.kill(pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  }
  await delay(2000);
}
