// 「市场」页测试用的假数据：格式和真实接口一样（腾讯行情、腾讯日线、东方财富数据中心、主站估值转发），
// 数字是编的，挑成能算出确定结果的样子（比如沪深 300 去年最后一天 4000、现在 4100 → 今年 +2.5%）。
// 真实接口的连通性和格式另用 tests/market/live.js 检查（要联网，不在 npm test 里）。
// 腾讯行情真实返回的是 GBK 编码；这里只放 ASCII（GBK 和 UTF-8 一样），名字由页面自己的配置给，不从行情里读。

const DAY = 86400e3;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const TODAY = Date.parse("2026-12-02T00:00:00Z");
function weekdays(from, to) {   // 从旧到新
  const out = [];
  for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += DAY) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && d !== 6) out.push(iso(t));
  }
  return out;
}
const months = (n) => Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(2026, 10 - i, 1)); return iso(d.getTime()); });   // 2026-11 起往前

// 指数：现在的价、去年最后一个交易日的收盘价、今年其余日子的收盘价、今日涨跌、时间
const IDX = {
  sh000001: [3667.76, 3600, 3650, 0.4, "20261202161427"],
  sh000300: [4100, 4000, 4050, -0.15, "20261202161409"],
  sz399006: [2484.3, 3200, 2500, 0.62, "20261202161448"],
  sh000688: [1397.74, 1344, 1390, 1.9, "20261202161400"],
  hkHSI: [22663.35, 25630.54, 23000, -0.6, "2026/12/02 16:08:32"],
  hkHSTECH: [3540.35, 5515, 3600, -1.3, "2026/12/02 16:08:32"],
  "us.INX": [7404.2, 6845.5, 7300, 0.81, "2026-12-01 16:50:35"],
  "us.IXIC": [24800.05, 23242, 24500, 1.31, "2026-12-01 17:15:59"],
};
const USDCNY = [6.65, 7.0, 6.8];   // 现在、去年底、今年 → 美元兑人民币今年 −5%，人民币升值约 5.3%

function quoteText(codes) {
  return codes.map((c) => {
    if (c === "hf_OIL") return `v_hf_OIL="96.33,1.62,96.29,96.30,96.55,94.62,20:27:04,94.79,94.63,0,4,2,2026-12-02,Brent";`;
    if (c === "whUSDCNY") {
      const f = Array(22).fill("0");
      Object.assign(f, { 0: "310", 1: "USDCNY", 2: "USDCNY", 3: String(USDCNY[0]), 13: "-0.04", 21: "2026-12-02" });
      return `v_whUSDCNY="${f.join("~")}";`;
    }
    const x = IDX[c];
    if (!x) return `v_pv_none_match="1";`;
    const f = Array(50).fill("0");
    Object.assign(f, { 0: "1", 1: c, 2: c, 3: String(x[0]), 4: String(x[0]), 30: x[4], 32: String(x[3]) });
    return `v_${c}="${f.join("~")}";`;
  }).join("\n");
}
function klineJSON(code) {
  const us = code.startsWith("us.");
  const days = weekdays(iso(TODAY - 440 * DAY), us ? "2026-12-01" : "2026-12-02").slice(-300);
  const [, base, year] = code === "whUSDCNY" ? [0, USDCNY[1], USDCNY[2]] : IDX[code];
  const rows = days.map((d) => [d, "0", String(d < "2026-01-01" ? base : year), "0", "0", "0"]);
  return JSON.stringify({ code: 0, msg: "", data: { [code]: { [code.startsWith("wh") ? "day" : "qfqday"]: rows } } });
}

// 东方财富：按 reportName 编数据，按 pageSize / pageNumber 分页（和真接口一样，倒序）
function dcRows(report, filter) {
  const daily = (fn) => weekdays("2016-12-02", "2026-12-02").reverse().map(fn);
  switch (report) {
    case "RPTA_WEB_TREASURYYIELD":   // 中国：现在 1.50 是 10 年最低；美国：最新一天还没出（null），前一天 5.00 是最高
      return daily((d, i) => ({ SOLAR_DATE: d + " 00:00:00", EMM00166466: i === 0 ? 1.5 : 1.6 + (i % 200) / 100, EMG00001310: i === 0 ? null : i === 1 ? 5.0 : 1.5 + (i % 300) / 100 }));
    case "RPTA_RZRQ_LSHJ":           // 融资余额占流通市值：现在 2.45%，比过去都高
      return daily((d, i) => ({ DIM_DATE: d + " 00:00:00", RZYE: i === 0 ? 2187029683423 : 1.5e12, RZYEZB: i === 0 ? 2.45 : 1.8 + (i % 50) / 100 }));
    case "RPT_ECONOMY_PMI":          // 连续 2 个月低于 50
      return months(121).map((m, i) => ({ REPORT_DATE: m + " 00:00:00", MAKE_INDEX: [49.4, 49.3, 50.2][i] ?? 50.5 }));
    case "RPT_ECONOMY_CPI":
      return months(121).slice(1).map((m, i) => ({ REPORT_DATE: m + " 00:00:00", NATIONAL_SAME: i === 0 ? 0.7 : 2 }));
    case "RPT_ECONOMY_PPI":
      return months(121).slice(1).map((m, i) => ({ REPORT_DATE: m + " 00:00:00", BASE_SAME: i === 0 ? 5.7 : 0 }));
    case "RPT_ECONOMY_CURRENCY_SUPPLY":
      return months(121).slice(1).map((m, i) => ({ REPORT_DATE: m + " 00:00:00", CURRENCY_SAME: i === 0 ? 4.4 : 6, BASIC_CURRENCY_SAME: i === 0 ? 7.1 : 8 }));
    case "RPTA_WEB_RATE":            // 2025 年 5 月从 3.10 降到 3.00，之后没变
      return months(25).map((m, i) => { const d = m.slice(0, 8) + "20"; return { TRADE_DATE: d + " 00:00:00", LPR1Y: d >= "2025-05-20" ? 3 : 3.1, LPR5Y: d >= "2025-05-20" ? 3.5 : 3.6 }; });
    case "RPT_ECONOMICVALUE_USA": {
      const id = (String(filter).match(/"(\w+)"/) || [])[1];
      const series = {
        EMG00342250: [null, 4, 4, 4, 3.75, 3.75],               // 2026-12（还没公布）、11、10、9 月 4.00，8 月 3.75 → 9 月加息
        EMG00000733: [null, null, 3.7, 3.4],                    // 10 月没出（停摆），9 月 3.7
        EMG00001039: [null, 4.1, 4.2, 4.2, 4.3, 4.3, 4.3, 4.3], // 11 月还没公布
        EMG00002790: [null, 55.4, 54],
        EMG00152118: [null, 165, 120],
      }[id] || [];
      return series.map((v, i) => { const d = new Date(Date.UTC(2026, 11 - i, 1)); const m = iso(d.getTime()); return { REPORT_DATE: m + " 00:00:00", PUBLISH_DATE: m.slice(0, 8) + "10 00:00:00", VALUE: v }; })
        .concat(months(100).slice(series.length).map((m) => ({ REPORT_DATE: m + " 00:00:00", PUBLISH_DATE: m + " 00:00:00", VALUE: 2 })));
    }
    default: return null;
  }
}

const VALUATION = {
  as_of: "2026-12-02", source: "蛋卷基金 danjuanfunds.com",
  items: [
    { code: "SH000300", name: "沪深300", pe: 13.64, pe_pct: 69.9, pb: 1.354, pb_pct: 25.3, dy: 2.95, roe: 9.9, since: "2016-08-17", as_of: "2026-12-02" },
    { code: "SH000905", name: "中证500", pe: 27.98, pe_pct: 61.3, pb: 2.049, pb_pct: 60.6, dy: 1.66, roe: 7.3, since: "2016-08-17", as_of: "2026-12-02" },
    { code: "SZ399006", name: "创业板指", pe: 27.95, pe_pct: 7.8, pb: 3.933, pb_pct: 18.5, dy: 1.26, roe: 14.1, since: "2016-08-17", as_of: "2026-12-02" },
    { code: "SH000688", name: "科创50", pe: 103.9, pe_pct: 77.5, pb: 6.997, pb_pct: 79.8, dy: 0.27, roe: 6.7, since: "2019-12-31", as_of: "2026-12-02" },
    { code: "SH000922", name: "中证红利", pe: 9.26, pe_pct: 88, pb: 0.9, pb_pct: 61, dy: 4.43, roe: 9.7, since: "2016-08-17", as_of: "2026-12-02" },
    { code: "HKHSI", name: "恒生指数", pe: 10.23, pe_pct: 42.6, pb: 1.036, pb_pct: 36.7, dy: 3.64, roe: 10.1, since: "2016-08-16", as_of: "2026-12-01" },
    { code: "HKHSTECH", name: "恒生科技", pe: 16.76, pe_pct: 2.1, pb: 1.805, pb_pct: 0.7, dy: 1.33, roe: 10.8, since: "2020-07-27", as_of: "2026-12-02" },
    { code: "SP500", name: "标普500", pe: 22.87, pe_pct: 25.3, pb: 5.168, pb_pct: 85.4, dy: 1.09, roe: 22.6, since: "2016-08-16", as_of: "2026-12-01" },
    { code: "NDX", name: "纳指100", pe: 25.97, pe_pct: 19.8, pb: 8.042, pb_pct: 57.4, dy: 0.51, roe: 31, since: "2016-08-15", as_of: "2026-12-01" },
  ],
};

// 在浏览器 context 上装好这些接口。返回 hits：每类接口被请求了几次（测缓存用）
// klineDown：这几个代码的日线一直取不到（测「走势暂时取不到」）；klineSlow：这几个代码的日线晚 ms 毫秒才回
async function routeMarket(ctx, { offline = false, klineDown = [], klineSlow = {}, oilDown = false } = {}) {
  const hits = { qt: 0, kline: 0, dc: 0, valuation: 0 };
  const cors = { "access-control-allow-origin": "*" };
  await ctx.route(/qt\.gtimg\.cn/, (r) => {
    hits.qt++;
    if (offline) return r.abort();
    const codes = decodeURIComponent(new URL(r.request().url()).pathname.replace(/^\/q=/, "")).split(",");   // 网址是 qt.gtimg.cn/q=代码,代码
    r.fulfill({ contentType: "text/html; charset=GBK", headers: cors, body: quoteText(codes) });
  });
  await ctx.route(/web\.ifzq\.gtimg\.cn|proxy\.finance\.qq\.com/, (r) => {
    hits.kline++;
    if (offline) return r.abort();
    const code = new URL(r.request().url()).searchParams.get("param").split(",")[0];
    if (klineDown.includes(code)) return r.abort();
    const send = () => r.fulfill({ contentType: "application/json", headers: cors, body: klineJSON(code) }).catch(() => {});
    if (klineSlow[code]) setTimeout(send, klineSlow[code]); else send();
  });
  // 新浪的布伦特原油日线：var _OIL=([{date, close, …}]);（页面在隔离的 iframe 里用 <script> 读）
  await ctx.route(/stock2\.finance\.sina\.com\.cn/, (r) => {
    hits.oil = (hits.oil || 0) + 1;
    if (offline || oilDown) return r.abort();
    const rows = weekdays("2016-12-01", "2026-12-01").map((d, i) => ({ date: d, open: "0", high: "0", low: "0", close: (60 + 30 * Math.sin(i / 180)).toFixed(2), volume: "0", position: "0", s: "0" }));
    r.fulfill({ contentType: "application/javascript; charset=GBK", body: `/*<script>location.href='//sina.com';</script>*/\nvar _OIL=(${JSON.stringify(rows)});` });
  });
  await ctx.route(/datacenter-web\.eastmoney\.com/, (r) => {
    hits.dc++;
    if (offline) return r.abort();
    const q = new URL(r.request().url()).searchParams;
    const rows = dcRows(q.get("reportName"), q.get("filter"));
    if (!rows) return r.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify({ success: false, message: "报表配置不存在", code: 9501 }) });
    const size = Number(q.get("pageSize")), page = Number(q.get("pageNumber"));
    const body = { success: true, code: 0, message: "ok", result: { pages: Math.ceil(rows.length / size), count: rows.length, data: rows.slice((page - 1) * size, page * size) } };
    r.fulfill({ contentType: "text/plain;charset=UTF-8", headers: cors, body: JSON.stringify(body) });
  });
  await ctx.route("**/api/laicai/market/valuation", (r) => {
    hits.valuation++;
    if (offline) return r.abort();
    r.fulfill({ contentType: "application/json", body: JSON.stringify(VALUATION) });
  });
  return hits;
}

module.exports = { routeMarket, VALUATION };
