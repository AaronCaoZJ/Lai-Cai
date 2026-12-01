#!/usr/bin/env node
/*
 * 看板的浏览器测试（Playwright + Chromium）。用法：
 *   npm install && npx playwright install chromium   # 第一次
 *   npm run test:ui                                   # 或 node tests/ui/run.js [名字里的关键字]
 * 时间用 ?now= 固定；汇率接口用固定的假数据（1 新元 = 5.5 元），结果每次一样。
 * 登录同步要连主站的 Worker，单独在 tests/sync/run.js。
 */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startServer, ROOT } = require("./server");

const NOW = "2026-11-30T15:05:39";   // 周一下午，上海默认档案
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
let browser, server;

// 打开看板。profiles / prefs 写进 localStorage（只在这个页面第一次加载时写，刷新后保留页面自己存的）
async function open(opts = {}) {
  const { now = NOW, profiles, prefs, oldSettings, vp, scheme = "light", fx = 5.5, fxDown = false, sw = false, sub = "" } = opts;
  const ctx = await browser.newContext({ viewport: vp || { width: 1280, height: 900 }, colorScheme: scheme, acceptDownloads: true });
  await ctx.route(/open\.er-api\.com|frankfurter/, (route) => {
    if (fxDown) return route.abort();
    const er = route.request().url().includes("er-api");
    route.fulfill({
      contentType: "application/json", headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(er ? { result: "success", rates: { CNY: fx }, time_last_update_unix: 1796000000 } : { rates: { CNY: fx }, date: "2026-11-30" }),
    });
  });
  const seed = {};
  if (profiles || prefs) seed["laicai.v2"] = JSON.stringify({ prefs: prefs || {}, active: (profiles || [{ id: "a" }])[0].id, profiles: profiles || [{ id: "a", name: "测试" }] });
  if (oldSettings) seed["laicai.settings.v1"] = JSON.stringify(oldSettings);
  await ctx.addInitScript((seed) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
  }, seed);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/net::ERR_|Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on("dialog", (d) => { page.lastDialog = d.message(); d.accept(); });
  await page.goto(`${server.url}${sub}/index.html?now=${now}${sw ? "" : "&nosw"}`);
  await page.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  return page;
}
const text = (page, id) => page.evaluate((id) => document.getElementById(id).innerText.replace(/\s+/g, " ").trim(), id);
const snap = (page) => page.evaluate(() => {
  const s = LaiCai.snapshot();
  return { label: s.label, wdMonth: s.wdMonth, worked: s.worked / 3600, today: s.today("gross") };
});
const noErrors = (page) => assert.deepEqual(page.errors, [], "页面报错");
const close = (page) => page.context().close();

// ─── 渲染 ────────────────────────────────────────────────────────────────────
test("渲染：桌面浅色、深色和手机都正常，没有横向溢出", async () => {
  for (const [vp, scheme] of [[{ width: 1280, height: 900 }, "light"], [{ width: 1280, height: 900 }, "dark"], [{ width: 390, height: 844 }, "light"]]) {
    const p = await open({ vp, scheme });
    assert.match(await p.locator("#odometer").getAttribute("aria-label"), /^\d[\d,]*\.\d{2}$/, "只显示到分");
    // 上班中每秒几分钱：分那一位跳得快，直接换；角和元照常滚动
    const fast = await p.evaluate(() => [...document.querySelectorAll("#odometer .odo-col")].map((c) => c.classList.contains("fast")));
    assert.deepEqual(fast.slice(-2), [false, true]);
    assert.ok(!fast.slice(0, -1).some(Boolean));
    assert.match(await text(p, "tYear"), /¥/);
    assert.equal(await p.locator("#monthlyChart .axis.x text").count(), 12);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
    noErrors(p); await close(p);
  }
});

// ─── 一天里的状态 ────────────────────────────────────────────────────────────
test("状态：上班前、午休、上班、下班、周末、晚饭", async () => {
  const cases = [["2026-12-02T08:10:00", "还没上班"], ["2026-12-02T12:30:00", "午休中"], ["2026-12-02T15:00:00", "上班中"],
    ["2026-12-02T20:00:00", "已下班"], ["2026-12-05T10:00:00", "休息日"]];
  for (const [now, label] of cases) {
    const p = await open({ now });
    assert.equal((await snap(p)).label, label, now);
    noErrors(p); await close(p);
  }
  const p = await open({ now: "2026-12-02T18:30:00",
    profiles: [{ id: "a", name: "加班", work_end: "22:00", dinner: true, dinner_start: "18:00", dinner_end: "19:00" }] });
  const s = await snap(p);
  assert.equal(s.label, "晚饭时间");
  assert.equal(s.worked.toFixed(2), "7.00");            // 9:30–12:00 + 13:30–18:00，晚饭不计
  assert.match(await text(p, "heroCountdown"), /晚饭还剩/);
  noErrors(p); await close(p);
});

// ─── 法定节假日 ──────────────────────────────────────────────────────────────
test("法定节假日：放假不计薪、调休上班、假期倒计时、可以关掉、新加坡不套用", async () => {
  let p = await open({ now: "2026-10-01T10:00:00" });
  let s = await snap(p);
  assert.equal(s.label, "国庆假期");
  assert.equal(s.today, 0);
  assert.equal(s.wdMonth, 18);                          // 10 月：22 个工作日 − 5 天假 + 10/10 调休
  assert.equal(await text(p, "evWeekendLabel"), "国庆假期中");
  await close(p);

  p = await open({ now: "2026-09-20T15:00:00" });       // 周日，调休上班
  s = await snap(p);
  assert.equal(s.label, "调休上班中");
  assert.ok(s.today > 0);
  assert.equal(s.wdMonth, 22);                          // 9 月：22 − 中秋 1 天 + 9/20 调休
  assert.equal(await text(p, "evWeekendLabel"), "距离中秋假期");
  await close(p);

  p = await open({ now: "2026-09-30T15:00:00" });
  assert.equal(await text(p, "evWeekendLabel"), "距离国庆假期");
  assert.match(await text(p, "evWeekendSub"), /距离国庆 1 天/);
  await close(p);

  p = await open({ now: "2027-01-31T11:00:00" });       // 2027 年春节调休
  assert.equal((await snap(p)).label, "调休上班中");
  await close(p);

  for (const prof of [{ holidays: false }, { region: "sg", sg_gross: 3000 }]) {
    p = await open({ now: "2026-10-01T10:00:00", profiles: [Object.assign({ id: "a", name: "x" }, prof)] });
    assert.equal((await snap(p)).label, "上班中", JSON.stringify(prof));
    noErrors(p); await close(p);
  }
});

// ─── 设置 ────────────────────────────────────────────────────────────────────
test("设置：任意数值都能保存，越界和错误给提示", async () => {
  const p = await open();
  await p.click("#settingsBtn");
  await p.fill("#f_gross", "52345.5");
  await p.click("#doneBtn");
  assert.equal(await p.evaluate(() => document.getElementById("sheet").open), false, "点完成后面板没关");
  assert.equal(await p.evaluate(() => LaiCai.model.base.gross), 52345.5);
  await p.click("#settingsBtn");
  await p.fill("#f_hf_ee", "12");                       // 上海基本公积金最高 7%
  assert.match(await text(p, "sheetError"), /5%~7%/);
  await p.fill("#f_hf_ee", "7");
  await p.fill("#f_work_end", "08:00");
  assert.match(await text(p, "sheetError"), /下班时间要晚于上班时间/);
  noErrors(p); await close(p);
});

// ─── 企业档案 ────────────────────────────────────────────────────────────────
test("企业档案：旧数据迁移、新建、切换、复制、删除、导出导入、刷新后还在", async () => {
  const p = await open({ oldSettings: { gross: 52000, city: "beijing", mode: "gross" } });
  const info = () => p.evaluate(() => ({ name: document.getElementById("profileName").textContent, gross: LaiCai.model.base.gross,
    n: JSON.parse(localStorage.getItem("laicai.v2")).profiles.length }));
  assert.deepEqual(await info(), { name: "我的公司", gross: 52000, n: 1 });
  assert.equal(await p.evaluate(() => document.querySelector("#modeSeg [aria-checked=true]").dataset.mode), "gross");

  await p.click("#profileBtn"); await p.click("#profileMenu [data-act=new]");
  await p.fill("#f_name", "公司 B"); await p.fill("#f_gross", "35000"); await p.click("#doneBtn");
  assert.deepEqual(await info(), { name: "公司 B", gross: 35000, n: 2 });
  await p.click("#profileBtn"); await p.click("#profileMenu [role=menuitemradio] >> nth=0");
  assert.deepEqual(await info(), { name: "我的公司", gross: 52000, n: 2 });

  await p.click("#settingsBtn"); await p.click("#dupBtn");
  assert.deepEqual(await info(), { name: "我的公司 副本", gross: 52000, n: 3 });
  await p.click("#delBtn");
  assert.deepEqual(await info(), { name: "我的公司", gross: 52000, n: 2 });

  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#exportBtn")]);
  const file = path.join(os.tmpdir(), `laicai-export-${process.pid}.json`);
  await dl.saveAs(file);
  const exported = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(exported.profiles.map((x) => `${x.name}:${x.gross}`), ["我的公司:52000", "公司 B:35000"]);
  await p.click("#doneBtn");

  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.deepEqual(await info(), { name: "我的公司", gross: 52000, n: 2 });

  // 另一台设备上已经有一个同名的「我的公司」：导入后同名的被覆盖，「公司 B」新增
  const q = await open({ profiles: [{ id: "a", name: "我的公司", gross: 1000 }] });
  await q.click("#settingsBtn");
  await q.setInputFiles("#importFile", file);
  await q.waitForFunction(() => JSON.parse(localStorage.getItem("laicai.v2")).profiles.length === 2);
  assert.deepEqual(await q.evaluate(() => JSON.parse(localStorage.getItem("laicai.v2")).profiles.map((x) => `${x.name}:${x.gross}`)),
    ["我的公司:52000", "公司 B:35000"]);
  assert.match(q.lastDialog, /新增 1 个档案，覆盖了 1 个同名档案/);
  fs.unlinkSync(file);
  noErrors(p); noErrors(q); await close(p); await close(q);
});

// ─── 逐年推算和 Python 计算器对得上 ──────────────────────────────────────────
test("逐年推算：和 salary_calculator.py --no-preferential 逐年一致", async () => {
  const prof = { id: "a", name: "x", gross: 52000, months: 13, perf: 2, split: true, bonus_next_year: true, fixed_month: 1,
    perf_month: "cny", stock: 150000, stock_grants: 5, entry: "2027-03" };
  const p = await open({ now: "2028-01-12T16:00:00", profiles: [prof] });
  const rows = await p.evaluate(() => LaiCai.model.rows.map((x) => [x.year, Math.round(x.r.total_net), Math.round(x.r.total_tax)]));
  const py = `
import json, sys
sys.path.insert(0, ${JSON.stringify(ROOT)})
import salary_calculator as S
inp = S.Inputs(gross=52000, months=13, perf_months=2, bonus_split=True, stock_vest=150000, preferential=False)
plan = S.Plan(2027, 3, years=${rows.length}, bonus_next_year=True, fixed_month=1, perf_month="cny", stock_grants=5)
print(json.dumps([[x["year"], round(x["r"]["total_net"]), round(x["r"]["total_tax"])] for x in S.project(inp, plan)]))`;
  const expected = JSON.parse(execFileSync("python3", ["-c", py]).toString());
  assert.deepEqual(rows, expected);
  noErrors(p); await close(p);
});

// ─── 口径说明 ────────────────────────────────────────────────────────────────
test("口径说明：三行数字、点一行切换、弹窗留着、点外面关闭", async () => {
  for (const vp of [{ width: 1280, height: 820 }, { width: 390, height: 844 }]) {
    const p = await open({ vp });
    await p.click("#modeInfoBtn");
    const rows = await p.locator("#modePop [data-mode]").allInnerTexts();
    assert.equal(rows.length, 3);
    assert.match(rows[0], /税前\s*¥30,000/);
    assert.match(rows[1], /到手\s*¥20,800/);
    assert.match(rows[2], /全包\s*¥33,178/);
    assert.ok(await p.evaluate(() => { const e = document.getElementById("modePop"); return e.scrollHeight <= e.clientHeight + 1; }), "弹窗被截断");
    await p.click("#modePop [data-mode=all]");
    assert.equal(await p.evaluate(() => document.querySelector("#modeSeg [aria-checked=true]").dataset.mode), "all");
    assert.equal(await p.evaluate(() => document.getElementById("modePop").hidden), false);
    await p.mouse.click(vp.width - 10, vp.height - 10);
    assert.equal(await p.evaluate(() => document.getElementById("modePop").hidden), true);
    noErrors(p); await close(p);
  }
});

// ─── 配色 ────────────────────────────────────────────────────────────────────
test("配色：默认睡莲，旧的果味迁移一次，每套都能用", async () => {
  const palette = (p) => p.evaluate(() => document.documentElement.dataset.palette || "apple");
  let p = await open();
  assert.equal(await palette(p), "monet");
  for (const k of ["apple", "morandi", "vangogh", "dunhuang", "bauhaus", "monet"]) {
    await p.evaluate((k) => LaiCai.setState({ palette: k }, { chromeOnly: true }), k);
    assert.equal(await palette(p), k);
  }
  await p.evaluate(() => LaiCai.setState({ palette: "apple" }, { chromeOnly: true }));
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await palette(p), "apple", "手动选的果味刷新后应该保留");
  noErrors(p); await close(p);

  p = await open({ prefs: { palette: "apple" } });      // 改默认之前存下的果味
  assert.equal(await palette(p), "monet");
  await close(p);
  p = await open({ prefs: { palette: "vangogh" } });
  assert.equal(await palette(p), "vangogh");
  await close(p);
});

// ─── 新加坡实习 ──────────────────────────────────────────────────────────────
test("新加坡实习：按汇率折人民币，开始前、结束后、汇率接口全挂", async () => {
  const sg = { id: "a", name: "实习", region: "sg", sg_gross: 3000, entry: "2027-01", end: "2027-06" };
  let p = await open({ now: "2027-03-10T14:00:00", profiles: [sg] });
  await p.waitForFunction(() => LaiCai.model.sg.rate === 5.5);
  assert.equal(await p.evaluate(() => Math.round(LaiCai.model.base.gross)), 16500);
  assert.equal(await p.locator("#monthlyChart .col").count(), 6);
  assert.equal(await p.locator("#monthlyChart .tax-val").count(), 0);
  assert.equal(await p.evaluate(() => document.getElementById("tTax").previousElementSibling.innerText), "汇率");
  assert.match(await text(p, "tYearSub"), /实习 6 个月共 ¥99,000/);
  await p.click("#settingsBtn");
  assert.equal(await p.evaluate(() => document.querySelector(".row[data-key=city]").hidden), true);
  await p.fill("#f_fx_manual", "5");
  assert.equal(await p.evaluate(() => LaiCai.model.sg.rate), 5);
  noErrors(p); await close(p);

  p = await open({ now: "2026-11-30T15:05:39", profiles: [sg] });
  assert.match(await text(p, "banner"), /实习还没开始/);
  await close(p);
  p = await open({ now: "2027-08-12T11:00:00", profiles: [sg] });
  assert.equal(await text(p, "statusText"), "实习已结束");
  await close(p);
  p = await open({ now: "2027-03-10T14:00:00", profiles: [sg], fxDown: true });
  await p.waitForTimeout(500);
  assert.equal(await p.evaluate(() => LaiCai.model.sg.rate), 5.16);
  assert.match(await p.evaluate(() => LaiCai.model.sg.source), /默认汇率/);
  await close(p);
});

// ─── 隐私、登录入口 ──────────────────────────────────────────────────────────
test("隐私模式和档案菜单里的登录入口", async () => {
  const p = await open();
  await p.keyboard.press("h");
  assert.ok(await p.evaluate(() => document.body.classList.contains("private")));
  await p.click("#profileBtn");
  assert.equal(await p.locator("#profileMenu [data-act=login]").count(), 1);
  noErrors(p); await close(p);
});

test("折叠：点标题收起，只留摘要，刷新后还是收起，再点展开", async () => {
  const p = await open();
  const body = (m) => p.locator(`[data-mod-body=${m}]`);
  for (const m of ["tiles", "events", "monthly", "flow"]) {
    await p.click(`.collapse-btn[data-mod=${m}]`);
    assert.equal(await p.getAttribute(`.collapse-btn[data-mod=${m}]`, "aria-expanded"), "false", m);
    assert.ok(await body(m).evaluate((el) => el.classList.contains("mod-collapsed")), m);
    assert.ok((await text(p, `sum-${m}`)).length > 3, `${m} 收起后应该有摘要`);
  }
  assert.equal(await p.locator("#mod-tiles").isVisible(), false);
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await p.getAttribute(".collapse-btn[data-mod=tiles]", "aria-expanded"), "false", "刷新后应该保持收起");
  await p.click(".collapse-btn[data-mod=tiles]");
  assert.equal(await p.locator("#mod-tiles").isVisible(), true);
  assert.equal(await p.locator(".collapse-btn[data-mod=flow]").getAttribute("aria-expanded"), "false");
  noErrors(p); await close(p);
});

test("自动更新：网站上的版本号变了就刷新，正在改设置时不刷", async () => {
  const p = await open();
  const html = await (await fetch(`${server.url}/index.html`)).text();
  await p.context().route(/\/index\.html/, (r) => r.fulfill({ contentType: "text/html", body: html.replace(/\?v=20\d+[a-z]*/g, "?v=next") }));
  const ver = () => p.evaluate(() => document.querySelector('script[src*="js/app.js"]').src.split("?v=")[1]);
  await p.evaluate(() => (window.__mark = 1));
  await p.click("#settingsBtn");
  await p.evaluate(() => LaiCai.checkUpdate());
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => window.__mark), 1, "正在改设置，不该刷新");
  await p.click("#doneBtn");
  await Promise.all([p.waitForNavigation(), p.evaluate(() => LaiCai.checkUpdate())]);
  await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await ver(), "next");
  await p.evaluate(() => (window.__mark = 2));
  await p.evaluate(() => LaiCai.checkUpdate());
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => window.__mark), 2, "已经是最新版，不该再刷新");
  noErrors(p); await close(p);
});

// ─── 离线可用 ────────────────────────────────────────────────────────────────
test("离线可用：挂在 /Lai-Cai/ 下，装好缓存后断网刷新照常打开", async () => {
  const p = await open({ sw: true, sub: "/Lai-Cai" });
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.ok(await p.evaluate(() => !!navigator.serviceWorker.controller), "页面没被 service worker 接管");
  await p.context().setOffline(true);
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  const a = await p.locator("#odometer").getAttribute("aria-label");
  await p.waitForTimeout(1200);
  assert.notEqual(await p.locator("#odometer").getAttribute("aria-label"), a, "断网后数字不走了");
  assert.ok(await p.evaluate(() => document.querySelector(".app-icon").naturalWidth > 0), "图标没加载");
  // 检查新版本用的请求不能被 service worker 用缓存回答（否则永远看到旧版本号）：断网时它应该失败
  const bypass = await p.evaluate(async () => {
    const r = [];
    for (const u of [location.pathname, "./", "./index.html"]) r.push(await fetch(u + "?update-check=1", { cache: "no-store" }).then(() => "缓存回答了", () => "走了网络"));
    return r;
  });
  assert.deepEqual(bypass, ["走了网络", "走了网络", "走了网络"]);
  noErrors(p); await close(p);
});

// ─── 跑 ──────────────────────────────────────────────────────────────────────
(async () => {
  const only = process.argv[2];
  server = await startServer();
  browser = await chromium.launch();
  let failed = 0;
  for (const t of tests.filter((t) => !only || t.name.includes(only))) {
    const t0 = Date.now();
    try {
      await t.fn();
      console.log(`✓ ${t.name}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } catch (e) {
      failed++;
      console.log(`✗ ${t.name}\n    ${String(e && e.message || e).split("\n").slice(0, 6).join("\n    ")}`);
    }
  }
  await browser.close();
  await server.close();
  console.log(failed ? `\n${failed} 项失败` : `\n全部通过`);
  process.exit(failed ? 1 : 0);
})();
