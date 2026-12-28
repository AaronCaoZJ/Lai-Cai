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
const { routeMarket } = require("./market-fixtures");

const NOW = "2026-11-30T15:05:39";   // 周一下午，上海默认档案
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
let browser, server;

// 打开看板。profiles / prefs 写进 localStorage（只在这个页面第一次加载时写，刷新后保留页面自己存的）
async function open(opts = {}) {
  // motion：默认按「减少动态效果」打开，展开收起、切页面马上到位，好直接检查结果；专门测动效的传 motion: true
  const { now = NOW, profiles, prefs, oldSettings, vp, scheme = "light", fx = 5.5, fxDown = false, sw = false, sub = "", hash = "", market = {}, savings, touch = false, motion = false } = opts;
  const ctx = await browser.newContext({ viewport: vp || { width: 1280, height: 900 }, colorScheme: scheme, acceptDownloads: true, hasTouch: touch, reducedMotion: motion ? "no-preference" : "reduce" });
  await ctx.route(/open\.er-api\.com|frankfurter/, (route) => {
    if (fxDown) return route.abort();
    const er = route.request().url().includes("er-api");
    route.fulfill({
      contentType: "application/json", headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(er ? { result: "success", rates: { CNY: fx }, time_last_update_unix: 1796000000 } : { rates: { CNY: fx }, date: "2026-11-30" }),
    });
  });
  // 「市场」页的行情和宏观接口一律用假数据（tests/ui/market-fixtures.js），不连外网
  const hits = await routeMarket(ctx, market);
  const seed = {};
  if (profiles || prefs || savings) seed["laicai.v2"] = JSON.stringify({ prefs: prefs || {}, active: (profiles || [{ id: "a" }])[0].id, profiles: profiles || [{ id: "a", name: "测试" }], savings });
  if (oldSettings) seed["laicai.settings.v1"] = JSON.stringify(oldSettings);
  await ctx.addInitScript((seed) => {
    if (window !== window.top) return;   // 只在页面本身装（市场页取油价历史的隔离 iframe 里没有存储可用）
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
  }, seed);
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/net::ERR_|Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on("dialog", (d) => { page.lastDialog = d.message(); d.accept(); });
  await page.goto(`${server.url}${sub}/index.html?now=${now}${sw ? "" : "&nosw"}${hash}`);
  await page.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  page.hits = hits;
  return page;
}
const text = (page, id) => page.evaluate((id) => document.getElementById(id).innerText.replace(/\s+/g, " ").trim(), id);
// 资产组成桑基图右边的字：「名字 占比 金额」一块接一块
const flowLabels = (page) => page.evaluate(() => [...document.querySelectorAll("#savFlow .sf-r")]
  .map((t, i) => [...t.childNodes].map((n) => n.textContent).join(" ") + " " + document.querySelectorAll("#savFlow .sf-v")[i].textContent).join(" "));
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

test("晚饭和加班：合同下班后算加班，时薪摊薄；时间轴标出加班段，刻度文字不叠；打开晚饭休息自动填加班到", async () => {
  const OT = { id: "a", name: "加班", work_end: "18:30", dinner: true, dinner_start: "18:00", dinner_end: "19:00", ot_end: "21:00" };
  let p = await open({ now: "2026-12-02T17:00:00", profiles: [OT] });
  let s = await p.evaluate(() => { const s = LaiCai.snapshot(); return { label: s.label, ot: s.ot, cd: s.cdSec, total: s.sch.total / 3600, base: s.sch.base / 3600 }; });
  assert.equal(s.label, "上班中");
  assert.equal(s.ot, false);
  assert.equal(Math.round(s.cd), 3600);                 // 下班点 18:30 落在晚饭里，数到 18:00 去吃饭
  assert.equal(s.total, 9);                             // 9:30–21:00，扣午休 1.5 h、晚饭 1 h
  assert.equal(s.base, 7.5);                            // 不加班：9:30–18:30 扣午休
  assert.match(await text(p, "heroMeta"), /不加班 ¥/);
  await close(p);

  p = await open({ now: "2026-12-02T19:30:00", profiles: [OT] });
  s = await snap(p);
  assert.equal(s.label, "加班中");
  assert.equal(s.worked.toFixed(2), "7.50");            // 9:30–12:00 + 13:30–18:00 + 19:00–19:30
  assert.match(await text(p, "heroCountdown"), /加班还剩/);
  assert.equal(await p.evaluate(() => document.getElementById("statusPill").dataset.state), "ot");
  assert.equal(await p.evaluate(() => document.querySelectorAll("#tlTrack .tl-ot, #tlTrack .tl-tick").length), 2);
  noErrors(p); await close(p);

  // 手机上刻度文字放不下：换短写法或藏起来，留下的互不重叠、不出界
  for (const prof of [OT, { id: "a", name: "加班", work_end: "21:00", dinner: true, dinner_start: "18:00", dinner_end: "19:00" }]) {
    p = await open({ now: "2026-12-02T19:30:00", profiles: [prof], vp: { width: 390, height: 844 } });
    const r = await p.evaluate(() => {
      const box = document.getElementById("tlLabels").getBoundingClientRect();
      const rs = [...document.querySelectorAll("#tlLabels span:not([hidden])")].map((x) => x.getBoundingClientRect());
      return { n: rs.length, out: rs.some((q) => q.left < box.left - 1 || q.right > box.right + 1),
        hit: rs.some((a, i) => rs.some((b, j) => i < j && a.left < b.right && b.left < a.right)) };
    });
    assert.ok(r.n >= 3, "至少留下上班、午休、收工");
    assert.equal(r.out, false, "刻度文字出界");
    assert.equal(r.hit, false, "刻度文字重叠");
    noErrors(p); await close(p);
  }

  // 晚饭排在下班之后：打开开关时自动填「加班到」= 晚饭后两小时
  p = await open({ now: "2026-12-02T15:00:00" });
  await p.click("#settingsBtn");
  await p.click('.row[data-key="dinner"] .switch');
  assert.equal(await p.inputValue("#f_ot_end"), "21:00");
  assert.match(await text(p, "sheetBody"), /每天多 1\.5 小时，时薪摊薄 17%/);
  assert.equal(await p.evaluate(() => LaiCai.model.sch.total / 3600), 9);
  await p.fill("#f_ot_end", "");                        // 清掉：晚饭有一半在下班后，提示只扣到 18:30
  assert.match(await text(p, "sheetBody"), /下班以后那段不算，只扣到 18:30/);
  assert.equal(await p.evaluate(() => LaiCai.model.sch.total / 3600), 7);
  // 晚饭休息和加班各管各的：关掉晚饭，「加班到」还在，照样算加班
  await p.click('.row[data-key="dinner"] .switch');
  assert.equal(await p.isVisible("#f_ot_end"), true);
  assert.equal(await p.isVisible("#f_dinner_start"), false);
  await p.fill("#f_ot_end", "20:30");
  assert.equal(await p.evaluate(() => LaiCai.model.sch.total / 3600), 9.5);   // 9:30–20:30 扣午休 1.5 h
  // 设置里的说明文字不压在开关、选项按钮下面
  const ov = await p.evaluate(() => [...document.querySelectorAll("#sheetBody .row.tall")].filter((r) => r.offsetParent).some((r) => {
    const h = r.querySelector(".row-hint:not([hidden])"), c = r.querySelector(".row-ctl");
    if (!h || !c) return false;
    const a = h.getBoundingClientRect(), b = c.getBoundingClientRect();
    return a.right > b.left + 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
  }));
  assert.equal(ov, false, "说明文字和控件重叠");
  noErrors(p); await close(p);
  // 旧档案：晚饭关着时留下的「加班到」以前不起作用，迁过来清掉，算法不变
  p = await open({ now: "2026-12-02T15:00:00", profiles: [{ id: "a", name: "旧", dinner: false, ot_end: "21:00" }] });
  assert.equal(await p.evaluate(() => LaiCai.model.sch.total / 3600), 7.5);
  await close(p);
  p = await open({ now: "2026-12-02T15:00:00", profiles: [{ id: "a", name: "新", dinner: false, ot_end: "21:00", ot_v: 2 }] });
  assert.equal(await p.evaluate(() => LaiCai.model.sch.total / 3600), 10);
  noErrors(p); await close(p);
});

// ─── 法定节假日 ──────────────────────────────────────────────────────────────
test("法定节假日：放假不计薪、调休上班、假期倒计时、可以关掉、新加坡不套用中国的", async () => {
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
    // 总包 = 税前总包（月薪 × 12 + 奖金）÷ 12，公积金另算：(30,000 × 12 + 90,000) ÷ 12
    assert.match(rows[2], /总包\s*¥37,500 \/ 月\s*税前总包 ÷ 12 个月：月薪 ¥360,000 \+ 奖金 ¥90,000。没扣五险一金和个税，不含公积金。/);
    assert.ok(await p.evaluate(() => { const e = document.getElementById("modePop"); return e.scrollHeight <= e.clientHeight + 1; }), "弹窗被截断");
    // 弹窗伸到主卡片下面时，不被「累计」那几张卡片盖住：底部几个点上最上面的都是弹窗自己
    assert.ok(await p.evaluate(() => { const e = document.getElementById("modePop"), r = e.getBoundingClientRect();
      return [0.25, 0.5, 0.75].every((f) => e.contains(document.elementFromPoint(r.left + r.width * f, r.bottom - 14))); }), "弹窗被下面的卡片盖住了");
    await p.click("#modePop [data-mode=all]");
    assert.equal(await p.evaluate(() => document.querySelector("#modeSeg [aria-checked=true]").dataset.mode), "all");
    assert.equal(await p.evaluate(() => document.getElementById("modePop").hidden), false);
    await p.mouse.click(vp.width - 10, vp.height - 10);
    assert.equal(await p.evaluate(() => document.getElementById("modePop").hidden), true);
    noErrors(p); await close(p);
  }
});

// ─── 配色 ────────────────────────────────────────────────────────────────────
test("配色：只有莫兰迪一套，设置里没有配色选项，以前存的配色不再起作用", async () => {
  for (const [prefs, scheme, bg, accent] of [[{}, "light", "#efebe6", "#4f7596"], [{ palette: "vangogh", palette_v2: true }, "light", "#efebe6", "#4f7596"], [{ palette: "apple" }, "dark", "#121110", "#9db7cf"]]) {
    const p = await open({ prefs, scheme });
    const st = await p.evaluate(() => { const cs = getComputedStyle(document.documentElement); return { pal: document.documentElement.dataset.palette || "", bg: cs.getPropertyValue("--bg").trim(), accent: cs.getPropertyValue("--accent").trim() }; });
    assert.deepEqual(st, { pal: "", bg, accent }, JSON.stringify(prefs));
    await p.click("#settingsBtn");
    assert.equal(await p.locator('.row[data-key="palette"], .palette-grid').count(), 0, "设置里没有配色");
    noErrors(p); await close(p);
  }
});

// ─── 新加坡实习 ──────────────────────────────────────────────────────────────
test("逐月到手画最近 12 个月：到了 1 月，去年 12 月还在图上，能直接填上个月的实到", async () => {
  const p = await open({ now: "2027-01-10T10:00:00", profiles: [{ id: "a", name: "x", entry: "2025-07" }] });
  assert.equal(await text(p, "monthlyTitle"), "最近 12 个月到手");
  assert.match(await text(p, "monthlySub"), /^2026 年 2 月到 2027 年 1 月/);
  assert.deepEqual(await p.$$eval("#monthlyChart .hit", (hs) => hs.map((h) => `${h.dataset.y}-${h.dataset.m}`)).then((x) => [x[0], x[10], x[11]]), ["2026-2", "2026-12", "2027-1"]);
  assert.equal(await p.locator("#monthlyChart .ysep").count(), 1, "1 月前面一条线分开两年");
  assert.match(await text(p, "monthlyTax"), /今年全年预计/);
  // 去年 12 月那格能填，存在 2026-12
  await p.click('#actStrip .act-cell[data-y="2026"][data-m="12"]');
  assert.match(await p.locator("#actPop").innerText(), /2026 年 12 月/);
  await p.fill('#actPop [data-k="net"]', "20000");
  await p.click('#actPop [data-act="save"]');
  assert.match(await p.locator('#actStrip .act-cell[data-y="2026"][data-m="12"]').innerText(), /20,000/);
  // 悬停 12 月的柱子：写的是 2026 年 12 月
  await p.hover('#monthlyChart .hit[data-y="2026"][data-m="12"]');
  assert.match(await p.locator("#tooltip").innerText(), /^2026 年 12 月/);
  noErrors(p); await close(p);
});

test("新加坡实习：按汇率折人民币，开始前、结束后、汇率接口全挂", async () => {
  const sg = { id: "a", name: "实习", region: "sg", sg_gross: 3000, entry: "2027-01", end: "2027-06" };
  let p = await open({ now: "2027-03-10T14:00:00", profiles: [sg] });
  await p.waitForFunction(() => LaiCai.model.sg.rate === 5.5);
  assert.equal(await p.evaluate(() => Math.round(LaiCai.model.base.gross)), 16500);
  assert.equal(await p.locator("#monthlyChart .col").count(), 3, "画最近 12 个月：实习 1 月开始，到本月（3 月）是 3 个月");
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
  // 模糊跟着字号走：大数字糊 0.3 个字高（看不出来），小字至少 6px；累计卡片下面一行的金额也糊
  await p.waitForTimeout(400);   // 模糊有 0.3 秒的过渡
  const blur = await p.evaluate(() => Object.fromEntries(["#odometer", "#tYear", "#tYearSub b", ".hero-meta b"].map((s) => {
    const e = document.querySelector(s), host = e.closest(".hero-amount") || e, cs = getComputedStyle(host);
    return [s, { fs: parseFloat(cs.fontSize), r: parseFloat((cs.filter.match(/blur\(([\d.]+)px\)/) || [])[1] || 0) }];
  })));
  assert.ok(Math.abs(blur["#odometer"].r - blur["#odometer"].fs * 0.3) < 0.5 && blur["#odometer"].r >= 20, `大数字的模糊不够：${JSON.stringify(blur["#odometer"])}`);
  assert.ok(Math.abs(blur["#tYear"].r - Math.max(6, blur["#tYear"].fs * 0.3)) < 0.5, JSON.stringify(blur["#tYear"]));
  for (const k of ["#tYearSub b", ".hero-meta b"]) assert.equal(blur[k].r, 6, `${k} 小字至少糊 6px：${JSON.stringify(blur[k])}`);
  await p.click("#profileBtn");
  assert.equal(await p.locator("#profileMenu [data-act=login]").count(), 1);
  noErrors(p); await close(p);
});

test("折叠：点标题收起，只留摘要，刷新后还是收起，再点展开", async () => {
  const p = await open({ prefs: { modules: { flow: true } } });     // 「钱去哪了」默认不显示，这里打开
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

test("折叠：逐月到手收起再展开，图还是按卡片的宽度画（不变成手机上的窄图和格子），放完不跳；切页面回来也一样", async () => {
  for (const motion of [false, true]) {
    const p = await open({ vp: { width: 1280, height: 900 }, motion });
    // 图的宽度、月份写法、实到那一行是不是手机上的格子、卡片高度
    const look = () => p.evaluate(() => {
      const box = document.getElementById("monthlyChart"), svg = box.querySelector("svg");
      return { w: svg ? Number(svg.getAttribute("width")) : 0, box: Math.round(box.clientWidth), m1: [...box.querySelectorAll("svg text")].map((t) => t.textContent).find((t) => /^1月?$/.test(t)) || "",
        tiles: document.querySelectorAll("#monthlyCard .act-scroll").length, h: Math.round(document.getElementById("monthlyCard").getBoundingClientRect().height) };
    });
    const before = await look();
    assert.ok(before.w >= before.box - 1 && before.m1 === "1月", `一开始就是宽图：${JSON.stringify(before)}`);
    const settle = () => p.waitForFunction(() => !document.getElementById("monthlyCard").getAnimations({ subtree: true }).some((a) => a.playState === "running"));
    await p.click(".collapse-btn[data-mod=monthly]"); await settle();
    await p.click(".collapse-btn[data-mod=monthly]");
    if (motion) {
      const mid = await look();   // 刚点开、还在长出来：图已经按卡片的宽度画好了（量出来的高度才对）
      assert.ok(mid.w >= mid.box - 1 && mid.m1 === "1月", `展开时的图：${JSON.stringify(mid)}`);
    }
    await settle(); await p.waitForTimeout(100);
    assert.deepEqual(await look(), before, `${motion ? "有" : "没有"}动效：收起再展开后和原来一样`);
    // 切到存款再切回来
    await p.click(".tabs-top [data-view=savings]"); await p.click(".tabs-top [data-view=income]"); await p.waitForTimeout(motion ? 900 : 100);
    assert.deepEqual(await look(), before, "切页面回来一样");
    await close(p);
  }
});

test("折叠：收起和展开时标题、小字、箭头留在原地（卡片内边距不变）；存款账户点开、收起时那一行不上下挪", async () => {
  for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const p = await open({ vp, prefs: { modules: { flow: true } } });
    const head = (m) => p.evaluate((m) => {
      const c = document.querySelector(`[data-mod-body=${m}]`).getBoundingClientRect(), at = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return [Math.round(r.left - c.left), Math.round(r.top - c.top)]; };
      const sub = [...document.querySelectorAll(`[data-mod-body=${m}] .card-head .card-sub`)].find((e) => getComputedStyle(e).display !== "none");
      const s = sub.getBoundingClientRect();
      const v = document.querySelector(`.collapse-btn[data-mod=${m}] .chev`).getBoundingClientRect();   // 箭头量中心：转向的过渡放到一半外框会变大
      return { h2: at(`[data-mod-body=${m}] h2`), sub: [Math.round(s.left - c.left), Math.round(s.top - c.top)], chev: [Math.round(v.left + v.width / 2 - c.left), Math.round(v.top + v.height / 2 - c.top)] };
    }, m);
    for (const m of ["calendar", "monthly", "flow"]) {
      const a = await head(m);
      await p.click(`.collapse-btn[data-mod=${m}]`);
      assert.deepEqual(await head(m), a, `${vp.width} ${m} 收起后`);
      await p.click(`.collapse-btn[data-mod=${m}]`);
      assert.deepEqual(await head(m), a, `${vp.width} ${m} 再展开`);
    }
    await close(p);
  }
  const savings = { base: "CNY", kv: 3, updated: "2026-12-10T10:00:00", accounts: ["招商银行", "DBS", "微信零钱"].map((name, i) =>
    ({ id: `a${i}`, name, kind: "current", cur: "CNY", amount: 1000 * (3 - i), history: { "2026-11-02": 900 * (3 - i), "2026-12-10": 1000 * (3 - i) } })) };
  const p = await open({ now: "2026-12-19T15:00:00", savings, hash: "#savings" });
  const at = (id) => p.evaluate((id) => [".sav-an", ".sav-amt", ".sav-av"].map((s) => { const r = document.querySelector(`.sav-acc[data-id=${id}] ${s}`).getBoundingClientRect(); return [Math.round(r.left + scrollX), Math.round(r.top + scrollY)]; }), id);
  for (const id of ["a0", "a1", "a2"]) {
    const a = await at(id);
    await p.click(`.sav-acc[data-id=${id}] .sav-acc-row`);
    assert.equal(await p.locator(`.sav-acc[data-id=${id}].open`).count(), 1);
    assert.deepEqual(await at(id), a, `${id} 点开后`);
    await p.click(`.sav-acc[data-id=${id}] .sav-acc-row`);
    assert.deepEqual(await at(id), a, `${id} 收起后`);
  }
  noErrors(p); await close(p);
});

test("顶栏：收入 / 存款 / 市场是导航（没有灰底轨道，当前页用主题色），和右边「到手 / 税前 / 总包」这种分段选项一眼分开", async () => {
  for (const scheme of ["light", "dark"]) {
    const p = await open({ scheme });
    const st = await p.evaluate(() => {
      const cs = (sel) => getComputedStyle(document.querySelector(sel));
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
      const probe = document.createElement("i"); probe.style.color = accent; document.body.append(probe);
      const acc = getComputedStyle(probe).color; probe.remove();
      return { nav: cs(".tabs-top").backgroundColor, seg: cs("#modeSeg").backgroundColor, cur: cs('.tabs-top [aria-current="page"]').color, other: cs('.tabs-top [data-view="market"]').color,
        curBg: cs('.tabs-top [aria-current="page"]').backgroundColor, segOn: cs('#modeSeg [aria-checked="true"]').backgroundColor, acc,
        h: [document.querySelector(".tabs-top").offsetHeight, document.querySelector("#modeSeg").offsetHeight] };
    });
    assert.equal(st.nav, "rgba(0, 0, 0, 0)", `${scheme} 导航没有灰底`);
    assert.notEqual(st.seg, "rgba(0, 0, 0, 0)", `${scheme} 口径切换有灰底轨道`);
    assert.equal(st.cur, st.acc, `${scheme} 当前页是主题色的字`);
    assert.notEqual(st.other, st.acc);
    assert.notEqual(st.curBg, st.segOn, `${scheme} 当前页的底色和口径切换的白色滑块不一样`);
    assert.deepEqual(st.h, [32, 32], "两组一样高，顶栏不跳");
    noErrors(p); await close(p);
  }
});

test("动效：切换页面时屏幕里的几块从模糊里依次浮现（和 caozhijun.top 主页一样），顶栏不动；放完不留滤镜", async () => {
  const savings = { base: "CNY", kv: 3, updated: "2026-11-20T10:00:00", accounts: [{ id: "a", name: "招商银行", kind: "current", cur: "CNY", amount: 5000, history: { "2026-10-20": 4000, "2026-11-20": 5000 } }] };
  const p = await open({ motion: true, savings });
  const fx = () => p.evaluate(() => {
    const root = document.querySelector(".page:not([hidden])");
    const pieces = [...root.children].flatMap((c) => (c.classList.contains("sav-view") ? [...c.children] : [c])).filter((c) => !c.hidden && c.getClientRects().length && c.getBoundingClientRect().top < innerHeight);
    return { pieces: pieces.map((c) => c.getAnimations().map((a) => ({ delay: a.effect.getTiming().delay, from: a.effect.getKeyframes()[0], dur: a.effect.getTiming().duration }))),
      top: document.querySelector(".topbar").getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition || a instanceof CSSAnimation)).length };   // 按钮变色这种 CSS 过渡不算
  });
  for (const v of ["savings", "market", "income"]) {
    await p.click(`.tabs-top [data-view=${v}]`);
    const f = await fx();
    assert.ok(f.pieces.length >= 2, v);
    for (const [i, as] of f.pieces.entries()) {
      assert.equal(as.length, 1, `${v} 第 ${i + 1} 块在浮现`);
      assert.equal(as[0].from.filter, "blur(6px)"); assert.equal(as[0].from.opacity, "0"); assert.equal(as[0].dur, 650);
      if (i) assert.ok(as[0].delay > f.pieces[i - 1][0].delay, "一块接一块");
    }
    assert.equal(f.top, 0, "顶栏不动");
  }
  // 最后一块 6 × 90ms 后开始、放 650ms；机器忙时开始得晚，多等一会儿
  await p.waitForFunction(() => !document.getAnimations().some((a) => !(a instanceof CSSTransition || a instanceof CSSAnimation) && a.playState === "running"), null, { timeout: 5000 });
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll("#page > *")].filter((c) => c.getAnimations().some((a) => !(a instanceof CSSTransition || a instanceof CSSAnimation)) || getComputedStyle(c).filter !== "none")
    .map((c) => `${c.id || c.className} ${getComputedStyle(c).filter}`)), [], "放完不留滤镜");
  noErrors(p); await close(p);
});

test("动效：点开日历的一天、逐月到手的「实到」格子，小窗从那一格浮出来（淡入、对焦、放大），关掉时淡出再藏起来；换一格接着浮出来", async () => {
  const p = await open({ now: "2026-12-10T15:00:00", motion: true });
  // 点一下，逐帧记下小窗的透明度、缩放和藏没藏
  const film = (sel, pop, ms = 450) => p.evaluate(([sel, pop, ms]) => new Promise((done) => {
    const frames = [], t0 = performance.now(), el = document.querySelector(pop);
    document.querySelector(sel).click();
    (function rec() {
      const cs = getComputedStyle(el);
      frames.push({ t: performance.now() - t0, hidden: el.hidden, op: Number(cs.opacity), tf: cs.transform });
      if (performance.now() - t0 < ms) requestAnimationFrame(rec); else done(frames);
    })();
  }), [sel, pop, ms]);
  for (const [cell, pop, close] of [['.cal-day[data-date="2026-12-15"]', "#calPop", "#calPop [data-act=close]"], ['#actStrip .act-cell[data-m="3"]', "#actPop", "#actPop [data-act=close]"]]) {
    await p.locator(cell).scrollIntoViewIfNeeded();
    let fr = await film(cell, pop);
    assert.ok(!fr[0].hidden && fr[0].op < 0.6, `${pop} 一开始应该是淡的：${JSON.stringify(fr[0])}`);
    assert.ok(fr.some((f) => f.tf !== "none" && f.tf !== "matrix(1, 0, 0, 1, 0, 0)"), `${pop} 应该从小放大`);
    assert.ok(fr[fr.length - 1].op === 1 && fr[fr.length - 1].tf === "none", `${pop} 放完应该完全显示、不留变形`);
    // 关掉：先淡出，放完才藏起来
    fr = await film(close, pop, 400);
    assert.ok(fr.some((f) => !f.hidden && f.op < 1), `${pop} 关的时候应该先淡出`);
    assert.equal(fr[fr.length - 1].hidden, true, `${pop} 放完应该藏起来`);
  }
  // 日历：开着的时候点另一天，小窗挪过去重新浮出来（不会关掉）
  await p.locator('.cal-day[data-date="2026-12-15"]').click(); await p.waitForTimeout(400);
  const fr = await film('.cal-day[data-date="2026-12-17"]', "#calPop");
  assert.ok(fr.every((f) => !f.hidden) && fr[0].op < 0.6 && fr[fr.length - 1].op === 1, "换一天应该重新浮出来");
  noErrors(p); await close(p);
});

test("动效：栏目展开时框长出来、内容对焦浮现，收起时先失焦再合上，放完才藏起来；标题一直不动，下面的东西不跳；再点能往回走", async () => {
  const p = await open({ motion: true, prefs: { modules: { details: true } } });
  // 逐帧记下：卡片标题的位置、卡片在不在动、下面一块的位置
  const film = (click, watch, below, ms = 900) => p.evaluate(([click, watch, below, ms]) => new Promise((done) => {
    const frames = [], t0 = performance.now();
    document.querySelector(click).click();
    (function rec() {
      const w = document.querySelector(watch);
      frames.push({ t: performance.now() - t0, anim: w.getAnimations().length > 0, title: (w.querySelector("h2") || w).getBoundingClientRect().top + scrollY, below: document.querySelector(below).getBoundingClientRect().top + scrollY, h: w.getBoundingClientRect().height });
      if (performance.now() - t0 < ms) requestAnimationFrame(rec); else done(frames);
    })();
  }), [click, watch, below, ms]);
  // 收起的最后一刻和放完以后比：把高度动画停在结束前 1 毫秒量一次，放完再量一次，下面那块的位置不能跳
  const endJump = (click, box, below) => p.evaluate(async ([click, box, below]) => {
    document.querySelector(click).click();
    const el = document.querySelector(box), a = el.getAnimations().find((x) => x.effect.getKeyframes().some((k) => k.height));
    a.pause(); a.currentTime = a.effect.getComputedTiming().endTime - 1;
    const y0 = document.querySelector(below).getBoundingClientRect().top;
    a.play();
    await new Promise((r) => setTimeout(r, 700));
    return [y0, document.querySelector(below).getBoundingClientRect().top];
  }, [click, box, below]);
  // 逐月到手：收起
  let fr = await film(".collapse-btn[data-mod=monthly]", "#monthlyCard", "[data-module=details]");
  assert.ok(fr[1].anim && fr.some((f) => f.h < fr[0].h - 20 && f.h > 100), "高度一点点合上");
  assert.ok(!(await p.locator("#monthlyCard").evaluate((el) => el.classList.contains("mod-collapsed"))) || fr[fr.length - 1].anim === false);
  assert.ok(Math.max(...fr.map((f) => f.title)) - Math.min(...fr.map((f) => f.title)) < 0.5, "标题不动");
  assert.equal(await p.locator("#monthlyCard").evaluate((el) => el.classList.contains("mod-collapsed")), true);
  // 再展开：内容对焦浮现
  await p.click(".collapse-btn[data-mod=monthly]");
  const kf = await p.evaluate(() => document.getElementById("monthlyChart").getAnimations().map((x) => x.effect.getKeyframes()[0].filter));
  assert.deepEqual(kf, ["blur(5px)"], "图表从模糊里出来");
  await p.waitForTimeout(1400);
  const left = await p.locator("#monthlyCard").evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition || a instanceof CSSAnimation)).map((a) => `${a.effect.target.id || a.effect.target.className} ${a.playState} ${JSON.stringify(a.effect.getKeyframes()[0])}`).concat(el.style.overflow ? ["overflow"] : []));
  assert.deepEqual(left, [], "放完不留动画、不留裁切");
  // 放完那一下下面的卡片不跳；累计这一排收起后整排不占地方，连同网格间距
  for (const [m, box, below] of [["calendar", "#calCard", "#monthlyCard"], ["tiles", "#mod-tiles", "[data-module=events].section-head"]]) {
    const [y0, y1] = await endJump(`.collapse-btn[data-mod=${m}]`, box, below);
    assert.ok(Math.abs(y0 - y1) < 1, `${m} 收起放完不跳：${y0} → ${y1}`);
  }
  assert.equal(await p.locator("#mod-tiles").isVisible(), false);
  // 收到一半再点：往回展开，最后是展开的
  await p.click(".collapse-btn[data-mod=events]");
  await p.waitForTimeout(150);
  await p.click(".collapse-btn[data-mod=events]");
  await p.waitForTimeout(900);
  assert.equal(await p.locator("#mod-events").isVisible(), true);
  assert.equal(await p.getAttribute(".collapse-btn[data-mod=events]", "aria-expanded"), "true");
  // 计算明细：展开长出来，收起放完才合上
  await p.locator("#details > summary").scrollIntoViewIfNeeded();
  await p.click("#details > summary");
  assert.equal(await p.evaluate(() => document.getElementById("details").open), true);
  assert.ok(await p.evaluate(() => document.getElementById("detailsBody").getAnimations().length > 0));
  await p.waitForTimeout(800);
  await p.click("#details > summary");
  assert.equal(await p.evaluate(() => document.getElementById("details").open), true, "先失焦、合上");
  await p.waitForTimeout(700);
  assert.equal(await p.evaluate(() => document.getElementById("details").open), false);
  noErrors(p); await close(p);
});

test("动效：存款账户点开时明细长出来、这一行原地浮起，收起先合上再重画；点开另一个时先收起原来的；账户设置、换图标、添加账户也一样", async () => {
  const savings = { base: "CNY", kv: 3, updated: "2026-12-10T10:00:00", accounts: ["招商银行", "DBS", "微信零钱"].map((name, i) =>
    ({ id: `a${i}`, name, kind: "current", cur: "CNY", amount: 1000 * (3 - i), history: { "2026-11-02": 900 * (3 - i), "2026-12-10": 1000 * (3 - i) } })) };
  const p = await open({ now: "2026-12-19T15:00:00", savings, hash: "#savings", motion: true });
  await p.waitForTimeout(900);
  const film = (id, ms = 800) => p.evaluate(([id, ms]) => new Promise((done) => {
    const ys = [], t0 = performance.now();
    document.querySelector(`.sav-acc[data-id=${id}] .sav-acc-row`).click();
    (function rec() {
      const n = document.querySelector(`.sav-acc[data-id=${id}] .sav-an`);
      ys.push(n.getBoundingClientRect().top + scrollY);
      if (performance.now() - t0 < ms) requestAnimationFrame(rec); else done(ys);
    })();
  }), [id, ms]);
  let ys = await film("a1");
  assert.ok(Math.max(...ys) - Math.min(...ys) < 0.5, `点开时名字不上下挪：${Math.min(...ys)}–${Math.max(...ys)}`);
  assert.equal(await p.locator(".sav-acc[data-id=a1].open .sav-detail").count(), 1);
  ys = await film("a1");
  assert.ok(Math.max(...ys) - Math.min(...ys) < 0.5, "收起时也不挪");
  assert.equal(await p.locator(".sav-acc.open").count(), 0);
  // 点开 a0，马上点 a2：先收起 a0，再展开 a2；收到一半连点两下，按最后一次来
  await p.click(".sav-acc[data-id=a0] .sav-acc-row"); await p.waitForTimeout(1000);
  const grow = await p.evaluate(() => document.querySelector(".sav-acc[data-id=a0] .sav-detail").getAnimations().length);
  assert.equal(grow, 0, "放完不留动画");
  await p.click(".sav-acc[data-id=a2] .sav-acc-row");
  assert.equal(await p.locator(".sav-acc[data-id=a0].open .sav-detail").count(), 1, "原来那个先合上，还没重画");
  await p.click(".sav-acc[data-id=a1] .sav-acc-row");
  await p.waitForTimeout(900);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll(".sav-acc.open")].map((e) => e.dataset.id)), ["a1"]);
  // 账户设置：展开长出来，收起放完才合上
  await p.click(".sav-acc[data-id=a1] .sav-set > summary");
  assert.ok(await p.evaluate(() => document.querySelector(".sav-acc[data-id=a1] .sav-set").open));
  await p.waitForTimeout(700);
  await p.click(".sav-acc[data-id=a1] [data-ico-toggle]");
  assert.ok(await p.evaluate(() => document.querySelector(".sav-acc[data-id=a1] .sav-ico-pick").getAnimations().length > 0), "图标列表长出来");
  await p.waitForTimeout(700);
  await p.click('.sav-acc[data-id=a1] [data-pick="wechat"]');
  await p.waitForTimeout(700);
  assert.equal(await p.locator(".sav-acc[data-id=a1] .sav-ico-pick").count(), 0);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("laicai.v2")).savings.accounts.find((a) => a.id === "a1").icon), "wechat", "选了就生效");
  await p.click(".sav-acc[data-id=a1] .sav-set > summary");
  assert.ok(await p.evaluate(() => document.querySelector(".sav-acc[data-id=a1] .sav-set").open), "收起放完才合上");
  await p.waitForTimeout(700);
  assert.ok(!(await p.evaluate(() => document.querySelector(".sav-acc[data-id=a1] .sav-set").open)));
  // 添加账户：表单长出来，取消后合上再藏起来
  await p.click("#savAddBtn");
  assert.ok(await p.evaluate(() => document.getElementById("savNewForm").getAnimations().length > 0));
  await p.waitForTimeout(700);
  await p.click("#savNewForm [data-n=cancel]");
  assert.equal(await p.locator("#savNewForm").isVisible(), true);
  await p.waitForTimeout(700);
  assert.equal(await p.locator("#savNewForm").isVisible(), false);
  await p.click("#savAddBtn");
  assert.equal(await p.locator("#savNewForm [data-n=name]").count(), 1, "再点又能打开");
  // 收到一半马上再点「添加账户」：新的表单留着，不会被上一次收起清掉
  await p.click("#savNewForm [data-n=cancel]");
  await p.waitForTimeout(80);
  await p.click("#savAddBtn");
  await p.waitForTimeout(800);
  assert.equal(await p.locator("#savNewForm [data-n=name]").isVisible(), true, "收到一半再打开");
  noErrors(p); await close(p);
});

test("输入框：全站带框的输入框、下拉框、金额框聚焦时都是同一种外框（3px 主题色描边、隔开 2px），鼠标点进去也有；设置面板里没有框的不画", async () => {
  const savings = { base: "CNY", kv: 3, updated: "2026-12-10T10:00:00", accounts: [
    { id: "a1", name: "招商", kind: "current", cur: "CNY", amount: 5000, history: { "2026-11-10": 4000, "2026-12-10": 5000 } },
    { id: "a2", name: "DBS", kind: "current", cur: "SGD", amount: 300, history: { "2026-12-10": 300 } },
  ] };
  for (const scheme of ["light", "dark"]) {
    const p = await open({ now: "2026-12-19T15:00:00", savings, hash: "#savings", scheme });
    // 一个框聚焦时的外框：有外层金额框就看外层
    const ringOf = (sel) => p.$$eval(sel, (els) => els.filter((e) => e.offsetParent && !["checkbox", "radio", "range", "file", "hidden"].includes(e.type)).map((e) => e.name || e.dataset.n || e.dataset.f || e.getAttribute("aria-label") || e.tagName));
    const check = async (sel, where) => {
      const names = await ringOf(sel);
      assert.ok(names.length > 0, `${where} 没找到输入框`);
      const bad = [];
      for (let i = 0; i < names.length; i++) {
        const el = p.locator(sel).filter({ visible: true }).nth(i);
        await el.click({ position: { x: 6, y: 6 } }).catch(() => el.focus());
        if (await el.evaluate((e) => e.tagName === "SELECT")) await p.keyboard.press("Escape");
        const r = await el.evaluate((e) => { const box = e.closest(".sav-in") || e, cs = getComputedStyle(box); return [document.activeElement === e, cs.outlineStyle, cs.outlineWidth, cs.outlineOffset, cs.boxShadow]; });
        if (!(r[0] && r[1] === "solid" && r[2] === "3px" && r[3] === "2px" && r[4] === "none")) bad.push(`${names[i]}：${r.join(" ")}`);
      }
      assert.deepEqual(bad, [], `${scheme} ${where} 的外框不统一`);
    };
    await p.click("#savAddBtn"); await p.waitForTimeout(100);
    await check("#savNewForm :is(input, select)", "添加账户");
    await p.click("#savNewForm [data-n=cancel]");
    await p.click(".sav-acc[data-id=a1] .sav-acc-row"); await p.waitForTimeout(100);
    await p.click(".sav-acc[data-id=a1] .sav-set > summary"); await p.waitForTimeout(100);
    await check(".sav-acc[data-id=a1] :is(input, select)", "账户明细和账户设置");
    await p.click("#savEditBtn"); await p.waitForTimeout(100);
    await check("#savEditForm :is(input, select)", "更新余额");
    // 收入页：到手核对的小窗
    await p.click(".tabs-top [data-view=income]");
    await p.click('#actStrip .act-cell[data-y="2026"][data-m="11"]'); await p.waitForTimeout(100);
    await check("#actPop input", "到手核对");
    // 设置面板：每一行的输入框没有框，聚焦不画外框、字变成主题色
    await p.keyboard.press("Escape");
    await p.click("#settingsBtn");
    const row = p.locator(".row-ctl input[type=number]").first();
    await row.click();
    assert.equal(await row.evaluate((e) => getComputedStyle(e).outlineStyle), "none", "设置面板里没有框的输入框不画外框");
    await close(p);
  }
});

test("定制收入页：默认只开常用的几块，可以开关每一块，刷新后还在，恢复默认；设置里也能打开", async () => {
  const p = await open();
  const shown = () => p.evaluate(() => ["tiles", "events", "calendar", "monthly", "flow", "details"].filter((k) => {
    const el = document.querySelector(`[data-module="${k}"]:not(.section-head)`);
    return el && el.offsetParent !== null;
  }));
  assert.deepEqual(await shown(), ["tiles", "events", "calendar", "monthly"]);
  assert.equal(await text(p, "modulesBtnNote"), "隐藏了 3 块");
  assert.ok(await p.evaluate(() => document.getElementById("monthlyCard").classList.contains("solo")), "钱去哪了没开时，逐月到手占满一行");
  await p.click("#modulesBtn");
  assert.equal(await p.locator("#modSheet").isVisible(), true);
  assert.equal(await p.locator("#modList input:disabled").count(), 1, "今日已赚一直显示，不能关");
  await p.click('label[for="mod_flow"]');
  await p.click('label[for="mod_calendar"]');
  assert.deepEqual(await shown(), ["tiles", "events", "monthly", "flow"], "边点边生效");
  await p.click("#modDone");
  const [mw, fw] = await p.evaluate(() => [document.getElementById("monthlyCard").offsetWidth, document.getElementById("flowCard").offsetWidth]);
  assert.ok(mw > fw && fw > 200, `两个都开时并排：${mw} / ${fw}`);
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.deepEqual(await shown(), ["tiles", "events", "monthly", "flow"], "刷新后还在");
  // 设置 → 其他 → 收入页显示哪些卡片
  await p.click("#settingsBtn");
  assert.match(await p.locator('.row[data-key="modules"]').innerText(), /隐藏了 3 块/);
  await p.click("#f_modules");
  assert.equal(await p.locator("#sheet").isVisible(), false);
  assert.equal(await p.locator("#modSheet").isVisible(), true);
  await p.click("#modReset");
  assert.deepEqual(await shown(), ["tiles", "events", "calendar", "monthly"]);
  assert.equal(await p.isChecked("#mod_calendar"), true);
  await p.keyboard.press("Escape");
  // 手机上按钮在最下面，没有横向溢出
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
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


// ─── 到手核对、存款 ──────────────────────────────────────────────────────────
const fillTab = async (p, sel, v) => { await p.fill(sel, String(v)); await p.press(sel, "Tab"); await p.waitForTimeout(150); };
test("逐月到手：工资到账了才画成深色（默认次月 10 号发上个月的），之前是浅色的预计；年终奖按它到账那天算；倒计时和日历跟着", async () => {
  const cols = (p) => p.$$eval("#monthlyChart .col", (els) => Object.fromEntries(els.map((e) => [e.dataset.m, e.classList.contains("future") ? "预计" : e.querySelector(".fut") ? "部分" : "到手"])));
  // 默认：每月 10 号发上个月的工资。12 月 5 日：11 月的工资还没到
  let p = await open({ now: "2026-12-05T15:00:00" });
  let c = await cols(p);
  assert.equal(c["10"], "到手"); assert.equal(c["11"], "预计", "11 月的工资 12 月 10 号才发");
  assert.match(await p.locator("#monthlyLegend").innerText(), /浅色 = 预计 · 工资次月 10 号发/);
  assert.match(await p.locator("#evPaySub").innerText(), /11 月工资/);
  await close(p);
  // 12 月 10 日：11 月的到了；12 月才过了一半，12 月的工资 1 月 10 号才到，是预计；第 13 薪设的是 12 月发，今天跟着到了
  p = await open({ now: "2026-12-10T15:00:00" });
  c = await cols(p);
  assert.equal(c["11"], "到手"); assert.equal(c["12"], "部分", "12 月的工资还没发，只有第 13 薪那段是深色");
  await p.hover('#monthlyChart .hit[data-m="12"]');
  assert.match(await p.locator("#tooltip h4").innerText(), /12 月 · 本月 · 预计 1 月 10 日发工资（奖金已到账）/);
  assert.match(await p.locator("#evPayMain").innerText(), /今天发薪/);
  assert.match(await p.locator("#evPaySub").innerText(), /11 月工资/);
  await close(p);
  p = await open({ now: "2026-12-10T15:00:00", profiles: [{ id: "a", name: "x", months: 12, perf: 0 }] });
  c = await cols(p);
  assert.equal(c["12"], "预计", "12 月还没过完，应该是浅色");
  await p.hover('#monthlyChart .hit[data-m="12"]');
  assert.match(await p.locator("#tooltip h4").innerText(), /12 月 · 本月 · 预计 1 月 10 日到账/);
  await close(p);
  p = await open({ now: "2026-12-11T09:00:00" });
  assert.match(await p.locator("#evPayMain").innerText(), /1 月 10 日/);
  assert.match(await p.locator("#evPaySub").innerText(), /12 月工资/);
  await p.click("#calNext");   // 日历翻到 1 月：10 号是发薪日（发 12 月的）
  assert.equal(await p.locator('.cal-day[data-date="2027-01-10"] .cal-sub').innerText().catch(() => ""), "发薪");
  noErrors(p); await close(p);
  // 发当月工资的：12 月 10 号发 12 月的，当天就是深色
  p = await open({ now: "2026-12-10T15:00:00", profiles: [{ id: "a", name: "x", pay_month: "this" }] });
  c = await cols(p);
  assert.equal(c["12"], "到手");
  assert.match(await p.locator("#monthlyLegend").innerText(), /工资当月 10 号发/);
  await close(p);
  // 次年年初发：第 13 薪 1 月 10 日到，年终奖春节前（2027-01-30）才到，1 月的工资 2 月 10 日到 → 1 月 15 日这根还是浅色
  p = await open({ now: "2027-01-15T15:00:00", profiles: [{ id: "a", name: "x", bonus_next_year: true, fixed_month: 1, perf_month: "cny" }] });
  c = await cols(p);
  assert.equal(c["1"], "预计");
  await p.hover('#monthlyChart .hit[data-m="1"]');
  assert.match(await p.locator("#tooltip h4").innerText(), /1 月 · 本月 · 预计 2 月 10 日/);
  await close(p);
  p = await open({ now: "2027-01-15T15:00:00", profiles: [{ id: "a", name: "x", pay_month: "this", bonus_next_year: true, fixed_month: 1, perf_month: "cny" }] });
  c = await cols(p);
  assert.equal(c["1"], "部分");
  await p.hover('#monthlyChart .hit[data-m="1"]');
  assert.match(await p.locator("#tooltip h4").innerText(), /1 月 · 本月 · 奖金还没到账/);
  noErrors(p); await close(p);
});

test("累计按标准记法：今年已到手、已缴个税只算已经发了的（和逐月到手里深色的部分一样）；按天算的叫「预计累计」，图上全年的叫「全年预计」", async () => {
  const PF = [{ id: "a", name: "智元", entry: "2025-07", months: 13, perf: 2, stock: 120000 }];
  const read = (p) => p.evaluate(() => {
    const M = LaiCai.model, res = M.yearRes(M.year), r = res.r, num = (s) => Number(s.replace(/[^\d.]/g, ""));
    // 逐月到手里深色（没有 fut、所在月份不是 future）的那几段：到手和个税各加起来
    let net = 0, tax = 0;
    for (const c of document.querySelectorAll("#monthlyChart .col")) {
      if (c.classList.contains("future")) continue;
      const m = Number(c.dataset.m), x = r.monthly.find((q) => q.month === m), pt = LaiCai.part(M.year, m), salNet = pt.salNet, salTax = pt.salTax;
      const ok = (el) => el && !el.classList.contains("fut");
      if (ok(c.querySelector('path[fill="var(--s-net)"]'))) net += salNet;
      if (ok(c.querySelector('path[fill="var(--s-lump)"]'))) net += x.net - salNet;
      const tp = c.querySelectorAll('path[fill="var(--s-tax)"]');
      if (ok(tp[0])) tax += salTax;
      if (ok(tp[1])) tax += x.tax - salTax;
    }
    return { year: num(document.getElementById("tYear").innerText), yearSub: document.getElementById("tYearSub").innerText,
      tax: num(document.getElementById("tTax").innerText), taxSub: document.getElementById("tTaxSub").innerText,
      ring: document.getElementById("ringV3").innerText, solidNet: net, solidTax: tax, cash: r.cash_net,
      allTax: r.monthly.reduce((a, x) => a + x.tax, 0), months: r.monthly.map((x) => x.tax) };
  });
  const money = (s, k) => { const m = new RegExp(k + "\\s*¥([\\d,]+)").exec(s); assert.ok(m, `${k}：${s}`); return Number(m[1].replace(/,/g, "")); };
  // 12 月 19 日：1–11 月的工资（11 月的 12 月 10 日发）和 12 月 10 日发的第 13 薪、年终奖都发了；12 月的工资 1 月 10 日才发
  let p = await open({ now: "2026-12-19T15:00:00", profiles: PF });
  let o = await read(p);
  assert.ok(Math.abs(o.tax - o.solidTax) <= 1, `已缴 ${o.tax}，图上深色 ${o.solidTax}`);
  assert.ok(Math.abs(o.year - o.solidNet) <= 1, `已到手 ${o.year}，图上深色 ${o.solidNet}`);
  const nov = o.months.slice(0, 11).reduce((a, v) => a + v, 0);
  assert.ok(o.tax > nov + 1000 && o.tax < o.allTax, "含第 13 薪和年终奖的税，不含 12 月工资的");
  // 小字：预计累计（按天算，12 月上了的那些天也算）比已经发了的多，比全年少；全年预计和图例上的一样
  const accTax = money(o.taxSub, "预计累计"), accNet = money(o.yearSub, "预计累计");
  assert.ok(accTax > o.tax && accTax < o.allTax, o.taxSub);
  assert.ok(accNet > o.year && accNet < o.cash, o.yearSub);
  assert.ok(Math.abs(money(o.taxSub, "全年预计") - o.allTax) <= 1);
  assert.ok(Math.abs(money(await p.locator("#monthlyTax").innerText(), "全年预计") - o.allTax) <= 1);
  assert.ok(Math.abs(money(await p.locator("#monthlyTax").innerText(), "已缴") - o.tax) <= 1, "个税那一排下面的已缴和卡片一样");
  assert.doesNotMatch(await p.locator("#monthlyLegend").innerText(), /个税|已缴/, "图例里只有标记");
  await p.hover('#monthlyChart .hit[data-m="12"]');
  assert.match(await p.locator("#tooltip").innerText(), /其中已扣（奖金那部分）/);
  assert.equal(o.ring, `${Math.round(o.year / o.cash * 100)}%`);
  // 同一天里已经发了的不随时间涨：早上和晚上一样；预计累计会涨
  await close(p);
  p = await open({ now: "2026-12-19T09:40:00", profiles: PF });
  const am = await read(p);
  assert.equal(am.tax, o.tax); assert.equal(am.year, o.year);
  await close(p);
  // 12 月 5 日：11 月的工资还没发，11 月那份税也还没扣
  p = await open({ now: "2026-12-05T15:00:00", profiles: PF });
  o = await read(p);
  assert.ok(Math.abs(o.tax - o.months.slice(0, 10).reduce((a, v) => a + v, 0)) <= 1, "只有 1–10 月的");
  assert.ok(Math.abs(o.tax - o.solidTax) <= 1 && Math.abs(o.year - o.solidNet) <= 1);
  noErrors(p); await close(p);
  // 1 月发第 13 薪（并入工资预扣）、春节前发年终奖（单独计税）：2 月的工资税要把 1 月并入的那笔算进累计里，图和卡片照样对得上
  const NY = { id: "a", name: "次年发", months: 13, perf: 2, bonus_next_year: true, fixed_month: 1, perf_month: "cny" };
  p = await open({ now: "2026-12-19T15:00:00", profiles: [NY] });
  o = await read(p);
  assert.ok(Math.abs(o.tax - o.solidTax) <= 1, `已缴 ${o.tax}，图上深色 ${o.solidTax}`);
  assert.ok(Math.abs(o.year - o.solidNet) <= 1, `已到手 ${o.year}，图上深色 ${o.solidNet}`);
  const feb = await p.evaluate(() => LaiCai.part(2026, 2));
  assert.ok(Math.abs(feb.salTax - 1975) < 1, `2 月工资的税 ${feb.salTax}（累计里含 1 月并入的第 13 薪）`);
  await close(p);
  // 还没入职（预演明年）：卡片上的「全年预计」和图例上的是同一个数；股票单独计税的另写
  p = await open({ now: "2026-12-19T15:00:00", profiles: [{ id: "a", name: "智元", entry: "2027-03", pay_day: 1, months: 13, perf: 2, stock: 200000 }] });
  const pv = await p.evaluate(() => ({ sub: document.getElementById("tTaxSub").innerText, leg: document.getElementById("monthlyTax").innerText, st: LaiCai.model.yearRes(2027).r.stock_tax }));
  assert.ok(Math.abs(money(pv.sub, "全年预计") - money(pv.leg, "全年预计")) <= 1, `${pv.sub} / ${pv.leg}`);
  assert.ok(pv.st > 0 && Math.abs(money(pv.sub, "股票个税") - pv.st) <= 1, pv.sub);
  assert.doesNotMatch(pv.leg, /已缴/);
  await close(p);
  // 发当月工资的，12 月 31 日全年都发完了：已到手 = 全年现金到手，已缴 = 全年个税
  p = await open({ now: "2026-12-31T20:00:00", profiles: [Object.assign({}, NY, { pay_month: "this" })] });
  o = await read(p);
  assert.ok(Math.abs(o.year - o.cash) <= 1, `已到手 ${o.year}，全年 ${o.cash}`);
  assert.ok(Math.abs(o.tax - o.allTax) <= 1, `已缴 ${o.tax}，全年 ${o.allTax}`);
  noErrors(p); await close(p);
});

test("逐月到手的小窗：电脑上鼠标移上去显示、移开收起；手机上点一下显示，手指抬起不收，再点同一根、点小窗或点别处才收", async () => {
  let p = await open({ now: "2026-12-19T15:00:00" });
  await p.hover('#monthlyChart .hit[data-m="5"]');
  assert.equal(await p.isVisible("#tooltip"), true);
  assert.match(await p.locator("#tooltip h4").innerText(), /5 月/);
  await p.mouse.move(5, 5);
  assert.equal(await p.isVisible("#tooltip"), false);
  await close(p);
  p = await open({ now: "2026-12-19T15:00:00", vp: { width: 390, height: 844 }, touch: true });
  await p.locator("#monthlyCard").scrollIntoViewIfNeeded();
  await p.tap('#monthlyChart .hit[data-m="5"]');
  await p.waitForTimeout(300);
  assert.equal(await p.isVisible("#tooltip"), true, "点一下显示，抬起手指后还在");
  assert.match(await p.locator("#tooltip h4").innerText(), /5 月/);
  assert.equal(await p.locator('#monthlyChart .col.dim').count(), 11, "别的月份变暗");
  await p.tap('#monthlyChart .hit[data-m="9"]');
  assert.match(await p.locator("#tooltip h4").innerText(), /9 月/, "点另一根就换成那个月");
  await p.tap('#monthlyChart .hit[data-m="9"]');
  assert.equal(await p.isVisible("#tooltip"), false, "再点同一根收起");
  await p.tap('#monthlyChart .hit[data-m="3"]');
  await p.tap("#tooltip");
  assert.equal(await p.isVisible("#tooltip"), false, "点小窗收起");
  await p.tap('#monthlyChart .hit[data-m="3"]');
  await p.tap("#monthlyTitle");
  assert.equal(await p.isVisible("#tooltip"), false, "点别处收起");
  assert.equal(await p.locator('#monthlyChart .col.dim').count(), 0);
  noErrors(p); await close(p);
});

test("用词统一：「到手现金」是打到卡上的钱（不含公积金、股票）；「奖金」是第 13 薪和年终奖；「总包」是现金加奖金（有股票也算上），分税前总包、税后总包，都不含公积金；「个税」不含股票个税；数也对得上", async () => {
  const p = await open({ now: "2026-12-19T15:00:00", prefs: { modules: { flow: true, years: true, details: true } },
    profiles: [{ id: "a", name: "x", entry: "2025-07", months: 13, perf: 2, stock: 120000 }] });
  const all = await p.evaluate(() => document.getElementById("page").textContent);
  // 旧说法：税后现金、税前现金（→ 到手现金、税前（月薪 + 奖金））；一次性收入、年终一次性（→ 奖金）；合同月薪、税前工资（→ 月薪）
  assert.doesNotMatch(all, /合计到手|现金到手|税后现金|税前现金|一次性收入|年终一次性|到手合计|合同月薪|税前工资|股票另扣/, "还有旧的说法");
  // 个税和股票个税分开写；明细要点里也是
  assert.match(all, /个税 [\d.,]+( 万)?、股票个税 [\d.,]+( 万)?、五险一金个人部分/);
  assert.doesNotMatch(all, /总包（到手 \+ 公积金|把公积金、股票也算上的叫/, "还有「总包含公积金」的说法");
  const r = await p.evaluate(() => { const x = LaiCai.model.yearRes(2026).r;
    return { cash: Math.round(x.cash_net), pkg: Math.round(x.package), after: Math.round(x.cash_net + x.stock_net), hf: Math.round(x.hf_account) }; });
  const f = (v) => v.toLocaleString("en-US");
  const flow = await p.locator("#flowExtra").innerText();
  assert.match(flow, new RegExp(`税前总包（月薪 \\+ 奖金 \\+ 股票归属，公积金另算）\\s*¥${f(r.pkg)}`));
  assert.match(flow, new RegExp(`税后总包（到手现金 \\+ 股票税后，公积金另算）\\s*¥${f(r.after)}`));
  assert.match(await p.locator("#flowList").innerText(), new RegExp(`到手现金\\s+${f(r.cash)}`));
  const head = await p.locator("#yearsTable thead").innerText();
  assert.match(head, /月薪合计\s+奖金\s+股票归属\s+税前总包\s+个税\s+股票个税\s+综合税率\s+到手现金\s+税后总包\s+公积金账户/);
  // 综合税率：到手以外扣掉的全部（个税含股票 + 五险一金个人部分）÷ 税前总包；个税卡片右上角、逐年推算、明细要点是同一个数
  const rate = await p.evaluate(() => { const x = LaiCai.model.yearRes(2026).r; return ((x.total_tax + x.si_personal) / x.package * 100).toFixed(1) + "%"; });
  const taxOnly = await p.evaluate(() => { const x = LaiCai.model.yearRes(2026).r; return (x.total_tax / x.package * 100).toFixed(1) + "%"; });
  assert.notEqual(rate, taxOnly, "不只算个税");
  // 放在「钱去哪了」的最后一行，个税卡片上不再有
  const sum = p.locator("#flowList li.flow-sum");
  assert.match(await sum.getAttribute("title"), /五险一金个人部分/);
  assert.match((await sum.innerText()).replace(/\s+/g, " "), new RegExp(`综合税率 个税合计（含股票个税）加五险一金个人部分.* ${rate}$`));
  assert.equal(await p.locator("#tTaxRate").count(), 0);
  assert.ok((await p.locator("#yearsTable tr.current").innerText()).includes(rate));
  assert.match(await p.locator("#yearsTable tr.total").innerText(), /\d+\.\d%/);
  const row = await p.locator("#yearsTable tr.current").innerText();
  for (const v of [r.cash, r.pkg, r.after, r.hf]) assert.ok(row.includes(f(v)), `${f(v)} 不在 ${row}`);
  // 计算明细的要点：税前总包、税后总包怎么来的，公积金另算
  assert.match(all, new RegExp(`公积金账户 [\\d.]+ 万（个人加公司缴的）另算，不进总包`));
  assert.match(await p.locator('#modeSeg [data-mode="all"]').getAttribute("title"), /^税前总包：月薪 \+ 奖金（第 13 薪、年终奖）\+ 股票归属，摊到每个月；公积金另算/);
  // 「总包」口径每个月的数 = 税前总包 ÷ 在职月数
  assert.ok(await p.evaluate(() => { const x = LaiCai.model.yearRes(2026).r; return Math.abs(LaiCai.snapshot().monthAmount("all") - x.package / x.n) < 0.01; }), "总包口径的每月 ≠ 税前总包 ÷ 在职月数");
  await p.locator("#monthlyCard").scrollIntoViewIfNeeded();
  await p.hover('#monthlyChart .hit[data-m="5"]');
  assert.match(await p.locator("#tooltip").innerText(), /月薪到手[\s\S]*当月到手现金/);
  noErrors(p); await close(p);
});

test("到手核对：在逐月到手图下面的「实到」一行填，填过的数和差额一直显示；明细逐项对、原因和备注也一直显示；以后的月份不能填；新加坡按新元", async () => {
  let p = await open({ now: "2026-12-10T15:00:00" });
  assert.match(await text(p, "actNotes"), /点「实到」的格子/);
  const cells = () => p.$$eval("#actStrip .act-cell", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim()));
  assert.deepEqual(await cells(), ["+", "+", "+", "+", "+", "+", "+", "+", "+", "+", "+", "+"]);
  const fillMonth = async (m, fields) => {
    await p.click(`#actStrip .act-cell[data-m="${m}"]`);
    assert.equal(await p.locator("#actPop").isVisible(), true);
    for (const [k, v] of Object.entries(fields)) await p.fill(`#actPop [data-k="${k}"]`, String(v));
  };
  await fillMonth(1, { net: 24157.5 });
  assert.equal(await p.locator('#actPop .act-f.main .diff').innerText(), "✓ 一致", "边填边显示差额");
  await p.click('#actPop [data-act="save"]');
  await fillMonth(2, { net: 23000 });
  await p.press('#actPop [data-k="net"]', "Enter");
  assert.equal(await p.locator("#actPop").isVisible(), false);
  const c = await cells();
  assert.equal(c[0], "24,158 ✓"); assert.equal(c[1], "23,000 −¥913"); assert.equal(c[2], "+");
  assert.equal(await text(p, "actNotes"), "已核对 2 个月：实际到账 ¥47,158，算的是 ¥48,070，少 ¥913（1.9%）。差得最多的是 2 月（−¥912.50），点那一格可以按工资条逐项对。");
  assert.equal(await p.locator("#monthlyChart .act").count(), 2, "柱子上没标实际到账");
  // 明细：应发对得上、社保不一样 → 图下面写出 2 月社保差多少、原因和备注
  await fillMonth(2, { gross: 30000, si: 2850, note: "社保基数按最低交" });
  await p.click('#actPop [data-act="save"]');
  const notes = await text(p, "actNotes");
  assert.match(notes, /2 月：社保 −¥300 · 社保基数按最低交/);
  assert.match(notes, /社保不一样：/); assert.doesNotMatch(notes, /应发不一样/);
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal((await cells())[1], "23,000 −¥913");
  await p.click('#actStrip .act-cell[data-m="2"]');
  assert.equal(await p.inputValue('#actPop [data-k="si"]'), "2850", "再打开小窗，填过的明细还在");
  await p.click("#monthlyTitle");
  assert.equal(await p.locator("#actPop").isVisible(), false, "点外面关掉小窗");
  // 清除一个月
  await p.click('#actStrip .act-cell[data-m="1"]');
  await p.click('#actPop [data-act="clear"]');
  assert.equal((await cells())[0], "+");
  noErrors(p); await close(p);

  p = await open({ now: "2026-06-15T15:00:00" });
  assert.equal(await p.locator("#actStrip button.act-cell").count(), 12, "画的是最近 12 个月，都能填");
  assert.deepEqual(await p.$eval("#actStrip button.act-cell", (b) => [b.dataset.y, b.dataset.m]), ["2025", "7"], "从去年 7 月开始");
  await close(p);

  p = await open({ now: "2027-03-20T14:00:00", profiles: [{ id: "a", name: "实习", region: "sg", sg_gross: 3000, entry: "2027-01", end: "2027-06" }] });
  await p.waitForFunction(() => LaiCai.model.sg.rate === 5.5);
  await p.click('#actStrip .act-cell[data-m="1"]');
  assert.match(await p.locator("#actPop").innerText(), /算的 S\$3,000\.00/);
  assert.equal(await p.locator("#actPop .act-grid").count(), 0, "新加坡没有逐项明细");
  await p.fill('#actPop [data-k="net"]', "3000"); await p.click('#actPop [data-act="save"]');
  assert.match(await text(p, "actStrip"), /3,000 ✓/);
  noErrors(p); await close(p);

  // 收入构成（「钱去哪了」默认不显示，这里打开）：新加坡没有占比那一列，数字靠到最右边，不留一块空
  p = await open({ now: "2027-03-20T14:00:00", prefs: { modules: { flow: true } }, profiles: [{ id: "a", name: "实习", region: "sg", sg_gross: 3000, entry: "2027-01", end: "2027-06" }] });
  const gaps = await p.$$eval("#flowList li", (lis) => lis.map((li) => { const a = li.getBoundingClientRect(), b = li.querySelector(".v").getBoundingClientRect(); return a.width > 0 ? Math.round(a.right - b.right) : null; }));
  assert.ok(gaps.length >= 4 && gaps.every((g) => g !== null && g <= 1), `收入构成的数字没靠右：${gaps}`);
  noErrors(p); await close(p);

  p = await open({ now: "2026-12-10T15:00:00", vp: { width: 390, height: 844 } });
  await p.click('#actStrip .act-cell[data-m="3"]');
  await p.fill('#actPop [data-k="net"]', "22775"); await p.click('#actPop [data-act="save"]');
  assert.match(await text(p, "actStrip"), /^实际到账 · 点一格填/);
  assert.equal((await p.$$eval("#actStrip .act-cell", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim())))[2], "3 月 22,775 ✓");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
  noErrors(p); await close(p);
});

test("存款：人民币和新元账户混着记，合计折成主货币；每个账户单独补记、更新；每月存下多少、目标；换主货币；不再有利率", async () => {
  const p = await open({ now: "2026-12-10T15:00:00" });        // 汇率接口的假数据：1 新元 = 5.5 元
  assert.equal(await p.locator("#savPage").isVisible(), false, "存款是单独的入口，不在收入页里");
  await p.click(".tabs-top [data-view=savings]");
  assert.equal(await p.locator("#page").isVisible(), false);
  assert.equal(await p.locator("#modeSeg").isVisible(), false, "存款页不显示收入的口径切换");
  assert.equal(await p.locator("#privacyBtn").isVisible(), true, "隐私模式在存款页也要能用");
  assert.equal(await p.locator("#savEmpty").isVisible(), true);
  await p.click("#savStart");
  await p.fill('.sav-row[data-i="0"] [data-f=amount]', "50000");
  assert.equal(await p.locator("#savEditForm [data-f=rate]").count(), 0, "新账户不填利率");
  await p.click("#savAddAcc");
  await p.fill('.sav-row[data-i="1"] [data-f=name]', "DBS");
  await p.selectOption('.sav-row[data-i="1"] [data-f=cur]', "SGD");
  assert.equal(await p.locator('.sav-row[data-i="1"] .sav-in span').first().innerText(), "S$", "换成新元后金额前面应该是 S$");
  await p.fill('.sav-row[data-i="1"] [data-f=amount]', "10000");
  await p.fill("#savGoalAmt", "200000");
  await p.click("#savSave");
  assert.equal(await text(p, "savTotal"), "¥105,000");
  assert.equal(await text(p, "savSub"), "约 S$19,091");
  assert.match(await text(p, "savWhen"), /存款合计\s*12 月 10 日更新/);
  let lines = await text(p, "savLines");
  assert.match(await text(p, "savChange"), /下个月再更新一次余额/);
  assert.doesNotMatch(await text(p, "savPage"), /利息|利率/, "页面上不再有利率、利息");
  assert.match(await text(p, "savFx"), /1 新元 = ¥5\.5000/);
  // 资产组成：按货币分，图右边写人民币、新元各多少、占几成
  await p.click("#savDim [data-dim=cur]");
  assert.equal(await flowLabels(p), "新元 52% ¥55,000 人民币 48% ¥50,000");   // 大的在前
  // 鼠标停上去：浮框写完整内容（原币、折合、占比、有哪些账户）
  await p.hover('#savFlow .sf-hit[data-ni="0"]');
  assert.match((await p.locator("#tooltip").innerText()).replace(/\s+/g, " "), /^新元 原币 S\$10,000 折合 ¥55,000 占总资产 52% 账户 1 个 DBS S\$10,000（≈ ¥55,000）$/);
  await p.mouse.move(5, 5);
  assert.equal(await p.locator("#tooltip").isVisible(), false);
  await p.click("#savDim [data-dim=group]");
  const rows = async () => (await p.locator("#savAccounts .sav-acc-row").allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
  assert.deepEqual(await rows(), ["DBS S$10,000 ≈ ¥55,000", "银行卡 ¥50,000"]);
  // 在展开的账户里直接记：选日期（默认今天），补以前的就选那天 → 看出 12 月存了多少、按这个速度哪个月到目标
  const record = async (name, day, v) => {
    const acc = p.locator(".sav-acc", { hasText: name });
    if (!(await acc.locator(".sav-detail").count())) await acc.locator(".sav-acc-row").click();
    if (day) await acc.locator("[data-acc-date]").fill(day);
    await acc.locator("[data-acc-amt]").fill(String(v));
    await acc.locator("[data-acc-rec]").click();
  };
  await record("银行卡", "2026-11-20", 45000);
  await record("DBS", "2026-11-05", 9000);
  assert.equal(await text(p, "savChgTitle"), "12 月比 11 月");
  assert.match(await text(p, "savChange"), /存下 \+¥10,500 占本月到手现金 \d+%/);
  assert.match(await text(p, "savChange"), /合计 ¥105,000/);
  assert.doesNotMatch(await text(p, "savChange"), /总资产|变得最多/, "每月变化只写存下多少和合计");
  const goal = await text(p, "savGoal");
  assert.match(goal, /目标 ¥200,000 52% 还差 ¥95,000/);
  assert.match(goal, /最近平均每月存 ¥10,500 约 2027 年 10 月达到/);
  assert.equal(await p.locator("#savChart svg .sav-dots circle").count(), 2);
  // 记录按天列出；不用再去「更新余额」窗口；日期默认今天
  const dbs = p.locator(".sav-acc", { hasText: "DBS" });
  assert.match(await dbs.locator(".sav-detail").innerText(), /12 月 10 日\s+S\$10,000\s+\+S\$1,000[\s\S]*11 月 5 日\s+S\$9,000/);
  assert.equal(await dbs.locator(".sav-detail [data-acc-update]").count(), 0);
  assert.equal(await dbs.locator("[data-acc-date]").inputValue(), "2026-12-10", "默认今天");
  // 几个账户一起改还是用上面的「更新余额」：边填边算合计、改过的那行标出来，记在今天
  await p.click("#savEditBtn");
  await p.locator(".sav-row", { hasText: "DBS" }).locator("[data-f=amount]").fill("11000");
  assert.match(await text(p, "savEdTotal"), /¥110,500/, "边填边算合计");
  assert.match(await text(p, "savEdDiff"), /比现在 \+¥5,500/);
  assert.ok(await p.locator(".sav-row", { hasText: "DBS" }).evaluate((r) => r.classList.contains("changed")), "改过的那行标出来");
  await p.click("#savSave");
  assert.equal(await text(p, "savTotal"), "¥110,500");
  assert.match(await text(p, "savChange"), /存下 \+¥16,000/);
  // 同一个月再记一笔（12 月 3 日）：按月算还是用月底以前最后一次（10 日的）；账户走势上每次一个点，按日期放
  await record("DBS", "2026-12-03", 10500);
  assert.equal(await text(p, "savTotal"), "¥110,500");
  const dbs2 = p.locator(".sav-acc", { hasText: "DBS" });
  assert.equal(await dbs2.locator(".sav-spark .dot").count(), 3, "走势上每次记录一个点");
  const xs = await dbs2.locator(".sav-spark .dot").evaluateAll((ds) => ds.map((d) => Number(d.getAttribute("d").match(/^M([\d.]+)/)[1])));
  assert.ok(xs[2] - xs[1] < (xs[1] - xs[0]) / 3, `点没按日期放：${xs}`);   // 11 月 5 日、12 月 3 日、12 月 10 日
  assert.equal((await dbs2.locator(".sav-spark-ax").innerText()).trim(), "12 月", "跨月时横轴下面写月份");
  assert.match((await dbs2.locator(".sav-acc-row").innerText()).replace(/\s+/g, " "), /S\$11,000 ≈ ¥60,500 \+S\$500/);
  assert.equal(await dbs2.locator(".sav-chg").getAttribute("title"), "较上次 +S$500", "同一个月记了两次：悬停写「较上次」");
  await p.click("#savMv [data-mv=list]");                // 每月合计在「每月变化」卡里切到列表看
  assert.match(await text(p, "savHistory"), /12 月 ¥110,500 \+¥16,000 11 月 ¥94,500/);
  // 换成新元做主货币：目标按汇率换过去
  await p.click("#savEditBtn");
  await p.selectOption("#savBase", "SGD");
  assert.equal(await p.inputValue("#savGoalAmt"), "36364");
  await p.click("#savSave");
  assert.equal(await text(p, "savTotal"), "S$20,091");
  assert.match(await text(p, "savSub"), /约 ¥110,500/);
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await p.locator("#savPage").isVisible(), true, "刷新后还在存款页");
  assert.equal(await text(p, "savTotal"), "S$20,091");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
  noErrors(p); await close(p);
});

test("存款：旧版只记合计的数据自动迁移，以前的合计留着；手机上没有横向溢出", async () => {
  const p = await open({ now: "2026-12-10T15:00:00", vp: { width: 390, height: 844 },
    savings: { accounts: [{ id: "x", name: "招行", kind: "current", amount: 100000, rate: 0.05 }], history: { "2026-10": 90000, "2026-11": 95000, "2026-12": 100000 } } });
  assert.equal(await p.locator(".tabs-bottom").isVisible(), true);
  await p.click(".tabs-bottom [data-view=savings]");
  assert.equal(await text(p, "savTotal"), "¥100,000");
  assert.match(await text(p, "savChange"), /存下 \+¥5,000[\s\S]*合计 ¥100,000/);
  await p.click("#savMv [data-mv=list]");
  assert.match(await text(p, "savHistory"), /12 月 ¥100,000 \+¥5,000 11 月 以前记的合计 ¥95,000 \+¥5,000 删除 10 月 以前记的合计 ¥90,000/);
  await p.click('#savHistory tr[data-k="2026-10"] th');   // 选中以前记的合计那个月，在右边删掉
  assert.equal(await text(p, "savChgTitle"), "10 月");
  await p.click('#savChange [data-legacy-del="2026-10"]');
  assert.doesNotMatch(await text(p, "savHistory"), /10 月/);
  await p.click(".sav-acc-row");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
  noErrors(p); await close(p);
});

test("存款：分类、负债和应收；每月变化只写存下多少；资产组成桑基图右边写每类金额；手机上「更新余额」和电脑一样在右上角", async () => {
  const savings = { base: "CNY", accounts: [
    { id: "a", name: "招行卡", kind: "current", cur: "CNY", history: { "2026-11": 48000, "2026-12": 55000 } },
    { id: "b", name: "定期", kind: "fixed", cur: "CNY", history: { "2026-11": 150000, "2026-12": 150000 } },
    { id: "c", name: "DBS", kind: "current", cur: "SGD", history: { "2026-11": 7600, "2026-12": 8100 } },
    { id: "d", name: "指数基金", kind: "fund", cur: "CNY", history: { "2026-11": 64000, "2026-12": 60500 } },
    { id: "e", name: "借给小王", kind: "lent", cur: "CNY", history: { "2026-12": 10000 } },
    { id: "f", name: "信用卡", kind: "debt", cur: "CNY", history: { "2026-11": 4200, "2026-12": 6300 } },   // 填正数也算欠款
  ] };
  let p = await open({ now: "2026-12-10T15:00:00", vp: { width: 390, height: 844 }, savings, hash: "#savings" });
  assert.equal(await text(p, "savTotal"), "¥313,750");                // 5.5 万 + 15 万 + S$8,100 × 5.5 + 6.05 万 + 1 万 − 6,300
  assert.equal(await text(p, "savSub"), "总资产 ¥320,050 负债 ¥6,300 负债率 2.0% 约 S$57,045 其中待收回 ¥10,000");   // 借给小王是待还款
  // 变化：只算两次都有记录的账户；借给小王是新记的，不算存进来
  const chg = await text(p, "savChange");
  assert.match(chg, /存下 \+¥4,150[\s\S]*合计 ¥313,750/);
  assert.match(chg, /开始记：借给小王，不算存进来的钱/);
  // 资产组成：净资产、负债 → 总资产 → 4 类；每类多少、占几成写在图右边，不再另起一排小卡片
  assert.equal(await p.locator("#savCats").count(), 0);
  assert.equal(await p.locator("#savFlow rect:not(.sf-hit)").count(), 2 + 1 + 4);
  assert.equal(await flowLabels(p), "定期 47% ¥150,000 活钱 31% ¥99,550 基金 19% ¥60,500 应收 3.1% ¥10,000");
  // 平时只有「分类」「货币」；每个账户在「展开看每个账户」的大图里：总资产 → 4 类 → 5 个账户
  assert.equal(await p.locator("#savDim [data-dim=acc]").count(), 0, "平时只有分类和货币");
  await p.click("#savBigBtn");
  assert.equal(await p.locator("#savBig").evaluate((d) => d.open), true);
  assert.equal(await p.locator("#savFlowBig rect:not(.sf-hit)").count(), 2 + 1 + 4 + 5, "大图：总资产 → 4 类 → 5 个账户");
  assert.equal(await p.locator("#savFlowBig [data-g]").count(), 0, "大图里点一类不跳");
  assert.equal(await p.locator("#savFlowBig .sf-v").count(), 5);
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#savBig").evaluate((d) => d.open), false, "Esc 关掉大图");
  await p.click('#savFlow .sf-hit[data-g="recv"]');      // 点图右边的一类：跳到账户列表里这一组
  assert.ok(await p.evaluate(() => document.getElementById("savg-recv").classList.contains("flash")));
  assert.match(await text(p, "savAccounts"), /负债 1 个账户 −¥6,300 信用卡 −¥6,300 多欠 ¥2,100/);
  // 账户一类一块：块头写几个账户、合计、占比；手机上一列，按合计从大到小，负债在最后
  const blocks = () => p.evaluate(() => [...document.querySelectorAll("#savAccounts .sav-grp")]
    .map((b) => ({ id: b.id, top: Math.round(b.getBoundingClientRect().top), left: Math.round(b.getBoundingClientRect().left) }))
    .sort((a, b) => a.top - b.top || a.left - b.left));
  assert.deepEqual((await blocks()).map((b) => b.id), ["savg-fixed", "savg-current", "savg-fund", "savg-recv", "savg-debt"]);
  assert.match(await p.locator("#savg-current .sav-grp-head").innerText(), /活钱\s*2 个账户\s*¥99,550/);
  assert.equal(await p.locator(".sav-grp-bar").count(), 0, "分类模块头上不要占比细条");
  assert.match(await text(p, "savAccounts"), /招行卡 ¥55,000 \+¥7,000 DBS S\$8,100 ≈ ¥44,550 \+S\$500/);
  // 新元账户：变化和人民币账户一样在右边金额下面（不写「较上月」，悬停才有），折合人民币写在左边名字下面
  assert.equal((await p.locator(".sav-acc", { hasText: "DBS" }).locator(".sav-side").innerText()).replace(/\s+/g, " "), "+S$500");
  assert.equal(await p.locator(".sav-acc", { hasText: "DBS" }).locator(".sav-chg").getAttribute("title"), "较上月 +S$500");
  assert.match(await p.locator(".sav-acc", { hasText: "DBS" }).locator(".sav-meta").innerText(), /≈ ¥44,550/);
  // 变化靠右，和金额右边对齐
  const ck = await p.evaluate(() => [...document.querySelectorAll("#savg-current .sav-acc")].map((a) => [a.querySelector(".sav-chg").getBoundingClientRect().right, a.querySelector(".sav-amt").getBoundingClientRect().right].map(Math.round)));
  assert.ok(ck.every((x) => Math.abs(x[0] - x[1]) <= 1), JSON.stringify(ck));
  // 账户前面的小圆标：认得出的银行、证券用标志，认不出的用首字
  assert.equal(await p.locator("#savg-current .sav-av").first().getAttribute("data-icon"), "cmb", "招行卡认出是招商银行");
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector("#savg-fixed .sav-av"), "::before").content), '"定"', "认不出的用首字");
  const rowH = await p.evaluate(() => [...document.querySelectorAll(".sav-acc-row")].map((r) => Math.round(r.getBoundingClientRect().height)));
  assert.equal(new Set(rowH).size, 1, `账户每一行一样高：${rowH}`);
  // 手机上「更新余额」和电脑一样在存款合计卡片右上角，没有底部大按钮。信用卡的欠款显示成正数
  assert.equal(await p.locator("#savCta").count(), 0);
  assert.equal(await p.locator("#savEditBtn").isVisible(), true);
  await p.click("#savEditBtn");
  assert.equal(await p.locator("#savEditCard").isVisible(), true);
  const card = p.locator(".sav-row", { hasText: "信用卡" });
  assert.equal(await card.locator("[data-f=amount]").inputValue(), "6300");
  await card.locator("[data-f=amount]").fill("5000");
  await p.click("#savSave");
  assert.equal(await p.locator("#savEditCard").isVisible(), false);
  assert.equal(await text(p, "savTotal"), "¥315,050");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
  noErrors(p); await close(p);

  p = await open({ now: "2026-12-10T15:00:00", savings, hash: "#savings" });
  const desk = await p.evaluate(() => [...document.querySelectorAll("#savAccounts .sav-grp")].map((b) => Math.round(b.getBoundingClientRect().left)));
  assert.equal(new Set(desk).size, 2, "桌面上账户分左右两列");
  assert.equal(await p.locator("#savEditBtn").isVisible(), true);
  noErrors(p); await close(p);
});

test("存款：账户一行有近几个月的小走势；展开后在「账户设置」里改名字、货币和删除；编辑页里只记余额；以前填的利率不显示", async () => {
  const savings = { base: "CNY", accounts: [
    { id: "a", name: "招行卡", kind: "current", cur: "CNY", rate: 0.2, history: { "2026-10": 40000, "2026-11": 48000, "2026-12": 55000 } },
    { id: "f", name: "信用卡", kind: "debt", cur: "CNY", history: { "2026-11": 4200, "2026-12": 6300 } },
  ] };
  const p = await open({ now: "2026-12-10T15:00:00", savings, hash: "#savings" });
  assert.equal(await p.locator("#savAccounts .sav-acc-row svg.sav-trend").count(), 2, "每个账户一条小走势");
  // 欠款多了是往坏的方向
  assert.equal(await p.locator(".sav-acc", { hasText: "信用卡" }).locator(".sav-chg").getAttribute("data-dir"), "down");
  assert.equal(await p.locator(".sav-acc", { hasText: "招行卡" }).locator(".sav-chg").getAttribute("data-dir"), "up");
  // 编辑页：已有的账户只有余额框，没有改名字、删除；新加的账户才填名字、类型、货币
  await p.click("#savEditBtn");
  const old = p.locator(".sav-row", { hasText: "招行卡" });
  assert.equal(await old.locator("[data-f=name], [data-f=kind], [data-f=cur], .sav-del").count(), 0);
  assert.match(await old.innerText(), /本月已记 ¥55,000/);
  await p.click("#savAddAcc");
  assert.equal(await p.locator(".sav-row.new [data-f=name]").count(), 1);
  await p.click("#savCancel");
  // 账户设置：改名字和利率；换成新元，以前每个月的数按今天的汇率（1 新元 = 5.5 元）换过去
  const acc = p.locator(".sav-acc", { hasText: "招行卡" });
  await acc.locator(".sav-acc-row").click();
  await acc.locator(".sav-set > summary").click();
  await acc.locator("[data-set=name]").fill("招行储蓄卡");
  assert.equal(await acc.locator("[data-set=rate]").count(), 0, "账户设置里没有利率");
  await acc.locator("[data-acc-setsave]").click();
  const acc2 = p.locator(".sav-acc", { hasText: "招行储蓄卡" });
  assert.equal((await acc2.locator(".sav-acc-row").innerText()).replace(/\s+/g, " ").trim(), "招行储蓄卡 ¥55,000 +¥7,000", "以前填的利率 0.2% 不显示");
  await acc2.locator(".sav-set > summary").click();
  await acc2.locator("[data-set=cur]").selectOption("SGD");
  await acc2.locator("[data-acc-setsave]").click();
  assert.match(await p.locator(".sav-acc", { hasText: "招行储蓄卡" }).locator(".sav-acc-row").innerText(), /S\$10,000/);
  assert.equal(await text(p, "savTotal"), "¥48,700");   // 55,000 − 6,300，换货币不改变合计
  // 删除账户也在账户设置里
  const card = p.locator(".sav-acc", { hasText: "信用卡" });
  await card.locator(".sav-acc-row").click();
  await card.locator(".sav-set > summary").click();
  await card.locator("[data-acc-del]").click();
  assert.equal(await p.locator(".sav-acc", { hasText: "信用卡" }).count(), 0);
  noErrors(p); await close(p);
});

test("存款：账户图标——按名字认出银行、支付、证券、现金；「账户设置」里换图标，选了就生效、刷新后还在，没保存的名字不丢；新账户边打名字边换", async () => {
  const savings = { base: "CNY", accounts: [
    { id: "a", name: "招商银行 活期", kind: "current", cur: "CNY", history: { "2026-12": 50000 } },
    { id: "b", name: "余额宝", kind: "current", cur: "CNY", history: { "2026-12": 20000 } },
    { id: "c", name: "富途证券", kind: "stock", cur: "CNY", history: { "2026-12": 10000 } },
    { id: "d", name: "沪深300 ETF", kind: "fund", cur: "CNY", history: { "2026-12": 8000 } },
    { id: "e", name: "现金", kind: "current", cur: "CNY", history: { "2026-12": 1000 } },
    { id: "f", name: "我的卡", kind: "current", cur: "CNY", history: { "2026-12": 3000 } },
    { id: "g", name: "DBS", kind: "current", cur: "SGD", icon: "ocbc", history: { "2026-12": 3000 } },   // 选过的就用选的
    { id: "h", name: "Trust Bank", kind: "current", cur: "SGD", history: { "2026-12": 2000 } },
    { id: "i", name: "工行积存金", kind: "fund", cur: "CNY", history: { "2026-12": 6000 } },
  ] };
  const p = await open({ now: "2026-12-10T15:00:00", savings, hash: "#savings" });
  const icon = (name) => p.locator(".sav-acc", { hasText: name }).locator(".sav-acc-row .sav-av").getAttribute("data-icon");
  for (const [n, k] of [["招商银行", "cmb"], ["余额宝", "alipay"], ["富途证券", "sec-intl"], ["沪深300", "sec-cn"], ["现金", "cash"], ["我的卡", "letter"], ["DBS", "ocbc"], ["Trust Bank", "trust"], ["工行积存金", "gold"]]) assert.equal(await icon(n), k, n);
  assert.equal(await p.locator(".sav-acc", { hasText: "余额宝" }).locator(".sav-av svg").count(), 1, "标志是图，不算进文字");
  // 一类一个模块
  assert.equal(await p.locator("#savAccounts .sav-grp").count(), 3);
  // 每一块带一点自己这一类颜色的渐变，各类不一样
  const grads = await p.locator("#savAccounts .sav-grp").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundImage));
  assert.ok(grads.every((g) => /^linear-gradient/.test(g)), grads.join(" | "));
  assert.equal(new Set(grads).size, grads.length, "各类的渐变颜色不同");
  // 换图标：改了名字还没保存时选图标，名字不丢
  const acc = p.locator(".sav-acc", { hasText: "我的卡" });
  await acc.locator(".sav-acc-row").click();
  await acc.locator(".sav-set > summary").click();
  await acc.locator("[data-set=name]").fill("我的储蓄卡");
  await acc.locator("[data-ico-toggle]").click();
  const open_ = p.locator(".sav-acc.open");
  assert.deepEqual(await open_.locator(".sav-ico-sec h4").allInnerTexts(), ["中国的银行", "新加坡", "美国", "支付", "证券、黄金和现金", "其他"]);
  assert.equal(await open_.locator('.sav-ico-opt[aria-pressed="true"]').getAttribute("data-pick"), "letter");
  for (const k of ["icbc", "ccb", "abc", "boc", "cmb", "bocom", "psbc", "citic", "spdb", "cib", "cmbc", "cgb", "dbs", "ocbc", "uob", "trust", "sc", "hsbc", "chase", "bofa", "wells", "citi", "amex", "wechat", "alipay", "sec-cn", "sec-intl", "gold", "cash"])
    assert.equal(await open_.locator(`[data-pick="${k}"]`).count(), 1, k);
  assert.ok(await open_.locator(".sav-ico-opt svg").evaluateAll((xs) => xs.length > 30 && xs.every((s) => getComputedStyle(s).fill !== "none" && getComputedStyle(s).stroke === "none")), "全部是实心图标，没有线稿");
  await open_.locator('[data-pick="icbc"]').click();
  assert.equal(await icon("我的卡"), "icbc", "选了就生效");
  assert.equal(await p.locator(".sav-acc.open [data-set=name]").inputValue(), "我的储蓄卡", "没保存的名字还在");
  assert.equal(await p.locator(".sav-acc.open .sav-ico-pick").count(), 0, "选完收起");
  await p.locator(".sav-acc.open [data-acc-setsave]").click();
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await icon("我的储蓄卡"), "icbc", "刷新后还在");
  // 更新余额：同样的图标；保存余额不丢选过的图标；新账户边打名字边换
  await p.click("#savEditBtn");
  assert.equal(await p.locator(".sav-row", { hasText: "我的储蓄卡" }).locator(".sav-av").getAttribute("data-icon"), "icbc");
  await p.click("#savAddAcc");
  const nw = p.locator(".sav-row.new").last();
  await nw.locator("[data-f=name]").fill("微信零钱通");
  assert.equal(await nw.locator(".sav-av").getAttribute("data-icon"), "wechat");
  await nw.locator("[data-f=amount]").fill("500");
  await p.click("#savSave");
  assert.equal(await icon("我的储蓄卡"), "icbc");
  assert.equal(await icon("微信零钱通"), "wechat");
  noErrors(p); await close(p);
});

test("存款：账户卡片上直接「添加账户」，不用进更新余额；名字和余额要填；边打名字边换图标；新账户不算存进来的钱", async () => {
  const savings = { base: "CNY", accounts: [{ id: "a", name: "招行卡", kind: "current", cur: "CNY", history: { "2026-11": 48000, "2026-12": 55000 } }] };
  const p = await open({ now: "2026-12-10T15:00:00", savings, hash: "#savings" });
  await p.click("#savAddBtn");
  assert.equal(await p.locator("#savNewForm").isVisible(), true);
  assert.equal(await p.locator("#savEditCard").isVisible(), false, "不打开更新余额");
  assert.equal(await p.evaluate(() => document.activeElement.dataset.n), "name", "直接从名字开始填");
  // 「取消」挨着「添加」放在右边（和「更新余额」的取消、保存一样），不是一个在最左一个在最右
  const btns = await p.evaluate(() => { const f = document.getElementById("savNewForm").getBoundingClientRect(), c = document.querySelector("#savNewForm [data-n=cancel]").getBoundingClientRect(), a = document.querySelector("#savNewForm [type=submit]").getBoundingClientRect(); return { gap: Math.round(a.left - c.right), right: Math.round(f.right - a.right), cy: Math.round(c.top + c.height / 2 - a.top - a.height / 2) }; });
  assert.ok(btns.gap > 0 && btns.gap <= 24 && btns.right <= 24 && Math.abs(btns.cy) <= 1, `取消和添加挨着、靠右：${JSON.stringify(btns)}`);
  await p.click("#savNewForm button[type=submit]");
  assert.match(await p.locator("#savNewForm [data-n=err]").innerText(), /名字/);
  await p.fill("#savNewForm [data-n=name]", "Trust Bank");
  assert.equal(await p.locator("#savNewForm .sav-av").getAttribute("data-icon"), "trust");
  // 也可以自己选图标：点图标展开格子（和账户设置里一样），选了就收起；之后改名字不会被按名字猜的盖掉
  assert.equal(await p.locator("#savNewForm .sav-new-head .link-btn").count(), 0, "没有单独的「换图标」文字，点图标换");
  await p.locator("#savNewForm .sav-new-ico").click();
  assert.equal(await p.locator('#savNewForm .sav-ico-opt[aria-pressed="true"]').getAttribute("data-pick"), "trust");
  assert.equal(await p.locator("#savNewForm .sav-ico-sec").count(), 6);
  await p.locator('#savNewForm [data-pick="sc"]').click();
  assert.equal(await p.locator("#savNewForm .sav-ico-pick").count(), 0, "选完收起");
  assert.equal(await p.locator("#savNewForm .sav-new-ico .sav-av").getAttribute("data-icon"), "sc");
  await p.fill("#savNewForm [data-n=name]", "Trust Bank 储蓄");
  assert.equal(await p.locator("#savNewForm .sav-new-ico .sav-av").getAttribute("data-icon"), "sc", "改名字不盖掉自己选的");
  await p.selectOption("#savNewForm [data-n=cur]", "SGD");
  assert.equal(await p.locator("#savNewForm [data-n=sign]").innerText(), "S$");
  await p.click("#savNewForm button[type=submit]");
  assert.match(await p.locator("#savNewForm [data-n=err]").innerText(), /余额/);
  // 和其他输入框一样高
  assert.deepEqual([...new Set(await p.locator("#savNewForm :is(input[type=text], select, .sav-in)").evaluateAll((xs) => xs.map((x) => Math.round(x.getBoundingClientRect().height))))], [42]);
  await p.fill("#savNewForm [data-n=amount]", "2000");
  await p.keyboard.press("Enter");
  assert.equal(await p.locator("#savNewForm").isVisible(), false);
  assert.equal(await text(p, "savTotal"), "¥66,000");   // 55,000 + 2,000 × 5.5
  assert.equal(await p.locator(".sav-acc", { hasText: "Trust Bank" }).locator(".sav-acc-row .sav-av").getAttribute("data-icon"), "sc", "存下自己选的图标");
  assert.match(await text(p, "savChange"), /开始记：Trust Bank 储蓄，不算存进来的钱/);
  // 欠款写「欠多少」；Esc 收起
  await p.click("#savAddBtn");
  await p.selectOption("#savNewForm [data-n=kind]", "debt");
  assert.equal(await p.locator("#savNewForm [data-n=amtk]").innerText(), "现在欠多少");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#savNewForm").isVisible(), false);
  noErrors(p); await close(p);
});

test("存款：待报销、待还款（别人欠你的钱）算资产，归「应收」一类；变化写多了 / 收回，不分好坏；图标按类型配", async () => {
  const savings = { base: "CNY", accounts: [
    { id: "a", name: "招行卡", kind: "current", cur: "CNY", history: { "2026-11": 48000, "2026-12": 50000 } },
    { id: "r", name: "差旅", kind: "reimb", cur: "CNY", history: { "2026-11": 3000, "2026-12": 1000 } },   // 报了 2,000，钱回到招行卡
  ] };
  const p = await open({ now: "2026-12-10T15:00:00", savings, hash: "#savings" });
  assert.equal(await text(p, "savTotal"), "¥51,000");
  assert.match(await text(p, "savSub"), /其中待收回 ¥1,000/);
  assert.match(await p.locator("#savg-recv .sav-grp-head").innerText(), /应收\s*1 个账户\s*¥1,000/);
  const r = p.locator(".sav-acc", { hasText: "差旅" });
  assert.equal(await r.locator(".sav-acc-row .sav-av").getAttribute("data-icon"), "reimb", "名字认不出时按类型配图标");
  assert.equal((await r.locator(".sav-chg").innerText()).replace(/\s+/g, " "), "收回 ¥2,000");
  assert.equal(await r.locator(".sav-chg").getAttribute("data-dir"), "flat", "收回只是挪到了活钱，不算亏");
  assert.match(await text(p, "savChange"), /存下\s*没有变化/, "报销回来的钱从应收挪到活钱，不算存下");
  // 添加账户里选待还款：说法和图标跟着换
  await p.click("#savAddBtn");
  await p.selectOption("#savNewForm [data-n=kind]", "lent");
  assert.equal(await p.locator("#savNewForm [data-n=amtk]").innerText(), "别人还欠你多少");
  assert.equal(await p.locator("#savNewForm .sav-av").getAttribute("data-icon"), "lend");
  await p.fill("#savNewForm [data-n=name]", "小王");
  await p.fill("#savNewForm [data-n=amount]", "5000");
  await p.keyboard.press("Enter");
  assert.match(await p.locator("#savg-recv .sav-grp-head").innerText(), /应收\s*2 个账户\s*¥6,000/);
  assert.match(await flowLabels(p), /应收 11% ¥6,000/);
  noErrors(p); await close(p);
});

test("存款：以前按月记的余额换成日期——上次更新那个月用那天，别的月份用同一个几号；按月算的数不变", async () => {
  const p = await open({ now: "2026-12-19T15:00:00", hash: "#savings", savings: { base: "CNY", updated: "2026-12-03", accounts: [
    { id: "a", name: "招行卡", kind: "current", cur: "CNY", history: { "2026-02": 30000, "2026-11": 48000, "2026-12": 50000 } },
  ] } });
  await p.locator(".sav-acc-row").click();
  const dates = await p.locator(".sav-detail .sav-hist tbody th").allInnerTexts();
  assert.deepEqual(dates, ["12 月 3 日", "11 月 3 日", "2 月 3 日"]);
  assert.match(await text(p, "savChange"), /存下 \+¥2,000/);
  // 今天再记一笔：成了最新的一条，按月也用它
  await p.fill("[data-acc-amt]", "52000");
  await p.click("[data-acc-rec]");
  assert.equal(await text(p, "savTotal"), "¥52,000");
  assert.deepEqual((await p.locator(".sav-detail .sav-hist tbody th").allInnerTexts()).slice(0, 2), ["12 月 19 日", "12 月 3 日"]);
  assert.match(await p.locator(".sav-rec-last").innerText(), /今天已记 · ¥52,000/);
  noErrors(p); await close(p);
});

test("存款：资产组成在「分类」「货币」之间来回切，卡片和图都不变高矮，总资产、净资产、负债的块一样粗（「展开看每个账户」只在分类下显示，位置一直留着）", async () => {
  const savings = { base: "CNY", kv: 3, updated: "2026-12-10T10:00:00", accounts: [
    { id: "a", name: "招商", kind: "current", cur: "CNY", amount: 5000, history: { "2026-12-10": 5000 } },
    { id: "b", name: "DBS", kind: "current", cur: "SGD", amount: 300, history: { "2026-12-10": 300 } },
    { id: "c", name: "基金", kind: "fund", cur: "CNY", amount: 200, history: { "2026-12-10": 200 } },
    { id: "d", name: "借给朋友", kind: "lent", cur: "CNY", amount: 80, history: { "2026-12-10": 80 } },
    { id: "e", name: "定期", kind: "fixed", cur: "CNY", amount: 60, history: { "2026-12-10": 60 } },
    { id: "f", name: "信用卡", kind: "debt", cur: "CNY", amount: 150, history: { "2026-12-10": 150 } },
  ] };
  for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const p = await open({ now: "2026-12-19T15:00:00", savings, hash: "#savings", vp });
    // 卡片、图、旁边「每月变化」的高度，和总资产、净资产、负债三块的粗细（总金额一样，两种分法一样粗）
    const size = () => p.evaluate(() => ["savMixCard", "savFlow", "savMonthCard"].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().height))
      .concat(["data-mi", 'data-li="0"', 'data-li="1"'].map((a) => { const r = document.querySelector(`#savFlow rect[${a}]`); return r ? Math.round(r.getBBox().height * 10) / 10 : null; })));
    const first = await size();
    assert.ok(first.slice(3).every((x) => x > 0), `${vp.width} 总资产、净资产、负债三块都在：${first}`);
    for (const d of ["cur", "group", "cur", "group"]) {
      await p.click(`#savDim [data-dim=${d}]`);
      assert.deepEqual(await size(), first, `${vp.width} 切到${d === "cur" ? "货币" : "分类"}后高矮或粗细变了`);
      assert.equal(await p.locator("#savBigBtn").isVisible(), d === "group", `${vp.width} 展开按钮只在分类下看得见`);
    }
    await close(p);
  }
});

test("存款：资产组成的大图事无巨细——在「分类」下点「展开」弹出，账户再多也每个一条、不合并；长名字写全；每个账户和名字对得上（细的拉引线）；悬停看完整内容；手机上自动横过来", async () => {
  const names = ["招商银行一卡通储蓄账户（工资卡）", "工商银行", "建设银行", "支付宝余额宝", "微信零钱", "DBS", "富途证券美股账户", "天天基金", "公积金以外的住房备用金", "零钱通", "积存金"];
  const amt = (i, name) => (name === "DBS" ? 2000 : i === 9 ? 120 : i === 10 ? 300 : 20000 - i * 1500);
  const savings = { base: "CNY", kv: 3, updated: "2026-12-10T10:00:00", accounts: names.map((name, i) => ({ id: `a${i}`, name, kind: i === 6 ? "stock" : i === 7 || i === 10 ? "fund" : "current", cur: name === "DBS" ? "SGD" : "CNY",
    amount: amt(i, name), history: { "2026-12-10": amt(i, name) } })) };
  for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const p = await open({ now: "2026-12-19T15:00:00", savings, hash: "#savings", vp, touch: vp.width < 500 });
    assert.equal(await p.locator("#savDim [data-dim=acc]").count(), 0);
    await p.click("#savBigBtn");
    const rot = await p.evaluate(() => [document.getElementById("savBig").classList.contains("rot"), getComputedStyle(document.getElementById("savBigInner")).transform]);
    if (vp.width < 500) assert.deepEqual([rot[0], rot[1].startsWith("matrix(0, 1, -1, 0")], [true, true], "手机竖着：大图转 90° 横过来");
    else assert.equal(rot[0], false);
    const got = await p.evaluate(() => [...document.querySelectorAll("#savFlowBig .sf-r")].map((t) => [...t.querySelectorAll("tspan:not(.sf-p)")].map((x) => x.textContent).join("")));
    assert.equal(got.length, 11, `${vp.width} 每个账户一条`);
    assert.doesNotMatch(await p.locator("#savFlowBig svg").textContent(), /其他 \d+ 个|…/, "不合并、不截断");
    assert.ok(got.includes("招商银行一卡通储蓄账户（工资卡）"), `${vp.width} 长名字写全：${got.join(" | ")}`);
    // 字都在图里、互不重叠（按图自己的坐标量，转没转都一样）
    const geo = await p.evaluate(() => {
      const svg = document.querySelector("#savFlowBig svg"), W = svg.viewBox.baseVal.width;
      const t = [...svg.querySelectorAll(".sf-r")].map((x, i) => { const a = x.getBBox(), b = svg.querySelectorAll(".sf-v")[i].getBBox(); return { y0: a.y, y1: b.y + b.height, x1: Math.max(a.x + a.width, b.x + b.width) }; });
      return { out: t.filter((x) => x.x1 > W - 1).length, overlap: t.filter((x, i) => i && x.y0 < t[i - 1].y1 - 0.5).length };
    });
    assert.deepEqual(geo, { out: 0, overlap: 0 }, `${vp.width} 字出界或重叠`);
    // 每个账户都对得上：名字第一行正对自己的色块（一个都不挪开）；色块特别细的有一条同色引线从色块拉到名字
    const align = await p.evaluate(() => [...document.querySelectorAll("#savFlowBig .sf-r")].map((t) => {
      const i = t.dataset.ni, r = [...document.querySelectorAll(`#savFlowBig rect[data-ni="${i}"]:not(.sf-hit)`)].map((x) => x.getBBox());
      const y0 = Math.min(...r.map((b) => b.y)), y1 = Math.max(...r.map((b) => b.y + b.height)), nodeC = (y0 + y1) / 2, labC = Number(t.getAttribute("y")) - 4;
      if (Math.abs(nodeC - labC) > 1.5) return `${t.textContent} 错位 ${Math.round(nodeC - labC)}px`;
      const lead = document.querySelector(`#savFlowBig .sf-lead[data-ni="${i}"]`);
      if (!lead) return y1 - y0 >= 6 ? "" : `${t.textContent} 特别细又没有引线`;
      const d = lead.getAttribute("d").match(/[\d.]+/g).map(Number);
      return Math.abs(d[1] - nodeC) <= 1.5 && Math.abs(d[d.length - 1] - labC) <= 1.5 ? "" : `${t.textContent} 的引线没连上：${d.join(",")} / ${nodeC} → ${labC}`;
    }).filter(Boolean));
    // 中间各类的字也正对自己的块
    const galign = await p.evaluate(() => [...document.querySelectorAll("#savFlowBig .sf-g:not(.sf-gv)")].map((t) => {
      const r = [...document.querySelectorAll(`#savFlowBig rect[data-gi="${t.dataset.gi}"]`)].map((x) => x.getBBox());
      const c = (Math.min(...r.map((b) => b.y)) + Math.max(...r.map((b) => b.y + b.height))) / 2;
      return Math.abs(c - (Number(t.getAttribute("y")) - 4)) > 1.5 ? t.textContent : "";
    }).filter(Boolean));
    assert.deepEqual(galign, [], `${vp.width} 各类的字和块对不上`);
    // 净资产、总资产的块是灰的（弹窗不在存款页里也要有这几个颜色），不是黑的
    assert.deepEqual(await p.evaluate(() => ["data-li", "data-mi"].map((a) => getComputedStyle(document.querySelector(`#savFlowBig rect[${a}]`)).fill === "rgb(0, 0, 0)")), [false, false], "大图里净资产、总资产不是黑的");
    assert.deepEqual(align, [], `${vp.width} 账户和名字对不上`);
    assert.ok(await p.locator('#savFlowBig .sf-lead[data-ni]').count() >= 2, "零钱通、积存金这种细的有引线");
    // DBS 那一条：浮框写全（手机上点一下，浮框跟着大图一起转）
    const i = await p.evaluate(() => [...document.querySelectorAll("#savFlowBig .sf-r")].findIndex((t) => t.textContent.startsWith("DBS")));
    const hit = p.locator(`#savFlowBig .sf-hit[data-ni="${i}"]`);
    if (vp.width < 500) await hit.tap(); else await hit.hover();
    assert.match((await p.locator("#tooltip").innerText()).replace(/\s+/g, " "), /^DBS 是谁的 我 类别 活钱 余额 S\$2,000 折合 ¥11,000 占总资产 [\d.]+% 上次记 12 月 10 日$/);
    assert.equal(await p.evaluate(() => document.getElementById("tooltip").parentElement.id), "savBigInner", "浮框在大图里");
    if (vp.width < 500) {
      assert.equal(await p.locator("#tooltip.pinned").count(), 1, "手机上点开的浮框固定住");
      await hit.tap();
      assert.equal(await p.locator("#tooltip").isVisible(), false, "再点同一条收起");
    }
    await p.click("#savBigClose");
    assert.equal(await p.locator("#savBig").evaluate((d) => d.open), false);
    assert.equal(await p.evaluate(() => document.getElementById("tooltip").parentElement === document.body), true, "关掉后浮框放回去");
    noErrors(p); await close(p);
  }
});

test("存款：账户走势的横轴——一个月以内按真实天数间隔，跨月每个月一样长（2 月不比 3 月窄）", async () => {
  const p = await open({ now: "2026-12-19T15:00:00", hash: "#savings", savings: { base: "CNY", accounts: [
    { id: "a", name: "招行卡", kind: "current", cur: "CNY", history: { "2026-02-01": 10000, "2026-03-01": 11000, "2026-04-01": 12000, "2026-04-08": 12500, "2026-04-16": 13000 } },
  ] } });
  await p.locator(".sav-acc-row").click();
  const xs = await p.locator(".sav-spark .dot").evaluateAll((ds) => ds.map((d) => Number(d.getAttribute("d").match(/^M([\d.]+)/)[1])));
  const month = xs[1] - xs[0];
  assert.ok(Math.abs(xs[2] - xs[1] - month) < 0.01, `2 月和 3 月一样长：${xs}`);
  assert.ok(Math.abs((xs[3] - xs[2]) / month - 7 / 30) < 0.01, `4 月里 1 日到 8 日是这个月的 7/30：${xs}`);
  assert.ok(Math.abs((xs[4] - xs[3]) / (xs[3] - xs[2]) - 8 / 7) < 0.01, `同一个月里按真实天数：${xs}`);
  assert.equal(await p.locator(".sav-spark .mg").count(), 2, "3 月、4 月开头各一条线");
  noErrors(p); await close(p);
});

test("存款：每月变化——点走势图上的月份、左右翻、切到列表点一行，上面跟着换成那个月比上一次", async () => {
  const p = await open({ now: "2026-12-10T15:00:00", hash: "#savings", savings: { base: "CNY", kv: 2, accounts: [
    { id: "a", name: "招行", kind: "current", cur: "CNY", history: { "2026-09": 1000, "2026-10": 3000, "2026-11": 4000, "2026-12": 4500 } },
  ] } });
  assert.equal(await p.locator("#savHistCard").count(), 0, "每月合计不再单独一张卡");
  assert.equal(await text(p, "savChgTitle"), "12 月比 11 月");
  assert.equal(await p.locator("#savNextM").isDisabled(), true);
  await p.click('#savChart [data-k="2026-10"]');
  assert.equal(await text(p, "savChgTitle"), "10 月比 9 月");
  assert.match(await text(p, "savChange"), /存下 \+¥2,000[\s\S]*合计 ¥3,000/);
  assert.equal(await p.locator("#savChart .sav-dots circle.sel").count(), 1);
  await p.click("#savPrevM");
  assert.equal(await text(p, "savChgTitle"), "9 月");
  assert.match(await text(p, "savChange"), /第一次记录[\s\S]*合计 ¥1,000/);
  assert.equal(await p.locator("#savPrevM").isDisabled(), true);
  await p.click("#savNextM");
  assert.equal(await text(p, "savChgTitle"), "10 月比 9 月");
  await p.click("#savMv [data-mv=list]");
  assert.equal(await p.locator("#savChart").isVisible(), false);
  assert.equal(await p.getAttribute("#savHistory tr.sel", "data-k"), "2026-10");
  await p.click('#savHistory tr[data-k="2026-12"] th');
  assert.equal(await text(p, "savChgTitle"), "12 月比 11 月");
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await p.locator("#savHistory").isVisible(), true, "刷新后还是列表");
  noErrors(p); await close(p);
});

test("存款：旧的分类读进来时挪一次（股票和基金、理财按名字分到股票或基金，货币基金算基金，其他按名字分到待还款、待报销或活钱）；之后选什么就是什么", async () => {
  const p = await open({ now: "2026-12-10T15:00:00", hash: "#savings", savings: { base: "CNY", kv: 2, accounts: [
    { id: "a", name: "余额宝", kind: "mmf", cur: "CNY", history: { "2026-12": 20000 } },
    { id: "b", name: "借给小王", kind: "lent", cur: "CNY", history: { "2026-12": 5000 } },
    { id: "c", name: "银行理财", kind: "wealth", cur: "CNY", history: { "2026-12": 30000 } },
    { id: "d", name: "富途证券", kind: "invest", cur: "CNY", history: { "2026-12": 40000 } },
    { id: "e", name: "沪深300 ETF", kind: "invest", cur: "CNY", history: { "2026-12": 10000 } },
    { id: "f", name: "现金", kind: "other", cur: "CNY", history: { "2026-12": 2000 } },
    { id: "g", name: "借给老李", kind: "other", cur: "CNY", history: { "2026-12": 3000 } },
    { id: "h", name: "差旅报销", kind: "other", cur: "CNY", history: { "2026-12": 1000 } },
  ] } });
  const kindOf = async (name) => {
    const acc = p.locator(".sav-acc", { hasText: name });
    await acc.locator(".sav-acc-row").click();
    await acc.locator(".sav-set > summary").click();
    const v = await acc.locator("[data-set=kind]").inputValue();
    await acc.locator(".sav-acc-row").click();
    return v;
  };
  for (const [n, k] of [["余额宝", "fund"], ["借给小王", "lent"], ["银行理财", "fund"], ["富途证券", "stock"], ["沪深300 ETF", "fund"], ["现金", "current"], ["借给老李", "lent"], ["差旅报销", "reimb"]])
    assert.equal(await kindOf(n), k, n);
  assert.equal(await flowLabels(p), "基金 54% ¥60,000 股票 36% ¥40,000 应收 8.1% ¥9,000 活钱 1.8% ¥2,000");
  const acc = p.locator(".sav-acc", { hasText: "银行理财" });
  await acc.locator(".sav-acc-row").click();
  await acc.locator(".sav-set > summary").click();
  assert.deepEqual(await acc.locator("[data-set=kind] option").allInnerTexts(), ["活钱", "定期", "股票", "基金", "待报销", "待还款", "欠款"]);
  await acc.locator("[data-set=kind]").selectOption("fixed");   // 之后选什么就是什么，刷新后不再挪
  await acc.locator("[data-acc-setsave]").click();
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await flowLabels(p), "股票 36% ¥40,000 定期 27% ¥30,000 基金 27% ¥30,000 应收 8.1% ¥9,000 活钱 1.8% ¥2,000");
  noErrors(p); await close(p);
});

// ─── 排版规则：字号只用 :root 里的几档；短文字一行写完 ─────────────────────────
test("排版：收入、存款、市场三个页面切换时顶栏一样高，时间不跳（收入页多一个档案按钮也一样）", async () => {
  for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const p = await open({ now: "2026-12-19T15:00:00", vp, profiles: [{ id: "a", name: "Mikomiko" }] });
    await p.evaluate(() => document.getElementById("profileBtn").classList.add("synced"));
    const seen = new Set();
    for (const v of ["income", "market", "savings"]) {
      await p.click(`${vp.width > 720 ? ".tabs-top" : ".tabs-bottom"} [data-view=${v}]`);
      seen.add(await p.evaluate(() => `${document.querySelector(".topbar").getBoundingClientRect().height.toFixed(2)} ${document.getElementById("clock").getBoundingClientRect().top.toFixed(2)}`));
    }
    assert.equal(seen.size, 1, `${vp.width}：${[...seen].join(" / ")}`);
    await close(p);
  }
});

test("总览卡片是天色：清晨、白天、傍晚、夜里四种，收入和存款一样；跨过时段自动换；卡片上的小字对比度不低于 4.5、圆环看得出", async () => {
  const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const over = (fg, a, bg) => fg.map((f, i) => a * f + (1 - a) * bg[i]);
  const rgba = (str) => { const m = str.match(/[\d.]+/g).map(Number); return { c: m.slice(0, 3), a: m.length > 3 ? m[3] : 1 }; };
  const backgrounds = new Set();
  for (const [now, sky] of [["2026-12-18T07:30:00", "dawn"], ["2026-12-18T12:00:00", "day"], ["2026-12-18T17:00:00", "dusk"], ["2026-12-18T22:00:00", "night"], ["2026-12-19T03:00:00", "night"]]) {
    const p = await open({ now });
    const r = await p.evaluate(() => {
      const cs = getComputedStyle(document.documentElement), v = (k) => cs.getPropertyValue(k).trim();
      return { sky: document.documentElement.dataset.sky, bg: ["#hero", ".sav-hero"].map((s) => getComputedStyle(document.querySelector(s)).backgroundImage),
        stops: [v("--sky-1"), v("--sky-2"), v("--sky-3")], glow: v("--sky-glow"), t2: getComputedStyle(document.querySelector("#heroLabel")).color, glowDivs: document.querySelectorAll(".hero-glow").length,
        rings: [".ring.r1", ".ring.r2", ".ring.r3"].map((q) => getComputedStyle(document.querySelector(q)).stroke) };
    });
    assert.equal(r.sky, sky, now);
    assert.equal(new Set(r.bg).size, 1, "收入、存款的总览卡片是同一片天");
    assert.equal(r.glowDivs, 0, "不再有飘动的彩色光斑");
    backgrounds.add(r.bg[0]);
    // 次要色小字（总览标签那种 72% 的白）放在每一段颜色上，连光晕叠上去最亮的地方，对比度都不低于 4.5
    const t2 = rgba(r.t2), glow = rgba(r.glow);
    for (const st of r.stops) {
      for (const bg of [rgba(st).c, over(glow.c, glow.a, rgba(st).c)]) {
        const c = ratio(over(t2.c, t2.a, bg), bg);
        assert.ok(c >= 4.5, `${sky} ${st} 上的小字对比度 ${c.toFixed(2)}`);
      }
      // 圆环在天色上要看得出（旁边有图例文字，图形对比度不低于 2）
      for (const ring of r.rings) {
        const c = ratio(rgba(ring).c, rgba(st).c);
        assert.ok(c >= 2, `${sky} ${st} 上的圆环 ${ring} 对比度 ${c.toFixed(2)}`);
      }
    }
    noErrors(p); await close(p);
  }
  assert.equal(backgrounds.size, 4, "四种天色各不一样");
  // 8:59:58 打开是清晨，过两秒进入白天，自己换
  const p = await open({ now: "2026-12-18T08:59:58" });
  assert.equal(await p.evaluate(() => document.documentElement.dataset.sky), "dawn");
  await p.waitForFunction(() => document.documentElement.dataset.sky === "day", null, { timeout: 6000 });
  noErrors(p); await close(p);
});

test("阴影：三个页面所有模块（总览卡片、卡片、小卡片、指标卡、展开的账户）用同一个外阴影；内侧的高光（inset）不算", async () => {
  const savings = { base: "CNY", kv: 3, updated: "2026-12-10T10:00:00", accounts: [{ id: "a1", name: "招商银行", kind: "current", cur: "CNY", amount: 5000, history: { "2026-11-02": 4000, "2026-12-10": 5000 } }] };
  const shadows = new Map();
  for (const view of ["income", "savings", "market"]) {
    const p = await open({ savings, hash: `#${view}`, now: "2026-12-19T15:05:39" });
    if (view === "market") await p.waitForSelector(".mk-card");
    if (view === "savings") await p.click(".sav-acc[data-id=a1] .sav-acc-row");
    const got = await p.evaluate(() => [...document.querySelectorAll(".page:not([hidden]) :is(.hero, .sav-hero, .mk-hero, .card, .tile, .event, .mk-idx, .mk-card, .sav-acc.open)")]
      .filter((e) => e.checkVisibility()).map((e) => [e.className.split(" ").slice(0, 2).join("."),
        // 按最外层的逗号拆开（rgba 里的逗号不算），去掉 inset 的（高光、总览卡片的细边），剩下外阴影
        getComputedStyle(e).boxShadow.split(/,(?![^(]*\))/).map((x) => x.trim()).filter((x) => !/inset/.test(x)).join(", ")]));
    for (const [k, v] of got) shadows.set(`${view}:${k}`, v);
    noErrors(p); await close(p);
  }
  const kinds = new Set(shadows.values());
  assert.equal(kinds.size, 1, [...shadows].map(([k, v]) => `${k} → ${v}`).join("\n"));
});

test("排版：样式表里的字号都用按用途起名的 --t-* 档（不写尺寸、不写 em），字重只有 400 / 500 / 600", async () => {
  const css = fs.readFileSync(path.join(ROOT, "css/style.css"), "utf8");
  const root = css.slice(0, css.indexOf("}", css.indexOf(":root")));
  const rest = css.replace(root, "");
  const bad = [...rest.matchAll(/font-size:\s*([^;}]+)/g)].map((m) => m[1].trim()).filter((v) => !/^var\(--t-[\w-]+\)$|^0$|^inherit$/.test(v));
  assert.deepEqual(bad, [], "这些字号没有用 --t-* 档");
  const used = new Set([...rest.matchAll(/var\(--t-([\w-]+)\)/g)].map((m) => m[1]));
  for (const t of used) assert.match(root, new RegExp(`--t-${t}:`), `--t-${t} 在 :root 里有定义`);
  const weights = [...css.matchAll(/font-weight:\s*([^;}]+)/g)].map((m) => m[1].trim()).filter((v) => !/^(400|500|600|inherit)$/.test(v));
  assert.deepEqual(weights, [], "字重只用 400 / 500 / 600");
});

test("排版：三个页面（电脑和手机）显示出来的字号、字重都在规范里；同一种用途各页一样；数据类的数字是同一种数字字体、等宽", async () => {
  const savings = { base: "CNY", kv: 3, updated: "2026-12-10T10:00:00", goal: { amount: 500000, date: "2027-12" }, plan: 8000, accounts: [
    { id: "a1", name: "招商银行", kind: "current", cur: "CNY", amount: 52000, history: { "2026-11-02": 48000, "2026-12-10": 52000 } },
    { id: "a2", name: "DBS", kind: "current", cur: "SGD", amount: 8000, history: { "2026-11-02": 7600, "2026-12-10": 8000 } },
    { id: "a3", name: "信用卡", kind: "debt", cur: "CNY", amount: -3500, history: { "2026-12-10": -3500 } }] };
  for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const roles = {};
    for (const view of ["income", "market", "savings"]) {
      const p = await open({ vp, savings, hash: `#${view}`, now: "2026-12-19T15:05:39", prefs: { modules: { flow: true, years: true, details: true } },
        profiles: [{ id: "a", name: "测试", entry: "2025-03", stock: 120000 }] });
      if (view === "market") await p.waitForSelector(".mk-value b");
      if (view === "income") await p.click("#details > summary");
      if (view === "savings") await p.click(".sav-acc[data-id=a1] .sav-acc-row");
      const r = await p.evaluate(() => {
        const px = (v) => { const i = document.createElement("i"); i.style.fontSize = v; document.body.append(i); const n = parseFloat(getComputedStyle(i).fontSize); i.remove(); return n; };
        const allowed = new Set(["hero", "big", "num", "num-2", "headline", "title", "strong", "body", "small", "tiny", "badge"].map((t) => px(`var(--t-${t})`)));
        const cur = px("var(--t-cur)") / px("1em");   // 货币符号：数字的几倍
        const bad = [], weights = new Set(), numBad = [];
        const where = (el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${[...el.classList].join(".")}「${el.textContent.trim().slice(0, 10)}」`;
        for (const el of document.querySelectorAll("body *")) {
          if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || !el.getClientRects().length) continue;
          const cs = getComputedStyle(el), fs = parseFloat(cs.fontSize);
          if (!fs) continue;
          const pfs = parseFloat(getComputedStyle(el.parentElement).fontSize);
          if (!allowed.has(fs) && Math.abs(fs - pfs * cur) > 0.05) bad.push(`${where(el)} ${fs}px`);
          weights.add(cs.fontWeight);
        }
        for (const el of document.querySelectorAll(".money, b, table.data td, .flow-list .v, .flow-list .p, svg text, input[type=number]")) {
          if (!el.checkVisibility() || !el.getClientRects().length) continue;
          if (!/^ui-rounded/.test(getComputedStyle(el).fontFamily)) numBad.push(where(el));
        }
        const st = (sel) => { const el = document.querySelector(sel); if (!el || !el.checkVisibility()) return null; const cs = getComputedStyle(el); return [cs.fontSize, cs.fontWeight, cs.color].join(" "); };
        return { bad, weights: [...weights].sort(), numBad: numBad.slice(0, 8), tab: getComputedStyle(document.body).fontVariantNumeric,
          heroLabel: st("#heroLabel") || st("#savWhen"), heroNum: st("#odometer .odo-strip span") || st("#savTotal"),
          cardTitle: [...new Set([...document.querySelectorAll(".page:not([hidden]) .card h2")].filter((h) => h.checkVisibility()).map((h) => { const cs = getComputedStyle(h); return `${cs.fontSize} ${cs.fontWeight}`; }))] };
      });
      assert.deepEqual(r.bad, [], `${vp.width} ${view} 不在规范里的字号`);
      assert.deepEqual(r.weights, ["400", "500", "600"], `${vp.width} ${view} 字重`);
      assert.deepEqual(r.numBad, [], `${vp.width} ${view} 这些数字没用数字字体`);
      assert.equal(r.tab, "tabular-nums", "数字等宽");
      assert.equal(r.cardTitle.length, 1, `${vp.width} ${view} 卡片标题只有一种：${r.cardTitle}`);
      roles[view] = r;
      noErrors(p); await close(p);
    }
    // 同一种用途各页一样：总览卡片的标签、卡片标题；有主数字的总览（收入、存款）主数字一样大
    assert.equal(roles.savings.heroLabel, roles.income.heroLabel, `${vp.width} 存款和收入的总览标签`);
    assert.equal(roles.savings.heroNum.split(" ")[0], roles.income.heroNum.split(" ")[0], `${vp.width} 存款合计和今日已赚一样大`);
    assert.deepEqual(roles.market.cardTitle, roles.income.cardTitle);
    assert.deepEqual(roles.savings.cardTitle, roles.income.cardTitle);
  }
});

test("排版：手机上设置的名字、「A · B」短句、标签都一行写完，没有被省略号截断", async () => {
  const savings = { base: "CNY", goal: { amount: 500000, date: "2028-12" }, plan: 8000, accounts: [
    { id: "a", name: "招行卡", kind: "current", cur: "CNY", rate: 0.05, history: { "2026-11": 48000, "2026-12": 55000 } },
    { id: "b", name: "一年定期", kind: "fixed", cur: "CNY", rate: 1.1, history: { "2026-11": 150000, "2026-12": 150000 } },
    { id: "c", name: "DBS", kind: "current", cur: "SGD", history: { "2026-11": 7600, "2026-12": 8100 } },
    { id: "d", name: "沪深300指数基金", kind: "invest", cur: "CNY", history: { "2026-11": 64000, "2026-12": 60500 } },
    { id: "e", name: "借给小王", kind: "other", cur: "CNY", history: { "2026-12": 10000 } },
    { id: "f", name: "招行信用卡", kind: "debt", cur: "CNY", history: { "2026-11": 4200, "2026-12": 6300 } },
    { id: "g", name: "银行理财", kind: "wealth", cur: "CNY", history: { "2026-10": 20000, "2026-12": 20500 } },
  ] };
  const check = (sel) => (page) => page.evaluate((sel) => {
    const out = [];
    for (const e of document.querySelectorAll(sel)) {
      if (e.closest("[hidden]") || !e.getClientRects().length) continue;
      const lh = parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.5;
      if (e.getBoundingClientRect().height > lh * 1.6) out.push("换行：" + e.innerText.trim());
    }
    for (const e of document.querySelectorAll("body *")) {
      if (e.closest("[hidden], svg") || !e.getClientRects().length) continue;
      if (getComputedStyle(e).textOverflow === "ellipsis" && e.scrollWidth > e.clientWidth + 1 && e.innerText.trim()) out.push("截断：" + e.innerText.trim());
    }
    return out;
  }, sel);
  const short = ".row-label, .row-hint, .parts > span, .sav-stat small, .cal-sub, .mk-range-lab span";
  const profiles = [{ id: "a", name: "测试公司", entry: "2025-07", stock: 120000, dinner: true, ot_end: "20:30" }];
  for (const hash of ["#income", "#savings", "#market"]) {
    const p = await open({ now: "2026-12-10T15:05:39", vp: { width: 390, height: 844 }, profiles, prefs: { modules: { flow: true, years: true, details: true } }, savings, hash });
    await p.waitForTimeout(300);
    if (hash === "#income") {
      // 日历：日期数字在格子中间，一行里的数字对齐
      const cells = await p.evaluate(() => [...document.querySelectorAll("#calGrid .cal-day")].map((c) => {
        const n = c.querySelector(".cal-n").getBoundingClientRect(), r = c.getBoundingClientRect();
        return { top: Math.round(n.top - r.top), bottom: Math.round(r.bottom - n.bottom), row: Math.round(r.top) };
      }));
      for (const c of cells) assert.ok(Math.abs(c.top - c.bottom) <= 8, `日历数字没有居中：上 ${c.top}，下 ${c.bottom}`);
      assert.equal(new Set(cells.map((c) => c.top)).size, 1, "日历数字没对齐");
      await p.click("#settingsBtn");
    }
    assert.deepEqual(await check(short)(p), [], hash);
    noErrors(p); await close(p);
  }
});

// ─── 日历 ────────────────────────────────────────────────────────────────────
const cal = (p) => p.evaluate(() => ({
  week: document.getElementById("calWeekText").innerText.replace(/\s*\n\s*/g, " · "),
  strip: [...document.querySelectorAll("#calWeek li")].map((li) => li.dataset.s),
  stats: document.getElementById("calStats").innerText.replace(/\s+/g, " "),
  title: document.getElementById("calTitle").innerText,
}));
const day = (p, date) => p.evaluate((d) => {
  const c = document.querySelector(`.cal-day[data-date="${d}"]`);
  return c ? { kind: c.dataset.kind, done: c.hasAttribute("data-done"), sub: c.querySelector(".cal-sub").innerText, badge: (c.querySelector(".cal-badge") || {}).innerText || "",
    other: (c.querySelector(".cal-o") || {}).innerText || "", tag: c.tagName } : null;
}, date);
test("日历：本周已上班、本月和今年的工作日、年假余额、下一个假期；翻月看放假和补班、发薪日", async () => {
  const p = await open({ now: "2026-12-04T15:00:00", profiles: [{ id: "a", name: "x", annual_leave: 10, leaves: { "2026-12-01": "annual" } }] });
  let c = await cal(p);
  assert.equal(c.title, "2026 年 12 月");
  assert.equal(c.week, "本周已上班 3 天 · 今天上班中 · 本周最后一天");
  assert.deepEqual(c.strip, ["done", "leave", "done", "done", "today", "rest", "rest"]);
  assert.match(c.stats, /本月工作日 2 \/ 22 天 还要上 20 天 请假 1 天/);
  assert.match(c.stats, /2026 年年假 还剩 9 天 已休 1 天 共 10 天/);
  assert.match(c.stats, /下一个法定假期 元旦 1 月 1 日起 连休 3 天 28 天后/);
  assert.deepEqual(await day(p, "2026-12-01"), { kind: "leave", done: false, sub: "年假", badge: "假", other: "", tag: "BUTTON" });
  assert.equal((await day(p, "2026-12-03")).done, true);
  assert.equal((await day(p, "2026-12-07")).done, false);
  assert.equal((await day(p, "2026-12-05")).tag, "BUTTON", "周末也能点（设加班、公司调班）");
  // 请假的日子不算工作日：看板「本月第几个工作日」跟着变
  assert.equal((await snap(p)).wdMonth, 22);
  // 下班以后今天算上完
  const q = await open({ now: "2026-12-04T19:00:00" });
  assert.equal((await cal(q)).week, "本周已上班 5 天 · 这周的班上完了");
  await close(q);
  // 翻到 11 月：发薪日；10 月：国庆放假、10 月 10 日补班
  await p.click("#calPrev");
  assert.equal((await day(p, "2026-11-10")).sub, "发薪");
  assert.equal(await p.locator("#calToday").isVisible(), true);
  await p.click("#calPrev");
  assert.deepEqual(await day(p, "2026-10-01"), { kind: "holiday", done: false, sub: "国庆", badge: "休", other: "", tag: "BUTTON" });
  assert.deepEqual(await day(p, "2026-10-10"), { kind: "work", done: true, sub: "补班", badge: "班", other: "", tag: "BUTTON" });
  // 翻月时日历高度不变（固定 6 行）
  const h1 = await p.locator("#calGrid").boundingBox();
  await p.click("#calPrev");
  assert.equal((await p.locator("#calGrid").boundingBox()).height, h1.height);
  await p.click("#calToday");
  assert.equal((await cal(p)).title, "2026 年 12 月");
  assert.equal(await p.locator("#calToday").isVisible(), false);
  noErrors(p); await close(p);
});

test("日历：不管哪个档案、这个月有没有另一边的假期，格子都一样大，数字和小字在同一个位置", async () => {
  const measure = async (profile, vp) => {
    const p = await open({ now: "2026-12-19T15:00:00", profiles: [profile], prefs: { cal_other: true }, vp });
    const r = await p.evaluate(() => {
      const cells = [...document.querySelectorAll("#calGrid .cal-day")];
      const box = (e) => e.getBoundingClientRect();
      const c = cells[10], n = c.querySelector(".cal-n");
      return { hs: [...new Set(cells.map((e) => Math.round(box(e).height)))], nOff: Math.round(box(n).top - box(c).top), w: Math.round(box(c).width) };
    });
    await close(p);
    return r;
  };
  for (const vp of [undefined, { width: 390, height: 844 }]) {
    const cn = await measure({ id: "a", name: "中国" }, vp);                                   // 12 月叠加新加坡的圣诞节
    const sg = await measure({ id: "a", name: "新加坡", region: "sg", sg_gross: 3000 }, vp);   // 12 月叠加中国：这个月没有
    assert.equal(cn.hs.length, 1, `中国档案格子高度不一：${cn.hs}`);
    assert.equal(sg.hs.length, 1, `新加坡档案格子高度不一：${sg.hs}`);
    assert.deepEqual(cn, sg, `两个档案的格子不一样：${JSON.stringify(cn)} / ${JSON.stringify(sg)}`);
  }
});

test("请假扣工资：日历上补记上个月的事假，那个月算的应发、到手、个税跟着变；年假照发；设置里可以改哪几种扣", async () => {
  const p = await open({ now: "2026-12-10T15:00:00" });
  const exp = async (m) => {   // 「实到」小窗里那个月算的实发
    await p.click(`#actStrip .act-cell[data-m="${m}"]`);
    const v = Number(await p.getAttribute('#actPop [data-k="net"]', "data-exp")), lv = await p.locator("#actPop .act-lv").count() ? await p.locator("#actPop .act-lv").innerText() : "";
    await p.click('#actPop [data-act="close"]');
    return { v, lv };
  };
  const nov0 = (await exp(11)).v, dec0 = (await exp(12)).v;
  // 翻到 11 月，从 11 月 12 日起记 2 天事假：11 月本该上班 21 天，日薪 30,000 ÷ 21，扣 2,857.14，那个月个税跟着少扣
  await p.click("#calPrev");
  await p.click('.cal-day[data-date="2026-11-12"]');
  await p.click("#calPop [data-act=plus]");
  assert.match(await p.locator("#calPop .cal-pop-note").innerText(), /事假按日薪扣工资；年假、调休、病假、休假带薪照发/);
  await p.click('#calPop [data-leave="personal"]');
  const nov = await exp(11);
  assert.match(nov.lv, /已按事假 2 天扣 −¥2,857/);
  assert.ok(nov0 - nov.v > 2857.14 * 0.7 && nov0 - nov.v < 2857.14, `11 月少了 ${nov0 - nov.v}`);
  assert.ok((await exp(12)).v >= dec0, "12 月的累计预扣跟着变，不会多扣");
  await p.click('.cal-day[data-date="2026-11-12"]');
  assert.match(await p.locator("#calPop .cal-pop-note").innerText(), /11 月共扣 ¥2,857（2 天）/);
  await p.click("#calPop [data-act=close]");
  // 逐月表和图上的提示也写着扣了多少
  assert.match(await p.evaluate(() => document.body.textContent), /请假扣工资：11 月事假 2 天扣 2,857/);   // 计算明细默认收着，看文字就行
  // 两天都改成年假：照发
  await p.click('.cal-day[data-date="2026-11-12"]');
  await p.click("#calPop [data-act=plus]");
  await p.click('#calPop [data-leave="annual"]');
  const nov2 = await exp(11);
  assert.equal(nov2.v, nov0);
  assert.match(nov2.lv, /年假 2 天是带薪的，照发工资，没扣/);
  await p.click('.cal-day[data-date="2026-11-12"]');
  assert.match(await p.locator("#calPop .cal-pop-note").innerText(), /年假带薪，11 月的到手现金不变/);
  await p.click("#calPop [data-act=close]");
  // 休假（其他）也是带薪的
  await p.click('.cal-day[data-date="2026-11-12"]');
  await p.click('#calPop [data-leave="other"]');
  assert.equal((await exp(11)).v, nov0);
  await p.click('.cal-day[data-date="2026-11-12"]');
  assert.match(await p.locator("#calPop .cal-pop-note").innerText(), /休假带薪/);
  await p.click('#calPop [data-leave="annual"]');
  // 设置里把年假也选上：又扣了；刷新后还在
  await p.click("#settingsBtn");
  await p.click('#f_leave_unpaid [data-val="annual"]');
  assert.equal(await p.getAttribute('#f_leave_unpaid [data-val="annual"]', "aria-pressed"), "true");
  assert.equal(await p.getAttribute('#f_leave_unpaid [data-val="personal"]', "aria-pressed"), "true");
  await p.keyboard.press("Escape");
  assert.match((await exp(11)).lv, /年假 2 天/);
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.ok((await exp(11)).v < nov0, "刷新后还按设置扣");
  noErrors(p); await close(p);
});

test("日历：点工作日请假（连续几个工作日、跳过周末），看板跟着变、刷新还在、整段取消；新加坡公共假期和叠加显示", async () => {
  let p = await open({ now: "2026-12-04T15:00:00", profiles: [{ id: "a", name: "x", annual_leave: 5 }] });
  await p.click('.cal-day[data-date="2026-12-10"]');
  assert.equal(await p.locator("#calPop").isVisible(), true);
  await p.click("#calPop [data-act=plus]"); await p.click("#calPop [data-act=plus]");
  assert.match(await p.locator("#calPop").innerText(), /请假\s*−?\s*3\s*\+?\s*个工作日\s*到 12 月 14 日/);
  await p.click('#calPop [data-leave="annual"]');
  assert.equal(await p.locator("#calPop").isVisible(), false);
  for (const d of ["2026-12-10", "2026-12-11", "2026-12-14"]) assert.equal((await day(p, d)).kind, "leave", d);
  assert.equal((await day(p, "2026-12-12")).kind, "rest");
  assert.match((await cal(p)).stats, /还剩 2 天 已休 0 天 已安排 3 天 共 5 天/);
  // 下一个假期和下一次请假都有：并排两块，几天后写在名字下面
  assert.match((await cal(p)).stats, /下一次请假 年假 6 天后 12 月 10 日起 3 天/);
  assert.equal((await snap(p)).wdMonth, 20);
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal((await day(p, "2026-12-11")).kind, "leave", "刷新后请假没了");
  await p.click('.cal-day[data-date="2026-12-11"]');
  await p.click("#calPop [data-act=clearRun]");
  for (const d of ["2026-12-10", "2026-12-11", "2026-12-14"]) assert.equal((await day(p, d)).kind, "work", d);
  // 今天请病假：看板显示「病假中」，今天不计薪；点外面关掉小窗
  await p.click('.cal-day[data-date="2026-12-04"]');
  await p.click('#calPop [data-leave="sick"]');
  const s = await snap(p);
  assert.equal(s.label, "病假中"); assert.equal(s.today, 0);
  assert.equal(await text(p, "evWeekendLabel"), "病假中");
  await p.click('.cal-day[data-date="2026-12-08"]');
  await p.click("#calTitle");
  assert.equal(await p.locator("#calPop").isVisible(), false);
  noErrors(p); await close(p);

  // 新加坡：国庆日落在周日，周一补假；叠加中国的法定假日
  p = await open({ now: "2026-08-10T11:00:00", profiles: [{ id: "a", name: "实习", region: "sg", sg_gross: 3000 }] });
  assert.equal((await snap(p)).label, "国庆日假期");
  assert.deepEqual(await day(p, "2026-08-10"), { kind: "holiday", done: false, sub: "国庆日补假", badge: "休", other: "", tag: "BUTTON" });
  assert.match((await cal(p)).stats, /下一个公共假期 屠妖节 11 月 7 日起 连休 3 天/);
  await p.click(".cal-other");
  for (let i = 0; i < 2; i++) await p.click("#calNext");
  assert.deepEqual(await day(p, "2026-10-01"), { kind: "work", done: false, sub: "", badge: "", other: "中 · 国庆", tag: "BUTTON" });
  noErrors(p); await close(p);
  p = await open({ now: "2027-02-08T10:00:00", profiles: [{ id: "a", name: "实习", region: "sg", sg_gross: 3000 }] });
  assert.equal((await snap(p)).label, "农历新年假期");
  await close(p);

  // 手机：本周在最上面，没有横向溢出
  p = await open({ now: "2026-12-04T15:00:00", vp: { width: 390, height: 844 } });
  const [weekTop, gridTop] = await p.evaluate(() => [document.getElementById("calWeek").getBoundingClientRect().top, document.getElementById("calGrid").getBoundingClientRect().top]);
  assert.ok(weekTop < gridTop, "手机上本周应该在月历上面");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
  noErrors(p); await close(p);
});

test("日历：每一天都能设——休息日加班、公司调班，工作日改成休息日（公司调休），算工作日的天数跟着变；每年调休可以不填，填了算已休、还剩几天", async () => {
  let p = await open({ now: "2026-12-04T15:00:00", profiles: [{ id: "a", name: "x", comp_leave: 5, leaves: { "2026-12-01": "comp" } }] });
  assert.equal((await day(p, "2026-12-01")).sub, "调休", "「补休」改叫「调休」");
  let c = await cal(p);
  assert.match(c.stats, /2026 年调休 还剩 4 天 已休 1 天 共 5 天/);
  assert.match(c.stats, /本月工作日 2 \/ 22 天/);
  // 周六加班：这天算工作日，这个月多一个工作日
  await p.click('.cal-day[data-date="2026-12-05"]');
  assert.match(await p.locator("#calPop").innerText(), /12 月 5 日 周六\s*休息/);
  assert.equal(await p.locator("#calPop .cal-pop-types").count(), 0, "休息日不能标请假");
  await p.click('#calPop [data-shift="ot"]');
  assert.deepEqual(await day(p, "2026-12-05"), { kind: "work", done: false, sub: "加班", badge: "加", other: "", tag: "BUTTON" });
  assert.equal((await snap(p)).wdMonth, 23);
  assert.match((await cal(p)).stats, /本月工作日 2 \/ 23 天 还要上 21 天 请假 1 天 含加班 1 天/);
  // 改成公司调班
  await p.click('.cal-day[data-date="2026-12-05"]');
  assert.match(await p.locator("#calPop").innerText(), /已设成加班/);
  await p.click('#calPop [data-shift="work"]');
  assert.deepEqual(await day(p, "2026-12-05"), { kind: "work", done: false, sub: "调班", badge: "班", other: "", tag: "BUTTON" });
  // 工作日改成休息日：不上班，也不算请假
  await p.click('.cal-day[data-date="2026-12-11"]');
  assert.equal(await p.locator("#calPop .cal-pop-types").count(), 1, "工作日照样能标请假");
  await p.click('#calPop [data-shift="rest"]');
  assert.deepEqual(await day(p, "2026-12-11"), { kind: "rest", done: false, sub: "休息", badge: "休", other: "", tag: "BUTTON" });
  assert.equal((await snap(p)).wdMonth, 22);
  assert.match((await cal(p)).stats, /本月工作日 2 \/ 22 天 还要上 20 天 请假 1 天/);
  // 刷新还在；再改回去
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal((await day(p, "2026-12-05")).sub, "调班", "刷新后调班没了");
  await p.click('.cal-day[data-date="2026-12-11"]');
  assert.match(await p.locator("#calPop").innerText(), /已改成休息日[\s\S]*恢复成工作日/);
  await p.click("#calPop [data-act=clearShift]");
  assert.equal((await day(p, "2026-12-11")).kind, "work");
  await p.click('.cal-day[data-date="2026-12-05"]');
  await p.click("#calPop [data-act=clearShift]");
  assert.deepEqual(await day(p, "2026-12-05"), { kind: "rest", done: false, sub: "", badge: "", other: "", tag: "BUTTON" });
  // 已经标了请假的工作日改成休息日：请假去掉
  await p.click('.cal-day[data-date="2026-12-01"]');
  await p.click('#calPop [data-shift="rest"]');
  assert.equal((await day(p, "2026-12-01")).sub, "休息");
  assert.match((await cal(p)).stats, /2026 年调休 还剩 5 天 已休 0 天 共 5 天/);
  // 今天（周五）改成休息：看板显示休息日，今天不计薪
  await p.click('.cal-day[data-date="2026-12-04"]');
  await p.click('#calPop [data-shift="rest"]');
  let s = await snap(p);
  assert.equal(s.label, "休息日"); assert.equal(s.today, 0);
  // 放假那天加班：元旦
  await p.click("#calNext");
  await p.click('.cal-day[data-date="2027-01-01"]');
  assert.match(await p.locator("#calPop").innerText(), /元旦假期/);
  await p.click('#calPop [data-shift="ot"]');
  assert.equal((await day(p, "2027-01-01")).kind, "work");
  await p.click('.cal-day[data-date="2027-01-01"]');
  assert.match(await p.locator("#calPop").innerText(), /取消加班，恢复成元旦假期/);
  await p.click("#calPop [data-act=clearShift]");
  assert.equal((await day(p, "2027-01-01")).kind, "holiday");
  noErrors(p); await close(p);

  // 周六加班那天：看板显示「加班中」，今天计薪
  p = await open({ now: "2026-12-05T11:00:00", profiles: [{ id: "a", name: "x", shifts: { "2026-12-05": "ot" } }] });
  s = await snap(p);
  assert.equal(s.label, "加班中"); assert.ok(s.today > 0, "加班那天应该计薪");
  noErrors(p); await close(p);

  // 电脑上右边一栏和左边的月历一样高（年假、调休、下一个假期、下一次请假都有的时候也不更长）
  p = await open({ now: "2026-12-04T15:00:00", profiles: [{ id: "a", name: "x", annual_leave: 10, comp_leave: 5, leaves: { "2026-12-01": "comp", "2026-12-18": "annual" }, shifts: { "2026-12-05": "ot" } }] });
  for (const w of [1280, 1000]) {
    await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(200);
    const [mainB, sideB] = await p.evaluate(() => [".cal-main", ".cal-side"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().bottom)));
    assert.ok(Math.abs(mainB - sideB) <= 2, `${w} 宽时右边一栏底边 ${sideB}，左边月历底边 ${mainB}`);
  }
  assert.match((await cal(p)).stats, /2026 年年假 还剩 9 天 .* 2026 年调休 还剩 4 天 .* 下一个法定假期 元旦 28 天后 .* 下一次请假 年假 14 天后/);
  noErrors(p); await close(p);

  // 每年调休可以不填：年假、调休都没填时只有一块提示；填了调休、没填年假时不再提示
  p = await open({ now: "2026-12-04T15:00:00" });
  assert.match((await cal(p)).stats, /年假、调休 在设置里填每年几天年假、调休，这里就能算还剩几天/);
  assert.doesNotMatch((await cal(p)).stats, /年调休/);
  await p.click("#settingsBtn");
  assert.equal(await p.locator('.row[data-key="comp_leave"]').count(), 1, "设置里有每年调休");
  noErrors(p); await close(p);
});

// ─── 市场 ────────────────────────────────────────────────────────────────────
const marketReady = (p) => p.waitForFunction(() => /更新于/.test(document.getElementById("mkStatus").textContent), null, { timeout: 20000 });
const cardText = (p, title) => p.evaluate((t) => {
  const c = [...document.querySelectorAll("#marketPage .mk-card")].find((c) => c.querySelector("h3").textContent === t);
  return c ? c.innerText.replace(/\s+/g, " ") : "（没有这张卡片）";
}, title);
test("市场：入口切换、指数、各指标的数字和「现在」的说法；开头没有总览卡片；颜色只给涨跌（涨红跌绿，卡片不铺底色）；高低说明在 ⓘ 里；不再有估值（贵不贵）", async () => {
  const p = await open();
  assert.equal(await p.evaluate(() => document.body.dataset.view), "income");
  assert.equal(await p.locator("#marketPage").isVisible(), false);
  // 入口在顶栏正中，切换前后位置不变（两边藏掉的按钮不会把它挤偏）
  const tabsAt = () => p.evaluate(() => { const t = document.querySelector(".tabs-top").getBoundingClientRect(), b = document.querySelector(".topbar-inner").getBoundingClientRect();
    return [Math.round(t.left), Math.round(t.left + t.width / 2 - (b.left + b.width / 2))]; });
  const tabsBefore = await tabsAt();
  assert.equal(tabsBefore[1], 0, "入口不在正中");
  await p.evaluate(() => scrollTo(0, 600));
  await p.click(".tabs-top [data-view=market]");
  await marketReady(p);
  assert.deepEqual(await tabsAt(), tabsBefore, "切换后入口位置变了");
  assert.equal(await p.locator("#page").isVisible(), false);
  assert.equal(await p.locator("#modeSeg").isVisible(), false, "市场页不显示收入的口径切换");
  assert.equal(await p.locator(".tabs-top [data-view=market]").getAttribute("aria-current"), "page");
  assert.match(await p.locator("#mkStatus").innerText(), /^更新于 \d\d:\d\d$/);
  // 开头的「市场体温」总览卡片去掉了：更新时间和刷新按钮在第一节「指数」的标题右边
  assert.equal(await p.locator("#marketPage .mk-hero, #mkLines").count(), 0);
  assert.equal(await p.locator(".mk-sec-first #mkStatus").count(), 1);
  assert.equal(await p.evaluate(() => document.querySelector("#marketPage > *").classList.contains("mk-sec")), true, "第一块就是指数");
  // 估值（贵不贵）去掉了，也不再请求估值接口
  assert.equal(await p.locator("#mkTemps, #mkVal, #mkErp").count(), 0);
  assert.doesNotMatch(await text(p, "marketPage"), /贵不贵/);
  // 标题直说是什么，不用「钱松不松」「经济冷不冷」这种问句；说明里不用「锚」「踩刹车」这种比方
  assert.deepEqual(await p.$$eval("#marketPage .mk-sec h2", (hs) => hs.map((h) => h.textContent)), ["指数", "利率", "经济数据", "汇率、油价、融资"]);
  assert.doesNotMatch(await p.locator("#marketPage").textContent(), /锚|踩刹车|踩油门|内卷/);
  assert.equal(p.hits.valuation, 0, "还在请求估值接口");
  // 颜色只给涨跌：卡片不按冷热铺底色（每张卡片的底一模一样，只有高光），右上角的「偏高」「偏低」是灰的；涨红跌绿，没变是灰
  assert.equal(await p.evaluate(() => new Set([...document.querySelectorAll("#marketPage .mk-card, #marketPage .mk-idx")].map((c) => getComputedStyle(c).backgroundImage + getComputedStyle(c).backgroundColor)).size), 1, "卡片不铺底色");
  assert.equal(await p.evaluate(() => new Set([...document.querySelectorAll("#marketPage .mk-badge")].map((b) => getComputedStyle(b).color)).size), 1, "高低的小标签都是同一种灰");
  const hue = (c) => { const [r, g] = c.match(/\d+/g).map(Number); return r > g ? "红" : g > r ? "绿" : "灰"; };
  const pills = await p.$$eval("#mkIndices .mk-pill", (els) => els.map((e) => [e.textContent, e.dataset.dir, getComputedStyle(e).color, e.getAttribute("aria-label")]));
  assert.deepEqual(pills.slice(0, 2).map((x) => [x[0], x[1], hue(x[2]), x[3]]), [["+0.40%", "up", "红", "今日 +0.40%"], ["−0.15%", "down", "绿", "今日 −0.15%"]], "指数卡右上角今天的涨跌：上证涨、沪深300 跌");
  const ytd = await p.$$eval("#mkIndices .mk-idx-sub .mk-chg", (els) => els.map((e) => e.dataset.dir));
  assert.deepEqual(ytd.slice(0, 3), ["up", "up", "down"], "今年的涨跌也是红绿字");
  // 指数：今年涨跌从去年最后一个交易日算
  const idx = await p.$$eval("#mkIndices .mk-idx", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ")));
  assert.equal(idx.length, 8);
  assert.match(idx[1], /^沪深300 −0\.15% 4,100\.00 今年 \+2\.5% A股/);
  assert.match(idx[6], /^标普500 \+0\.81% 7,404\.20 今年 \+8\.2% 美股/);
  // 指标卡：大数字后面写比上一次涨跌了多少（月度的比上月，每天的比前一天，原油和汇率写今日）；没变写持平、是灰的
  const delta = (t) => p.locator(`.mk-card:has(h3:text-is('${t}')) .mk-delta`).evaluate((e) => [e.textContent, e.querySelector(".mk-chg").dataset.dir]);
  assert.deepEqual(await delta("贷款市场报价利率（1 年期 LPR）"), ["比上月持平", "flat"]);
  assert.deepEqual(await delta("制造业 PMI"), ["比上月+0.1", "up"]);
  assert.deepEqual(await delta("中国 10 年国债利率"), ["比前一天−0.11", "down"]);
  assert.deepEqual(await delta("布伦特原油"), ["今日+1.62%", "up"]);
  assert.match((await delta("借钱买 A 股的规模（融资余额）"))[0], /^比前一天[+−][\d,]+ 亿元$/);
  // 各指标卡片
  assert.match(await cardText(p, "中国 10 年国债利率"), /很低 .*1\.50 %.*现在：接近近 10 年最低。/);
  assert.match(await cardText(p, "贷款市场报价利率（1 年期 LPR）"), /现在：2025 年 5 月下调到 3\.00%，之后没变。/);
  assert.match(await cardText(p, "活钱增长（M1 同比）"), /活钱偏少 .*现在：比 M2 慢 2\.7 个百分点。/);
  assert.match(await cardText(p, "美联储利率（上限）"), /在收紧 .*现在：2026 年 9 月加息到 4\.00%（之前 3\.75%）。/);
  assert.match(await cardText(p, "制造业 PMI"), /小幅收缩 .*49\.4 比上月 \+0\.1 2026 年 11 月.*现在：低于 50，连续 2 个月收缩。/);
  assert.match(await cardText(p, "工厂出厂价（PPI 同比）"), /涨得快 .*现在：高于 3%，涨得快，比居民物价（0\.7%）高 5\.0 个百分点。/);
  assert.match(await cardText(p, "美国失业率"), /4\.1 % 比上月 (?:[−+][\d.]+|持平) 2026 年 11 月 · 当月新增就业 16\.5 万人.*半年前 4\.3%，在下降。新增就业 16\.5 万人。/);
  assert.match(await cardText(p, "美元兑人民币"), /人民币升值 .*6\.6500.*今年 −5\.0%.*升值约 5\.3%/);
  assert.match(await cardText(p, "借钱买 A 股的规模（融资余额）"), /情绪热 .*2\.19 万亿元.*占流通市值 2\.45%.*接近近 10 年最高/);
  // 同一行的卡片：数字、位置条、「现在」、来源、卡片底部都在同一高度（每张卡固定 8 块 + subgrid）
  const misaligned = await p.evaluate(() => {
    const bad = [];
    for (const g of document.querySelectorAll(".mk-grid")) {
      const rows = {};
      for (const c of g.querySelectorAll(":scope > .mk-card")) (rows[Math.round(c.getBoundingClientRect().top)] ||= []).push(c);
      for (const cs of Object.values(rows)) {
        const ys = cs.map((c) => [".mk-value", ".mk-gslot", ".mk-now", ".mk-src"].map((q) => Math.round(c.querySelector(q).getBoundingClientRect().top)).concat(Math.round(c.getBoundingClientRect().bottom)).join("/"));
        if (new Set(ys).size > 1) bad.push(cs.map((c) => c.querySelector("h3").textContent).join("、") + "：" + ys.join(" ≠ "));
      }
    }
    return bad;
  });
  assert.deepEqual(misaligned, [], "同一行的卡片没对齐");
  assert.match(await cardText(p, "布伦特原油"), /最低 30\.00 近 10 年 100% 的时间比现在低 最高 96\.33/);
  assert.match(await cardText(p, "美联储利率（上限）"), /的时间比现在低/);
  // 「高了、低了」默认收起：标题后面的 ⓘ 点开，在卡片里浮出灰色小框，不撑开卡片；点别处收起
  const ppi = p.locator(".mk-card:has(h3:text-is('工厂出厂价（PPI 同比）'))");
  assert.equal(await p.locator(".mk-pop:not([hidden])").count(), 0, "默认收起");
  const h0 = await ppi.evaluate((c) => c.getBoundingClientRect().height);
  await ppi.locator(".mk-info").click();
  // ⓘ 里先写这是什么，再写高了、低了；卡片上不再摊开一段定义
  assert.match(await ppi.locator(".mk-pop").innerText(), /^工业品出厂价格比去年同月涨了多少。\s*高了：看原因/);
  assert.equal(await p.locator("#marketPage .mk-plain:not(:empty)").count(), 0, "卡片上不再摊开定义");
  assert.equal(await ppi.evaluate((c) => c.getBoundingClientRect().height), h0, "卡片没被撑高");
  await p.click("#mkIdxTitle");
  assert.equal(await p.locator(".mk-pop:not([hidden])").count(), 0, "点别处收起");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
  // 刷新后还在市场页；切回收入、刷新后在收入页；网址 #market 直接打开市场页
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await p.evaluate(() => document.body.dataset.view), "market");
  await p.evaluate(() => scrollTo(0, 300));
  await p.click(".tabs-top [data-view=income]");
  assert.equal(await p.locator("#page").isVisible(), true);
  await p.click(".tabs-top [data-view=market]");
  assert.equal(await p.evaluate(() => scrollY), 300, "切回市场没回到原来的位置");
  await p.click(".tabs-top [data-view=income]");
  await p.reload(); await p.waitForFunction(() => window.LaiCai && window.LaiCai.model);
  assert.equal(await p.evaluate(() => document.body.dataset.view), "income");
  noErrors(p); await close(p);
  const q = await open({ hash: "#market", scheme: "dark" });
  await marketReady(q);
  assert.equal(await q.locator("#marketPage").isVisible(), true);
  noErrors(q); await close(q);
});

test("市场：手机上入口在底部；5 分钟内重开不重复请求，点刷新才重取", async () => {
  const p = await open({ vp: { width: 390, height: 844 } });
  assert.equal(await p.locator(".tabs-top").isVisible(), false);
  assert.equal(await p.locator(".tabs-bottom").isVisible(), true);
  await p.click(".tabs-bottom [data-view=market]");
  await marketReady(p);
  assert.match(await text(p, "mkStatus"), /^更新于 \d\d:\d\d$/);
  assert.ok(await p.locator("#mkRates .mk-card").count() >= 5, "利率卡片没出来");
  assert.equal(await p.locator("#mkIndices .mk-idx").count(), 8);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "横向溢出");
  // 底部的入口不挡内容：页面最后一块能滚到入口上方
  await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const [lastBottom, barTop] = await p.evaluate(() => [document.querySelector(".mk-glossary").getBoundingClientRect().bottom, document.querySelector(".tabs-bottom").getBoundingClientRect().top]);
  assert.ok(lastBottom <= barTop, `最后一块被底部入口挡住：${lastBottom} > ${barTop}`);
  const before = Object.assign({}, p.hits);
  await p.click(".tabs-bottom [data-view=income]");
  await p.click(".tabs-bottom [data-view=market]");
  await p.waitForTimeout(500);
  assert.deepEqual(p.hits, before, "5 分钟内重开又请求了");
  await p.click("#mkRefresh");
  await marketReady(p);
  await p.waitForFunction(() => !/正在更新/.test(document.getElementById("mkStatus").textContent));
  assert.ok(p.hits.qt > before.qt && p.hits.dc > before.dc, "点刷新没有重取");
  noErrors(p); await close(p);
});

test("市场：指数卡是近一年的走势线，移上去（手机上点一下）看那天的收盘；日线慢的先画数字再补线，取不到的写明并且过一会儿再试", async () => {
  let p = await open({ hash: "#market" });
  await marketReady(p);
  assert.equal(await p.locator("#mkIndices .mk-idx .mk-spark svg").count(), 8, "8 个指数都有走势线");
  assert.equal(await p.locator("#mkIndices .mk-range").count(), 0, "不再是 52 周区间的小圆点");
  const card = p.locator("#mkIndices .mk-idx").nth(1), sp = card.locator(".mk-spark"), lab = card.locator(".mk-range-lab");
  assert.match(await lab.innerText(), /近一年[\s\S]*(距高点|在高点)/);
  assert.match(await sp.getAttribute("aria-label"), /沪深300近一年走势：.*现在 4,100\.00；最高/);
  const bb = await sp.boundingBox();
  await p.mouse.move(bb.x + 2, bb.y + bb.height / 2);   // 最左边：一年前那天
  assert.match(await lab.innerText(), /^\d+ 月 \d+ 日\s+[\d,]+\.\d\d$/);
  assert.equal(await card.locator(".mk-spark-guide").isVisible(), true);
  await p.mouse.move(5, 5);
  assert.match(await lab.innerText(), /近一年/);
  assert.equal(await card.locator(".mk-spark-guide").isVisible(), false);
  noErrors(p); await close(p);

  // 手机上：点一下显示那天，手指抬起不收；再点一下或点别处才收
  p = await open({ hash: "#market", vp: { width: 390, height: 844 }, touch: true });
  await marketReady(p);
  const c2 = p.locator("#mkIndices .mk-idx").nth(0), s2 = c2.locator(".mk-spark"), l2 = c2.locator(".mk-range-lab");
  await s2.scrollIntoViewIfNeeded();
  const b2 = await s2.boundingBox();
  await p.touchscreen.tap(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await p.waitForTimeout(200);
  assert.match(await l2.innerText(), /^\d+ 月 \d+ 日/, "点一下显示那天的收盘");
  await p.tap("#mkIdxTitle");
  assert.match(await l2.innerText(), /近一年/, "点别处收起");
  noErrors(p); await close(p);

  // 恒生科技的日线晚 2 秒才回：先画出数字，那张卡写「正在取…」，到了再补上线；标普 500 一直取不到：写明，并且再试过一次
  p = await open({ hash: "#market", market: { klineSlow: { hkHSTECH: 2000 }, klineDown: ["us.INX"] } });
  await p.waitForFunction(() => document.querySelectorAll("#mkIndices .mk-idx").length === 8);
  const tech = p.locator("#mkIndices .mk-idx").nth(5), spx = p.locator("#mkIndices .mk-idx").nth(6);
  assert.match(await tech.innerText(), /正在取…/);
  assert.equal(await tech.locator(".mk-spark.wait").count(), 1);
  await p.waitForFunction(() => document.querySelectorAll("#mkIndices .mk-idx")[5].querySelector(".mk-spark svg"), null, { timeout: 8000 });
  assert.match(await tech.innerText(), /今年 [+−]/);
  await p.waitForFunction(() => /走势暂时取不到/.test(document.querySelectorAll("#mkIndices .mk-idx")[6].innerText), null, { timeout: 8000 });
  assert.match(await spx.innerText(), /标普500[\s\S]*7,404\.20/, "日线取不到，数字照样有");
  await marketReady(p);
  noErrors(p); await close(p);
});

test("市场：指标卡带近 10 年的历史走势（汇率近一年），下面写最低、位置、最高；移上去看那个月的数；PMI 画 50 的虚线", async () => {
  const p = await open({ hash: "#market" });
  await marketReady(p);
  const hist = (title) => p.locator("#marketPage .mk-card", { has: p.locator(`h3:text-is("${title}")`) }).locator(".mk-hist");
  for (const t of ["中国 10 年国债利率", "贷款市场报价利率（1 年期 LPR）", "活钱增长（M1 同比）", "美国 10 年国债利率", "美联储利率（上限）", "制造业 PMI",
    "居民物价（CPI 同比）", "工厂出厂价（PPI 同比）", "美国制造业 PMI（ISM）", "美国物价（CPI 同比）", "美国失业率", "美元兑人民币", "借钱买 A 股的规模（融资余额）"]) {
    assert.equal(await hist(t).locator(".mk-spark svg").count(), 1, `${t} 没有走势线`);
  }
  // 油价：新浪的日线在隔离的 iframe 里取，画近 10 年走势；取完 iframe 就拿掉
  const oil = hist("布伦特原油");
  assert.equal(await oil.locator(".mk-spark svg").count(), 1, "油价有近 10 年的走势");
  assert.match(await oil.locator(".mk-glab").innerText(), /最低 [\d.]+[\s\S]*近 10 年[\s\S]*最高 [\d.]+/);
  assert.equal(await p.locator("iframe[sandbox]").count(), 0, "取数的 iframe 用完没拿掉");
  const bond = hist("中国 10 年国债利率");
  assert.match(await bond.locator(".mk-glab").innerText(), /最低 1\.50%[\s\S]*近 10 年 0% 的时间比现在低[\s\S]*最高/);
  assert.equal(await hist("制造业 PMI").locator(".mk-spark-ref").count(), 1, "PMI 有 50 的虚线");
  assert.match(await hist("制造业 PMI").locator(".mk-glab").innerText(), /虚线是 50/);
  await bond.scrollIntoViewIfNeeded();
  const bb = await bond.locator(".mk-spark").boundingBox();
  await p.mouse.move(bb.x + 3, bb.y + bb.height / 2);   // 最左边：10 年前
  assert.match(await bond.locator(".mk-glab").innerText(), /^20\d\d 年 \d+ 月 \d+ 日 · [\d.]+%$/);
  await hist("制造业 PMI").scrollIntoViewIfNeeded();
  const pmi = await hist("制造业 PMI").locator(".mk-spark").boundingBox();
  await p.mouse.move(pmi.x + pmi.width - 0.5, pmi.y + pmi.height / 2);   // 最右边：最新一个月
  assert.match(await hist("制造业 PMI").locator(".mk-glab").innerText(), /^2026 年 11 月 · 49\.4$/);
  await p.mouse.move(5, 5);
  assert.match(await bond.locator(".mk-glab").innerText(), /近 10 年/);
  noErrors(p); await close(p);
});

test("市场：油价的历史取不到时，退回今天的区间；取数用的 iframe 是隔离的（只能跑脚本，和本页不同源）", async () => {
  let p = await open({ hash: "#market" });
  await marketReady(p);
  const sb = await p.evaluate(() => new Promise((ok) => {
    const seen = new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.tagName === "IFRAME") { seen.disconnect(); ok(n.getAttribute("sandbox")); } });
    seen.observe(document.body, { childList: true });
    LaiCaiMarket.refresh(true);
  }));
  assert.equal(sb, "allow-scripts", "iframe 没有隔离");
  await p.waitForFunction(() => !/正在/.test(document.getElementById("mkStatus").textContent));
  noErrors(p); await close(p);
  p = await open({ hash: "#market", market: { oilDown: true } });
  await marketReady(p);
  const c = p.locator("#marketPage .mk-card", { has: p.locator('h3:text-is("布伦特原油")') });
  assert.equal(await c.locator(".mk-hist").count(), 0);
  assert.match(await c.innerText(), /今天的区间里的位置/);
  noErrors(p); await close(p);
});

test("市场：断网时用上次存下的数字，并说明不是最新的", async () => {
  const p = await open({ hash: "#market" });
  await marketReady(p);
  const ctx = p.context();
  await ctx.unrouteAll();
  await ctx.route(/qt\.gtimg\.cn|ifzq\.gtimg\.cn|finance\.qq\.com|eastmoney\.com|er-api|frankfurter/, (r) => r.abort());
  await p.click("#mkRefresh");
  await p.waitForFunction(() => /更新于/.test(document.getElementById("mkStatus").textContent) && !/正在/.test(document.getElementById("mkStatus").textContent));
  assert.match(await text(p, "mkStatus"), /有 5 项暂时取不到最新的/);
  assert.equal(await p.locator("#mkIndices .mk-idx").count(), 8, "旧数字没用上");
  assert.equal(await p.locator("#mkIndices .mk-spark svg").count(), 8, "旧的走势线也用上了");
  noErrors(p); await close(p);
});

test("手机上弹出的一层：后面的页面压暗，点开它的那块留在亮处；弹窗底色比卡片亮一档、阴影更深；点暗处收起；底部小窗从下面滑上来", async () => {
  const scrim = (p) => p.evaluate(() => Number(getComputedStyle(document.body, "::before").opacity));
  for (const scheme of ["light", "dark"]) {
    const p = await open({ now: "2026-12-08T15:05:39", vp: { width: 390, height: 844 }, scheme, touch: true });
    assert.equal(await scrim(p), 0, "没打开时不压暗");
    // 日历的一天：日历卡片在暗处上面，弹窗底色和卡片不一样
    await p.locator('.cal-day[data-date="2026-12-15"]').scrollIntoViewIfNeeded();
    await p.locator('.cal-day[data-date="2026-12-15"]').click(); await p.waitForTimeout(350);
    assert.equal(await scrim(p), 1, `${scheme} 打开日历小窗后压暗`);
    const st = await p.evaluate(() => {
      const cs = (el) => getComputedStyle(el);
      return { card: cs(document.getElementById("calCard")).backgroundColor, pop: cs(document.getElementById("calPop")).backgroundColor,
        cardZ: Number(cs(document.getElementById("calCard")).zIndex), scrimZ: Number(getComputedStyle(document.body, "::before").zIndex), shadow: cs(document.getElementById("calPop")).boxShadow };
    });
    assert.notEqual(st.pop, st.card, `${scheme} 弹窗和卡片一个颜色`);
    assert.ok(st.cardZ > st.scrimZ, "日历卡片要在暗处上面");
    // 底部入口不能被抬起来的日历卡片盖住（日历卡片一直延伸到屏幕底下）：入口那一条点得到的是入口自己，而且也压暗了
    const tab = await p.evaluate(() => {
      const nav = document.querySelector(".tabs-bottom"), r = nav.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { onTab: nav.contains(hit), visible: getComputedStyle(nav).display !== "none", dim: Number(getComputedStyle(nav, "::after").opacity) };
    });
    assert.ok(tab.visible && tab.onTab, `${scheme} 底部入口被盖住了`);
    assert.equal(tab.dim, 1, "底部入口没压暗");
    assert.equal(await p.evaluate(() => Number(getComputedStyle(document.querySelector(".topbar"), "::after").opacity)), 1, "顶栏没压暗");
    assert.match(st.shadow, /56px/, "弹窗阴影没加深");
    // 点暗处（顶上那一块，不在日历卡片里）收起，不会点到下面的东西
    const box = await p.locator("#calCard").boundingBox();
    await p.mouse.click(200, Math.max(70, box.y - 20)); await p.waitForTimeout(400);
    assert.equal(await p.locator("#calPop").isHidden(), true, "点暗处没收起");
    assert.equal(await scrim(p), 0);
    // 档案菜单：顶栏留在亮处
    await p.click("#profileBtn"); await p.waitForTimeout(300);
    assert.equal(await scrim(p), 1);
    assert.equal(await p.evaluate(() => Number(getComputedStyle(document.querySelector(".topbar"), "::after").opacity)), 0, "档案菜单打开时顶栏不压暗");
    await p.mouse.click(200, 600); await p.waitForTimeout(300);
    assert.equal(await p.locator("#profileMenu").isHidden(), true);
    // 口径说明：总览卡片留在亮处
    await p.click("#modeInfoBtn"); await p.waitForTimeout(300);
    assert.equal(await scrim(p), 1);
    assert.ok(await p.evaluate(() => Number(getComputedStyle(document.getElementById("hero")).zIndex) > Number(getComputedStyle(document.body, "::before").zIndex)));
    noErrors(p); await close(p);
  }
  // 动效：底部小窗从下面往上滑（开始时在原位下面）
  const p = await open({ now: "2026-12-08T15:05:39", vp: { width: 390, height: 844 }, touch: true, motion: true });
  await p.locator('.cal-day[data-date="2026-12-15"]').scrollIntoViewIfNeeded();
  await p.locator('.cal-day[data-date="2026-12-15"]').click();
  const kf = await p.evaluate(() => document.getElementById("calPop").getAnimations().map((a) => a.effect.getKeyframes()[0].transform).join("|"));
  assert.match(kf, /translateY\(28px\)/, kf);
  noErrors(p); await close(p);
});

test("主卡片底下没有「已赚出一顿火锅」那行；手机上逐月到手宽高 3:2；设置最底下有 GitHub 链接", async () => {
  let p = await open({ now: "2026-12-08T15:05:39", vp: { width: 390, height: 844 } });
  assert.equal(await p.locator("#motivator").count(), 0);
  assert.doesNotMatch(await p.locator("#hero").innerText(), /赚回来|已赚出/);
  const box = await p.locator("#monthlyChart").boundingBox();
  assert.ok(Math.abs(box.width / box.height - 1.5) < 0.02, `${box.width}×${box.height}`);
  await p.click("#settingsBtn");
  assert.equal(await p.locator('.sheet-foot a[href="https://github.com/AaronCaoZJ/Lai-Cai"]').count(), 1);
  noErrors(p); await close(p);
});

test("云图标全站一个样：顶栏的同步标记和档案菜单「登录同步…」用同一条轮廓", async () => {
  const p = await open({});
  await p.click("#profileBtn");
  const d = await p.evaluate(() => [document.querySelector(".cloud-mark path"), document.querySelector('#profileMenu [data-act="login"] svg path')].map((x) => x && x.getAttribute("d")));
  assert.ok(d[0] && d[1], JSON.stringify(d));
  assert.equal(d[0], d[1]);
  noErrors(p); await close(p);
});

test("间距：有底色的块内边距四边相同；账户分组离卡片左右下一样远，分组里最后一行到底边和左右一样远（手机、电脑）", async () => {
  const savings = { base: "CNY", kv: 3, updated: "2026-12-10T10:00:00", accounts: [
    { id: "a1", name: "招商银行", kind: "current", cur: "CNY", amount: 5000, history: { "2026-11-02": 4000, "2026-12-10": 5000 } },
    { id: "a2", name: "工商银行", kind: "current", cur: "CNY", amount: 82, history: { "2026-11-02": 82, "2026-12-10": 82 } },
    { id: "a3", name: "定期", kind: "fixed", cur: "CNY", amount: 100000, history: { "2026-12-10": 100000 } }] };
  for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    for (const hash of ["#income", "#savings", "#market"]) {
      const p = await open({ savings, hash, vp, now: "2026-12-17T15:20:00", prefs: { modules: { flow: true } } });
      if (hash === "#market") await marketReady(p);
      const bad = await p.evaluate(() => [...document.querySelectorAll(".page:not([hidden]) :is(.card, .tile, .event, .mk-card, .mk-idx, .cal-tile, .hero, .sav-hero)")]
        .filter((e) => e.checkVisibility() && !(e.classList.contains("event") && e.closest(".events") && getComputedStyle(e.closest(".events")).backgroundImage !== "none"))
        .map((e) => { const cs = getComputedStyle(e); return [e.className.split(" ").slice(0, 2).join("."), cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft]; })
        .filter(([, a, b, c, d]) => !(a === b && b === c && c === d)).map((x) => x.join(" ")));
      assert.deepEqual(bad, [], `${vp.width} ${hash} 内边距四边不一样`);
      if (hash === "#savings") {
        const g = await p.evaluate(() => {
          const card = document.getElementById("savAccTitle").closest("section").getBoundingClientRect();
          const grps = [...document.querySelectorAll(".sav-grp")].map((x) => x.getBoundingClientRect());
          const left = Math.min(...grps.map((r) => r.left)) - card.left, right = card.right - Math.max(...grps.map((r) => r.right)), bottom = card.bottom - Math.max(...grps.map((r) => r.bottom));
          // 分组里：最后一行的图标到分组底边、到分组左边
          const grp = document.querySelector(".sav-grp"), gr = grp.getBoundingClientRect(), ico = [...grp.querySelectorAll(".sav-acc-row")].pop().getBoundingClientRect();
          const rowPad = parseFloat(getComputedStyle([...grp.querySelectorAll(".sav-acc-row")].pop()).paddingBottom);
          return { left, right, bottom, inBottom: gr.bottom - (ico.bottom - rowPad), inLeft: parseFloat(getComputedStyle(grp).paddingLeft) };
        });
        assert.ok(Math.abs(g.left - g.right) <= 1 && Math.abs(g.left - g.bottom) <= 2, `${vp.width} 分组离卡片 左 ${g.left} 右 ${g.right} 下 ${g.bottom}`);
        assert.ok(Math.abs(g.inBottom - g.inLeft) <= 4, `${vp.width} 分组里最后一行到底边 ${g.inBottom}，左边 ${g.inLeft}`);
      }
      noErrors(p); await close(p);
    }
  }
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
