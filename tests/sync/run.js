#!/usr/bin/env node
/*
 * 登录同步的端到端测试：在本地用 wrangler 跑主站真实的 Worker 入口（含 /api/laicai/*）和一个本地 D1，
 * 两个浏览器模拟两台设备。需要主站仓库（AaronCaoZJ.github.io）：
 *   LAICAI_WORKER_DIR=../AaronCaoZJ.github.io/worker npm run test:sync
 * 没设 LAICAI_WORKER_DIR 就跳过（不算失败）。wrangler 用 npx 临时装，本地 D1 放在临时目录，跑完删掉。
 */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startServer } = require("../ui/server");

const WORKER_DIR = process.env.LAICAI_WORKER_DIR && path.resolve(process.env.LAICAI_WORKER_DIR);
if (!WORKER_DIR) { console.log("跳过：没设 LAICAI_WORKER_DIR（主站仓库的 worker/ 目录）"); process.exit(0); }
if (!fs.existsSync(path.join(WORKER_DIR, "src", "laicai.js"))) { console.error(`${WORKER_DIR}/src/laicai.js 不存在`); process.exit(1); }

const WRANGLER = ["--yes", "wrangler@4"];
const PORT = 8787 + Math.floor(Math.random() * 500);
const NOW = "2026-11-30T15:05:39";

(async () => {
  const static_ = await startServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "laicai-sync-"));
  fs.symlinkSync(path.join(WORKER_DIR, "src"), path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "harness.js"), `
// /api/* 交给主站真实的 Worker 入口，其余转到本地静态服务器上的来财页面（同源，和线上一样）
import worker from "./src/index.js";
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return worker.fetch(request, env, ctx);
    return fetch(${JSON.stringify(static_.url)} + url.pathname + url.search);
  },
};`);
  fs.writeFileSync(path.join(dir, "wrangler.toml"), `name = "laicai-sync-test"
main = "harness.js"
compatibility_date = "2026-01-01"
[[d1_databases]]
binding = "DB"
database_name = "visitors"
database_id = "00000000-0000-0000-0000-000000000000"
[vars]
LAICAI_USERS = "Aaron, friend"
`);
  const npx = (args) => execFileSync("npx", [...WRANGLER, ...args], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] }).toString();
  npx(["d1", "execute", "visitors", "--local", "--file", path.join(WORKER_DIR, "schema.sql")]);
  const sql = (q) => JSON.parse(npx(["d1", "execute", "visitors", "--local", "--json", "--command", q]))[0].results;

  const dev = spawn("npx", [...WRANGLER, "dev", "--port", String(PORT)], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  dev.stdout.on("data", (d) => (log += d)); dev.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 120 && !/Ready on/.test(log); i++) await new Promise((r) => setTimeout(r, 500));
  if (!/Ready on/.test(log)) { console.error("wrangler dev 没起来：\n" + log.slice(-2000)); dev.kill(); process.exit(1); }

  const browser = await chromium.launch();
  const errors = [];
  async function device(label) {
    const page = await (await browser.newContext()).newPage();
    page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
    page.on("dialog", (d) => { page.lastDialog = d.message(); d.accept(); });
    await page.goto(`http://localhost:${PORT}/index.html?now=${NOW}&nosw`);
    await page.waitForFunction(() => window.LaiCai && window.LaiCai.model);
    return page;
  }
  const info = (p) => p.evaluate(() => ({ name: document.getElementById("profileName").textContent, gross: LaiCai.model.base.gross,
    synced: document.getElementById("profileBtn").classList.contains("synced") }));
  const status = async (p) => {
    await p.click("#profileBtn");
    const t = await p.locator(".pm-acct .pm-sub").innerText().catch(() => "");
    await p.keyboard.press("Escape");
    return t;
  };
  async function login(p, user, pass) {
    await p.click("#profileBtn"); await p.click("[data-act=login]");
    await p.fill("#loginUser", user); await p.fill("#loginPass", pass);
    await p.click("#loginSubmit");
    await p.waitForFunction(() => !document.getElementById("loginSubmit").disabled, null, { timeout: 20000 });
    const err = (await p.locator("#loginError").isVisible()) ? await p.locator("#loginError").innerText() : "";
    if (err) await p.click("#loginCancel");
    return err;
  }
  async function edit(p, fields) {
    await p.click("#settingsBtn");
    for (const [k, v] of Object.entries(fields)) await p.fill(`#f_${k}`, String(v));
    await p.click("#doneBtn");
  }
  const settle = (p) => p.waitForTimeout(1600);         // 改动 1 秒后上传，多等一点

  const steps = [];
  const step = (name, fn) => steps.push({ name, fn });
  let A, B, C, D;

  step("首次登录：名单里的名字设定密码，本机档案带进账号", async () => {
    A = await device("A");
    await edit(A, { name: "本地档案", gross: 41000 });
    assert.equal(await login(A, "Aaron", "secret123"), "");
    assert.match(A.lastDialog, /已经启用/);
    assert.deepEqual(await info(A), { name: "本地档案", gross: 41000, synced: true });
  });
  step("改设置自动上传，服务器上只有密文", async () => {
    await edit(A, { name: "公司 X", gross: 52000 }); await settle(A);
    assert.match(await status(A), /已同步/);
    const row = sql("SELECT user, auth, data FROM laicai")[0];
    assert.equal(row.user, "aaron");
    assert.match(row.auth, /^[0-9a-f]{64}$/);
    assert.ok(!Buffer.from(row.data, "base64").toString("latin1").includes("52000") && !row.data.includes("52000"), "密文里有明文");
  });
  step("错密码、名单外的名字：同样的提示", async () => {
    B = await device("B");
    assert.match(await login(B, "aaron", "wrongpass"), /账号或密码不对/);
    assert.match(await login(B, "mallory", "secret123"), /账号或密码不对/);
  });
  step("另一台设备登录看到同一批档案，改了以后这边刷新能拿到", async () => {
    assert.equal(await login(B, "aaron", "secret123"), "");
    assert.deepEqual(await info(B), { name: "公司 X", gross: 52000, synced: true });
    await edit(B, { gross: 60000 }); await settle(B);
    await A.reload(); await A.waitForFunction(() => window.LaiCai && window.LaiCai.model); await A.waitForTimeout(1500);
    assert.equal((await info(A)).gross, 60000);
  });
  step("两边都基于旧版本改：后存的一方换成最新版并提示", async () => {
    await edit(A, { gross: 61000 }); await settle(A);
    await edit(B, { gross: 62000 }); await settle(B);
    assert.equal((await info(B)).gross, 61000);
    assert.match(await status(B), /另一台设备先改过/);
  });
  step("朋友的账号和这边隔离；连错 5 次锁住，锁着时对的密码也不行", async () => {
    C = await device("朋友");
    assert.equal(await login(C, "friend", "hunter22"), "");
    assert.equal((await info(C)).gross, 30000);
    D = await device("坏人");
    for (let i = 1; i <= 5; i++) await login(D, "friend", `guess${i}xx`);
    assert.match(await login(D, "friend", "hunter22"), /输错太多次/);
  });
  step("退出登录：本机的账号档案和钥匙清掉，换回登录前的档案", async () => {
    await A.click("#profileBtn"); await A.click("[data-act=logout]"); await A.waitForTimeout(800);
    assert.deepEqual(await info(A), { name: "本地档案", gross: 41000, synced: false });
    assert.equal(await A.evaluate(() => !!(localStorage.getItem("laicai.session") || localStorage.getItem("laicai.v2.account"))), false);
  });

  let failed = 0;
  for (const s of steps) {
    try { await s.fn(); console.log(`✓ ${s.name}`); }
    catch (e) { failed++; console.log(`✗ ${s.name}\n    ${String(e.message || e).split("\n").slice(0, 5).join("\n    ")}`); break; }
  }
  if (errors.length) { failed++; console.log("页面报错：", errors); }
  await browser.close();
  dev.kill();
  await static_.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(failed ? "\n有失败" : "\n全部通过");
  process.exit(failed ? 1 : 0);
})();
