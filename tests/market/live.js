#!/usr/bin/env node
/*
 * 「市场」页的真实接口检查（要联网，不在 npm test 里）：npm run test:market-live
 * 在真浏览器里打开「市场」，请求真实的腾讯行情、东方财富和新浪期货（油价历史），看每一块是不是都取到了数、格式有没有变。
 * 这些都是没有文档的公开接口，随时可能改字段或停用；每周跑一次，哪块失败就换那块的数据源。
 * 有 HTTPS_PROXY 时浏览器走这个代理。
 */
const { chromium } = require("playwright");
const { startServer } = require("../ui/server");

(async () => {
  const server = await startServer();
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: "127.0.0.1" } } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${server.url}/index.html?nosw#market`);
  await page.waitForFunction(() => /更新于/.test(document.getElementById("mkStatus").textContent), null, { timeout: 90000 });
  const r = await page.evaluate(() => {
    const t = (id) => document.getElementById(id).innerText.replace(/\s+/g, " ").trim();
    const fails = [...document.querySelectorAll("#marketPage .mk-fail")].map((e) => e.closest("[id]").id + "：" + e.textContent);
    const cards = [...document.querySelectorAll("#marketPage .mk-card")].map((c) => c.querySelector("h3").textContent + " = " + c.querySelector(".mk-value b").textContent + "（" + c.querySelector(".mk-date").textContent + "）");
    return { status: t("mkStatus"), fails, lines: t("mkLines"), idx: document.querySelectorAll("#mkIndices .mk-idx").length, spark: document.querySelectorAll("#mkIndices .mk-spark svg").length, hist: document.querySelectorAll("#marketPage .mk-card .mk-hist").length, cards };
  });
  console.log("状态：" + r.status);
  console.log("三句话：" + r.lines);
  console.log(`指数 ${r.idx} 个（有走势线的 ${r.spark} 个），指标卡片 ${r.cards.length} 张（有历史走势的 ${r.hist} 张）：`);
  for (const c of r.cards) console.log("  " + c);
  const problems = r.fails.concat(errors);
  if (r.idx !== 8) problems.push(`指数只有 ${r.idx} 个`);
  if (r.spark !== 8) problems.push(`有走势线的指数只有 ${r.spark} 个`);
  if (r.cards.length < 14) problems.push(`指标卡片只有 ${r.cards.length} 张`);
  if (r.hist < 14) problems.push(`有历史走势的指标卡只有 ${r.hist} 张（油价的历史取不到？）`);
  await browser.close();
  await server.close();
  if (problems.length) { console.log("\n有问题：\n  " + problems.join("\n  ")); process.exit(1); }
  console.log("\n全部取到");
})();
