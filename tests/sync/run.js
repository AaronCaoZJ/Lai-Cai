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
  step("存款和到手核对跟着账号到另一台设备", async () => {
    await A.click(".tabs-top [data-view=savings]");
    await A.click("#savStart");
    await A.fill('.sav-row[data-i="0"] [data-f=amount]', "88888");
    await A.click("#savSave");
    await A.click(".tabs-top [data-view=income]");
    const m = await A.evaluate(() => document.querySelector("#actStrip button.act-cell").dataset.m);
    await A.click(`#actStrip .act-cell[data-m="${m}"]`);
    await A.fill('#actPop [data-k="net"]', "12345"); await A.click('#actPop [data-act="save"]');
    await settle(A);
    assert.match(await status(A), /已同步/);
    await B.reload(); await B.waitForFunction(() => window.LaiCai && window.LaiCai.model); await B.waitForTimeout(1500);
    await B.click(".tabs-top [data-view=savings]");
    assert.equal(await B.locator("#savTotal").innerText(), "¥88,888");
    await B.click(".tabs-top [data-view=income]");
    assert.match(await B.locator(`#actStrip .act-cell[data-m="${m}"]`).innerText(), /12,345/);
    assert.ok(!sql("SELECT data FROM laicai")[0].data.includes("88888"), "密文里有明文");
  });
  step("朋友的账号和这边隔离", async () => {
    C = await device("朋友");
    assert.equal(await login(C, "friend", "hunter22"), "");
    assert.equal((await info(C)).gross, 30000);
  });

  // ─── 家庭合计（不用口令：账号之间用 ECDH 算出同一把钥匙）───
  const reload = async (p) => { await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model); await p.waitForTimeout(1500); };
  const people = (p) => p.evaluate(() => [...document.querySelectorAll("#famPeople li")].map((li) =>
    li.querySelector(".fam-name").innerText + " | " + li.querySelector(".fam-meta").innerText + " | " + li.querySelector(".fam-v small").innerText));
  const familyOn = (p) => p.evaluate(() => !document.getElementById("mod-family").hidden);
  // 等到第二个人那一行符合（页面自己每 20 秒取一次，不刷新）
  const waitPartner = (p, re, timeout = 60000) => p.waitForFunction((src) => {
    const li = document.querySelectorAll("#famPeople li")[1];
    return li && new RegExp(src).test(li.querySelector(".fam-name").innerText + " | " + li.querySelector(".fam-meta").innerText);
  }, re.source, { timeout, polling: 500 });
  async function enable(p) {
    await p.click("#profileBtn"); await p.click("[data-act=family-on]");     // 确认框由 device() 里的 dialog 处理自动点确定
    await p.waitForFunction(() => !document.getElementById("mod-family").hidden, null, { timeout: 20000 });
    await p.waitForTimeout(800);
  }
  async function stop(p) {
    await p.click("#profileBtn"); await p.click("[data-act=family-off]"); await p.waitForTimeout(1500);
  }
  const checkTotals = async (p) => {
    const total = await p.evaluate(() => {
      const v = [...document.querySelectorAll("#famPeople .fam-today")].map((b) => Number(b.innerText.replace(/[^\d.]/g, "")));
      return [v[0] + v[1], Number(document.getElementById("famTotal").innerText.replace(/[^\d.]/g, ""))];
    });
    assert.ok(Math.abs(total[0] - total[1]) < 0.05, `合计 ${total[1]} ≠ ${total[0]}`);
  };

  step("家庭共享：以前用家庭口令共享的两个人，更新后自动换成新方式，不用做任何事", async () => {
    // 更新前的状态：两边本机存着家庭口令的钥匙，服务器上是旧格式的共享记录
    for (const p of [A, C]) await p.evaluate(() => {
      const s = JSON.parse(localStorage.getItem("laicai.session")); s.familyKey = "b2xkLWZhbWlseS1rZXktMDEyMzQ1Njc4OWFiY2RlZg=="; s.familySync = true;
      localStorage.setItem("laicai.session", JSON.stringify(s));
    });
    const junk = () => Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 37 + 11) % 256)).toString("base64");
    sql(`INSERT INTO laicai_share (user, data, iv, updated) VALUES ('aaron', '${junk()}', 'AAAAAAAAAAAAAAAA', 1), ('friend', '${junk()}', 'AAAAAAAAAAAAAAAA', 1)`);
    await reload(A);
    assert.equal(await familyOn(A), true, "A 应该自动开启");
    assert.match((await people(A))[1], /^friend \| 对方的页面还是旧版本/);
    await reload(C);
    assert.equal(await familyOn(C), true);
    // 两边各自的页面开着，不刷新：互相拿到对方的公钥、重传，一分钟内都能看到对方
    await waitPartner(A, /^friend \| 我的公司 · 上班中 · ✓ 已核对/);
    await waitPartner(C, /^aaron \| 公司 X · 上班中 · ✓ 已核对/);
    // A 这边算出的朋友本月到手 = 朋友自己看板上的本月到手
    const friendMonthOnA = (await people(A))[1].match(/本月 ¥([\d,]+)/)[1];
    const friendMonthOwn = (await C.locator("#tMonth").innerText()).replace(/[^\d.]/g, "");
    assert.equal(friendMonthOnA, Math.round(Number(friendMonthOwn)).toLocaleString("en-US"));
    await checkTotals(A); await checkTotals(C);
    // 服务器上：公钥和密文，没有档案内容；本机的家庭口令钥匙清掉了
    for (const row of sql("SELECT data FROM laicai_share")) {
      const o = JSON.parse(Buffer.from(row.data, "base64").toString("utf8"));
      assert.equal(o.v, 2); assert.ok(o.pub && o.to);
      assert.ok(!JSON.stringify(o).includes("公司") && !JSON.stringify(o).includes("30000"), "共享记录里有明文");
    }
    assert.equal(await A.evaluate(() => "familyKey" in JSON.parse(localStorage.getItem("laicai.session"))), false);
  });
  step("家庭共享：两边算法不一样（比如一方是旧版本）时提示", async () => {
    // 朋友那边的算法被改坏：全年到手多算 1000，改一下设置让它重新上传
    await C.evaluate(() => { const f = Salary.projectYear;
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
  step("家庭合计：点开家人那一行，看到对方这一年的总包、税前总包、个税等，和对方自己算的一样；每秒刷新不会重画掉展开的明细；再点收起", async () => {
    await reload(A);
    assert.equal(await A.locator("#famPeople li:first-child .fam-sav-row").count(), 0, "自己那一行不能点开");
    const row = A.locator('#famPeople li[data-user="friend"] .fam-sav-row');
    await row.click(); await A.waitForTimeout(800);
    const pay = A.locator('#famPeople li[data-user="friend"] .fam-pay');
    // 一张表：项目、全年预计、截至今天
    const tbl = await pay.evaluate((el) => ({
      head: [...el.querySelectorAll("thead th")].map((th) => th.innerText.trim()),
      rows: Object.fromEntries([...el.querySelectorAll("tbody tr")].map((tr) => {
        const td = [...tr.children];
        return [td[0].querySelector(".fam-pay-k").firstChild.textContent.trim(), td.slice(1).map((x) => x.innerText.trim())];
      })),
    }));
    assert.deepEqual(tbl.head, ["", "全年预计", "截至今天"]);
    assert.deepEqual(Object.keys(tbl.rows), ["税前总包", "税后现金", "公积金", "税后总包", "个税", "五险一金", "综合税率"]);
    const n = (x) => Number(String(x).replace(/[^\d.]/g, ""));
    const R = tbl.rows;
    // 全年：税后总包 = 税后现金 + 公积金；和朋友自己页面上「钱去哪了」的总包、个税一样
    assert.equal(n(R["税后总包"][0]), n(R["税后现金"][0]) + n(R["公积金"][0]));
    const fx = (await C.locator("#flowExtra").innerText()).replace(/\s+/g, " ");
    assert.equal(n(R["税后总包"][0]), n(fx.match(/总包（[^）]*） ?¥([\d,]+)/)[1]));
    assert.equal(n(R["个税"][0]), n(await C.locator("#flowList li", { hasText: "个税" }).locator(".v").innerText()));
    // 截至今天：已入账的公积金、已缴个税和朋友自己看板上的卡片一样
    // 今年已到手的现金就是这一行上面写的「今年 ¥…」，表里不重复；已入账的税后总额 = 它 + 已入账的公积金
    const yearOwn = n(await C.locator("#tYear").innerText());
    assert.match((await people(A))[1], new RegExp(`今年 ¥${yearOwn.toLocaleString("en-US")}`));
    assert.equal(n(R["个税"][1]), n(await C.locator("#tTax").innerText()));
    assert.equal(n(R["公积金"][1]), n(await C.locator("#tHf").innerText()));
    assert.equal(n(R["税后总包"][1]), yearOwn + n(R["公积金"][1]));
    for (const k of ["税前总包", "税后现金", "五险一金", "综合税率"]) assert.equal(R[k][1], "", `${k} 截至今天空着`);
    const notes = await pay.evaluate((el) => Object.fromEntries([...el.querySelectorAll("tbody tr")].map((tr) => {
      const k = tr.querySelector(".fam-pay-k"); return [k.firstChild.textContent.trim(), (k.querySelector("small") || { innerText: "" }).innerText];
    })));
    // 带不带奖金写清楚：朋友是 13 薪 + 年终奖，12 月 10 日一起发；今天是 11 月 30 日
    assert.match((await pay.locator(".fam-pay-head").innerText()).replace(/\s+/g, " "), /奖金：第 13 薪、年终奖/);
    assert.equal(notes["税前总包"], "月薪 + 奖金，不含公积金");
    assert.equal(notes["税后现金"], "打到卡上的，含奖金税后");
    assert.equal(notes["公积金"], "个人加公司缴的，奖金不缴");
    assert.equal(notes["税后总包"], "税后现金（含奖金） + 公积金");
    assert.equal(notes["个税"], "含奖金的税；截至今天是已缴的");
    assert.equal(notes["五险一金"], "个人缴的部分，奖金不缴");
    assert.equal(await pay.locator(".fam-pay-foot").innerText(), "截至今天不含第 13 薪和年终奖（12 月 10 日才发）。");
    // 每秒都在刷新今天的数字：展开的明细还是同一个元素，没被重画
    await pay.evaluate((el) => { el.dataset.mark = "1"; });
    await A.waitForTimeout(2500);
    assert.equal(await A.locator('#famPeople .fam-pay[data-mark="1"]').count(), 1, "展开的明细被重画了");
    assert.equal(await row.getAttribute("aria-expanded"), "true");
    await checkTotals(A);
    await row.click(); await A.waitForTimeout(800);
    assert.equal(await A.locator("#famPeople .fam-pay").count(), 0, "收起来");
    assert.equal(await row.getAttribute("aria-expanded"), "false");
  });
  step("家庭共享：同一个账号的另一台设备什么都不用做，打开就自动开启", async () => {
    assert.equal(await familyOn(B), false);
    await reload(B);
    assert.equal(await familyOn(B), true);
    assert.match((await people(B))[1], /^friend \| .*✓ 已核对/);
  });
  step("家庭共享：自己的共享没传上去时提示，下次打开页面自动补传", async () => {
    const down = (r) => r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"not_found"}' });
    await C.route("**/api/laicai/share", down);
    await edit(C, { gross: 30600 }); await settle(C);
    assert.match(await C.locator("#famNote").innerText(), /你的共享没传上去/);
    await C.unroute("**/api/laicai/share", down);
    await reload(C);
    assert.equal(await C.locator("#famNote").isVisible(), false);
    await reload(A);
    assert.match((await people(A))[1], /✓ 已核对/);
  });
  step("家庭共享：一方停止后，另一方看不到了", async () => {
    await stop(C);
    assert.equal(await familyOn(C), false);
    await reload(A);
    assert.equal((await people(A)).length, 1);
    assert.match(await A.locator("#famNote").innerText(), /对方还没打开家庭共享/);
  });
  step("家庭共享：在一台设备上停止，自己的其他设备也停止", async () => {
    await stop(B);
    assert.equal(await familyOn(B), false);
    await reload(A);
    assert.equal(await familyOn(A), false);
    assert.equal(sql("SELECT count(*) AS n FROM laicai_share")[0].n, 0);
  });
  step("家庭共享：重新开启只要在菜单里点一下，不用口令", async () => {
    await enable(C);
    assert.match(await C.locator("#famNote").innerText(), /对方还没打开家庭共享/);
    await enable(A);
    await waitPartner(A, /^friend \| .*✓ 已核对/);
    await waitPartner(C, /^aaron \| .*✓ 已核对/);
    await reload(B);
    assert.match((await people(B))[1], /^friend \| .*✓ 已核对/, "B 也跟着开启");
  });

  // ─── 家庭存款：和收入一样，开着家庭共享就自动互通 ───
  const famSav = (p) => p.evaluate(() => document.getElementById("savFamCard").hidden ? null
    : [...document.querySelectorAll("#savFamPeople li")].map((li) => li.innerText.replace(/\s+/g, " ").trim()));
  step("家庭存款：开着家庭共享，两边的存款自动互通、不用另外设置；按自己的主货币合计；服务器看不到余额；停止共享后看不到", async () => {
    // A（aaron）记过 ¥88,888；朋友 C 没记存款
    await reload(A); await A.click(".tabs-top [data-view=savings]");
    let rows = await famSav(A);
    assert.match(rows[0], /^A aaron（我） .*¥88,888$/);
    assert.match(rows[1], /^F friend 对方还没记存款 —$/);
    // 和收入页的家庭合计一样：几个人的合计是大数字；下面一行一起存下多少（还没有两个月的记录，先不写）
    const famHead = (p) => p.evaluate(() => ["savFamLabel", "savFamTotal", "savFamSub"].map((id) => document.getElementById(id).innerText.replace(/\s+/g, " ").trim()));
    assert.deepEqual(await famHead(A), ["2 人存款合计", "¥88,888", ""]);
    assert.equal(await A.locator("#savFamCard").evaluate((c) => c.classList.contains("family-card")), true, "和收入页的家庭合计同一种卡片");
    await reload(C); await C.click(".tabs-top [data-view=savings]");
    assert.equal(await C.locator("#savEmpty").isVisible(), true, "朋友自己还没记存款");
    rows = await famSav(C);
    assert.match(rows[0], /^F friend（我） 还没记存款 —$/);
    assert.match(rows[1], /^A aaron .*¥88,888$/, "不用设置，朋友直接看到 A 的存款");
    // 朋友记一笔，A 那边打开页面就有（和收入页一样：拿到过对方的数据以后，页面开着时不频繁去取）
    await C.click("#savStart");
    await C.fill('.sav-row[data-i="0"] [data-f=amount]', "1000");
    await C.click("#savSave"); await settle(C);
    assert.match((await famSav(C))[0], /^F friend（我） .*¥1,000$/);
    // 朋友设一个存款目标
    await C.click("#savEditBtn"); await C.fill("#savGoalAmt", "50000"); await C.fill("#savGoalDate", "2027-12"); await C.click("#savSave"); await settle(C);
    await reload(A); await A.click(".tabs-top [data-view=savings]");
    assert.match((await famSav(A))[1], /^F friend .*¥1,000$/);
    // 点开朋友那一行：按类别列出他的每个账户
    await A.click('#savFamPeople li[data-user="friend"] .fam-sav-row');
    await A.waitForTimeout(800);
    assert.match((await A.locator('#savFamPeople li[data-user="friend"] .fam-accs').innerText()).replace(/\s+/g, " "), /活钱 ¥1,000 .*银行卡 .*¥1,000/);
    // 资产组成：朋友的账户也画进去，用条纹；总资产含家人
    assert.ok(await A.locator("#savFlow .sf-fam").count() >= 1, "分流图里有家人的条纹");
    assert.match(await A.locator("#savFlow .sf-m").textContent(), /总资产（含家人） ¥89,888/);
    assert.match(await A.locator("#savFlowFam").innerText(), /条纹是 friend 共享的账户/);
    await A.click("#savBigBtn");
    assert.equal(await A.locator("#savFlowBig .sf-fam[data-ni]").count(), 1, "大图里朋友的那个账户是条纹");
    const fni = await A.locator("#savFlowBig .sf-fam[data-ni]").getAttribute("data-ni");
    await A.hover(`#savFlowBig .sf-hit[data-ni="${fni}"]`);
    assert.match((await A.locator("#tooltip").innerText()).replace(/\s+/g, " "), /^银行卡 是谁的 friend 类别 活钱 余额 ¥1,000 占总资产/);
    await A.click("#savBigClose");
    // 目标：自己的（还没设）下面接着朋友的
    assert.match((await A.locator("#savGoal").innerText()).replace(/\s+/g, " "), /还没设目标.*friend 的目标 ¥50,000 · 2027 年 12 月前 2% 还差 ¥49,000/);
    assert.deepEqual((await famHead(A)).slice(0, 2), ["2 人存款合计", "¥89,888"]);
    // 每月变化：A 补记一笔 10 月的余额，凑够两个月；走势上多一条家庭合计的虚线，上面写家庭合计和比上次存下多少
    await A.locator(".sav-acc", { hasText: "银行卡" }).locator(".sav-acc-row").click(); await A.waitForTimeout(700);
    await A.fill(".sav-acc.open [data-acc-date]", "2026-10-15"); await A.fill(".sav-acc.open [data-acc-amt]", "80000");
    await A.click(".sav-acc.open [data-acc-rec]"); await settle(A);
    assert.equal(await A.locator("#savChart .sav-fam-line").count(), 1, "家庭合计的虚线");
    assert.match(await A.locator("#savChartFam").innerText(), /实线是你的，虚线是加上 friend 的家庭合计/);
    assert.match((await A.locator("#savChange").innerText()).replace(/\s+/g, " "), /存下 \+¥8,888 .*合计 ¥88,888 家庭合计 ¥89,888 比上次 \+¥8,888/);
    assert.deepEqual(await famHead(A), ["2 人存款合计", "¥89,888", "本月存下合计 +¥8,888"], "家庭存款下面写这个月一起存下多少");
    // 服务器上的共享记录里看不到余额
    for (const row of sql("SELECT data FROM laicai_share")) assert.ok(!/88888|"amount"/.test(Buffer.from(row.data, "base64").toString("utf8")), "共享记录里有明文");
    // A 的另一台设备 B 也看得到
    await reload(B); await B.click(".tabs-top [data-view=savings]");
    assert.match((await famSav(B))[1], /^F friend .*¥1,000$/);
    // 朋友停止家庭共享：A 这边看不到朋友的存款了
    await C.click(".tabs-top [data-view=income]"); await stop(C);
    await reload(A); await A.click(".tabs-top [data-view=savings]");
    assert.equal((await famSav(A)).length, 1);
    assert.match(await A.locator("#savFamNote").innerText(), /对方还没打开家庭共享/);
    await enable(C);
    for (const p of [A, B]) await p.click(".tabs-top [data-view=income]");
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
