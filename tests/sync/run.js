#!/usr/bin/env node
/*
 * 登录同步的端到端测试：在本地用 wrangler 跑主站真实的 Worker 入口（含 /api/laicai/*）和一个本地 D1，
 * 几个浏览器模拟几台设备，含家庭共享。需要主站仓库（AaronCaoZJ.github.io）：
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
  step("朋友的账号和这边隔离", async () => {
    C = await device("朋友");
    assert.equal(await login(C, "friend", "hunter22"), "");
    assert.equal((await info(C)).gross, 30000);
  });

  // ─── 家庭合计 ───
  const reload = async (p) => { await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model); await p.waitForTimeout(1500); };
  async function family(p, pass, act = "family-on") {
    await p.click("#profileBtn"); await p.click(`[data-act=${act}]`);
    await p.fill("#familyPass", pass); await p.click("#familySubmit");
    await p.waitForFunction(() => !document.getElementById("familySheet").open, null, { timeout: 20000 });
    await p.waitForTimeout(500);
  }
  const people = (p) => p.evaluate(() => [...document.querySelectorAll("#famPeople li")].map((li) =>
    li.querySelector(".fam-name").innerText + " | " + li.querySelector(".fam-meta").innerText + " | " + li.querySelector(".fam-v small").innerText));
  step("家庭共享：一方先开，那时服务器还没部署共享接口：提示没传上去，也提示等对方", async () => {
    const down = (r) => r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"not_found"}' });
    await A.route("**/api/laicai/share", down);
    await family(A, "我们家的口令2027");
    assert.equal(await A.evaluate(() => document.getElementById("mod-family").hidden), false);
    const note = await A.locator("#famNote").innerText();
    assert.match(note, /你的共享没传上去/);
    assert.match(note, /对方还没打开家庭共享/);
    await A.unroute("**/api/laicai/share", down);
    assert.equal(sql("SELECT count(*) AS n FROM laicai_share")[0].n, 0);
  });
  step("家庭共享：两人同一个口令，之前没传上去的打开页面自动补传，互相看到，合计等于两人之和", async () => {
    await family(C, "我们家的口令2027");
    assert.match(await C.locator("#famNote").innerText(), /对方还没打开家庭共享/);
    await reload(A);                           // A 打开页面：补传自己的，取到 C 的
    assert.equal(await A.locator("#famNote").isVisible(), false);
    // C 不刷新、页面一直开着：等对方时每 20 秒取一次，自己就出现 A
    await C.waitForFunction(() => document.querySelectorAll("#famPeople li").length === 2, null, { timeout: 30000 });
    const a = await people(A), c = await people(C);
    assert.equal(a.length, 2); assert.equal(c.length, 2);
    assert.match(a[1], /✓ 已核对/, "两边算的全年到手应该对得上");
    assert.match(c[1], /✓ 已核对/);
    assert.match(a[1], /^friend \| 我的公司 · 上班中/);
    assert.match(c[1], /^aaron \| 公司 X · 上班中/);
    // A 这边算出的朋友本月到手 = 朋友自己看板上的本月到手
    const friendMonthOnA = a[1].match(/本月 ¥([\d,]+)/)[1];
    const friendMonthOwn = (await C.locator("#tMonth").innerText()).replace(/[^\d.]/g, "");
    assert.equal(friendMonthOnA, Math.round(Number(friendMonthOwn)).toLocaleString("en-US"));
    const total = await A.evaluate(() => {
      const v = [...document.querySelectorAll("#famPeople .fam-today")].map((b) => Number(b.innerText.replace(/[^\d.]/g, "")));
      return [v[0] + v[1], Number(document.getElementById("famTotal").innerText.replace(/[^\d.]/g, ""))];
    });
    assert.ok(Math.abs(total[0] - total[1]) < 0.05, `合计 ${total[1]} ≠ ${total[0]}`);
  });
  step("家庭共享：两边算法不一样（比如一方是旧版本）时提示", async () => {
    // 朋友那边的算法被改坏：全年到手多算 1000，改一下设置让它重新上传
    await C.evaluate(() => { const f = Salary.projectYear; window.__orig = f;
      Salary.projectYear = (...a) => { const r = f(...a); return r && Object.assign({}, r, { r: Object.assign({}, r.r, { cash_net: r.r.cash_net + 1000 }) }); }; });
    await edit(C, { gross: 30500 }); await settle(C);
    await reload(A);
    assert.doesNotMatch((await people(A))[1], /已核对/);
    assert.match(await A.locator("#famNote").innerText(), /friend 的数字两边算得不一样.*对方算 ¥[\d,.]+，这边算 ¥[\d,.]+/);
    await reload(C);                           // 朋友刷新（算法恢复），重新上传
    await reload(A);
    assert.match((await people(A))[1], /✓ 已核对/);
    assert.equal(await A.locator("#famNote").isVisible(), false);
  });
  const familyOn = (p) => p.evaluate(() => !document.getElementById("mod-family").hidden);
  step("家庭共享：同一个账号的另一台设备不用再输口令，打开就自动开启", async () => {
    assert.equal(await familyOn(B), false);
    await reload(B);
    assert.equal(await familyOn(B), true);
    assert.match((await people(B))[1], /^friend \| .*✓ 已核对/);
  });
  step("家庭共享：更新前各台设备自己输的口令不一样（手机输错）：一台设备「更换家庭口令」后其他设备跟上", async () => {
    // 模拟更新前的状态：B 本机存着一个输错的口令算出的钥匙，账号里没有家庭钥匙
    await B.evaluate(async () => {
      const s = JSON.parse(localStorage.getItem("laicai.session"));
      s.familyKey = await LaiCaiSync.deriveFamilyKey("我们家的口令2O27");   // 0 输成了 O
      delete s.familySync;
      localStorage.setItem("laicai.session", JSON.stringify(s));
    });
    await reload(B);                           // B 打开页面，用错的钥匙重传了 aaron 的共享档案
    assert.match((await people(B))[1], /家庭口令和你的不一样/);
    await reload(C);
    assert.match((await people(C))[1], /^aaron \| 家庭口令和你的不一样/, "朋友那边也看不到 aaron 了（就是这次遇到的情况）");
    // 修：在 A（口令是对的那台）上「更换家庭口令」，输同一个口令，前后带空格、全角数字也算同一个
    await family(A, "  我们家的口令２０２７ ", "family-change");
    await reload(B);
    assert.match((await people(B))[1], /^friend \| .*✓ 已核对/, "B 应该自动换成 A 的钥匙");
    await reload(C);
    assert.match((await people(C))[1], /^aaron \| 公司 X/);
  });
  step("家庭共享：更换成不一样的口令，自己的设备都跟着换，朋友那边看不到；换回来又能看到", async () => {
    await family(B, "别的口令abcdefg", "family-change");
    assert.match((await people(B))[1], /家庭口令和你的不一样/);
    await reload(A);
    assert.match((await people(A))[1], /家庭口令和你的不一样/, "A 也应该跟着换");
    await reload(C);
    assert.match((await people(C))[1], /家庭口令和你的不一样/);
    await family(A, "我们家的口令2027", "family-change");
    await reload(C);
    assert.match((await people(C))[1], /^aaron \| 公司 X/);
    await reload(B);
    assert.match((await people(B))[1], /✓ 已核对/);
  });
  step("家庭共享：一方停止后，另一方看不到了", async () => {
    await C.click("#profileBtn"); await C.click("[data-act=family-off]"); await C.waitForTimeout(500);
    assert.equal(await familyOn(C), false);
    await reload(A);
    assert.equal((await people(A)).length, 1);
    assert.match(await A.locator("#famNote").innerText(), /对方还没打开家庭共享/);
  });
  step("家庭共享：在一台设备上停止，自己的其他设备也停止", async () => {
    await B.click("#profileBtn"); await B.click("[data-act=family-off]"); await B.waitForTimeout(1500);
    assert.equal(await familyOn(B), false);
    await reload(A);
    assert.equal(await familyOn(A), false);
    assert.equal(sql("SELECT count(*) AS n FROM laicai_share")[0].n, 0);
  });

  step("输错很多次也不锁：错的进不去，对的随时能进", async () => {
    D = await device("另一台");
    for (let i = 1; i <= 8; i++) assert.match(await login(D, "friend", `guess${i}xx`), /账号或密码不对/);
    assert.equal(await login(D, "friend", "hunter22"), "");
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
