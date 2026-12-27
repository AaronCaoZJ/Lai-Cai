/*
 * 来财 · 市场体温计（「市场」入口）
 *
 * 每次打开「市场」时取数，数字全部来自公开接口，不经过 AI，也不做推荐：
 *   腾讯行情 qt.gtimg.cn              指数、美元/人民币、布伦特原油的最新价（GBK 编码）
 *   腾讯日线 proxy.finance.qq.com      指数和汇率近 300 个交易日的收盘价 → 今年涨跌、近一年走势线
 *            （旧地址 web.ifzq.gtimg.cn 大约一半的回答不带跨站许可头，浏览器会拦下；只在新地址取不到时备用）
 *   东方财富数据中心 datacenter-web    中美 10 年国债、中国 PMI / CPI / PPI / M1 / M2、LPR、两融，美国宏观
 *   新浪期货 stock2.finance.sina.com.cn 布伦特原油近 10 年的日线（只给 <script> 用，放在隔离的 iframe 里取，见 sandboxedVar）
 * 结果存进 localStorage，过期才重取（行情 5 分钟，其余 6 小时），所以切来切去不会反复请求。
 *
 * 「现在怎么理解」由下面 IND 表里固定的规则写出来：同样的数字永远得到同样的话，规则一眼能看全。
 * 规则是常识性的经验线（比如 PMI 以 50 为界），不是预测，也不是买卖建议。
 */
(function () {
  "use strict";

  const LS = "laicai.market.v1";
  const QT = "https://qt.gtimg.cn/q=";
  const KL = ["https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=", "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param="];
  const DC = "https://datacenter-web.eastmoney.com/api/data/v1/get";
  const OIL_HIST = "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_OIL=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=OIL";
  const MIN = 60e3, HOUR = 3600e3;

  const INDICES = [
    { code: "sh000001", name: "上证指数", mk: "A股" },
    { code: "sh000300", name: "沪深300", mk: "A股" },
    { code: "sz399006", name: "创业板指", mk: "A股" },
    { code: "sh000688", name: "科创50", mk: "A股" },
    { code: "hkHSI", name: "恒生指数", mk: "港股" },
    { code: "hkHSTECH", name: "恒生科技", mk: "港股" },
    { code: "us.INX", name: "标普500", mk: "美股" },
    { code: "us.IXIC", name: "纳斯达克", mk: "美股" },
  ];
  const US = {   // 东方财富「美国经济数据」的指标编号
    fed: "EMG00342250", cpi: "EMG00000733", unemp: "EMG00001039", pmi: "EMG00002790", nfp: "EMG00152118",
  };

  // ─── 小工具 ───────────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const num = (v) => (v === null || v === undefined || v === "" || !isFinite(Number(v)) ? null : Number(v));
  const f = (v, d = 2) => (v === null ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
  // 带正负号；四舍五入以后是 0 的不带（不写「−0.0%」）
  const sign = (v, d = 2) => { if (v === null) return "—"; const t = f(Math.abs(v), d); return (Number(t.replace(/,/g, "")) === 0 ? "" : v > 0 ? "+" : "−") + t; };
  const pctTxt = (v, d = 1) => (v === null ? "—" : sign(v, d) + "%");
  // 涨跌的方向跟着写出来的数走：「+」涨（红）、「−」跌（绿），0、持平、取不到是灰的；不管好坏
  const chgEl = (txt, cls = "mk-chg") => { const e = h("span", cls, txt); e.dataset.dir = /^\+/.test(txt) ? "up" : /^−/.test(txt) ? "down" : "flat"; return e; };
  const ymd = (s) => String(s || "").slice(0, 10);
  const md = (s) => { const m = ymd(s).match(/^(\d{4})-(\d\d)-(\d\d)$/); return m ? `${Number(m[2])} 月 ${Number(m[3])} 日` : ymd(s); };
  const ym = (s) => { const m = ymd(s).match(/^(\d{4})-(\d\d)/); return m ? `${m[1]} 年 ${Number(m[2])} 月` : ymd(s); };
  function rank(arr, v) {   // v 在 arr 里的分位（0–100）：比它低的占多少
    if (!arr.length || v === null) return null;
    let lo = 0, eq = 0;
    for (const x of arr) { if (x < v) lo++; else if (x === v) eq++; }
    return ((lo + eq / 2) / arr.length) * 100;
  }
  const yearsAgo = (dateStr, n) => { const d = new Date(ymd(dateStr) + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() - n); return d.toISOString().slice(0, 10); };

  // ─── 取数和缓存 ───────────────────────────────────────────────────────────
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(LS) || "{}") || {}; } catch (e) { cache = {}; }
  function saveCache() {
    try { localStorage.setItem(LS, JSON.stringify(cache)); } catch (e) { /* 存不下就算了，下次再取 */ }
  }
  async function fetchWithTimeout(url, ms = 15000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal, credentials: "omit" });
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
      return r;
    } finally { clearTimeout(t); }
  }
  const getJSON = async (url) => (await fetchWithTimeout(url)).json();
  // key 的数据没过期就直接用；过期了重取，重取失败时仍用旧的（标 stale）
  async function cached(key, maxAge, load, force) {
    const c = cache[key];
    if (c && !force && Date.now() - c.t < maxAge) return c.v;
    try {
      const v = await load();
      cache[key] = { t: Date.now(), v };
      saveCache();
      return v;
    } catch (e) {
      if (c) return Object.assign(Array.isArray(c.v) ? c.v.slice() : Object.assign({}, c.v), { stale: true });
      throw e;
    }
  }

  async function dc(report, opt) {
    const p = new URLSearchParams({
      reportName: report, columns: opt.columns || "ALL", sortColumns: opt.sort, sortTypes: "-1",
      pageSize: String(opt.size || 500), pageNumber: String(opt.page || 1), source: "WEB", client: "WEB",
    });
    if (opt.filter) p.set("filter", opt.filter);
    const j = await getJSON(`${DC}?${p}`);
    if (!j || !j.success || !j.result) throw new Error((j && j.message) || "东方财富没有返回数据");
    return j.result;
  }
  async function dcAll(report, opt, maxPages = 6) {   // 按日期倒序分页取完（一页最多 500 行）
    const first = await dc(report, opt);
    const pages = Math.min(first.pages || 1, maxPages);
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => dc(report, Object.assign({}, opt, { page: i + 2 }))));
    return first.data.concat(...rest.map((r) => r.data));
  }

  // 只能用 <script> 读的数据（回的是「var 变量=[…]」）：放进隔离的 iframe（sandbox 只允许跑脚本，和本页不同源，
  // 碰不到本页和本机存的东西，包括登录同步的钥匙）里加载，取到以后只把 [日期, 收盘价] 传回来，这边再逐条检查格式
  function sandboxedRows(url, name, ms = 15000) {
    return new Promise((resolve, reject) => {
      const f = document.createElement("iframe"), tok = Math.random().toString(36).slice(2);
      f.setAttribute("sandbox", "allow-scripts");
      f.setAttribute("aria-hidden", "true");
      f.tabIndex = -1;
      f.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
      const post = (body) => `parent.postMessage(${body},"*")`;
      f.srcdoc = `<script src="${url}" onerror='${post(`{tok:"${tok}",err:1}`)}'><\/script>` +
        `<script>try{var d=window[${JSON.stringify(name)}];${post(`{tok:"${tok}",rows:(d||[]).map(function(r){return [String(r.date),Number(r.close)]})}`)}}catch(e){${post(`{tok:"${tok}",err:1}`)}}<\/script>`;
      const done = (v, e) => { clearTimeout(t); removeEventListener("message", on); f.remove(); if (e) reject(e); else resolve(v); };
      const on = (e) => {
        if (e.source !== f.contentWindow || !e.data || e.data.tok !== tok) return;
        if (e.data.err || !Array.isArray(e.data.rows)) return done(null, new Error("取不到"));
        const rows = e.data.rows.slice(-4000).filter((r) => Array.isArray(r) && /^\d{4}-\d\d-\d\d$/.test(r[0]) && isFinite(r[1]) && r[1] > 0);
        if (rows.length < 10) return done(null, new Error("没有日线"));
        done(rows);
      };
      const t = setTimeout(() => done(null, new Error("超时")), ms);
      addEventListener("message", on);
      document.body.appendChild(f);
    });
  }

  // 腾讯行情：v_代码="字段~字段~…"; （布伦特油价 hf_OIL 是逗号分隔）
  async function quotes(codes) {
    const buf = await (await fetchWithTimeout(QT + codes.join(","))).arrayBuffer();
    let text;
    try { text = new TextDecoder("gbk").decode(buf); } catch (e) { text = new TextDecoder().decode(buf); }
    const out = {};
    for (const m of text.matchAll(/v_([\w.]+)="([^"]*)"/g)) out[m[1]] = m[1].startsWith("hf_") ? m[2].split(",") : m[2].split("~");
    return out;
  }
  async function kline(code, n = 300) {
    const q = `${code},day,,,${n},${code.startsWith("wh") ? "" : "qfq"}`;
    const j = await getJSON(KL[0] + q).catch(() => getJSON(KL[1] + q));
    const d = j && j.data && j.data[code];
    const rows = d && (d.qfqday || d.day);
    if (!rows || !rows.length) throw new Error("没有日线");
    return rows.map((r) => [r[0], Number(r[2])]).filter((r) => isFinite(r[1]));
  }
  // 日线 → 近一年的走势点（最后一点换成最新行情；点太多就隔几天取一个，首尾和最高最低都留着）
  function sparkOf(rows, last, time) {
    const from = yearsAgo(rows[rows.length - 1][0], 1);
    let pts = rows.filter((r) => r[0] > from).map((r) => [r[0], r[1]]);
    const qd = String(time || "").replace(/\D/g, "").slice(0, 8), qDate = qd.length === 8 ? `${qd.slice(0, 4)}-${qd.slice(4, 6)}-${qd.slice(6, 8)}` : "";
    if (last !== null && pts.length) {
      if (qDate && qDate > pts[pts.length - 1][0]) pts.push([qDate, last]); else pts[pts.length - 1] = [pts[pts.length - 1][0], last];
    }
    return thin(pts, 130);
  }
  function thin(pts, max) {
    if (pts.length <= max) return pts;
    const step = Math.ceil(pts.length / max), keep = new Set([0, pts.length - 1]);
    let hi = 0, lo = 0;
    pts.forEach((p, i) => { if (p[1] > pts[hi][1]) hi = i; if (p[1] < pts[lo][1]) lo = i; });
    keep.add(hi); keep.add(lo);
    return pts.filter((p, i) => i % step === 0 || keep.has(i));
  }
  // 日线 → 今年涨跌（相对去年最后一个交易日）、52 周高低
  function stats(rows, last) {
    const lastDate = rows[rows.length - 1][0];
    const year = lastDate.slice(0, 4);
    const base = [...rows].reverse().find((r) => r[0] < `${year}-01-01`);
    const from = yearsAgo(lastDate, 1);
    const closes = rows.filter((r) => r[0] > from).map((r) => r[1]).concat(last === null ? [] : [last]);
    return { ytd: base && last !== null ? (last / base[1] - 1) * 100 : null, hi: Math.max(...closes), lo: Math.min(...closes) };
  }

  const loaders = {
    // 指数、汇率、油价（行情 5 分钟，日线 6 小时）
    // onPart：报价到了、每个日线到了都先交一版出去画（不用等最慢的那个）
    async prices(force, onPart) {
      const codes = INDICES.map((x) => x.code).concat(["whUSDCNY"]);
      const ks = codes.map(() => undefined);   // undefined = 还在取，null = 取不到
      let q = null;
      const build = () => {
        const qq = q || {};
        const idx = INDICES.map((x, i) => {
          const r = qq[x.code] || [];
          const rows = ks[i];
          const last = num(r[3]) ?? (rows ? rows[rows.length - 1][1] : null);
          const s = rows ? stats(rows, last) : { ytd: null, hi: null, lo: null };
          const time = r[30] || (rows ? rows[rows.length - 1][0] : "");
          return Object.assign({}, x, { last, chg: num(r[32]), time, kl: rows ? "ok" : rows === null ? "fail" : "wait",
            spark: rows ? sparkOf(rows, last, r[30]) : null, ...s });
        });
        const fx = qq.whUSDCNY || [];
        const fxRows = ks[INDICES.length] || null;
        const fxLast = num(fx[3]) ?? (fxRows ? fxRows[fxRows.length - 1][1] : null);
        const oil = qq.hf_OIL || [];
        return {
          idx,
          fx: { last: fxLast, chg: num(fx[13]), date: fx[21] || (fxRows ? fxRows[fxRows.length - 1][0] : ""), rows: fxRows, ...(fxRows ? stats(fxRows, fxLast) : {}) },
          oil: { last: num(oil[0]), chg: num(oil[1]), hi: num(oil[4]), lo: num(oil[5]), prev: num(oil[7]), date: oil[12] || "", time: oil[6] || "" },
          stale: !q || !!q.stale, loading: ks.some((k) => k === undefined),
        };
      };
      const again = (code) => kline(code).catch(() => new Promise((ok) => setTimeout(ok, 1500)).then(() => kline(code)));
      const kp = codes.map((code, i) => cached("k:" + code, 6 * HOUR, () => again(code), force)
        .then((rows) => { ks[i] = rows; }, () => { ks[i] = null; })
        .then(() => { if (q && onPart) onPart(build()); }));
      try { q = await cached("quotes", 5 * MIN, () => quotes(codes.concat(["hf_OIL"])), force); } catch (e) { q = null; }
      if (q && onPart) onPart(build());
      await Promise.all(kp);
      if (!q && ks.every((k) => !k)) throw new Error("行情取不到");
      return build();
    },
    // 布伦特原油：近 10 年的日线（旧→新）
    async oil(force) {
      return cached("oil", 6 * HOUR, async () => {
        const from = yearsAgo(new Date(Date.now() + 8 * HOUR).toISOString(), 10);
        return { rows: (await sandboxedRows(OIL_HIST, "_OIL")).filter((r) => r[0] >= from) };
      }, force);
    },
    // 中美 10 年国债：近 10 年每天的收益率
    async bonds(force) {
      return cached("bonds", 6 * HOUR, async () => {
        const from = yearsAgo(new Date(Date.now() + 8 * HOUR).toISOString(), 10);
        const rows = await dcAll("RPTA_WEB_TREASURYYIELD", { columns: "SOLAR_DATE,EMM00166466,EMG00001310", sort: "SOLAR_DATE", filter: `(SOLAR_DATE>='${from}')` });
        const series = (k) => rows.filter((r) => num(r[k]) !== null).map((r) => [ymd(r.SOLAR_DATE), num(r[k])]);
        return { cn: series("EMM00166466"), us: series("EMG00001310") };
      }, force);
    },
    // 两融：融资余额和它占 A 股流通市值的比例，近 10 年每天
    async margin(force) {
      return cached("margin", 6 * HOUR, async () => {
        const from = yearsAgo(new Date(Date.now() + 8 * HOUR).toISOString(), 10);
        const rows = await dcAll("RPTA_RZRQ_LSHJ", { columns: "DIM_DATE,RZYE,RZYEZB", sort: "DIM_DATE", filter: `(DIM_DATE>='${from}')` });
        return { rows: rows.filter((r) => num(r.RZYEZB) !== null).map((r) => [ymd(r.DIM_DATE), num(r.RZYE), num(r.RZYEZB)]) };
      }, force);
    },
    // 中国月度宏观（近 10 年）
    async china(force) {
      return cached("china", 6 * HOUR, async () => {
        const month = (report, cols) => dc(report, { columns: "REPORT_DATE," + cols, sort: "REPORT_DATE", size: 121 }).then((r) => r.data);
        const [pmi, cpi, ppi, money, lpr] = await Promise.all([
          month("RPT_ECONOMY_PMI", "MAKE_INDEX"), month("RPT_ECONOMY_CPI", "NATIONAL_SAME"), month("RPT_ECONOMY_PPI", "BASE_SAME"),
          month("RPT_ECONOMY_CURRENCY_SUPPLY", "CURRENCY_SAME,BASIC_CURRENCY_SAME"),
          dc("RPTA_WEB_RATE", { columns: "TRADE_DATE,LPR1Y,LPR5Y", sort: "TRADE_DATE", size: 130 }).then((r) => r.data),
        ]);
        const s = (rows, k, dk = "REPORT_DATE") => rows.filter((r) => num(r[k]) !== null).map((r) => [ymd(r[dk]), num(r[k])]);
        return { pmi: s(pmi, "MAKE_INDEX"), cpi: s(cpi, "NATIONAL_SAME"), ppi: s(ppi, "BASE_SAME"), m1: s(money, "CURRENCY_SAME"), m2: s(money, "BASIC_CURRENCY_SAME"), lpr: s(lpr, "LPR1Y", "TRADE_DATE"), lpr5: s(lpr, "LPR5Y", "TRADE_DATE") };
      }, force);
    },
    // 美国月度宏观（近 10 年）
    async usa(force) {
      return cached("usa", 6 * HOUR, async () => {
        const out = {};
        await Promise.all(Object.entries(US).map(async ([k, id]) => {
          const r = await dc("RPT_ECONOMICVALUE_USA", { columns: "REPORT_DATE,PUBLISH_DATE,VALUE", sort: "REPORT_DATE", size: 130, filter: `(INDICATOR_ID="${id}")` });
          out[k] = r.data.filter((x) => num(x.VALUE) !== null).map((x) => [ymd(x.REPORT_DATE), num(x.VALUE), ymd(x.PUBLISH_DATE)]);
        }));
        return out;
      }, force);
    },
  };

  // ─── 规则：数字 → 「现在怎么理解」 ────────────────────────────────────────
  // level：low / mid / high（只表示数字在高处还是低处，写在右上角的灰色小标签里，不上颜色；好坏要看指标，写在 text 里）
  const band = (p, lo = 20, hi = 80) => (p === null ? "mid" : p < lo ? "low" : p > hi ? "high" : "mid");
  const histWord = (p) => (p === null ? "" : p < 10 ? "接近近 10 年最低" : p < 20 ? "处在近 10 年的低位" : p > 90 ? "接近近 10 年最高" : p > 80 ? "处在近 10 年的高位" : "处在近 10 年的中间");
  // 最近一次变化：序列（新→旧）里第一个和最新值不同的点
  function lastChange(series) {
    if (!series || !series.length) return null;
    const v = series[0][1];
    const i = series.findIndex((r) => r[1] !== v);
    return i < 0 ? null : { from: series[i][1], to: v, date: series[i - 1][0] };
  }
  const streak = (series, test) => { let n = 0; for (const r of series) { if (test(r[1])) n++; else break; } return n; };

  // ─── 画 ───────────────────────────────────────────────────────────────────
  // 比上一次变了多少：没单独给 chg 的，用走势的最新两个点（月度的写「比上月」，每天的写「比前一天」）；按走势的格式写，变化小到格式里是 0 就算持平
  function autoChg(o) {
    const H = o.hist, s = H && H.series;
    if (!s || s.length < 2 || s[0][1] === null || s[1][1] === null) return null;
    const d = s[0][1] - s[1][1], t = H.fmt(Math.abs(d));
    return { txt: Number(t.replace(/,/g, "")) === 0 ? "持平" : (d > 0 ? "+" : "−") + t, vs: H.monthly ? "比上月" : "比前一天" };
  }
  // 一张指标卡。o: { title, plain, value, unit, chg:{txt,vs}, date, note, gauge:{pct,lo,hi,loTxt,hiTxt}, level, word, now, high, low, src }
  // 每张卡固定 8 块（标题、说明、数字、日期、位置条、现在、高低说明、来源），没有的块留空：
  // 同一行的卡片用 CSS subgrid 共用这 8 行的行高，数字、位置条、「现在」在同一高度上，卡片底部也对齐。
  function card(o) {
    const c = h("article", "mk-card");
    c.dataset.level = o.level || "mid";   // 高 / 低 / 中：只做标记，不上颜色（颜色只留给涨跌）
    const head = h("div", "mk-card-head"), title = h("h3", null, o.title);
    head.append(title);
    if (o.word) head.append(h("span", "mk-badge", o.word));
    const v = h("div", "mk-value");
    v.append(h("b", null, o.value));
    if (o.unit) v.append(h("small", null, o.unit));
    // 大数字后面：比上一次涨了（红）跌了（绿）多少
    const ch = o.chg !== undefined ? o.chg : autoChg(o);
    if (ch) { const dl = h("span", "mk-delta"); dl.append(h("small", null, ch.vs), chgEl(ch.txt)); v.append(dl); }
    const slot = h("div", "mk-gslot");
    const hc = o.hist && o.hist.series && o.hist.series.length > 2 ? histChart(o) : null;
    if (hc) slot.append(hc);
    else if (o.gauge && o.gauge.pct !== null && o.gauge.pct !== undefined) slot.append(gauge(o.gauge));
    const now = h("p", "mk-now");
    if (o.now) now.append(h("b", null, "现在："), o.now);
    // 这是什么、高了低了说明什么：都收在标题后面的 ⓘ 里，点开在卡片里浮出一个灰色小框（不撑开卡片，同一行的卡片不跟着变高）。
    // 卡片上不再摊开一段定义；第 2、7 行留空的占位，8 行的对齐不变
    const how = h("div", "mk-how");
    if (o.plain || o.high || o.low) {
      const btn = h("button", "mk-info");
      btn.type = "button"; btn.title = "说明"; btn.setAttribute("aria-label", "说明"); btn.setAttribute("aria-expanded", "false");
      btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>';
      title.after(btn);   // 跟在标题后面（标题换行时它在标题右边，不会单独掉到下一行）
      const pop = h("div", "mk-pop");
      pop.hidden = true; pop.setAttribute("role", "note");
      if (o.plain) pop.append(h("p", null, o.plain));
      if (o.high) { const p = h("p"); p.append(h("b", null, "高了："), o.high); pop.append(p); }
      if (o.low) { const p = h("p"); p.append(h("b", null, "低了："), o.low); pop.append(p); }
      c.append(pop);
    }
    c.prepend(head, h("p", "mk-plain", ""), v, h("div", "mk-date", [o.date, o.note].filter(Boolean).join(" · ")),
      slot, now, how, h("div", "mk-src", o.src ? "来源：" + o.src : ""));
    return c;
  }
  // o.hist：{ series: 新→旧的 [日期, 数], fmt, unit, monthly, years（默认 10）, ref, label（下面中间那句，默认用 gauge 的） }
  function histChart(o) {
    const H = o.hist, s = H.series, from = yearsAgo(s[0][0], H.years || 10);
    const pts = thin(s.filter((r) => r[0] >= from && r[1] !== null).map((r) => [r[0], r[1]]).reverse(), 240);
    if (pts.length < 3) return null;
    const vals = pts.map((p) => p[1]), fv = (v) => H.fmt(v) + (H.unit || ""), g = H.label ? null : o.gauge;
    const span = (Date.parse(pts[pts.length - 1][0]) - Date.parse(pts[0][0])) / (365.25 * 86400e3);
    const midTxt = H.label || (g && g.pct != null ? g.label || `近 10 年 ${Math.round(g.pct)}% 的时间比现在低` : span >= 9.5 ? "近 10 年" : `${pts[0][0].slice(0, 4)} 年以来`);
    const lab = h("div", "mk-glab"), l = h("span", null, g && g.loTxt ? g.loTxt : `最低 ${fv(Math.min(...vals))}`),
      m = h("span", "mk-gpct", midTxt), r = h("span", null, g && g.hiTxt ? g.hiTxt : `最高 ${fv(Math.max(...vals))}`);
    lab.append(l, m, r);
    const w = h("div", "mk-gauge mk-hist");
    w.append(trendChart(pts, {
      cls: "trend", ref: H.ref,
      aria: `${o.title}${span >= 9.5 ? "近 10 年" : `${pts[0][0].slice(0, 4)} 年以来`}的走势：最低 ${fv(Math.min(...vals))}，最高 ${fv(Math.max(...vals))}，现在 ${fv(vals[vals.length - 1])}`,
      onPick: (p) => {
        l.hidden = r.hidden = !!p; lab.classList.toggle("on", !!p);
        // 月度数据写「2019 年 12 月」；每天的数据今年的写「12 月 10 日」，往年的带上年份
        m.textContent = p ? `${H.monthly ? ym(p[0]) : (p[0].slice(0, 4) === pts[pts.length - 1][0].slice(0, 4) ? "" : p[0].slice(0, 4) + " 年 ") + md(p[0])} · ${fv(p[1])}` : midTxt;
      },
    }), lab);
    return w;
  }
  function gauge(g) {
    const w = h("div", "mk-gauge");
    const bar = h("div", "mk-gbar");
    const dot = h("i");
    dot.style.left = Math.max(0, Math.min(100, g.pct)) + "%";
    bar.append(dot);
    w.append(bar);
    const lab = h("div", "mk-glab");
    lab.append(h("span", null, g.loTxt || ""), h("span", "mk-gpct", g.label || `近 10 年 ${Math.round(g.pct)}% 的时间比现在低`), h("span", null, g.hiTxt || ""));
    w.append(lab);
    return w;
  }
  function fail(el, what) {
    el.replaceChildren(h("p", "mk-fail", `${what}暂时取不到，稍后会自动再试。`));
  }
  // 序列（新→旧）在近 10 年里的位置；历史不满 10 年的（比如 LPR 2019 年才改革）写从哪年起
  const seriesGauge = (series, v, fmt, unit = "") => {
    series = series.filter((r) => r[0] >= yearsAgo(series[0][0], 10));
    const vals = series.map((r) => r[1]);
    const oldest = series[series.length - 1][0];
    const span = (Date.parse(series[0][0]) - Date.parse(oldest)) / (365.25 * 86400e3);
    const pct = rank(vals, v);
    return {
      pct, loTxt: `最低 ${fmt(Math.min(...vals))}${unit}`, hiTxt: `最高 ${fmt(Math.max(...vals))}${unit}`,
      label: `${span >= 9.5 ? "近 10 年" : `${oldest.slice(0, 4)} 年以来`} ${Math.round(pct)}% 的时间比现在低`,
    };
  };

  // 指数行情
  function renderIndices(P) {
    const el = $("mkIndices");
    el.replaceChildren(...P.idx.map((x) => {
      const t = h("div", "mk-idx");
      // 右上角一个小徽标写今天涨跌（涨红跌绿），扫一眼就知道哪些在涨、哪些在跌；下面一行今年的涨跌也是红绿字
      const top = h("div", "mk-idx-top"), pill = chgEl(pctTxt(x.chg, 2), "mk-pill");
      pill.title = "今日 " + pctTxt(x.chg, 2);
      pill.setAttribute("aria-label", "今日 " + pctTxt(x.chg, 2));
      top.append(h("span", "mk-idx-name", x.name), pill);
      t.append(top, h("div", "mk-idx-last", x.last === null ? "—" : f(x.last, 2)));
      const sub = h("div", "mk-idx-sub"), ytd = h("span", null, "今年 ");
      ytd.append(x.kl === "wait" ? "…" : chgEl(pctTxt(x.ytd)));
      sub.append(ytd, h("span", "mk-idx-mk", x.mk));
      t.append(sub);
      if (x.kl !== "ok") {
        const lab = h("div", "mk-range-lab");
        lab.append(h("span", null, "近一年"), h("span", null, x.kl === "wait" ? "正在取…" : "走势暂时取不到"));
        t.append(h("div", "mk-spark " + (x.kl === "wait" ? "wait" : "none")), lab);
      } else if (x.hi !== null && x.lo !== null && x.last !== null && x.hi > x.lo) {
        const dd = (1 - x.last / x.hi) * 100, rest = ["近一年", dd < 0.05 ? "在高点" : `距高点 −${f(dd, 1)}%`];
        const lab = h("div", "mk-range-lab"), l1 = h("span", null, rest[0]), l2 = h("span", null, rest[1]);
        lab.append(l1, l2);
        if (x.spark && x.spark.length > 1) t.append(sparkline(x, (p) => {
          l1.textContent = p ? md(p[0]) : rest[0]; l2.textContent = p ? f(p[1], 2) : rest[1];
          lab.classList.toggle("on", !!p);
        }));
        t.append(lab);
      }
      return t;
    }));
    const a = P.idx.find((x) => x.code === "sh000300"), u = P.idx.find((x) => x.code === "us.INX");
    $("mkIdxNote").textContent = `A 股、港股是 ${String(a && a.time).length >= 8 ? md(String(a.time).replace(/^(\d{4})(\d\d)(\d\d).*/, "$1-$2-$3")) : "最近一个交易日"}的数字，美股是美东 ${u ? md(String(u.time).slice(0, 10)) : ""} 收盘。「今年」从去年最后一个交易日算起。`;
  }

  // 近一年走势线：面积 + 线（不随宽度变粗细）+ 最新一点。指针在上面时画竖线和那一天的点，回调里换掉下面的文字
  let sparkPinned = null;   // 手机上点开的那张卡：再点一下、点别处或滚动才收
  document.addEventListener("pointerdown", (e) => { if (sparkPinned && !sparkPinned.box.contains(e.target)) sparkPinned.off(); }, true);
  addEventListener("scroll", () => { if (sparkPinned) sparkPinned.off(); }, { passive: true });
  function sparkline(x, onPick) {
    const pts = x.spark, vals = pts.map((p) => p[1]);
    return trendChart(pts, { onPick,
      aria: `${x.name}近一年走势：${md(pts[0][0])} ${f(pts[0][1])}，现在 ${f(pts[pts.length - 1][1])}；最高 ${f(Math.max(...vals))}，最低 ${f(Math.min(...vals))}` });
  }
  // pts：旧→新的 [日期, 数]；o.ref：画一条虚线的参考值（只在走势的高低之间时画）；o.cls：加在外框上的类名
  function trendChart(pts, o) {
    const n = pts.length, vals = pts.map((p) => p[1]), onPick = o.onPick;
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.08 || 1;
    const X = (i) => (i / (n - 1)) * 100, Y = (v) => 30 - ((v - lo + pad) / (hi - lo + 2 * pad)) * 28;
    const line = pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(2)},${Y(p[1]).toFixed(2)}`).join("");
    const box = h("div", "mk-spark" + (o.cls ? " " + o.cls : ""));
    const ref = o.ref != null && o.ref > lo && o.ref < hi ? `<i class="mk-spark-ref" style="top:${((Y(o.ref) / 32) * 100).toFixed(2)}%"></i>` : "";
    box.innerHTML = `<svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">` +
      `<path class="mk-spark-area" d="${line}L100,32L0,32Z"/><path class="mk-spark-line" d="${line}" vector-effect="non-scaling-stroke"/></svg>` + ref +
      `<i class="mk-spark-guide" hidden></i><i class="mk-spark-dot end"></i><i class="mk-spark-dot pick" hidden></i>`;
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", o.aria);
    const at = (el, i) => { el.style.left = X(i) + "%"; el.style.top = (Y(pts[i][1]) / 32) * 100 + "%"; };
    const [guide, end, pick] = box.querySelectorAll("i.mk-spark-guide, i.mk-spark-dot");
    at(end, n - 1);
    const show = (e) => {
      const r = box.getBoundingClientRect(), i = Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (n - 1));
      at(pick, i); guide.style.left = X(i) + "%";
      guide.hidden = pick.hidden = false; end.hidden = true;
      onPick(pts[i]);
    };
    const off = () => { guide.hidden = pick.hidden = true; end.hidden = false; onPick(null); if (sparkPinned && sparkPinned.box === box) sparkPinned = null; };
    let touchDown = false;
    box.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" || touchDown) show(e); });
    box.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") off(); });
    box.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") return;
      if (sparkPinned && sparkPinned.box === box && !touchDown) { off(); return; }
      if (sparkPinned) sparkPinned.off();
      touchDown = true; show(e); sparkPinned = { box, off };
    });
    const up = () => { touchDown = false; };
    box.addEventListener("pointerup", up);
    box.addEventListener("pointercancel", (e) => { up(); if (e.pointerType !== "mouse") off(); });
    return box;
  }

  function renderRates(B, C, U) {
    const el = $("mkRates");
    const cards = [];
    if (B && B.cn && B.cn.length) {
      const [d, v] = B.cn[0];
      const g = seriesGauge(B.cn, v, (x) => f(x, 2), "%");
      cards.push(card({
        title: "中国 10 年国债利率",
        plain: "借给国家 10 年的年利率。存款、贷款利率都参照它。",
        value: f(v, 2), unit: "%", date: md(d), gauge: g, hist: { series: B.cn, fmt: (x) => f(x, 2), unit: "%" }, level: band(g.pct), word: g.pct < 20 ? "很低" : g.pct > 80 ? "偏高" : "中等",
        now: `${histWord(g.pct)}。`,
        high: "钱贵。存款、债券更有吸引力，企业借钱成本高，股票的估值容易被压。",
        low: "钱便宜。存款利息低，资金更愿意去找回报更高的地方；但常常也说明经济偏弱、大家不愿借钱。",
        src: "东方财富（中债收益率曲线）",
      }));
    }
    if (C && C.lpr && C.lpr.length) {
      const [d, v] = C.lpr[0];
      const ch = lastChange(C.lpr);
      cards.push(card({
        title: "贷款市场报价利率（1 年期 LPR）",
        plain: "银行给最好的客户贷款的利率，企业贷款、消费贷都参照它（房贷看 5 年期）。每月 20 日公布。",
        value: f(v, 2), unit: "%", date: `${md(d)}公布 · 5 年期 ${f(C.lpr5[0] ? C.lpr5[0][1] : null, 2)}%`,
        gauge: seriesGauge(C.lpr, v, (x) => f(x, 2), "%"), hist: { series: C.lpr, fmt: (x) => f(x, 2), unit: "%", monthly: true },
        level: "mid", word: ch && ch.to < ch.from ? "上次是下调" : ch ? "上次是上调" : "",
        now: ch ? `${ym(ch.date)}${ch.to < ch.from ? "下调" : "上调"}到 ${f(ch.to, 2)}%，之后没变。` : "近几年没有变化。",
        high: "贷款贵，企业和个人借钱的意愿会下降。",
        low: "贷款便宜，鼓励借钱消费和投资；连续下调说明政策在刺激经济。",
        src: "东方财富（中国人民银行公布）",
      }));
    }
    if (C && C.m1 && C.m1.length) {
      const [d, v] = C.m1[0];
      const m2 = C.m2[0] ? C.m2[0][1] : null;
      const g = seriesGauge(C.m1, v, (x) => f(x, 1), "%");
      const gap = m2 === null ? null : v - m2;
      cards.push(card({
        title: "活钱增长（M1 同比）",
        plain: "现金加活期存款，比去年多了多少。",
        value: f(v, 1), unit: "%", date: `${ym(d)} · 所有存款加现金（M2）${f(m2, 1)}%`, gauge: g, hist: { series: C.m1, fmt: (x) => f(x, 1), unit: "%", monthly: true, ref: 0 }, level: band(g.pct), word: gap !== null && gap < 0 ? "活钱偏少" : "活钱较多",
        now: gap === null ? `${histWord(g.pct)}。` : `比 M2 ${gap < 0 ? "慢" : "快"} ${f(Math.abs(gap), 1)} 个百分点。`,
        high: "钱在流动：企业愿意花钱扩张，居民愿意消费和投资，经济在变热。",
        low: "钱趴着不动：大家更愿意存定期，经济活力不足。",
        src: "东方财富（中国人民银行）",
      }));
    }
    if (B && B.us && B.us.length) {
      const [d, v] = B.us[0];
      const g = seriesGauge(B.us, v, (x) => f(x, 2), "%");
      cards.push(card({
        title: "美国 10 年国债利率",
        plain: "全球资产定价的基准。它高了，全球股票（尤其成长股、港股）估值承压，美元偏强。",
        value: f(v, 2), unit: "%", date: md(d) + "（美国时间）", gauge: g, hist: { series: B.us, fmt: (x) => f(x, 2), unit: "%" }, level: band(g.pct), word: g.pct < 20 ? "很低" : g.pct > 80 ? "偏高" : "中等",
        now: `${histWord(g.pct)}。`,
        high: "钱在全球都贵：美股估值、港股和新兴市场承压，美元偏强。",
        low: "全球的钱便宜：成长股和新兴市场通常更受益。",
        src: "东方财富（美国财政部数据）",
      }));
    }
    if (U && U.fed && U.fed.length) {
      const [d, v] = U.fed[0];
      const ch = lastChange(U.fed);
      cards.push(card({
        title: "美联储利率（上限）",
        plain: "美国的基准利率。加息压通胀，降息刺激经济。",
        value: f(v, 2), unit: "%", date: ym(d), gauge: seriesGauge(U.fed, v, (x) => f(x, 2), "%"), hist: { series: U.fed, fmt: (x) => f(x, 2), unit: "%", monthly: true },
        level: ch && ch.to > ch.from ? "high" : ch && ch.to < ch.from ? "low" : "mid",
        word: ch && ch.to > ch.from ? "在收紧" : ch && ch.to < ch.from ? "在放松" : "",
        now: ch ? `${ym(ch.date)}${ch.to > ch.from ? "加息" : "降息"}到 ${f(ch.to, 2)}%（之前 ${f(ch.from, 2)}%）。` : "",
        high: "美国在压通胀：全球的钱变贵，美元走强，股市估值承压。",
        low: "美国在刺激经济：钱变便宜，通常利好股市，但要看降息的原因。",
        src: "东方财富（美联储）",
      }));
    }
    if (!cards.length) fail(el, "利率数据"); else el.replaceChildren(...cards);
  }

  function renderEconomy(C, U) {
    const cn = [], us = [];
    if (C && C.pmi && C.pmi.length) {
      const [d, v] = C.pmi[0];
      const n = streak(C.pmi, (x) => (v < 50 ? x < 50 : x >= 50));
      cn.push(card({
        title: "制造业 PMI",
        plain: "采购经理指数，以 50 为界：高于 50 扩张，低于 50 收缩。每月最后一天公布。",
        value: f(v, 1), date: ym(d),
        gauge: { pct: Math.max(0, Math.min(100, (v - 45) * 10)), loTxt: "45 收缩", hiTxt: "55 扩张", label: "以 50 为界" },
        hist: { series: C.pmi, fmt: (x) => f(x, 1), monthly: true, ref: 50, label: "虚线是 50：上面扩张，下面收缩" },
        level: v < 50 ? "low" : "high", word: v >= 51 ? "扩张" : v >= 50 ? "小幅扩张" : v >= 49 ? "小幅收缩" : "收缩",
        now: `${v >= 50 ? "高于" : "低于"} 50，连续 ${n} 个月${v >= 50 ? "扩张" : "收缩"}。`,
        high: "工厂订单多、在招人扩产，经济在变热。",
        low: "订单少、在收缩，经济偏冷。",
        src: "东方财富（国家统计局）",
      }));
    }
    if (C && C.cpi && C.cpi.length) {
      const [d, v] = C.cpi[0];
      const g = seriesGauge(C.cpi, v, (x) => f(x, 1), "%");
      cn.push(card({
        title: "居民物价（CPI 同比）",
        plain: "居民消费价格比去年同月涨了多少。2% 左右算正常。",
        value: f(v, 1), unit: "%", date: ym(d), gauge: g, hist: { series: C.cpi, fmt: (x) => f(x, 1), unit: "%", monthly: true, ref: 0 },
        level: v < 1 ? "low" : v > 3 ? "high" : "mid", word: v < 1 ? "偏低" : v > 3 ? "偏高" : "温和",
        now: v < 1 ? "低于 1%，物价几乎不涨。" : v > 3 ? "高于 3%，涨得偏快。" : "在 1%–3% 之间。",
        high: "物价涨太快，钱不值钱，央行会加息或收紧来降温。",
        low: "物价不涨甚至下跌（通缩），说明需求弱，企业利润和工资都难涨。",
        src: "东方财富（国家统计局）",
      }));
    }
    if (C && C.ppi && C.ppi.length) {
      const [d, v] = C.ppi[0];
      const cpi = C.cpi && C.cpi[0] ? C.cpi[0][1] : null;
      const g = seriesGauge(C.ppi, v, (x) => f(x, 1), "%");
      cn.push(card({
        title: "工厂出厂价（PPI 同比）",
        plain: "工业品出厂价格比去年同月涨了多少。",
        value: f(v, 1), unit: "%", date: ym(d), gauge: g, hist: { series: C.ppi, fmt: (x) => f(x, 1), unit: "%", monthly: true, ref: 0 },
        level: v < 0 ? "low" : v > 3 ? "high" : "mid", word: v < 0 ? "通缩" : v > 3 ? "涨得快" : "温和上涨",
        now: v < 0 ? "低于 0，出厂价在下跌。" : v > 3 ? `高于 3%，涨得快${cpi !== null && v - cpi > 3 ? `，比居民物价（${f(cpi, 1)}%）高 ${f(v - cpi, 1)} 个百分点` : ""}。` : "在 0–3% 之间。",
        high: "看原因：需求拉动是好事；成本推动（比如油价）则上游赚钱、中下游利润被挤压，还会推高通胀。",
        low: "通缩：东西越卖越便宜，企业利润被压缩。",
        src: "东方财富（国家统计局）",
      }));
    }
    if (U && U.pmi && U.pmi.length) {
      const [d, v] = U.pmi[0];
      us.push(card({
        title: "美国制造业 PMI（ISM）",
        plain: "和中国的 PMI 一样，以 50 为界。",
        value: f(v, 1), date: ym(d), gauge: { pct: Math.max(0, Math.min(100, (v - 45) * 10)), loTxt: "45 收缩", hiTxt: "55 扩张", label: "以 50 为界" },
        hist: { series: U.pmi, fmt: (x) => f(x, 1), monthly: true, ref: 50, label: "虚线是 50：上面扩张，下面收缩" },
        level: v < 50 ? "low" : "high", word: v >= 50 ? "扩张" : "收缩",
        now: v >= 50 ? "美国工厂在扩张。" : "美国工厂在收缩。",
        high: "美国经济在变热。", low: "美国经济在走弱。", src: "东方财富（ISM）",
      }));
    }
    if (U && U.cpi && U.cpi.length) {
      const [d, v] = U.cpi[0];
      us.push(card({
        title: "美国物价（CPI 同比）",
        plain: "美国居民消费价格比去年同月涨了多少。美联储的目标是 2%。",
        value: f(v, 1), unit: "%", date: ym(d) + (U.cpi[0][2] ? `（${md(U.cpi[0][2])}公布）` : ""),
        hist: { series: U.cpi, fmt: (x) => f(x, 1), unit: "%", monthly: true, ref: 2, label: "虚线是美联储 2% 的目标" },
        level: v > 4 ? "high" : v > 2.5 ? "high" : "mid", word: v > 4 ? "很高" : v > 2.5 ? "偏高" : "接近目标",
        now: v > 2.5 ? `比 2% 的目标高 ${f(v - 2, 1)} 个百分点。` : "接近 2% 的目标。",
        high: "通胀高：美联储会维持高利率甚至加息，全球的钱都贵。", low: "通胀回到目标附近：美联储有空间降息。",
        src: "东方财富（美国劳工部）",
      }));
    }
    if (U && U.unemp && U.unemp.length) {
      const [d, v] = U.unemp[0];
      const six = U.unemp[6] ? U.unemp[6][1] : null;
      const nfp = U.nfp && U.nfp[0];
      us.push(card({
        title: "美国失业率",
        plain: "找工作没找到的人占劳动力的比例。4% 左右算就业充分。",
        value: f(v, 1), unit: "%", date: ym(d) + (nfp ? ` · 当月新增就业 ${f(nfp[1] / 10, 1)} 万人` : ""),
        hist: { series: U.unemp, fmt: (x) => f(x, 1), unit: "%", monthly: true },
        level: v < 4 ? "high" : v > 5 ? "low" : "mid", word: v < 4 ? "就业很紧" : v > 5 ? "偏高" : "正常",
        now: `${six !== null ? `半年前 ${f(six, 1)}%，${v > six ? "在上升" : v < six ? "在下降" : "基本没变"}。` : ""}${nfp ? `新增就业 ${f(nfp[1] / 10, 1)} 万人。` : ""}`,
        high: "失业多，经济在走弱，美联储可能降息救经济。", low: "就业很紧，工资涨得快，通胀压力大，美联储不急着降息。",
        src: "东方财富（美国劳工部）",
      }));
    }
    if (cn.length) $("mkEcoCn").replaceChildren(...cn); else fail($("mkEcoCn"), "中国宏观数据");
    if (us.length) $("mkEcoUs").replaceChildren(...us); else fail($("mkEcoUs"), "美国宏观数据");
  }

  function renderOutside(P, M, O) {
    const out = [];
    if (P && P.fx && P.fx.last !== null) {
      const x = P.fx;
      const cny = x.ytd === null ? null : (1 / (1 + x.ytd / 100) - 1) * 100;   // 人民币对美元的涨跌
      out.push(card({
        title: "美元兑人民币",
        plain: "1 美元换多少人民币，数字变小是人民币升值。",
        value: f(x.last, 4), date: `${md(x.date)} · 今年 ${pctTxt(x.ytd, 1)}`,
        // 今天的涨跌：最新价比前一天的收盘（日线里最后一天就是今天的，就往前再找一天）
        chg: (() => {
          const r = x.rows || [], i = r.length && ymd(r[r.length - 1][0]) === ymd(x.date) ? r.length - 2 : r.length - 1, prev = i >= 0 ? r[i][1] : null;
          if (!prev) return null;
          const d = ((x.last - prev) / prev) * 100;
          return { txt: pctTxt(d, 2), vs: "今日" };
        })(),
        gauge: x.hi > x.lo ? { pct: ((x.last - x.lo) / (x.hi - x.lo)) * 100, loTxt: `52 周最低 ${f(x.lo, 4)}`, hiTxt: `最高 ${f(x.hi, 4)}`, label: "52 周区间里的位置" } : null,
        hist: x.rows ? { series: x.rows.slice().reverse(), fmt: (v) => f(v, 4), years: 1 } : null,
        level: x.ytd !== null && x.ytd < 0 ? "low" : "mid", word: x.ytd !== null ? (x.ytd < 0 ? "人民币升值" : "人民币贬值") : "",
        now: cny === null ? "" : `今年以来人民币对美元${cny > 0 ? "升值" : "贬值"}约 ${f(Math.abs(cny), 1)}%。`,
        high: "人民币贬值：美元资产换回来更值钱，出口企业受益。",
        low: "人民币升值：进口、出国更便宜，美元资产换回来缩水。",
        src: "腾讯行情",
      }));
    }
    if (P && P.oil && P.oil.last !== null) {
      const o = P.oil;
      out.push(card({
        title: "布伦特原油",
        plain: "国际油价的主要参考，单位是美元/桶。",
        value: f(o.last, 2), unit: "美元/桶", date: `${md(o.date)} ${o.time}`, chg: o.chg === null ? null : { txt: pctTxt(o.chg, 2), vs: "今日" },
        // 有近 10 年的日线就画走势、按近 10 年算位置；取不到才退回今天的区间
        ...(() => {
          const rows = O && O.rows && O.rows.length > 10 ? O.rows.slice() : null;
          if (!rows) return { gauge: o.hi !== null && o.lo !== null && o.hi > o.lo ? { pct: ((o.last - o.lo) / (o.hi - o.lo)) * 100, loTxt: `今日最低 ${f(o.lo, 2)}`, hiTxt: `最高 ${f(o.hi, 2)}`, label: "今天的区间里的位置" } : null };
          const d = ymd(o.date);
          if (/^\d{4}-\d\d-\d\d$/.test(d) && d > rows[rows.length - 1][0]) rows.push([d, o.last]); else rows[rows.length - 1] = [rows[rows.length - 1][0], o.last];
          const series = rows.reverse();   // 新→旧
          return { gauge: seriesGauge(series, o.last, (x) => f(x, 2)), hist: { series, fmt: (x) => f(x, 2) } };   // 单位在大数字旁边写着（美元/桶），下面不再重复
        })(),
        level: o.last > 90 ? "high" : o.last < 60 ? "low" : "mid", word: o.last > 90 ? "偏高" : o.last < 60 ? "偏低" : "中等",
        now: o.last > 90 ? "高于 90 美元。" : o.last < 60 ? "低于 60 美元。" : "在 60–90 美元之间。",
        high: "石油公司赚钱，用油的行业成本上升，通胀压力变大。", low: "用油的行业受益，通胀压力小，石油公司利润下滑。",
        src: O && O.rows ? "腾讯行情、新浪期货（伦敦洲际交易所期货）" : "腾讯行情（伦敦洲际交易所期货）",
      }));
    }
    if (M && M.rows && M.rows.length) {
      const [d, amt, ratio] = M.rows[0];
      const g = seriesGauge(M.rows.map((r) => [r[0], r[2]]), ratio, (x) => f(x, 2), "%");
      out.push(card({
        title: "借钱买 A 股的规模（融资余额）",
        plain: "向券商借钱买股票的总额，和它占 A 股流通市值的比例。",
        value: f(amt / 1e12, 2), unit: "万亿元", date: `${md(d)} · 占流通市值 ${f(ratio, 2)}%`,
        chg: M.rows[1] && M.rows[1][1] !== null ? (() => { const dd = Math.round((amt - M.rows[1][1]) / 1e8); return { txt: dd ? sign(dd, 0) + " 亿元" : "持平", vs: "比前一天" }; })() : null, gauge: g, hist: { series: M.rows.map((r) => [r[0], r[2]]), fmt: (x) => f(x, 2), unit: "%" }, level: band(g.pct), word: g.pct < 20 ? "情绪冷" : g.pct > 80 ? "情绪热" : "中等",
        now: `占比${histWord(g.pct)}。`,
        high: "情绪热、杠杆多。下跌时借钱的人被迫卖出，容易越跌越快。",
        low: "情绪冷，借钱买股票的人少。",
        src: "东方财富（沪深交易所）",
      }));
    }
    if (out.length) $("mkOut").replaceChildren(...out); else fail($("mkOut"), "汇率、油价和两融");
  }

  // ─── 刷新 ─────────────────────────────────────────────────────────────────
  let busy = false, loadedAt = 0, retryTimer = 0;
  const S = {};
  async function refresh(force) {
    if (busy) return;
    busy = true;
    $("mkStatus").textContent = "正在更新…";
    const safe = (fn) => () => { try { fn(); } catch (e) { console.error(e); } };
    const drawPrices = safe(() => { if (S.prices) renderIndices(S.prices); else fail($("mkIndices"), "行情"); renderOutside(S.prices, S.margin, S.oil); });
    const run = (k, fn) => loaders[k](force, k === "prices" ? (v) => { S.prices = v; drawPrices(); } : undefined)
      .then((v) => { S[k] = v; fn(); }, () => { S[k] = null; fn(); });
    clearTimeout(retryTimer);
    await Promise.all([
      run("prices", drawPrices),
      run("bonds", safe(() => renderRates(S.bonds, S.china, S.usa))),
      run("margin", safe(() => renderOutside(S.prices, S.margin, S.oil))),
      run("oil", safe(() => renderOutside(S.prices, S.margin, S.oil))),
      run("china", safe(() => { renderRates(S.bonds, S.china, S.usa); renderEconomy(S.china, S.usa); })),
      run("usa", safe(() => { renderRates(S.bonds, S.china, S.usa); renderEconomy(S.china, S.usa); })),
    ]);
    busy = false;
    loadedAt = Date.now();
    const bad = ["prices", "bonds", "china", "usa", "margin"].filter((k) => !S[k] || S[k].stale);
    const missing = bad.some((k) => !S[k]) || (S.prices && S.prices.idx.some((x) => x.kl === "fail"));
    if (missing && !force) retryTimer = setTimeout(() => { if (!document.hidden && document.body.dataset.view === "market") refresh(false); }, MIN);
    const t = new Date();
    $("mkStatus").textContent = `更新于 ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}${bad.length ? ` · 有 ${bad.length} 项暂时取不到最新的` : ""}`;
  }

  // 「市场」页可见时：第一次打开就取；之后每 5 分钟看一次（缓存没过期就不会真的请求）
  function show() {
    if (!loadedAt || Date.now() - loadedAt > 5 * MIN) refresh(false);
  }
  setInterval(() => { if (!document.hidden && document.body.dataset.view === "market") show(); }, 60e3);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && document.body.dataset.view === "market") show(); });
  document.addEventListener("click", (e) => { if (e.target.closest("#mkRefresh")) refresh(true); });
  // ⓘ：点一下浮出「高了、低了」的灰色小框，再点、点别处或按 Esc 收起；同一时间只开一个
  const closePops = (except) => document.querySelectorAll(".mk-pop:not([hidden])").forEach((p) => {
    if (p === except) return;
    p.hidden = true;
    const b = p.parentElement.querySelector(".mk-info");
    if (b) b.setAttribute("aria-expanded", "false");
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".mk-info");
    if (!b) { if (!e.target.closest(".mk-pop")) closePops(); return; }
    const c = b.closest(".mk-card"), pop = c.querySelector(".mk-pop"), head = c.querySelector(".mk-card-head");
    const open = pop.hidden;
    closePops(pop);
    pop.hidden = !open;
    b.setAttribute("aria-expanded", String(open));
    if (open) pop.style.top = `${head.offsetTop + head.offsetHeight + 6}px`;   // 紧贴在标题下面
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePops(); });

  window.LaiCaiMarket = { show, refresh, state: S, rank };
})();
