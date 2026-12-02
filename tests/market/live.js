#!/usr/bin/env node
/*
 * 「市场」页的真实接口检查（要联网，不在 npm test 里）：npm run test:market-live
 * 在真浏览器里打开「市场」，请求真实的腾讯行情、东方财富和主站估值转发，看每一块是不是都取到了数、格式有没有变。
 * 这些都是没有文档的公开接口，随时可能改字段或停用；每周跑一次，哪块失败就换那块的数据源。
 * 估值走线上主站（https://caozhijun.top/api/laicai/market/valuation），可用 LAICAI_VALUATION_URL 换成别的地址。
 * 有 HTTPS_PROXY 时浏览器走这个代理。
 */
const { chromium } = require("playwright");
const { startServer } = require("../ui/server");

const VALUATION = process.env.LAICAI_VALUATION_URL || "https://caozhijun.top/api/laicai/market/valuation";

(async () => {
  const server = await startServer();
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: "127.0.0.1" } } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route("**/api/laicai/market/valuation", async (r) => {
    try { r.fulfill({ response: await r.fetch({ url: VALUATION }) }); } catch (e) { r.abort(); }
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${server.url}/index.html?nosw#market`);
  await page.waitForFunction(() => /更新于/.test(document.getElementById("mkStatus").textContent), null, { timeout: 90000 });
  const r = await page.evaluate(() => {
    const t = (id) => document.getElementById(id).innerText.replace(/\s+/g, " ").trim();
    const fails = [...document.querySelectorAll("#marketPage .mk-fail")].map((e) => e.closest("[id]").id + "：" + e.textContent);
    const cards = [...document.querySelectorAll("#marketPage .mk-card")].map((c) => c.querySelector("h3").textContent + " = " + c.querySelector(".mk-value b").textContent + "（" + c.querySelector(".mk-date").textContent + "）");
    return { status: t("mkStatus"), fails, temps: t("mkTemps"), lines: t("mkLines"), idx: document.querySelectorAll("#mkIndices .mk-idx").length, valRows: document.querySelectorAll("#mkVal tbody tr").length, cards };
  });
  console.log("状态：" + r.status);
  console.log("估值温度：" + r.temps);
  console.log("三句话：" + r.lines);
  console.log(`指数 ${r.idx} 个，估值表 ${r.valRows} 行，指标卡片 ${r.cards.length} 张：`);
  for (const c of r.cards) console.log("  " + c);
  const problems = r.fails.concat(errors);
  if (r.idx !== 8) problems.push(`指数只有 ${r.idx} 个`);
  if (r.valRows !== 9) problems.push(`估值表只有 ${r.valRows} 行`);
  if (r.cards.length < 14) problems.push(`指标卡片只有 ${r.cards.length} 张`);
  await browser.close();
  await server.close();
  if (problems.length) { console.log("\n有问题：\n  " + problems.join("\n  ")); process.exit(1); }
  console.log("\n全部取到");
})();
