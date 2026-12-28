/*
 * 来财 · 看板
 * 计税全部交给 js/salary.js（与 salary_calculator.py 同口径）；这里只管时间、累计和界面。
 *
 * 用词标准（页面、README、docs/design.md 一致）：
 *   月薪       合同月薪，税前。
 *   奖金       第 13 薪和年终奖（按各自的月份一次发）。不叫「一次性收入」「年终一次性」。
 *   到手现金   打到卡上的钱：月薪和奖金扣掉个税和五险一金个人部分。不含公积金账户、不含股票。不叫「税后现金」。
 *   税前总包   月薪 × 在职月数 + 奖金 + 股票归属；税后总包 = 到手现金 + 股票税后。两个都不含公积金。
 *   公积金账户 个人和公司缴的合计，单独统计，不进总包。从工资里扣的那部分叫「公积金（个人）」。
 *   个税       月薪和奖金的个税；股票归属的叫「股票个税」；两个加起来叫「个税合计」。
 * 三个口径（顶上切换，跟着它走的是今日已赚、本月已赚）：
 *   税前       当月月薪，不含奖金。
 *   到手       当月月薪的到手现金（累计预扣法，税率逐月上台阶，所以年底的每秒比年初少），不含奖金。
 *   总包       税前总包 ÷ 在职月数，把奖金、股票摊进每个月。
 *   今日已赚 = 口径的月额 ÷ 当月工作日数 ÷ 每天有效工时 × 今天已工作的秒数；午休不计。
 * 时间范围：
 *   今年已到手、今年已缴个税、公积金账户 · 今年：钱到账、税扣掉那天才记（月薪按发薪日，奖金按各自到账日），
 *              和逐月到手里深色的部分一致。
 *   预计累计   过去的月份 + 本月按天累计，还没发的也算上。
 *   全年预计   整年合计。
 * URL 加 ?now=2026-11-30T15:05:39 可以固定时间（演示、截图用）。
 */
(function () {
  "use strict";

  const S = window.Salary;
  const ICON = window.LaiCaiIcon;
  const $ = (id) => document.getElementById(id);

  // ─── 动效：和 caozhijun.top 主页一样的「对焦」入场 ───────────────────────────
  // 新出现的内容从模糊里浮现：透明、模糊、往下 6px、缩小一点 → 清楚、原位，650ms，几块依次错开（主页 style.css 的 Focus entrance）。
  // 展开一个框：框从收起时的高度长到完整高度，里面新出来的内容对焦浮现；收起反过来，内容先失焦淡出，框再合上
  // （主页 index.html 里 News 的展开收起）。系统设了「减少动态效果」或浏览器没有 element.animate：直接出现、消失
  const FX_EASE = "cubic-bezier(.25, .8, .3, 1)", FX_SHUT = "cubic-bezier(.3, 0, .2, 1)";
  const fxStill = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const fxOn = () => typeof Element.prototype.animate === "function" && !(fxStill && fxStill.matches);
  // 一组东西依次对焦浮现。lift：带不带往下 6px、缩小一点（整块进场带；框里长出来的内容只模糊、淡入）。
  // 用单独的 translate / scale，不碰元素自己的 transform
  function fxFocus(els, { delay = 0, step = 80, blur = 6, lift = true, max = 6 } = {}) {
    if (!fxOn()) return [];
    const from = { opacity: 0, filter: `blur(${blur}px)` }, to = { opacity: 1, filter: "blur(0px)" };
    if (lift) Object.assign(from, { translate: "0 6px", scale: "0.985" }), Object.assign(to, { translate: "0 0", scale: "1" });
    return [...els].filter(Boolean).map((el, i) => el.animate([from, to], { duration: 650, delay: delay + Math.min(i, max) * step, easing: FX_EASE, fill: "backwards" }));
  }
  // 失焦淡出（收起前）
  const fxBlurOut = (els) => [...els].filter(Boolean).map((el) => el.animate([{ opacity: getComputedStyle(el).opacity, filter: "blur(0px)" }, { opacity: 0, filter: "blur(5px)" }], { duration: 180, easing: "ease-out", fill: "forwards" }));
  // 展开 / 收起一个一直在页面上的框（卡片、一排小卡片）。set(open)：把页面改成展开或收起后的样子，要能马上重复调；
  // parts(open)：展开后新出来、收起前要消失的那几块；after()：收起放完、页面已经改成收起之后。放到一半再点，从当时的高度往回走
  function fxFold(box, open, set, parts, after) {
    const now0 = getComputedStyle(box), run = box._fx;
    const cur = { height: now0.height, paddingTop: now0.paddingTop, paddingBottom: now0.paddingBottom, marginBottom: now0.marginBottom };   // 放到一半又点：从现在看到的样子接着动
    if (run) { box._fx = null; run.forEach((a) => a.cancel()); }
    box.style.overflow = "";
    if (!fxOn() || !box.isConnected) { set(open); if (!open && after) after(); return; }
    set(false); const hShut = box.getBoundingClientRect().height;
    set(true);
    const cs = getComputedStyle(box);
    let full = { height: `${box.getBoundingClientRect().height}px` }, shut = { height: `${hShut}px` };
    if (!hShut) {
      // 收起后整块不占地方（display: none）：内边距、和下一块之间的网格间距也一起合上，放完不会再跳一下
      const gap = parseFloat(getComputedStyle(box.parentElement).rowGap) || 0, mb = parseFloat(cs.marginBottom) || 0;
      full = { ...full, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginBottom: `${mb}px` };
      shut = { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginBottom: `${mb - gap}px` };
    }
    const from = run ? Object.fromEntries(Object.keys(full).map((k) => [k, cur[k]])) : open ? shut : full;
    box.style.overflow = "hidden";
    const anims = open
      ? [box.animate([from, full], { duration: 480, easing: FX_EASE }), ...fxFocus(parts(true), { delay: 40, step: 50, blur: 5 })]
      : [box.animate([from, shut], { duration: 380, delay: run ? 0 : 60, easing: FX_SHUT, fill: "forwards" }), ...fxBlurOut(parts(false))];
    box._fx = anims;
    Promise.all(anims.map((a) => a.finished)).then(() => {
      if (box._fx !== anims) return;
      box._fx = null;
      if (!open) set(false);   // 先改成收起，再撤掉动画，中间不会闪回展开的样子
      box.style.overflow = "";
      anims.forEach((a) => a.cancel());
      if (!open && after) after();
    }, () => { /* 被反方向的一次接手了 */ });
  }
  // 一块刚放进页面的内容（重画出来的明细、表单）：从 0 高长出来，同时对焦浮现
  function fxGrow(el) {
    if (!el || !fxOn()) return;
    const cs = getComputedStyle(el), zero = { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px" };
    const full = { height: `${el.getBoundingClientRect().height}px`, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginTop: cs.marginTop, marginBottom: cs.marginBottom };
    el.style.overflow = "hidden";
    const a = el.animate([zero, full], { duration: 480, easing: FX_EASE });
    el.animate([{ opacity: 0, filter: "blur(5px)" }, { opacity: 1, filter: "blur(0px)" }], { duration: 650, delay: 40, easing: FX_EASE, fill: "backwards" });
    a.finished.then(() => { if (!el._fxOut) el.style.overflow = ""; }, () => {});
  }
  // 一个 <details> 展开收起：里面的内容长出来、对焦浮现；收起先失焦再合上，放完才真的合上。收到一半再点又展开
  function fxDetails(d, body, open) {
    if (open) { body._fxOut = false; body.getAnimations().forEach((a) => a.cancel()); body.style.overflow = ""; d.open = true; fxGrow(body); }
    else fxShrink(body, () => { d.open = false; });
  }
  // 一块要拿掉的内容：先失焦淡出，再合到 0 高；放完调 done（重画或藏起来），然后撤掉动画。已经在收的不重复收
  function fxShrink(el, done) {
    if (!el || !el.isConnected || !fxOn()) { done(); return; }
    if (el._fxOut) return;
    el._fxOut = true;
    const cs = getComputedStyle(el), zero = { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px" };
    const full = { height: cs.height, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginTop: cs.marginTop, marginBottom: cs.marginBottom };
    el.getAnimations().forEach((a) => a.cancel());
    el.style.overflow = "hidden";
    const anims = [el.animate([full, zero], { duration: 320, delay: 40, easing: FX_SHUT, fill: "forwards" }), ...fxBlurOut([el])];
    // 放完（或者元素被重画拿掉、动画跟着没了）就收尾；收到一半又展开的（fxDetails 先清掉 _fxOut）不收尾
    const finish = () => {
      if (!el._fxOut) return;
      el._fxOut = false;
      done();
      el.style.overflow = "";
      anims.forEach((a) => a.cancel());
    };
    Promise.all(anims.map((a) => a.finished)).then(finish, finish);
  }
  // 点开的小窗（日历的一天、到手核对的一格）：从点的那个格子下面浮出来——淡入、对焦、从格子那一点略微放大；
  // ox 是格子中间在小窗里的横坐标。关掉时快速淡出再藏起来；关到一半又打开（换了一个格子）就接着打开
  // 手机上小窗固定在屏幕底部（css「手机上弹出的一层」），改成从下面滑上来、往下滑走
  const popAtBottom = () => matchMedia("(max-width: 720px)").matches;
  function fxPopIn(pop, ox) {
    if (!fxOn()) return;
    pop._fxClosing = false;
    pop.getAnimations().forEach((a) => a.cancel());
    if (popAtBottom()) {
      pop.style.transformOrigin = "50% 100%";
      pop.animate([{ opacity: 0, transform: "translateY(28px) scale(0.98)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: FX_EASE });
      return;
    }
    pop.style.transformOrigin = `${Math.round(ox)}px 0`;
    pop.animate([{ opacity: 0, transform: "translateY(-8px) scale(0.94)", filter: "blur(6px)" }, { opacity: 1, transform: "none", filter: "blur(0px)" }],
      { duration: 280, easing: FX_EASE });
  }
  function fxPopOut(pop) {
    if (pop.hidden || !fxOn()) { pop.hidden = true; return; }
    if (pop._fxClosing) return;
    pop._fxClosing = true;
    const a = pop.animate(popAtBottom()
      ? [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(20px)" }]
      : [{ opacity: 1, transform: "none", filter: "blur(0px)" }, { opacity: 0, transform: "translateY(-4px) scale(0.97)", filter: "blur(3px)" }],
      { duration: popAtBottom() ? 200 : 160, easing: FX_SHUT, fill: "forwards" });
    a.finished.then(() => { if (pop._fxClosing) { pop._fxClosing = false; pop.hidden = true; } a.cancel(); }, () => {});
  }

  // ─── 时间 ──────────────────────────────────────────────────────────────────
  const params = new URLSearchParams(location.search);
  let timeOffset = 0;
  if (params.get("now")) {
    const t = new Date(params.get("now"));
    if (!isNaN(t)) timeOffset = t.getTime() - Date.now();
  }
  const now = () => new Date(Date.now() + timeOffset);
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
  const dayDiff = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / 86400000);
  const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

  // ─── 天色：总览卡片的底色跟着此刻的时间变（css/style.css「天色」）。清晨 6–9 点、白天 9–16 点、傍晚 16–19 点、其余是夜里 ───
  const skyOf = (d) => { const h = d.getHours(); return h >= 6 && h < 9 ? "dawn" : h >= 9 && h < 16 ? "day" : h >= 16 && h < 19 ? "dusk" : "night"; };
  function applySky(first) {
    const root = document.documentElement, k = skyOf(now());
    if (root.dataset.sky === k) return;
    if (first) root.classList.add("sky-now");   // 刚打开：直接是此刻的天色
    root.dataset.sky = k;
    if (first) { getComputedStyle(root).getPropertyValue("--sky-1"); requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("sky-now"))); }
  }
  applySky(true);

  // ─── 设置与企业档案 ────────────────────────────────────────────────────────
  // 存在 localStorage 的 laicai.v2 里：{ prefs: 显示偏好, active: 当前档案 id, profiles: [{ id, name, ...薪资设置 }] }。
  // 每个档案一套薪资和发放规则；到手/税前、隐私、小组件、外观这些显示偏好所有档案共用。
  // 旧版只有一套设置（laicai.settings.v1），第一次打开时迁成一个档案。
  const STORE_KEY = "laicai.v2", OLD_KEY = "laicai.settings.v1";
  const PREF_DEFAULTS = { mode: "net", privacy: false, compact: false, theme: "auto", collapsed: [], cal_other: false, modules: {} };
  const PREF_KEYS = Object.keys(PREF_DEFAULTS);   // 以前存的配色（palette）不再读：配色只有莫兰迪一套
  const DEFAULTS = {
    region: "cn",                                   // cn = 中国大陆；sg = 新加坡实习（不算税，新元按汇率折人民币）
    sg_gross: 3000, fx_manual: "", end: "",
    gross: 30000, city: "shanghai", months: 13, perf: 2, split: false, bonus_mode: "auto",
    hf_ee: 7, hf_er: 7, supp: 0, special: 0,
    pay_day: 10,
    pay_month: "next",                               // 发薪日发的是哪个月的工资：next = 上个月的（1 月 10 号发 12 月的），this = 当月的（月底发当月）
    bonus_next_year: false, fixed_month: 12, perf_month: "", entry: "", prorate: true,
    stock: 0, stock_multiple: 1, stock_cost: 0, stock_start: "", stock_grants: "", stock_deferred: false,
    holidays: true,                                  // 中国大陆档案按国务院放假安排（含调休上班）
    work_start: "09:30", work_end: "18:30", lunch_start: "12:00", lunch_end: "13:30",
    dinner: false, dinner_start: "18:00", dinner_end: "19:00",   // 晚饭休息：和午休一样不计薪
    ot_end: "",                                      // 加班到几点：空 = 不加班
    ot_v: 2,                                         // 第 2 版起「加班到」不再跟着晚饭开关（迁移见 upgradeProfile）
    workdays: [1, 2, 3, 4, 5], day_basis: "actual",
    annual_leave: 0,                                 // 每年几天年假：日历上算还剩几天；0 = 不统计
    comp_leave: 0,                                   // 每年几天调休：日历上算还剩几天；0 = 不统计
    leave_unpaid: ["personal"],                      // 哪几种请假扣工资（按日薪扣，算进那个月的应发和到手）；默认只扣事假
    leaves: null,                                    // 请假：{ "2026-12-24": "annual", … }，类型见 LEAVES；跟着档案同步
    shifts: null,                                    // 某一天改上不上班：{ "2026-12-26": "ot" | "work" | "rest" }，见 SHIFTS；跟着档案同步
    payslips: null,                                  // 到手核对：{ "2026-11": { net, gross, si, hf, tax, note } }，填的是工资条 / 到账的实际数
  };
  // 账户类型就是存款页的分类（资产组成、变化、账户分组都按它）；颜色用配色里校验过的图表色，跟着类别走。
  // 欠款（信用卡、贷款，或者余额填成负数的）单独算负债。待报销、待还款是别人欠你的钱（你是债权人），算资产，归「应收」一类
  const SAV_KINDS = { current: "活钱", fixed: "定期", stock: "股票", fund: "基金", reimb: "待报销", lent: "待还款", debt: "欠款" };
  const SAV_RECV = ["reimb", "lent"];
  // 以前的分类（第 3 版起没有了）读进来时挪一次：「股票和基金」「理财」按名字分到股票或基金（证券、券商、美股、富途……算股票，
  // 别的算基金），货币基金算基金；「其他」按名字分到待报销、待还款，别的归活钱（比如现金）。旧版的「借出 / 应收」就是现在的「待还款」
  const SAV_STOCK_RE = /股票|证券|券商|A ?股|美股|港股|IBKR|盈透|富途|moomoo|futu|老虎|tiger|长桥|longbridge|嘉信|schwab|robinhood|webull|微牛|stock/i;
  const savOldKind = (a) => {
    const n = String(a.name || "");
    if (a.kind === "invest" || a.kind === "wealth") return SAV_STOCK_RE.test(n) ? "stock" : "fund";
    if (a.kind === "mmf") return "fund";
    if (/报销/.test(n)) return "reimb";
    if (/借给|借出|欠我|还我|待还|应收/.test(n)) return "lent";
    return "current";
  };
  const SAV_KV = 3;
  const SAV_GROUPS = [
    { key: "current", name: "活钱", kinds: ["current"], color: "var(--s-tax)" },
    { key: "fixed", name: "定期", kinds: ["fixed"], color: "var(--s-net)" },
    { key: "stock", name: "股票", kinds: ["stock"], color: "var(--s-lump)" },
    { key: "fund", name: "基金", kinds: ["fund"], color: "var(--s-social)" },
    { key: "recv", name: "应收", kinds: SAV_RECV, color: "var(--sav-recv)" },
  ];
  const savGroup = (kind) => SAV_GROUPS.find((g) => g.kinds.includes(kind)) || SAV_GROUPS[0];
  // 档案里的「记录」（不是设置）：恢复默认、复制档案时不跟着变；家庭共享时带 leaves、shifts（对方算今天上不上班要用），不带工资条
  const RECORD_KEYS = ["leaves", "shifts", "payslips"];
  const PROFILE_KEYS = Object.keys(DEFAULTS).concat("name");
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && typeof o === "object" && k in o).map((k) => [k, o[k]]));
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const makeProfile = (name, settings) => Object.assign({ id: newId() }, DEFAULTS, pick(settings, Object.keys(DEFAULTS)), { name });

  function readJSON(key) {
    try { return JSON.parse(localStorage.getItem(key) || "null"); } catch (e) { return null; }
  }

  // 登录同步（js/sync.js）：登录后档案存在 ACCOUNT_KEY，和没登录时的档案分开；退出登录会删掉它和会话。
  // 会话里有加密钥匙，存在本机，下次打开不用再输密码。
  const SESSION_KEY = "laicai.session", ACCOUNT_KEY = "laicai.v2.account";
  const SYNC = window.LaiCaiSync;
  let session = readJSON(SESSION_KEY);
  if (!session || !session.user || !session.auth || !session.key) session = null;
  let syncTimer = null, syncStatus = "";
  const storeKey = () => (session ? ACCOUNT_KEY : STORE_KEY);

  // 以前「加班到」只在打开「晚饭和加班」时才算；现在单独算。晚饭关着时留下的「加班到」原来不起作用，迁过来时清掉，算法不变
  function upgradeProfile(p) {
    if (!p || typeof p !== "object" || Number(p.ot_v) >= 2) return p;
    return Object.assign({}, p, { ot_v: 2 }, p.dinner ? {} : { ot_end: "" });
  }
  function loadStore() {
    let st = readJSON(storeKey());
    if (!st || !Array.isArray(st.profiles) || !st.profiles.length) {
      const old = (!session && readJSON(OLD_KEY)) || {};
      const p = makeProfile("我的公司", old);
      st = { prefs: pick(old, PREF_KEYS), active: p.id, profiles: [p] };
    }
    st.prefs = Object.assign({}, PREF_DEFAULTS, st.prefs);
    delete st.prefs.palette; delete st.prefs.palette_v2;   // 以前能选配色，现在只有莫兰迪一套
    st.profiles = st.profiles.map((p) => Object.assign({}, DEFAULTS, upgradeProfile(p), { id: p.id || newId(), name: String(p.name || "未命名") }));
    if (!st.profiles.some((p) => p.id === st.active)) st.active = st.profiles[0].id;
    st.savings = cleanSavings(st.savings);
    return st;
  }
  // 存款（账号级，不分企业档案）：
  //   { base: "CNY" | "SGD"（合计、目标、每月计划用哪种货币）,
  //     accounts: [{ id, name, kind, cur: "CNY" | "SGD", rate: 以前填的年利率（不再显示、不参与计算，留着不删）, amount: 最新余额, history: { "2026-12-19": 那天的余额（账户自己的货币） } }],
  //     history: { "2026-06": 合计 }（旧版只记合计；只留第一条账户记录以前的月份，人民币）, goal: { amount, date }, plan,
  //     updated: "2026-12-10"（最后一次改的日子） }
  // 跟着登录同步，不参与家庭共享。从文件、云端读进来的都先过一遍这里（旧版的数据也在这里迁成新格式）
  function cleanSavings(x) {
    const o = x && typeof x === "object" ? x : {};
    const n = (v) => (v === "" || v == null || !isFinite(Number(v)) ? null : Number(v));
    const okM = (k) => /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
    const okD = (k) => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(k);
    const p2 = (v) => String(v).padStart(2, "0");      // 这里会在 pad 定义之前跑，用自己的
    const t = now(), cm = `${t.getFullYear()}-${p2(t.getMonth() + 1)}`, today = `${cm}-${p2(t.getDate())}`;
    const updated = okD(o.updated || "") ? o.updated : "";
    // 余额按天记（"2026-12-19"）。以前按月记的（"2026-11"）换成那个月的一天：上次更新就在那个月用那天，
    // 别的月份用上次更新是几号（没有就 1 号），这样走势上的点间隔均匀；不超过那个月的天数，也不超过今天
    const d0 = updated ? Number(updated.slice(8)) : 1;
    const toDay = (k) => {
      if (updated && updated.startsWith(k)) return updated > today ? today : updated;
      const [y, m] = k.split("-").map(Number), day = `${k}-${p2(Math.min(d0, new Date(y, m, 0).getDate()))}`;
      return day > today ? today : day;
    };
    const legacy = {};
    for (const [k, v] of Object.entries(o.history && typeof o.history === "object" ? o.history : {})) if (okM(k) && n(v) !== null) legacy[k] = n(v);
    const legacyLast = Object.keys(legacy).filter((k) => k <= cm).sort().pop();
    const accounts = (Array.isArray(o.accounts) ? o.accounts : []).filter((a) => a && typeof a === "object").slice(0, 50).map((a) => {
      const kind = SAV_KINDS[a.kind] ? a.kind : savOldKind(a);
      const history = {};
      for (const [k, v] of Object.entries(a.history && typeof a.history === "object" ? a.history : {})) {
        if (n(v) === null) continue;
        if (okD(k)) { if (k <= today) history[k] = n(v); }
        else if (okM(k) && k <= cm) { const d = toDay(k); if (!(d in history)) history[d] = n(v); }   // 同一天已经有按天记的，以按天的为准
      }
      let amount = n(a.amount) || 0;
      const keys = Object.keys(history).sort();
      if (keys.length) amount = history[keys[keys.length - 1]];
      else history[legacyLast ? toDay(legacyLast) : today] = amount;   // 旧版没有分账户的记录：余额算在最后一次记合计的那个月
      if (a.kind === "debt") {                          // 信用卡 / 贷款：填的是欠多少，存成负数
        for (const k of Object.keys(history)) history[k] = -Math.abs(history[k]);
        amount = -Math.abs(amount);
      }
      return {
        id: String(a.id || "").slice(0, 20) || Math.random().toString(36).slice(2, 9),
        name: String(a.name || "账户").slice(0, 30), kind, cur: a.cur === "SGD" ? "SGD" : "CNY",
        amount, rate: n(a.rate), history,
        ...(typeof a.icon === "string" && /^[a-z][a-z-]{0,19}$/.test(a.icon) ? { icon: a.icon } : {}),   // 选过的图标；没选按名字猜
      };
    });
    const first = accounts.flatMap((a) => Object.keys(a.history)).sort()[0];
    const history = {};
    for (const [k, v] of Object.entries(legacy)) if (!first || k < first.slice(0, 7)) history[k] = v;
    const g = o.goal && typeof o.goal === "object" ? o.goal : {};
    const goal = n(g.amount) > 0 ? { amount: n(g.amount), date: okM(g.date || "") ? g.date : "" } : null;
    return { base: o.base === "SGD" ? "SGD" : "CNY", kv: SAV_KV, accounts, history, goal, plan: n(o.plan) > 0 ? n(o.plan) : null, updated };
  }
  let store = loadStore();
  const activeProfile = () => store.profiles.find((p) => p.id === store.active);
  const compose = (prefs) => Object.assign({}, store.prefs, prefs || {}, activeProfile());

  function saveState(opts) {
    for (const k of PREF_KEYS) {
      if (k === "compact" && params.has("widget")) continue;   // 小组件窗口的紧凑模式不带回大窗口
      store.prefs[k] = state[k];
    }
    Object.assign(activeProfile(), pick(state, PROFILE_KEYS));
    try { localStorage.setItem(storeKey(), JSON.stringify(store)); } catch (e) { /* 隐私模式等：不存也能用 */ }
    if (session && !(opts && opts.noSync)) scheduleUpload();
  }
  let state = compose();
  state.compact = params.has("widget");   // 紧凑模式只给 lai_cai.py --widget 打开的小窗口；顶栏不再有开关
  saveState({ noSync: true });   // 旧版数据迁过来以后马上存成新格式

  // ─── 格式化 ────────────────────────────────────────────────────────────────
  const num = (v, d = 0) => (v === "" || v == null || isNaN(Number(v)) ? d : Number(v));
  const fmt0 = (v) => Math.round(v).toLocaleString("en-US");
  const fmt2 = (v) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const yuan = (v) => "¥" + fmt0(v);
  const wan = (v) => (Math.abs(v) >= 10000 ? (v / 10000).toFixed(Math.abs(v) >= 1e6 ? 0 : 1) + " 万" : fmt0(v));
  const pct = (v, d = 1) => (v * 100).toFixed(d) + "%";
  const rateStr = (r) => +(r * 100).toFixed(4) + "%";
  const pad = (n) => String(n).padStart(2, "0");
  const hm = (s) => { const [h, m] = String(s || "0:0").split(":").map(Number); return (h || 0) * 3600 + (m || 0) * 60; };
  const hmStr = (sec) => `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}`;
  const mdStr = (d) => `${d.getFullYear() !== now().getFullYear() ? d.getFullYear() + " 年 " : ""}${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  function dur(sec) {
    sec = Math.max(0, Math.floor(sec));
    const d = Math.floor(sec / 86400), h = Math.floor(sec / 3600) % 24, m = Math.floor(sec / 60) % 60, s = sec % 60;
    const hms = `${h}:${pad(m)}:${pad(s)}`;
    return d ? `${d} 天 ${hms}` : hms;
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const setText = (el, t) => { if (el && el.textContent !== t) el.textContent = t; };
  const setHTML = (el, h) => { if (el && el.__h !== h) { el.innerHTML = h; el.__h = h; } };
  // 用「 · 」隔开的几段：放得下就一行；放不下只在段与段之间换行，不会从一段中间断开（样式见 .parts）
  const parts = (html) => {
    const xs = String(html || "").split(" · ").filter((x) => x.trim());
    return xs.length < 2 ? String(html || "") : `<span class="parts">${xs.map((x) => `<span>${x}</span>`).join("")}</span>`;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ─── 新元汇率 ──────────────────────────────────────────────────────────────
  // 浏览器直接取每日汇率：先 ExchangeRate-API（每天更新），不行再试欧洲央行参考汇率（Frankfurter，工作日更新）。
  // 存在本机，3 小时内不重复取；都连不上就用上次的，再不行用 FX_DEFAULT；档案里手填了汇率就以手填的为准。
  const FX_KEY = "laicai.fx.sgdcny", FX_DEFAULT = 5.16;   // 2026-11-30 的汇率，只在从来没取到过时用
  let fx = readJSON(FX_KEY);
  if (!fx || !(fx.rate > 0)) fx = null;
  let fxBusy = false;
  const fxRate = (s) => (num(s.fx_manual) > 0 ? num(s.fx_manual) : fx ? fx.rate : FX_DEFAULT);
  const fxSource = (s) => (num(s.fx_manual) > 0 ? "手填的汇率" : fx ? `${fx.source} · ${fx.date}` : "默认汇率（还没取到每日汇率）");
  async function fetchJSON(url) {
    const opt = { cache: "no-store" };
    if (window.AbortSignal && AbortSignal.timeout) opt.signal = AbortSignal.timeout(8000);
    const res = await fetch(url, opt);
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }
  async function refreshFx(force) {
    if (fxBusy || (!force && fx && Date.now() - fx.fetched < 3 * 3600e3)) return;
    fxBusy = true;
    const sources = [
      async () => {
        const j = await fetchJSON("https://open.er-api.com/v6/latest/SGD");
        if (j.result !== "success" || !(j.rates && j.rates.CNY > 0)) throw new Error("bad");
        return { rate: j.rates.CNY, date: new Date(j.time_last_update_unix * 1000).toISOString().slice(0, 10), source: "ExchangeRate-API" };
      },
      async () => {
        const j = await fetchJSON("https://api.frankfurter.dev/v1/latest?base=SGD&symbols=CNY");
        if (!(j.rates && j.rates.CNY > 0)) throw new Error("bad");
        return { rate: j.rates.CNY, date: j.date, source: "欧洲央行参考汇率" };
      },
    ];
    for (const get of sources) {
      try {
        fx = Object.assign(await get(), { fetched: Date.now() });
        try { localStorage.setItem(FX_KEY, JSON.stringify(fx)); } catch (e) { /* 存不下就只用这一次 */ }
        if (state.region === "sg") recompute();
        else if (model && !savEdit) renderSavings();
        break;
      } catch (e) { /* 换下一个来源 */ }
    }
    fxBusy = false;
  }

  // ─── 新加坡实习：不算个税、不交 CPF，月薪（新元）按汇率折成人民币 ─────────────
  // 输出和 Salary.compute 一样形状的结果（个税、五险一金都是 0），看板其余部分照常用
  const SG_CFG = { name_cn: "新加坡", sg: true };
  function sgResult(months, gross, ded) {
    const cut = (m) => Math.min(gross, (ded && ded[m]) || 0);
    const n = months.length, total = months.reduce((t, m) => t + gross - cut(m), 0);
    const si = { personal: 0, social: 0, deductible: 0, housing_ee: 0, housing_er: 0, housing_total: 0, si_base: 0, med_base: 0,
      hf_base: 0, pension: 0, medical: 0, unemployment: 0, hf_ee: 0, hf_er: 0, supp_ee: 0, supp_er: 0 };
    return {
      inp: S.makeInputs({ gross, start_month: months[0] }), cfg: SG_CFG, si, n, ee: 0, er: 0,
      monthly: months.map((m) => ({ month: m, lump: 0, payments: [], cum_taxable: 0, tax: 0, sep_tax: 0, salary_tax: 0, gross: gross - cut(m), ded: cut(m), net: gross - cut(m), rate: 0 })),
      payments: [], withheld: 0, settle: 0, sep_tax: 0, salary_income: total, raw_salary: 0, salary_tax: 0,
      extra_months: 0, fixed_extra: 0, perf_amt: 0, lump: 0, apart: false,
      bonus_options: [], bonus: null, bonus_tax: 0, merged_bonus: 0, raw_comp: 0, comp_tax: 0,
      has_stock: false, vest: 0, cost: 0, sale: 0, stock_income: 0, stock_options: [], stock: { name: "", total: 0, net: 0 },
      stock_tax: 0, stock_net: 0, cash_gross: total, si_personal: 0, cash_net: total, hf_account: 0, total_tax: 0,
      package: total, total_net: total, marginal: 0,
    };
  }
  function buildSgModel(s, t) {
    const sgd = num(s.sg_gross);
    if (!(sgd > 0)) return { err: "请填实习月薪（新元）。" };
    const rate = fxRate(s), gross = sgd * rate;
    let hasEntry = false, ey = t.getFullYear() - 10, em = 1, endY = null, endM = null;
    try {
      if (String(s.entry || "").trim()) { [ey, em] = S.parseEntry(s.entry); hasEntry = true; }
      if (String(s.end || "").trim()) [endY, endM] = S.parseEntry(s.end);
    } catch (e) { return { err: e.message }; }
    if (endY != null && (endY * 12 + endM < ey * 12 + em)) return { err: "实习结束不能早于实习开始。" };
    const sch = schedule(s);
    if (sch.total <= 0) return { err: "下班时间要晚于上班时间，且扣掉休息后还有工时。" };
    if (!(s.workdays || []).length) return { err: "至少选一个工作日。" };
    const inRange = (y, m) => (y > ey || (y === ey && m >= em)) && (endY == null || y < endY || (y === endY && m <= endM));
    const cache = new Map();
    const yearRes = (y) => {
      if (!cache.has(y)) {
        const months = [];
        for (let m = 1; m <= 12; m++) if (inRange(y, m)) months.push(m);
        const lv = leaveDeductions(s, y, gross), r = months.length ? sgResult(months, gross, lv && lv.amounts) : null;
        cache.set(y, r ? { year: y, row: { in_policy: true, lapse_extra: 0, r }, r, lv } : null);
      }
      return cache.get(y);
    };
    const entryDate = hasEntry ? new Date(ey, em - 1, 1) : null;
    const preview = !!entryDate && t < entryDate;
    const ended = endY != null && t >= new Date(endY, endM, 1);
    const totalMonths = hasEntry && endY != null ? endY * 12 + endM - (ey * 12 + em) + 1 : null;
    return {
      s, sg: { sgd, rate, endY, endM, ended, totalMonths, source: fxSource(s) },
      cfg: SG_CFG, base: S.makeInputs({ gross, city: "sg" }), plan: S.makePlan({ entry_year: ey, entry_month: em }),
      sch, payDay: clamp(Math.round(num(s.pay_day, 10)), 1, 31), payLag: s.pay_month === "this" ? 0 : 1, hasEntry, ey, em, entryDate, preview,
      year: preview ? ey : ended ? endY : t.getFullYear(), yearRes, rows: null, dayKey: t.toDateString(),
    };
  }

  // ─── 模型：把设置变成逐年计算结果 ──────────────────────────────────────────
  function buildModel(s, t) {
    if (s.region === "sg") return buildSgModel(s, t);
    const cfg = S.CITIES[s.city] || S.CITIES.shanghai;
    const supp = cfg.supp_max > 0 ? num(s.supp) / 100 : 0;
    const base = S.makeInputs({
      gross: num(s.gross), city: s.city in S.CITIES ? s.city : "shanghai",
      months: num(s.months, 12), perf_months: num(s.perf),
      bonus_mode: s.bonus_mode in S.BONUS_MODES ? s.bonus_mode : "auto", bonus_split: !!s.split,
      housing_ee: num(s.hf_ee, 7) / 100, housing_er: num(s.hf_er, 7) / 100, supp_ee: supp, supp_er: supp,
      special_deduction: num(s.special),
      stock_vest: num(s.stock), stock_cost: num(s.stock_cost), stock_sale: null,
      stock_deferred: !!s.stock_deferred,
      // 年终奖、股票单独计税政策执行到 2027-12-31：2027 年及以前按 bonus_mode（默认取税少的），
      // 2028 年起暂时全部并入综合所得（projectYear 对政策期外的年份用 preferential=false 那一套，
      // 那一套只允许并入，bonus_mode 不起作用）
      preferential: false,
    });

    const thisYear = t.getFullYear();
    let hasEntry = false, ey = thisYear - 10, em = 1;
    if (String(s.entry || "").trim()) {
      try { [ey, em] = S.parseEntry(s.entry); hasEntry = true; } catch (e) { return { err: e.message }; }
    }
    let stockStart = num(s.stock_start) || null;
    const grants = num(s.stock_grants) || null;
    if (!hasEntry && !stockStart && grants) stockStart = thisYear;   // 没填入职：股票从今年起算
    const plan = S.makePlan({
      entry_year: ey, entry_month: em, years: 3,
      bonus_next_year: !!s.bonus_next_year, prorate: !!s.prorate,
      fixed_month: num(s.fixed_month) || null,
      perf_month: s.perf_month === "cny" ? "cny" : (num(s.perf_month) || null),
      stock_start: stockStart, stock_grants: grants, stock_multiple: num(s.stock_multiple, 1) || 1,
    });

    const err = S.validate(Object.assign({}, base, { fixed_pay_month: 12, perf_pay_month: 12 })) || S.validatePlan(plan);
    if (err) return { err };
    const sch = schedule(s);
    if (sch.total <= 0) return { err: "下班时间要晚于上班时间，且扣掉午休后还有工时。" };
    if (!(s.workdays || []).length) return { err: "至少选一个工作日。" };
    const payDay = clamp(Math.round(num(s.pay_day, 10)), 1, 31);

    const cache = new Map();
    const yearRes = (y) => {
      if (!cache.has(y)) {
        const lv = leaveDeductions(s, y, base.gross), withLv = (b) => (lv ? Object.assign({}, b, { deductions: lv.amounts }) : b);
        const row = S.projectYear(withLv(base), plan, y);
        cache.set(y, row ? { year: y, row, r: row.r, lv } : null);
      }
      return cache.get(y);
    };

    const entryDate = hasEntry ? new Date(ey, em - 1, 1) : null;
    const preview = !!entryDate && t < entryDate;
    const year = preview ? ey : thisYear;

    let rows = null;
    if (hasEntry) {
      const [, sLast] = S.stockYears(plan);
      const lastYear = Math.max(year + 2, num(s.stock) && sLast ? sLast + 1 : 0);
      const years = clamp(lastYear - ey + 1, 1, 10);
      rows = [];   // 和 S.project 一样逐年算，只是每年带上那一年请假扣的钱
      for (let k = 0; k < years; k++) rows.push(yearRes(ey + k).row);
    }
    return { s, cfg, base, plan, sch, payDay, payLag: s.pay_month === "this" ? 0 : 1, hasEntry, ey, em, entryDate, preview, year, yearRes, rows, dayKey: t.toDateString() };
  }

  // 一天的上班时段：上下班时间，减去不计薪的休息（午休，可选晚饭），休息超出上班时段的部分不算，重叠的合并。
  // 填了「加班到」，一天就延到加班结束：off = 合同上的下班，en = 实际收工。
  // 月薪不变，多出来的时间只会把时薪摊薄；base = 不加班时一天计薪多久（晚饭整段落在上下班之间才扣）
  function schedule(s) {
    const st = hm(s.work_start), off = hm(s.work_end);
    const en = s.ot_end ? Math.max(off, hm(s.ot_end)) : off;
    const raw = [["午休", s.lunch_start, s.lunch_end]];
    if (s.dinner) raw.push(["晚饭", s.dinner_start, s.dinner_end]);
    const breaks = [];
    raw.map(([name, a, b]) => ({ name, a: clamp(hm(a), st, en), b: clamp(hm(b), st, en) }))
      .filter((x) => x.b > x.a).sort((x, y) => x.a - y.a)
      .forEach((x) => {
        const last = breaks[breaks.length - 1];
        if (last && x.a <= last.b) { last.b = Math.max(last.b, x.b); last.name += "、" + x.name; }
        else breaks.push(x);
      });
    const total = en - st - breaks.reduce((t, x) => t + x.b - x.a, 0);
    let base = total;
    if (en > off) {
      const dinIn = !!s.dinner && hm(s.dinner_start) >= st && hm(s.dinner_end) <= off;
      base = schedule(Object.assign({}, s, { ot_end: "", dinner: dinIn })).total;
    }
    return { st, en, off, breaks, total, base };
  }
  function workedSeconds(sch, sec) {
    if (sec <= sch.st) return 0;
    const x = Math.min(sec, sch.en);
    return x - sch.st - sch.breaks.reduce((t, b) => t + clamp(x, b.a, b.b) - b.a, 0);
  }
  const breakAt = (sch, sec) => sch.breaks.find((b) => sec >= b.a && sec < b.b);

  // ─── 法定节假日 ────────────────────────────────────────────────────────────
  // 国务院办公厅的放假安排，逐条对照原文录入并核对过星期几：
  //   2026 年：2025-11-04 发布（新华社全文）
  //   2027 年：国办发明电〔2026〕10 号，2026-11-05 发布（中国政府网）
  // off = 放假（含调休放假），work = 调休上班。没有数据的年份按「工作日」设置算。新加坡档案不套用。
  const HOLIDAY_DATA = {
    2026: {
      off: [["元旦", "01-01", "01-03"], ["春节", "02-15", "02-23"], ["清明", "04-04", "04-06"], ["劳动节", "05-01", "05-05"],
        ["端午", "06-19", "06-21"], ["中秋", "09-25", "09-27"], ["国庆", "10-01", "10-07"]],
      work: [["元旦", "01-04"], ["春节", "02-14"], ["春节", "02-28"], ["劳动节", "05-09"], ["国庆", "09-20"], ["国庆", "10-10"]],
    },
    2027: {
      off: [["元旦", "01-01", "01-03"], ["春节", "02-05", "02-13"], ["清明", "04-03", "04-05"], ["劳动节", "05-01", "05-05"],
        ["端午", "06-09", "06-09"], ["中秋", "09-15", "09-15"], ["国庆", "10-01", "10-07"]],
      work: [["春节", "01-31"], ["春节", "02-14"], ["劳动节", "05-08"], ["国庆", "09-26"], ["国庆", "10-09"]],
    },
  };
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const HOLIDAYS = (() => {
    const map = {};
    for (const [y, { off, work }] of Object.entries(HOLIDAY_DATA)) {
      for (const [name, a, b] of off) {
        const [am, ad] = a.split("-").map(Number), [bm, bd] = b.split("-").map(Number);
        for (let t = new Date(+y, am - 1, ad); t <= new Date(+y, bm - 1, bd); t.setDate(t.getDate() + 1)) {
          map[ymd(t)] = { type: "off", name };
        }
      }
      for (const [name, md] of work) map[`${y}-${md}`] = { type: "work", name };
    }
    return map;
  })();
  const HOLIDAY_YEARS = Object.keys(HOLIDAY_DATA).map(Number);

  // 新加坡人力部（MOM）公布的公共假期，逐条对照原文录入并核对过星期几：
  //   2026 年：2025-06-16 新闻稿（开斋节、哈芝节当时注明「待确认」）
  //   2027 年：2026-06-18 新闻稿
  // 落在周日的，原文注明次日周一放假（第三项 1 = 补假）。落在周六的不顺延：按《雇佣法》由公司另给一天假或一天工资，各家做法不同，这里不算。
  const SG_HOLIDAY_DATA = {
    2026: [["元旦", "01-01"], ["农历新年", "02-17"], ["农历新年", "02-18"], ["开斋节", "03-21"], ["耶稣受难日", "04-03"], ["劳动节", "05-01"],
      ["哈芝节", "05-27"], ["卫塞节", "05-31"], ["卫塞节", "06-01", 1], ["国庆日", "08-09"], ["国庆日", "08-10", 1],
      ["屠妖节", "11-08"], ["屠妖节", "11-09", 1], ["圣诞节", "12-25"]],
    2027: [["元旦", "01-01"], ["农历新年", "02-06"], ["农历新年", "02-07"], ["农历新年", "02-08", 1], ["开斋节", "03-10"], ["耶稣受难日", "03-26"],
      ["劳动节", "05-01"], ["哈芝节", "05-17"], ["卫塞节", "05-20"], ["国庆日", "08-09"], ["屠妖节", "10-28"], ["圣诞节", "12-25"]],
  };
  const SG_HOLIDAYS = {};
  for (const [y, list] of Object.entries(SG_HOLIDAY_DATA)) for (const [name, md, lieu] of list) SG_HOLIDAYS[`${y}-${md}`] = { type: "off", name, inLieu: !!lieu };
  const SG_HOLIDAY_YEARS = Object.keys(SG_HOLIDAY_DATA).map(Number);

  // s：谁的设置，默认是当前档案；家庭合计里传对方的。中国大陆档案用国务院的放假安排，新加坡档案用 MOM 的公共假期
  const holidayOf = (d, s = state) => (s.holidays === false ? null : (s.region === "sg" ? SG_HOLIDAYS : HOLIDAYS)[ymd(d)] || null);
  // 另一个地区的公共假期（日历上可以叠加显示，不影响上不上班）
  const otherHolidayOf = (d, s = state) => { const h = (s.region === "sg" ? HOLIDAYS : SG_HOLIDAYS)[ymd(d)]; return h && h.type === "off" ? h : null; };

  // 请假：在日历上点工作日标记。请假的日子不算工作日（和法定假日一样，月薪按剩下的工作日摊）。调休 = 用加班换来的假
  const LEAVES = { annual: "年假", comp: "调休", sick: "病假", personal: "事假", other: "休假" };
  // 某一天改上不上班（在日历上点那天设）：休息日加班、公司调班（这两种这天算工作日）；工作日改成休息（公司调休，不算请假）。
  // 算工作日的天数、月薪怎么摊、扣工资的请假，都按改过以后的算
  const SHIFTS = { ot: "加班", work: "调班", rest: "休息" };
  const shiftOf = (d, s = state) => {
    const X = s.shifts, k = X && typeof X === "object" ? X[ymd(d)] : null;
    return Object.prototype.hasOwnProperty.call(SHIFTS, k) ? k : null;
  };
  const leaveOf = (d, s = state) => {
    const L = s.leaves, k = L && typeof L === "object" ? L[ymd(d)] : null;
    return Object.prototype.hasOwnProperty.call(LEAVES, k) ? k : null;
  };
  // 不算请假时这天要不要上班：先看这天有没有改过（加班、调班、改休息），再看周末、放假、调休上班
  const naturalWorkday = (d, s = state) => {
    const h = holidayOf(d, s);
    return h ? h.type === "work" : (s.workdays || []).includes(d.getDay());
  };
  const baseWorkday = (d, s = state) => {
    const sh = shiftOf(d, s);
    return sh ? sh !== "rest" : naturalWorkday(d, s);
  };
  const isWorkday = (d, s = state) => baseWorkday(d, s) && !leaveOf(d, s);
  // 扣工资的请假（设置里选哪几种，默认事假）：某年每个月请了几天、按日薪扣多少。
  // 日薪 = 月薪 ÷ 当月本该上班的天数（含请假那几天；不含周末、放假），日薪口径选 21.75 时 ÷ 21.75。一个月最多扣到 0
  const unpaidLeaves = (s = state) => new Set((Array.isArray(s.leave_unpaid) ? s.leave_unpaid : DEFAULTS.leave_unpaid).filter((k) => k in LEAVES));
  function leaveDeductions(s, y, gross) {
    const L = s.leaves && typeof s.leaves === "object" ? s.leaves : null, unpaid = unpaidLeaves(s);
    if (!L || !unpaid.size || !(gross > 0)) return null;
    const months = {};
    for (const [k, v] of Object.entries(L)) {
      const mm = /^(\d{4})-(\d\d)-(\d\d)$/.exec(k);
      if (!mm || +mm[1] !== y || !unpaid.has(v)) continue;
      const d = new Date(y, mm[2] - 1, +mm[3]), m = d.getMonth() + 1;
      if (!baseWorkday(d, s)) continue;
      const x = months[m] || (months[m] = { days: 0, kinds: new Set() });
      x.days++; x.kinds.add(v);
    }
    const amounts = {};
    for (const [m, x] of Object.entries(months)) {
      let basis = 21.75;
      if (s.day_basis !== "21.75") { basis = 0; for (let d = 1; d <= daysInMonth(y, m); d++) if (baseWorkday(new Date(y, m - 1, d), s)) basis++; }
      x.basis = basis;
      x.amount = amounts[m] = Math.min(gross, gross * x.days / Math.max(1, basis));
      x.names = [...x.kinds].map((k) => LEAVES[k]).join("、");
    }
    return Object.keys(amounts).length ? { months, amounts } : null;
  }
  // 某月照发工资（带薪）的请假：不在「扣工资的请假」里的那几种，几天、哪几种
  function paidLeaveIn(s, y, m) {
    const L = s.leaves && typeof s.leaves === "object" ? s.leaves : null, unpaid = unpaidLeaves(s);
    if (!L) return null;
    let days = 0;
    const kinds = new Set();
    for (let d = 1; d <= daysInMonth(y, m); d++) {
      const dt = new Date(y, m - 1, d), k = leaveOf(dt, s);
      if (k && !unpaid.has(k) && baseWorkday(dt, s)) { days++; kinds.add(k); }
    }
    return days ? { days, names: Object.keys(LEAVES).filter((k) => kinds.has(k)).map((k) => LEAVES[k]).join("、") } : null;
  }
  function workdaysIn(y, m, s = state) {
    let n = 0;
    for (let d = 1; d <= daysInMonth(y, m); d++) if (isWorkday(new Date(y, m - 1, d), s)) n++;
    return n;
  }
  function workdaysBefore(t, s = state) {
    let n = 0;
    for (let d = 1; d < t.getDate(); d++) if (isWorkday(new Date(t.getFullYear(), t.getMonth(), d), s)) n++;
    return n;
  }

  // 一个月的到手拆成「工资」和「一次性收入」两块。发一次性收入的那个月：工资部分 = 这个月不发它时的累计预扣
  // （之前的月份照实际算，前面并入过的年终奖也算在累计里），单独计税的那笔税归一次性收入，剩下的差额也归它。
  // 这样每个月的工资税 + 一次性收入的税 = 当月个税，各月加起来 = 全年
  const rowOf = (r, m) => r.monthly.find((x) => x.month === m);
  function part(res, m) {
    const x = rowOf(res.r, m);
    if (!x) return null;
    const pay = x.lump > 0;
    let salTax = x.tax;
    if (pay) {
      const merged = (x.payments || []).filter((p) => !p.separate).reduce((a, p) => a + p.amount, 0);
      const before = res.r.monthly.reduce((a, q) => a + (q.month < m ? q.salary_tax || 0 : 0), 0);
      salTax = merged > 0 ? Math.max(0, S.annualTax(Math.max(0, x.cum_taxable - merged)) - before) : (x.salary_tax != null ? x.salary_tax : x.tax);
      salTax = Math.min(salTax, x.tax);
    }
    const lumpTax = x.tax - salTax, lumpNet = pay ? x.lump - lumpTax : 0;
    return {
      month: m, x, gross: x.gross != null ? x.gross : res.r.inp.gross, si: res.r.si.personal, lump: x.lump, rate: x.rate,
      ded: x.ded || 0, lv: (res.lv && res.lv.months[m]) || null,   // 这个月请假扣的钱（扣过以后的 gross 是当月应发工资）
      salNet: x.net - lumpNet, salTax, lumpNet, lumpTax: pay ? lumpTax : 0,
      net: x.net, tax: x.tax,
    };
  }

  // 每笔一次性收入：发放日期、税前、预计到手
  function payments(M, res) {
    const r = res.r, out = [];
    const sepTotal = r.payments.filter((p) => p.separate).reduce((a, p) => a + p.amount, 0);
    const byMonth = {};
    for (const p of r.payments) (byMonth[p.month] = byMonth[p.month] || []).push(p);
    for (const [m, group] of Object.entries(byMonth)) {
      const pt = part(res, Number(m));
      let sepNets = 0;
      const items = group.map((p) => {
        const it = { p, year: res.year, amount: p.amount, separate: p.separate, date: paymentDate(M, res, p) };
        if (p.separate) { it.net = p.amount - r.sep_tax * p.amount / sepTotal; sepNets += it.net; }
        return it;
      });
      const merged = items.filter((i) => !i.separate);
      const mergedAmt = merged.reduce((a, i) => a + i.amount, 0);
      for (const i of merged) i.net = (pt.lumpNet - sepNets) * i.amount / mergedAmt;
      out.push(...items);
    }
    return out.sort((a, b) => a.date - b.date);
  }
  function paymentDate(M, res, p) {
    const y = res.year;
    if (p.part === "perf" && M.plan.perf_month === "cny") {
      const [fm, fd] = S.springFestival(y);
      const d = new Date(y, fm - 1, fd - 7);
      if (d.getMonth() + 1 === p.month) return d;
    }
    return new Date(y, p.month - 1, Math.min(M.payDay, daysInMonth(y, p.month)));
  }
  // 某个月的工资哪天到账：发上个月工资的（默认），12 月的工资次年 1 月发薪日才到
  function salaryPayDate(M, y, m) {
    const k = y * 12 + (m - 1) + (M.payLag || 0), yy = Math.floor(k / 12), mm = (k % 12) + 1;
    return new Date(yy, mm - 1, Math.min(M.payDay, daysInMonth(yy, mm)));
  }
  const payDayText = (M) => `工资${M.payLag ? "次月" : "当月"}${M.payDay >= 31 ? "月底" : ` ${M.payDay} 号`}发`;
  // 某年到 t 为止已经发了的（标准记法：钱到账、税扣掉那天才记）：工资部分按那个月工资到账那天，
  // 一次性收入按各自到账那天，公积金跟着工资一起缴。和逐月到手里画成深色的部分一致。
  // 按天累计的（本月上了几天班就算几天）是另一个数，界面上叫「预计累计」
  function paidToDate(M, res, t) {
    const day = startOfDay(t), key = res.year + "|" + +day;   // 每秒都要算快照，同一天只算一次
    if (M.paidCache && M.paidCache.key === key) return M.paidCache.v;
    const o = { net: 0, tax: 0, hf: 0, lumpNet: 0, next: null };
    for (let m = 1; m <= 12; m++) {
      const pt = part(res, m);
      if (!pt) continue;
      const d = salaryPayDate(M, res.year, m);
      if (day >= d) { o.net += pt.salNet; o.tax += pt.salTax; o.hf += res.r.si.housing_total; }
      else if (!o.next) o.next = { m, date: d, net: pt.salNet, tax: pt.salTax };
    }
    for (const it of payments(M, res)) if (day >= startOfDay(it.date)) { o.net += it.net; o.tax += it.amount - it.net; o.lumpNet += it.net; }
    M.paidCache = { key, v: o };
    return o;
  }
  const partName = (r, p) => (p.part === "perf" ? "年终奖" : Math.abs(r.extra_months - 1) < 1e-9 ? "第 13 薪" : "第 13 薪起的固定部分");

  // ─── 某一刻的快照 ──────────────────────────────────────────────────────────
  const MODE_LABEL = { net: "到手", gross: "税前", all: "总包" };

  function snapshot(M, t) {
    const sch = M.sch;
    const sec = t.getHours() * 3600 + t.getMinutes() * 60 + t.getSeconds() + t.getMilliseconds() / 1000;
    const y = M.preview ? M.ey : t.getFullYear();
    const m = M.preview ? M.em : t.getMonth() + 1;
    const res = M.yearRes(y);
    const pt = res && part(res, m);
    const S_ = M.s || state;
    const wd = isWorkday(t, S_);
    const wdMonth = Math.max(1, workdaysIn(t.getFullYear(), t.getMonth() + 1, S_));
    const D = S_.day_basis === "21.75" ? 21.75 : wdMonth;

    const monthAmount = (mode) => {
      if (!pt) return 0;
      if (mode === "gross") return pt.gross;
      if (mode === "net") return pt.salNet;
      return res.r.package / res.r.n;   // 总包：税前总包（月薪 + 奖金 + 股票归属）摊到每个月，公积金另算
    };
    const worked = wd ? workedSeconds(sch, sec) : 0;
    const frac = worked / sch.total;
    const daily = (mode) => monthAmount(mode) / D;
    const today = (mode) => daily(mode) * frac;
    const before = workdaysBefore(t, S_);
    const monthEarned = (mode) => Math.min(monthAmount(mode), daily(mode) * (before + frac));

    // 状态
    let st, label, cdLabel, cdSec, ot = false;
    const nextStart = () => {
      for (let k = (wd && sec < sch.st) ? 0 : 1; k < 15; k++) {
        const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() + k);
        if (isWorkday(d, S_)) return new Date(d.getTime() + sch.st * 1000);
      }
      return null;
    };
    const hol = holidayOf(t, S_);
    if (!wd) {
      const lv = baseWorkday(t, S_) && leaveOf(t, S_);
      st = "rest"; label = lv ? `${LEAVES[lv]}中` : hol && hol.type === "off" ? `${hol.name}假期` : "休息日";
    }
    else if (sec < sch.st) { st = "before"; label = "还没上班"; }
    else if (breakAt(sch, sec)) {
      const b = breakAt(sch, sec);
      st = "lunch"; label = b.name === "午休" ? "午休中" : b.name === "晚饭" ? "晚饭时间" : "休息中";
      cdLabel = `${b.name}还剩`; cdSec = b.b - sec;
    }
    else if (sec < sch.en) {
      st = "work";
      if (sec >= sch.off) { ot = true; label = "加班中"; cdLabel = "加班还剩"; cdSec = sch.en - sec; }
      else {
        const sh = shiftOf(t, S_);
        label = sh === "ot" ? "加班中" : sh === "work" ? "调班上班中" : hol ? "调休上班中" : "上班中"; cdLabel = "距离下班";
        // 有加班时数到合同下班；下班点落在晚饭里，就数到晚饭开始
        const b = sch.en > sch.off && sch.breaks.find((x) => x.a < sch.off && sch.off <= x.b);
        cdSec = (b ? b.a : sch.off) - sec;
      }
    }
    else { st = "off"; label = "已下班"; }
    if (cdSec == null) {
      const ns = nextStart();
      cdLabel = st === "before" ? "距离上班" : "距离开工";
      cdSec = ns ? (ns - t) / 1000 : 0;
    }

    // 今年累计（只在已入职时有意义）
    let ytd = null;
    if (!M.preview && res && pt) {
      const mf = (before + frac) / wdMonth;
      ytd = { net: 0, gross: 0, tax: 0, hf: 0, lumpNet: 0, lumpGross: 0, paid: paidToDate(M, res, t) };
      for (const x of res.r.monthly) {
        if (x.month >= m) break;
        ytd.net += x.net; ytd.gross += (x.gross != null ? x.gross : res.r.inp.gross) + x.lump; ytd.tax += x.tax; ytd.hf += res.r.si.housing_total;
        if (x.lump) { ytd.lumpNet += part(res, x.month).lumpNet; ytd.lumpGross += x.lump; }
      }
      const monthFrac = Math.min(1, S_.day_basis === "21.75" ? (before + frac) / 21.75 : mf);
      ytd.net += monthEarned("net");
      ytd.gross += pt.gross * monthFrac;
      ytd.tax += pt.salTax * monthFrac;
      ytd.hf += res.r.si.housing_total * monthFrac;
      for (const it of payments(M, res)) {
        if (it.p.month === m && it.date <= t) {
          ytd.net += it.net; ytd.gross += it.amount; ytd.tax += it.amount - it.net;
          ytd.lumpNet += it.net; ytd.lumpGross += it.amount;
        }
      }
    }

    return {
      t, sec, y, m, res, pt, wd, wdMonth, D, sch, worked, frac, before, st, ot, label, cdLabel, cdSec,
      monthAmount, daily, today, monthEarned, ytd,
      perSec: (mode) => daily(mode) / sch.total,
    };
  }

  // ─── 数字滚轮 ──────────────────────────────────────────────────────────────
  // 滚动数字。rate = 每秒增加多少：某一位每秒变超过 1.5 次就不做滚动动画（直接换），免得糊成一片
  class Odometer {
    constructor(el) { this.el = el; this.sig = null; this.cols = []; this.rate = null; }
    set(str, rate = 0) {
      const sig = str.replace(/\d/g, "0");
      if (sig !== this.sig) { this.build(str, sig); this.rate = null; }
      if (rate !== this.rate) {
        this.rate = rate;
        for (const c of this.cols) c.col.classList.toggle("fast", rate / c.place > 1.5);
      }
      let k = 0;
      for (const ch of str) {
        if (/\d/.test(ch)) {
          const c = this.cols[k++];
          if (c.d !== ch) { c.d = ch; c.strip.style.transform = `translateY(${-Number(ch) * 10}%)`; }
        }
      }
      this.el.setAttribute("aria-label", str);
    }
    build(str, sig) {
      this.sig = sig;
      this.el.textContent = "";
      this.cols = [];
      const dot = str.indexOf(".");
      const intEnd = dot >= 0 ? dot : str.length;
      [...str].forEach((ch, i) => {
        const dec = dot >= 0 && i > dot;
        if (/\d/.test(ch)) {
          // 这一位代表多少钱：小数点后第 k 位 = 10^-k，整数部分按右边还有几位数字算
          const place = dec ? Math.pow(10, -(i - dot)) : Math.pow(10, str.slice(i + 1, intEnd).replace(/\D/g, "").length);
          const col = document.createElement("span");
          col.className = "odo-col" + (dec ? " odo-dec" : "");
          const strip = document.createElement("span");
          strip.className = "odo-strip";
          for (let n = 0; n < 10; n++) { const s = document.createElement("span"); s.textContent = n; strip.appendChild(s); }
          col.appendChild(strip);
          this.el.appendChild(col);
          this.cols.push({ col, strip, d: null, place });
        } else {
          const s = document.createElement("span");
          s.className = "odo-static" + (dec || ch === "." ? " odo-dec" : "");
          s.textContent = ch;
          this.el.appendChild(s);
        }
      });
    }
  }

  // ─── 渲染：每 100ms ────────────────────────────────────────────────────────
  let model = null;
  const odo = new Odometer($("odometer"));
  const RING_R = [72, 53, 34];

  function setRing(i, p) {
    const el = $("ring" + (i + 1));
    const C = 2 * Math.PI * RING_R[i];
    p = clamp(p || 0, 0, 1);
    el.style.strokeDasharray = `${C} ${C}`;
    el.style.strokeDashoffset = String(C * (1 - p));
    el.style.opacity = p < 0.004 ? "0" : "1";
  }

  function renderClock(t) {
    setHTML($("clock"), `<span class="yr">${t.getFullYear()}-</span>${pad(t.getMonth() + 1)}-${pad(t.getDate())} ` +
      `<span class="wk">周${WEEK[t.getDay()]} </span>${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}`);
  }

  // 时间轴下面的刻度文字互相挤的时候：先按 data-p 从小到大用短写法摆，撞上已经摆好的就藏；
  // 再按同样顺序试着换回完整写法，不撞才换。这样能多留几个刻度，有空位再写全
  function fitLabels(box) {
    const spans = [...box.children].sort((a, b) => a.dataset.p - b.dataset.p);
    const B = box.getBoundingClientRect(), GAP = 8, placed = new Map();
    const fits = (sp, r) => r.left >= B.left - 1 && r.right <= B.right + 1 &&
      ![...placed].some(([o, q]) => o !== sp && r.left < q.right + GAP && q.left < r.right + GAP);
    for (const sp of spans) {
      sp.hidden = false;
      sp.textContent = sp.dataset.short;
      const r = sp.getBoundingClientRect();
      if (fits(sp, r)) placed.set(sp, r); else sp.hidden = true;
    }
    for (const sp of spans) {
      if (!placed.has(sp) || sp.dataset.full === sp.dataset.short) continue;
      sp.textContent = sp.dataset.full;
      const r = sp.getBoundingClientRect();
      if (fits(sp, r)) placed.set(sp, r); else sp.textContent = sp.dataset.short;
    }
  }

  function renderHero(snap) {
    const mode = state.mode;
    const pill = $("statusPill"), pst = snap.ot ? "ot" : snap.st;
    if (pill.dataset.state !== pst) pill.dataset.state = pst;
    const sgEnded = model.sg && model.sg.ended;
    setText($("statusText"), sgEnded ? "实习已结束" : snap.label);
    setHTML($("heroCountdown"), sgEnded ? "" : `${snap.cdLabel}<b>${dur(snap.cdSec)}</b>`);
    setText($("heroLabel"), model.sg
      ? `今日已赚 · 折人民币${model.preview ? "（实习预演）" : ""}`
      : `今日已赚 · ${MODE_LABEL[mode]}${model.preview ? "（入职预演）" : ""}`);
    odo.set(fmt2(snap.today(mode)), snap.wd && snap.st === "work" ? snap.perSec(mode) : 0);   // 到分就够了

    const perSec = snap.perSec(mode);
    const dayFull = snap.daily(mode);
    const sch = snap.sch, otDay = sch.en > sch.off;
    // 加班不另给钱：时薪按收工时间摊薄，旁边给出不加班时的时薪
    const otNote = otDay && sch.base > 0 ? `<i class="meta-was">不加班 ¥${fmt2((dayFull / sch.base) * 3600)}</i>` : "";
    const meta = snap.wd
      ? `<span>每秒 <b>+¥${perSec.toFixed(4)}</b></span><span>时薪 <b>¥${fmt2(perSec * 3600)}</b>${otNote}</span><span>今日满勤 <b>¥${fmt2(dayFull)}</b></span>`
      : `<span>今天不计薪</span><span>工作日满勤 <b>¥${fmt2(dayFull)}</b></span><span>时薪 <b>¥${fmt2(perSec * 3600)}</b></span>`;
    setHTML($("heroMeta"), meta + (model.sg ? `<span>1 新元 = <b>¥${model.sg.rate.toFixed(4)}</b></span>` : ""));

    // 时间轴：休息是斜纹，加班那段是竖纹，合同下班处一道刻度
    const span = sch.en - sch.st;
    const at = (s) => ((s - sch.st) / span) * 100;
    const fillTo = snap.wd ? at(clamp(snap.sec, sch.st, sch.en)) : 0;
    const lunch = (otDay ? `<i class="tl-ot" style="left:${at(sch.off)}%;width:${100 - at(sch.off)}%"></i>` : "") +
      sch.breaks.map((b) => `<i class="tl-lunch" style="left:${at(b.a)}%;width:${at(b.b) - at(b.a)}%"></i>`).join("") +
      (otDay ? `<i class="tl-tick" style="left:${at(sch.off)}%"></i>` : "");
    const track = $("tlTrack");
    if (!track.__built) { track.innerHTML = `<i class="tl-fill"></i>`; track.__built = true; }
    if (track.__lunch !== lunch) {
      track.querySelectorAll(".tl-lunch").forEach((n) => n.remove());
      track.insertAdjacentHTML("beforeend", lunch);
      track.__lunch = lunch;
    }
    track.querySelector(".tl-fill").style.width = fillTo + "%";
    // 刻度文字：放不下先换短的，还放不下就藏起来。优先级：上班、收工、各段休息、合同下班
    const lab = (left, p, full, short) => `<span style="left:${left}%" data-p="${p}" data-full="${full}" data-short="${short}">${full}</span>`;
    const labels = lab(0, 0, hmStr(sch.st), hmStr(sch.st)) +
      sch.breaks.map((b, i) => lab((at(b.a) + at(b.b)) / 2, 2 + i, `${b.name} ${hmStr(b.a)}–${hmStr(b.b)}`, b.name)).join("") +
      (otDay ? lab(at(sch.off), 9, `下班 ${hmStr(sch.off)}`, "下班") : "") +
      lab(100, 1, otDay ? `加班到 ${hmStr(sch.en)}` : hmStr(sch.en), hmStr(sch.en));
    const lbox = $("tlLabels");
    if (lbox.__h !== labels) { setHTML(lbox, labels); lbox.__fitW = 0; }
    const lw = lbox.clientWidth;
    if (lw && lbox.__fitW !== lw) { fitLabels(lbox); lbox.__fitW = lw; }


    // 圆环
    setRing(0, snap.frac);
    setText($("ringV1"), `${(snap.worked / 3600).toFixed(1)} / ${(sch.total / 3600).toFixed(1)} h`);
    if (model.preview) {
      setRing(1, 0); setRing(2, 0);
      setText($("ringV2"), "未入职"); setText($("ringV3"), "未入职");
    } else {
      const done = snap.before + snap.frac;
      setRing(1, done / snap.wdMonth);
      setText($("ringV2"), `${done.toFixed(1)} / ${snap.wdMonth} 天`);
      const p = snap.ytd && snap.res.r.cash_net ? snap.ytd.paid.net / snap.res.r.cash_net : 0;
      setRing(2, p);
      setText($("ringV3"), pct(p, 0));
    }
  }

  // ─── 三种口径的说明（主卡片「今日已赚」旁边的 ⓘ） ─────────────────────────
  function renderModePop() {
    const pop = $("modePop");
    if (pop.hidden || !model) return;
    const snap = snapshot(model, now());
    const res = snap.res && snap.pt ? snap.res : model.yearRes(model.year);
    const r = res && res.r;
    const m = snap.res && snap.pt ? snap.m : r ? r.monthly[0].month : 0;
    const pt = r && part(res, m);
    let rows, title;
    if (!r || !pt) {
      pop.innerHTML = `<h4>三种口径</h4><p class="pop-note">现在不在计薪期内，没有可以对比的数字。</p>`;
      return;
    }
    const lvNote = pt.ded ? `这个月${pt.lv ? `${pt.lv.names} ${pt.lv.days} 天` : "请假"}扣了 <b>${yuan(pt.ded)}</b>。` : "";
    if (model.sg) {
      const v = yuan(pt.gross);
      title = "新加坡实习";
      rows = [
        ["gross", "税前", `${v} / 月`, `实习月薪 S$${fmt0(model.sg.sgd)}，按今天的汇率折成人民币。${lvNote}`],
        ["net", "到手", `${v} / 月`, "实习不算个税、不交 CPF，和税前一样。"],
        ["all", "总包", `${v} / 月`, "没有奖金和股票，也一样。"],
      ];
    } else {
      title = `${res.year} 年 ${m} 月`;
      rows = [
        ["gross", "税前", `${yuan(pt.gross)} / 月`, (pt.ded ? `月薪 <b>${yuan(r.inp.gross)}</b>，${lvNote}` : "当月月薪，") + "没扣五险一金和个税，不含奖金。"],
        ["net", "到手", `${yuan(pt.salNet)}`, `这个月月薪的到手现金：月薪减五险一金 <b>${yuan(pt.si)}</b>、个税 <b>${yuan(pt.salTax)}</b>，不含奖金。个税累计预扣，越到年底越多。`],
        ["all", "总包", `${yuan(r.package / r.n)} / 月`, `税前总包 ÷ ${r.n} 个月：月薪 <b>${yuan(r.salary_income)}</b>` +
          (r.lump > 0.5 ? ` + 奖金 <b>${yuan(r.lump)}</b>` : "，没有奖金") +
          (r.has_stock ? ` + 股票归属 <b>${yuan(r.vest)}</b>` : "") + `。没扣五险一金和个税，不含公积金。`],
      ];
    }
    setHTML(pop, `<h4>三种口径 · ${title}</h4>` + rows.map(([k, n, v, d]) =>
      `<button type="button" role="menuitemradio" aria-checked="${state.mode === k}" data-mode="${k}">` +
      `<span class="mn">${n}</span><span class="mv">${v}</span><span class="md">${d}</span></button>`).join("") +
      `<p class="pop-note">主卡片的数字 = 所选口径的月额 ÷ 当月工作日 ÷ 每天工时，按秒累加。</p>`);
  }
  function placeModePop() {
    const pop = $("modePop");
    if (pop.hidden) return;
    const b = $("modeInfoBtn").getBoundingClientRect();
    const w = Math.min(440, innerWidth - 32);
    const top = b.bottom + 8;
    pop.style.top = top + "px";
    pop.style.left = Math.max(16, Math.min(b.left - 12, innerWidth - w - 16)) + "px";
    pop.style.maxHeight = Math.max(160, innerHeight - top - 16) + "px";
  }
  function toggleModePop(open) {
    const pop = $("modePop"), btn = $("modeInfoBtn");
    open = open == null ? pop.hidden : open;
    pop.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open) { renderModePop(); placeModePop(); }
  }

  // 折叠后标题栏上的一行摘要（展开时不显示）
  function renderSummaries(snap) {
    const folded = new Set(state.collapsed || []);
    if (!folded.size) return;
    const t = (id) => ($(id) ? $(id).innerText.replace(/\s+/g, " ").trim() : "");
    const sums = {
      tiles: () => `本月 ${t("tMonth")} · 今年 ${t("tYear")}`,
      events: () => [`发薪 ${t("evPayMain")}`, `${t("evBonusLabel").replace("下一笔：", "")} ${t("evBonusMain")}`, `${t("evWeekendLabel")} ${t("evWeekendMain")}`].join(" · ").replace(/日还有/g, "日，还有"),
      monthly: () => {
        const res = model.yearRes(model.year);
        return res ? `${model.year} 年到手现金 ${yuan(res.r.cash_net)}` + (model.sg ? "" : ` · 个税 ${yuan(res.r.salary_tax + res.r.bonus_tax)}`) +
          (/已核对/.test(t("actNotes")) ? ` · ${t("actNotes").replace(/：.*$/, "")}` : "") : "";
      },
      flow: () => t("flowHero").replace(/\s*¥[\d,]+(\s*\/\s*月)?$/, "").trim(),
      calendar: () => t("calWeekText"),
      years: () => (model.rows ? `${model.rows[0].year}–${model.rows[model.rows.length - 1].year} 年税前总包 ${yuan(model.rows.reduce((a, x) => a + x.r.package, 0))}` : ""),
    };
    for (const k of folded) if (sums[k] && $("sum-" + k)) setText($("sum-" + k), sums[k]());
  }

  // ─── 渲染：每秒 ────────────────────────────────────────────────────────────
  function tileLabels(a, b) {
    setText($("tTax").previousElementSibling, a);
    setText($("tHf").previousElementSibling, b);
    $("tTaxBar").parentElement.style.visibility = model.sg ? "hidden" : "";
    $("tHfBar").parentElement.style.visibility = model.sg ? "hidden" : "";
  }
  // 新加坡实习：第三、四张卡片换成汇率和新元月薪
  function renderSgTiles(snap) {
    const g = model.sg, res = snap.res, r = res && res.r;
    tileLabels("汇率", "月薪（新元）");
    setHTML($("tTax"), `<small>¥</small>${g.rate.toFixed(4)}`);
    setHTML($("tTaxSub"), parts(`1 新元 · ${esc(g.source)}`));
    setHTML($("tHf"), `<small>S$</small>${fmt0(g.sgd)}`);
    setHTML($("tHfSub"), parts(`≈ <b>${yuan(g.sgd * g.rate)}</b> / 月 · 不算个税、不交 CPF`));
    const all = g.totalMonths ? `实习 ${g.totalMonths} 个月共 <b>${yuan(g.sgd * g.rate * g.totalMonths)}</b>` : "";
    if (model.preview || g.ended || !snap.pt) {
      const res0 = model.yearRes(model.year);
      setHTML($("tMonth"), "—"); $("tMonthBar").style.width = "0";
      setHTML($("tMonthSub"), parts(model.preview ? "实习开始后开始累计" : g.ended ? `实习在 ${g.endY} 年 ${g.endM} 月结束` : "这个月不在实习期内"));
      setHTML($("tYear"), g.ended && res0 ? `<small>¥</small>${fmt0(res0.r.cash_net)}` : "—");
      $("tYearBar").style.width = g.ended ? "100%" : "0";
      setHTML($("tYearSub"), parts(all || (res0 ? `${model.year} 年预计 <b>${yuan(res0.r.cash_net)}</b>` : "")));
      return;
    }
    const mAmt = snap.monthAmount("net"), mEarned = snap.monthEarned("net");
    setHTML($("tMonth"), `<small>¥</small>${fmt2(mEarned)}`);
    $("tMonthBar").style.width = pct(mAmt ? mEarned / mAmt : 0);
    setHTML($("tMonthSub"), parts(`${snap.m} 月 <b>${yuan(mAmt)}</b> · 第 ${Math.min(snap.before + (snap.wd ? 1 : 0), snap.wdMonth)} / ${snap.wdMonth} 个工作日`));
    const y = snap.ytd;
    setHTML($("tYear"), `<small>¥</small>${fmt0(y.paid.net)}`);
    $("tYearBar").style.width = pct(r.cash_net ? y.paid.net / r.cash_net : 0);
    setHTML($("tYearSub"), parts(`预计累计 <b>${yuan(y.net)}</b> · ` + (all || `全年预计 <b>${yuan(r.cash_net)}</b>`)));
  }

  // 综合税率：到手以外被扣掉的全部——个税（工资、年终、股票）加五险一金个人缴的（社保、医保、公积金）——占税前总包
  // （工资 + 年终 + 股票归属）几成。股票税后那部分是自己的钱，不算扣掉的。
  // 「钱去哪了」最后一行、逐年推算表里的「综合税率」、明细里的要点都用这一个
  const deductRate = (tax, si, pkg) => (pkg > 0.5 ? (tax + si) / pkg : null);
  const deductHint = (stock) => `综合税率 = （${stock ? "个税 + 股票个税" : "个税"} + 五险一金个人部分）÷ 税前总包。五险一金个人部分是社保、医保、公积金（个人），税前总包是${stock ? "月薪 + 奖金 + 股票归属" : "月薪 + 奖金"}`;
  function renderTiles(snap) {
    if (model.sg) return renderSgTiles(snap);
    tileLabels("今年已缴个税", "公积金账户 · 今年");
    const mode = state.mode;
    const r = snap.res && snap.res.r;
    if (model.preview || !r) {
      const res = model.yearRes(model.year);
      setHTML($("tMonth"), "—"); $("tMonthBar").style.width = "0";
      setHTML($("tMonthSub"), parts(`入职后开始累计`));
      setHTML($("tYear"), "—"); $("tYearBar").style.width = "0";
      // 还没入职：写入职那年的全年预计，和逐月到手（那一年）图例上的「全年预计」同一套数
      setHTML($("tYearSub"), parts(res ? `全年预计 <b>${yuan(res.r.cash_net)}</b> · ${model.ey} 年 ${model.em} 月入职` : ""));
      setHTML($("tTax"), "—"); $("tTaxBar").style.width = "0";
      // 工资和一次性收入的税；股票归属单独计税，另写
      setHTML($("tTaxSub"), parts(res ? `全年预计 <b>${yuan(res.r.salary_tax + res.r.bonus_tax)}</b>` +
        (res.r.stock_tax > 0.5 ? ` · 股票个税 <b>${yuan(res.r.stock_tax)}</b>` : ` · ${model.ey} 年`) : ""));
      setHTML($("tHf"), "—"); $("tHfBar").style.width = "0";
      setHTML($("tHfSub"), parts(res ? `全年预计 <b>${yuan(res.r.hf_account)}</b> · 每月 <b>${yuan(res.r.si.housing_total)}</b>` : ""));
      return;
    }
    const mAmt = snap.monthAmount(mode), mEarned = snap.monthEarned(mode);
    setHTML($("tMonth"), `<small>¥</small>${fmt2(mEarned)}`);
    $("tMonthBar").style.width = pct(mAmt ? mEarned / mAmt : 0);
    setHTML($("tMonthSub"), parts(`${snap.m} 月${MODE_LABEL[mode]} <b>${yuan(mAmt)}</b> · 第 ${Math.min(snap.before + (snap.wd ? 1 : 0), snap.wdMonth)} / ${snap.wdMonth} 个工作日`));

    const y = snap.ytd, pd = y.paid;
    setHTML($("tYear"), `<small>¥</small>${fmt0(pd.net)}`);
    $("tYearBar").style.width = pct(r.cash_net ? pd.net / r.cash_net : 0);
    setHTML($("tYearSub"), parts(`预计累计 <b>${yuan(y.net)}</b> · 全年预计 <b>${yuan(r.cash_net)}</b>`));

    setHTML($("tTax"), `<small>¥</small>${fmt0(pd.tax)}`);
    const annualCashTax = r.salary_tax + r.bonus_tax;
    $("tTaxBar").style.width = pct(annualCashTax ? pd.tax / annualCashTax : 0);
    setHTML($("tTaxSub"), parts(`预计累计 <b>${yuan(y.tax)}</b> · 全年预计 <b>${yuan(annualCashTax)}</b>`));

    setHTML($("tHf"), `<small>¥</small>${fmt0(pd.hf)}`);
    $("tHfBar").style.width = pct(r.hf_account ? pd.hf / r.hf_account : 0);
    setHTML($("tHfSub"), parts(`预计累计 <b>${yuan(y.hf)}</b> · 每月 <b>${yuan(r.si.housing_total)}</b>`));
  }

  function renderEvents(snap) {
    const t = snap.t, today = startOfDay(t);
    const from = model.preview ? model.entryDate : today;

    // 发薪日
    let pay = null;
    for (let k = -model.payLag; k < 16 && !pay; k++) {
      const i = from.getFullYear() * 12 + from.getMonth() + k, y = Math.floor(i / 12), m = (i % 12) + 1;
      const d = salaryPayDate(model, y, m);
      const res = model.yearRes(y);
      const pt = res && part(res, m);
      if (d >= from && pt) pay = { d, pt };
    }
    if (pay) {
      const n = dayDiff(today, pay.d), lagged = model.payLag && pay.pt.lump;
      setHTML($("evPayMain"), n === 0 ? "今天发薪 🎉" : `${mdStr(pay.d)}<small>还有 ${n} 天</small>`);
      setHTML($("evPaySub"), parts(`预计到账 <b>${yuan(lagged ? pay.pt.salNet : pay.pt.net)}</b> · ` +
        (pay.pt.lump && !lagged ? `含奖金 ${yuan(pay.pt.lump)}` : `${pay.pt.x.month} 月工资`)));
    } else {
      setHTML($("evPayMain"), "—"); setHTML($("evPaySub"), parts(""));
    }

    // 下一笔一次性收入
    const ups = [];
    for (let y = from.getFullYear(); y <= from.getFullYear() + 1; y++) {
      const res = model.yearRes(y);
      if (res) for (const it of payments(model, res)) if (it.date >= from) ups.push(Object.assign(it, { r: res.r }));
    }
    ups.sort((a, b) => a.date - b.date);
    // 同一天发的几笔合成一件事
    const days = [];
    for (const it of ups) {
      const last = days[days.length - 1];
      if (last && +last.date === +it.date) last.items.push(it); else days.push({ date: it.date, items: [it] });
    }
    if (days.length) {
      const a = days[0], n = dayDiff(today, a.date);
      const amount = a.items.reduce((s, i) => s + i.amount, 0), net = a.items.reduce((s, i) => s + i.net, 0);
      const names = (d) => d.items.map((i) => partName(i.r, i.p)).join(" + ");
      const hows = [...new Set(a.items.map((i) => (i.separate ? "单独计税" : "并入当月工资预扣")))].join("、");
      setText($("evBonusLabel"), `下一笔：${names(a)}`);
      setHTML($("evBonusMain"), n === 0 ? "今天到账 🎉" : `${mdStr(a.date)}<small>还有 ${n} 天</small>`);
      const after = days[1] ? ` · 之后：${names(days[1])} ${mdStr(days[1].date)}` : "";
      setHTML($("evBonusSub"), parts(`<b>${yuan(amount)}</b> → 到手约 <b>${yuan(net)}</b> · ${hows}${after}`));
    } else {
      setText($("evBonusLabel"), "下一笔奖金");
      setHTML($("evBonusMain"), "暂无");
      setHTML($("evBonusSub"), parts(model.sg ? "实习没有第 13 薪和年终奖" : num(state.months) > 12 || num(state.perf) > 0 ? "入职当年的那份要到次年才发" : "设置里填一年几薪或年终奖月数"));
    }

    // 周末 + 春节
    let wkLabel = "距离周末", wkMain, wkSub = "";
    if ((state.workdays || []).length >= 7) {
      wkMain = "没有周末 😮‍💨";
    } else if (!snap.wd) {
      const hol = holidayOf(t), lv = baseWorkday(t) && leaveOf(t);
      wkLabel = lv ? `${LEAVES[lv]}中` : hol && hol.type === "off" ? `${hol.name}假期中` : "周末进行中";
      wkMain = `${snap.cdLabel} <small>${dur(snap.cdSec)}</small>`;
    } else {
      let k = 1;   // 调休时可能连上七八天班，多看几天
      while (k < 15 && isWorkday(new Date(t.getFullYear(), t.getMonth(), t.getDate() + k))) k++;
      const lastWork = new Date(t.getFullYear(), t.getMonth(), t.getDate() + k - 1);
      const restDay = new Date(t.getFullYear(), t.getMonth(), t.getDate() + k);
      const restHol = holidayOf(restDay), restLv = baseWorkday(restDay) && leaveOf(restDay);
      const startRest = new Date(lastWork.getTime() + snap.sch.en * 1000);
      const left = (startRest - t) / 1000;
      const rest = restLv ? LEAVES[restLv] : restHol && restHol.type === "off" ? `${restHol.name}假期` : "周末";
      wkLabel = left <= 0 ? rest : `距离${rest}`;
      wkMain = left <= 0 ? `${rest}开始了 🎉` : dur(left);
      wkSub = `${dayDiff(today, lastWork) === 0 ? "今天" : `周${WEEK[lastWork.getDay()]}`} ${hmStr(snap.sch.en)} 下班`;
      if (holidayOf(t)) wkSub = `今天调休上班 · ${wkSub}`;
    }
    // 下一个法定 / 公共假期；没有放假数据的年份，中国大陆档案退回春节倒计时
    const nextHol = nextHolidayBlock(today, state);
    if (nextHol) {
      wkSub += `${wkSub ? " · " : ""}距离${nextHol.name} <b>${dayDiff(today, nextHol.hday)}</b> 天`;
    } else if (state.region !== "sg") {
      for (let y = t.getFullYear(); y <= t.getFullYear() + 1; y++) {
        const [fm, fd] = S.springFestival(y);
        if (!S.SPRING_FESTIVAL[y]) break;
        const n = dayDiff(today, new Date(y, fm - 1, fd));
        if (n >= 0) { wkSub += `${wkSub ? " · " : ""}距离春节 <b>${n}</b> 天`; break; }
      }
    }
    setText($("evWeekendLabel"), wkLabel);
    setHTML($("evWeekendMain"), wkMain);
    setHTML($("evWeekendSub"), parts(wkSub));
  }


  // ─── 日历 ──────────────────────────────────────────────────────────────────
  // 月历 + 本周 + 统计。哪天上班、放假、请假全用上面的 baseWorkday / holidayOf / leaveOf，和看板的数字是同一套规则。
  // 点要上班的日子可以标记请假（存在当前档案的 leaves 里，跟着档案同步）。月份从周一排起，固定 6 行，翻月时高度不跳。
  const md2 = (d) => `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const dateOf = (k) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(k || ""); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  let calNav = null;        // 翻到的月份 { y, m }；null = 跟着今天
  let calLastSt = "";
  let calPop = null;        // 打开的请假小窗 { k: 日期, n: 连续几个工作日 }

  // 在职期间（填了入职、实习起止的，之前之后都不算上班）
  const employedOn = (d) => (!model.entryDate || d >= model.entryDate) &&
    !(model.sg && model.sg.endY != null && d >= new Date(model.sg.endY, model.sg.endM, 1));
  // 一天是什么：work 要上班 / leave 请假 / holiday 公共假期 / rest 周末、不在职
  function dayInfo(d, s = state) {
    const h = holidayOf(d, s), base = employedOn(d) && baseWorkday(d, s), lv = base ? leaveOf(d, s) : null, sh = employedOn(d) ? shiftOf(d, s) : null;
    // 放假那天改成加班也算上班；工作日改成休息就是休息（不算请假）
    const kind = lv ? "leave" : base ? "work" : h && h.type === "off" && sh !== "rest" ? "holiday" : "rest";
    return { h, lv, sh, kind, makeup: kind === "work" && !sh && !!(h && h.type === "work") };
  }

  // from 之后的下一段公共假期（正在放的那段不算）。hday = 第一个假日；start–end = 连着不上班的整段（含周末），
  // withLeave = 再加上紧挨着的请假以后的整段（比别的长才有）
  function nextHolidayBlock(from, s = state) {
    if (s.holidays === false) return null;
    const off = (d) => { const h = holidayOf(d, s); return h && h.type === "off" ? h : null; };
    let k = 1;
    if (off(from)) while (k < 60 && off(addDays(from, k))) k++;
    for (; k <= 400; k++) {
      const d = addDays(from, k), h = off(d);
      if (!h) continue;
      const run = (works) => {
        let a = d, b = d;
        while (dayDiff(from, addDays(a, -1)) > 0 && !works(addDays(a, -1))) a = addDays(a, -1);
        while (dayDiff(d, addDays(b, 1)) < 40 && !works(addDays(b, 1))) b = addDays(b, 1);
        return { start: a, end: b, len: dayDiff(a, b) + 1 };
      };
      const base = run((x) => baseWorkday(x, s)), all = run((x) => isWorkday(x, s));
      return Object.assign({ name: h.name, hday: d, withLeave: all.len > base.len ? all : null }, base);
    }
    return null;
  }

  // 某年的发薪日和一次性收入（年终奖、第 13 薪）到账日
  function payMarks(y) {
    const out = {}, res = model.yearRes(y);
    if (!res) return out;
    for (let m = 1; m <= 12; m++) if (part(res, m)) out[ymd(salaryPayDate(model, y, m))] = "发薪";
    const prev = model.payLag ? model.yearRes(y - 1) : null;
    if (prev && part(prev, 12)) out[ymd(salaryPayDate(model, y - 1, 12))] = "发薪";
    try {
      for (const it of payments(model, res)) {
        const k = ymd(it.date), name = it.p.part === "perf" ? "年终奖" : "13 薪";
        out[k] = out[k] && out[k] !== "发薪" && out[k] !== name ? `${out[k]}、${name}` : name;
      }
    } catch (e) { /* 实习没有 */ }
    return out;
  }

  // 本周、本月、今年上了几天班，年假用了几天，下一个假期和下一次请假
  function calStats(snap, s = state) {
    const today = startOfDay(snap.t), y = today.getFullYear(), m = today.getMonth() + 1;
    const doneToday = snap.wd && snap.st === "off";
    const isDone = (d, info) => info.kind === "work" && (dayDiff(d, today) > 0 || (dayDiff(d, today) === 0 && doneToday));
    const mon = addDays(today, -((today.getDay() + 6) % 7));
    const week = [];
    let wDone = 0, wLeft = 0;
    for (let i = 0; i < 7; i++) {
      const d = addDays(mon, i), info = dayInfo(d, s), diff = dayDiff(today, d), done = isDone(d, info);
      if (done) wDone++; else if (info.kind === "work" && diff > 0) wLeft++;
      week.push({ d, info, diff, done });
    }
    const todayPending = dayInfo(today, s).kind === "work" && !doneToday;
    const count = (a, b) => {
      let total = 0, done = 0, leave = 0, ot = 0;
      for (let d = a; d <= b; d = addDays(d, 1)) {
        const info = dayInfo(d, s);
        if (info.kind === "work") { total++; if (isDone(d, info)) done++; if (info.sh === "ot") ot++; } else if (info.kind === "leave") leave++;
      }
      return { total, done, leave, ot };
    };
    const month = count(new Date(y, m - 1, 1), new Date(y, m - 1, daysInMonth(y, m)));
    const year = count(new Date(y, 0, 1), new Date(y, 11, 31));
    // 今年的年假、调休：已经休了几天、后面安排了几天
    const used = (type) => {
      const o = { taken: 0, planned: 0 };
      for (const [k, v] of Object.entries(s.leaves && typeof s.leaves === "object" ? s.leaves : {})) {
        const d = dateOf(k);
        if (v !== type || !d || d.getFullYear() !== y || dayInfo(d, s).kind !== "leave") continue;
        if (dayDiff(d, today) >= 0) o.taken++; else o.planned++;
      }
      return o;
    };
    const { taken, planned } = used("annual"), comp = Object.assign(used("comp"), { quota: Math.max(0, Math.round(num(s.comp_leave))) });
    let nextLeave = null;
    for (let k = 1; k <= 370 && !nextLeave; k++) {
      const d = addDays(today, k), info = dayInfo(d, s);
      if (info.kind !== "leave") continue;
      let n = 0;
      const types = new Set();
      for (let j = 0; j < 60; j++) {
        const xi = dayInfo(addDays(d, j), s);
        if (xi.kind === "leave") { n++; types.add(LEAVES[xi.lv]); } else if (xi.kind === "work") break;
      }
      nextLeave = { d, n, what: types.size === 1 ? [...types][0] : `请假（${[...types].join("、")}）` };
    }
    return { week, wDone, wLeft, todayPending, month, year, quota: Math.max(0, Math.round(num(s.annual_leave))), taken, planned, comp, nextLeave, hol: nextHolidayBlock(today, s) };
  }

  function renderCalendar(snap) {
    if (!model) return;
    calLastSt = snap.st;
    const s = state, today = startOfDay(snap.t), sg = s.region === "sg";
    const y = calNav ? calNav.y : today.getFullYear(), m = calNav ? calNav.m : today.getMonth() + 1;
    const first = new Date(y, m - 1, 1), start = addDays(first, -((first.getDay() + 6) % 7));
    const pays = payMarks(y), doneToday = snap.wd && snap.st === "off";
    const other = !!state.cal_other, otherTag = sg ? "中" : "新";
    const st = calStats(snap, s);

    setText($("calTitle"), `${y} 年 ${m} 月`);
    $("calToday").hidden = !calNav;
    setText($("calSub"), sg ? "新加坡公共假期 · 点日期可以请假、加班、调班" : "法定节假日和调休 · 点日期可以请假、加班、调班");
    const years = sg ? SG_HOLIDAY_YEARS : HOLIDAY_YEARS;
    const note = $("calNote");
    note.textContent = s.holidays === false ? "设置里关掉了按公共假期放假，只按「工作日」设置算。"
      : !years.includes(y) ? `${y} 年的${sg ? "公共假期" : "放假安排"}还没公布，先按「工作日」设置算。` : "";
    note.hidden = !note.textContent;

    let html = ["一", "二", "三", "四", "五", "六", "日"].map((w, i) => `<div class="cal-wd${i >= 5 ? " we" : ""}" aria-hidden="true">${w}</div>`).join("");
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i), k = ymd(d), inMonth = d.getMonth() === m - 1, info = dayInfo(d, s), diff = dayDiff(today, d);
      const time = diff < 0 ? "past" : diff === 0 ? "today" : "future";
      const done = info.kind === "work" && (diff < 0 || (diff === 0 && doneToday));
      let badge = "", sub = "", cls = "";
      const words = [`${md2(d)} 周${WEEK[d.getDay()]}`];
      if (info.kind === "leave") { badge = "假"; sub = LEAVES[info.lv]; cls = "leave"; words.push(`${sub}（点一下修改）`); }
      else if (info.sh === "ot") { badge = "加"; sub = "加班"; cls = "ot"; words.push("加班，这天算上班（点一下修改）"); }
      else if (info.sh === "work") { badge = "班"; sub = "调班"; cls = "work"; words.push("公司调班，这天上班（点一下修改）"); }
      else if (info.sh === "rest") { badge = "休"; sub = "休息"; cls = "off"; words.push("公司调休，这天休息（点一下修改）"); }
      else if (info.kind === "holiday") {
        badge = "休"; sub = info.h.inLieu ? `${info.h.name}补假` : info.h.name; cls = "off";
        words.push(info.h.inLieu ? `${info.h.name}落在周日，今天补假` : `${info.h.name}，放假`);
        if (sg && d.getDay() === 6) words.push("落在周六不顺延：按《雇佣法》公司另给一天假或一天工资");
      } else if (info.makeup) { badge = "班"; sub = "补班"; cls = "work"; words.push(`${info.h.name}调休，这天上班`); }
      else words.push(info.kind === "work" ? (done ? "已上班" : diff === 0 ? "今天上班" : "要上班") : "休息");
      if (inMonth && pays[k]) { words.push(pays[k] === "发薪" ? "发薪日" : `${pays[k]}到账`); if (!sub) { sub = pays[k].includes("、") ? "奖金" : pays[k]; cls = "pay"; } }
      const oh = other && inMonth ? otherHolidayOf(d, s) : null;
      if (oh) words.push(`${sg ? "中国" : "新加坡"}：${oh.name}`);
      const tap = inMonth && employedOn(d);   // 这个月里在职的每一天都能点：工作日请假、改休息；休息日加班、调班
      const tag = tap ? "button" : "div", label = esc(words.join(" · "));
      html += `<${tag}${tap ? ' type="button"' : ""} class="cal-day" data-date="${k}" data-kind="${info.kind}"${info.sh ? ` data-shift="${info.sh}"` : ""} data-time="${time}"` +
        `${done ? " data-done" : ""}${inMonth ? "" : " data-out"} title="${label}"${tap ? ` aria-label="${label}"` : ""}>` +
        `<span class="cal-n">${d.getDate()}</span>${badge ? `<span class="cal-badge ${cls}">${badge}</span>` : ""}` +
        `<span class="cal-sub ${cls}">${sub}</span>${oh ? `<span class="cal-o">${otherTag} · ${oh.name}</span>` : ""}</${tag}>`;
    }
    $("calGrid").innerHTML = html;

    // 本周
    $("calWeek").innerHTML = st.week.map(({ d, info, diff, done }) => {
      const kind = done ? "done" : info.kind === "work" ? (diff === 0 ? "today" : "todo") : info.kind;
      const g = { done: "✓", today: "今", holiday: "休", leave: "假" }[kind] || "";
      const what = info.sh === "ot" ? "加班" : { done: "已上班", today: "今天上班", todo: "要上班", holiday: info.h && info.h.name, leave: LEAVES[info.lv], rest: "休息" }[kind];
      return `<li data-s="${kind}"${diff === 0 ? " data-today" : ""} title="周${WEEK[d.getDay()]} ${md2(d)} · ${esc(what || "")}"><span class="w">${WEEK[d.getDay()]}</span><span class="g">${g}</span></li>`;
    }).join("");
    let wt;
    if (!st.wDone && !st.wLeft && !st.todayPending) wt = "这周不用上班";
    else {
      wt = `本周已上班 <b>${st.wDone}</b> 天`;
      const now_ = snap.st === "work" ? "上班中" : snap.st === "before" ? "还没上班" : "在休息";
      if (st.todayPending) wt += st.wLeft ? ` · 今天${now_} · 还要上 <b>${st.wLeft}</b> 天` : ` · 今天${now_} · 本周最后一天`;
      else wt += st.wLeft ? ` · 还要上 <b>${st.wLeft}</b> 天` : " · 这周的班上完了";
    }
    $("calWeekText").innerHTML = parts(wt);

    // 统计：一块块的小卡片（像 iOS 的小组件）：上面一行小标题，中间大数字，下面进度条和一行注
    const meter = (a, b, extra = "") => `<div class="meter${extra}"><i style="width:${pct(b ? a / b : 0)}"></i></div>`;
    const big = (n, unit, pre = "") => `<span class="big">${pre ? `<small>${pre}</small>` : ""}<b>${n}</b><small>${unit}</small></span>`;
    const foot = (xs) => { const t = xs.filter(Boolean).join(" · "); return t ? `<span class="tile-note">${parts(t)}</span>` : ""; };   // 窄的时候整段换行，不在半中间断开
    const soon = (n) => `<span class="cd">${n === 0 ? "<b>今天</b>" : `<b>${n}</b><small>天后</small>`}</span>`;
    const rows = [];
    rows.push(`<li class="cal-tile half"><span class="k">本月工作日</span>${big(st.month.done, ` / ${st.month.total} 天`)}${meter(st.month.done, st.month.total)}` +
      `${foot([`还要上 ${Math.max(0, st.month.total - st.month.done)} 天`, st.month.leave ? `请假 ${st.month.leave} 天` : "", st.month.ot ? `含加班 ${st.month.ot} 天` : ""])}</li>`);
    rows.push(`<li class="cal-tile half"><span class="k">今年已上班</span>${big(st.year.done, ` / ${st.year.total} 天`)}${meter(st.year.done, st.year.total)}` +
      `${foot([`还要上 ${Math.max(0, st.year.total - st.year.done)} 天`, st.year.leave ? `请假 ${st.year.leave} 天` : "", st.year.ot ? `含加班 ${st.year.ot} 天` : ""])}</li>`);
    // 年假、调休：填了几天才有。两个都填了就并排两块（右边一栏不比左边的月历长），只填一个就一整块
    const quotas = [];
    if (st.quota > 0) quotas.push(["年假", st.quota, st.taken, st.planned]);
    if (st.comp.quota > 0) quotas.push(["调休", st.comp.quota, st.comp.taken, st.comp.planned]);
    if (!quotas.length) {
      rows.push(`<li class="cal-tile muted"><span class="k">年假、调休</span><span class="tile-note">在<button type="button" class="link-btn" data-act="cal-settings">设置</button>里填每年几天年假、调休，这里就能算还剩几天</span></li>`);
    }
    for (const [name, q, taken, planned] of quotas) {
      const left = q - taken - planned;
      rows.push(`<li class="cal-tile${quotas.length > 1 ? " half" : ""}"><span class="k">${today.getFullYear()} 年${name}</span>` +
        (left >= 0 ? big(left, " 天", "还剩 ") : big(-left, " 天", "超出 ")) +
        `<div class="meter leave"><i style="width:${pct(Math.min(1, taken / q))}"></i><i class="plan" style="width:${pct(Math.min(1, planned / q))}"></i></div>` +
        `${foot([`已休 ${taken} 天`, planned ? `已安排 ${planned} 天` : "", `共 ${q} 天`])}</li>`);
    }
    // 下一个假期、下一次请假：两个都有就并排两块，天数挪到名字右边
    const evs = [];
    if (st.hol) {
      const h = st.hol;
      evs.push({ k: `下一个${sg ? "公共假期" : "法定假期"}`, t: h.name, n: dayDiff(today, h.start),
        foot: [`${md2(h.start)}起`, h.len > 1 ? `连休 ${h.len} 天` : "放 1 天", h.withLeave ? `加上请假一共 ${h.withLeave.len} 天` : ""] });
    }
    if (st.nextLeave) {
      const L = st.nextLeave;
      evs.push({ k: "下一次请假", t: L.what, n: dayDiff(today, L.d), foot: [`${md2(L.d)}起`, L.n > 1 ? `${L.n} 天` : ""] });
    }
    for (const e of evs) {
      rows.push(evs.length > 1
        ? `<li class="cal-tile ev half"><span class="k">${e.k}</span><div class="ev-row"><span class="t">${e.t}</span>${soon(e.n)}</div>${foot(e.foot)}</li>`
        : `<li class="cal-tile ev"><div><span class="k">${e.k}</span><span class="t">${e.t}</span>${foot(e.foot)}</div>${soon(e.n)}</li>`);
    }
    $("calStats").innerHTML = rows.join("");
    setText($("calOtherLabel"), sg ? "同时显示中国的法定假日" : "同时显示新加坡的公共假期");
    $("calOther").checked = other;
    if (calPop && $("calGrid").querySelector(`[data-date="${calPop.k}"]`)) renderCalPop();
    else closeCalPop();
  }

  // 请假小窗：选类型（可以一次连着标几个工作日），或取消
  function workdaysFrom(d, n) {   // 从 d 起 n 个要上班的日子（跳过周末、放假）
    const out = [];
    for (let j = 0; out.length < n && j < 120; j++) { const x = addDays(d, j); if (employedOn(x) && baseWorkday(x)) out.push(x); }
    return out;
  }
  function leaveRun(d, type) {   // 同一类请假连着的一段（中间隔着周末、放假也算连着）
    const out = [d];
    for (const dir of [-1, 1]) {
      for (let j = 1; j < 60; j++) {
        const x = addDays(d, dir * j);
        if (!baseWorkday(x)) continue;
        if (leaveOf(x) !== type) break;
        out.push(x);
      }
    }
    return out;
  }
  // 请假小窗底下的一句：哪几种扣工资、这个月一共扣了多少（扣哪几种在设置里选）
  function leavePayNote(d) {
    const unpaid = unpaidLeaves(), set = `<button type="button" class="link-btn" data-act="settings">设置</button>`;
    const names = Object.keys(LEAVES).filter((k) => unpaid.has(k)).map((k) => LEAVES[k]);
    const paid = Object.keys(LEAVES).filter((k) => !unpaid.has(k)).map((k) => LEAVES[k]);
    const m = d.getMonth() + 1, lv = leaveOf(d), res = model && model.yearRes(d.getFullYear()), x = res && res.lv && res.lv.months[m];
    const amt = x ? (model.sg ? `S$${fmt0(x.amount / model.sg.rate)}` : yuan(x.amount)) : "";
    // 这天标的是带薪的请假：单独说清楚照发工资，算的到手不会变
    if (lv && !unpaid.has(lv)) return `${LEAVES[lv]}带薪，${m} 月的到手现金不变。`;
    if (!names.length) return `请假都带薪，不扣工资。扣哪几种在${set}里改。`;
    return `${names.join("、")}按日薪扣工资${x ? `，${m} 月共扣 <b>${amt}</b>（${x.days} 天）` : ""}；${paid.length ? `${paid.join("、")}带薪照发。` : ""}扣哪几种在${set}里改。`;
  }
  // 点开一天的小窗。本来要上班的日子：标请假（可以一次连着标几个工作日），或者改成休息日（公司调休，不算请假）；
  // 本来休息的日子（周末、放假）和改成休息的日子：设成加班或者公司调班（这天算工作日），设过的可以改回去
  function renderCalPop(btn) {
    const pop = $("calPop"), d = dateOf(calPop.k), info = dayInfo(d), sh = info.sh, natural = naturalWorkday(d), m = d.getMonth() + 1;
    const head = (status) => `<div class="cal-pop-head"><b>${md2(d)} 周${WEEK[d.getDay()]}</b><span>${status}</span>` +
      `<button type="button" class="cal-pop-x" data-act="close" aria-label="关闭">×</button></div>`;
    const hol = info.h && info.h.type === "off" ? `${info.h.name}假期` : "";
    if (natural && sh !== "rest") {
      const lv = leaveOf(d), n = calPop.n, span = workdaysFrom(d, n), last = span[span.length - 1];
      const run = lv ? leaveRun(d, lv) : [];
      pop.innerHTML = head(lv ? `已标记${LEAVES[lv]}` : "要上班") +
        `<div class="cal-pop-n"><span>请假</span><button type="button" data-act="minus" aria-label="少一天"${n <= 1 ? " disabled" : ""}>−</button>` +
        `<b>${n}</b><button type="button" data-act="plus" aria-label="多一天">+</button><span>个工作日</span>` +
        `<small>${n > 1 && last ? `到 ${md2(last)}` : ""}</small></div>` +
        `<div class="cal-pop-types">${Object.entries(LEAVES).map(([key, name]) => `<button type="button" data-leave="${key}"${key === lv ? ' aria-pressed="true"' : ""}>${name}</button>`).join("")}</div>` +
        (lv ? `<div class="cal-pop-clear"><button type="button" class="link-btn danger" data-act="clear1">取消这天的${LEAVES[lv]}</button>` +
          (run.length > 1 ? `<button type="button" class="link-btn danger" data-act="clearRun">取消这一段（${run.length} 天）</button>` : "") + `</div>` : "") +
        `<p class="cal-pop-note">${leavePayNote(d)}</p>` +
        `<div class="cal-pop-alt"><button type="button" class="link-btn" data-shift="rest">改成休息日</button><small>公司调休，不算请假</small></div>`;
    } else {
      const status = sh ? (sh === "rest" ? "已改成休息日" : `已设成${SHIFTS[sh]}`) : hol || "休息";
      const opts = [["ot", "加班"], ["work", "公司调班"]];
      const back = sh ? (sh === "rest" ? "恢复成工作日" : `取消${SHIFTS[sh]}，恢复成${hol || "休息日"}`) : "";
      pop.innerHTML = head(status) +
        `<div class="cal-pop-acts">${opts.map(([key, name]) => `<button type="button" data-shift="${key}"${key === sh ? ' aria-pressed="true"' : ""}>${name}</button>`).join("")}</div>` +
        (back ? `<div class="cal-pop-clear"><button type="button" class="link-btn danger" data-act="clearShift">${back}</button></div>` : "") +
        `<p class="cal-pop-note">${sh === "rest" ? "不上班，不算请假。" : ""}加班、调班的日子算工作日，到手现金不变；加班费不计。</p>`;
    }
    pop.hidden = false;
    if (btn) {   // 刚点开（或者换了一天）：放到那一格下面，从那一格浮出来
      const card = $("calCard").getBoundingClientRect(), b = btn.getBoundingClientRect(), w = pop.offsetWidth;
      const left = clamp(b.left - card.left + b.width / 2 - w / 2, 12, Math.max(12, card.width - w - 12));
      pop.style.left = left + "px";
      pop.style.top = (b.bottom - card.top + 6) + "px";
      fxPopIn(pop, b.left - card.left + b.width / 2 - left);
    }
  }
  function closeCalPop() { calPop = null; fxPopOut($("calPop")); }
  function calGo(dir) {
    const t = startOfDay(now()), cur = calNav || { y: t.getFullYear(), m: t.getMonth() + 1 };
    let y = cur.y, m = cur.m + dir;
    if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
    calNav = dir === 0 || (y === t.getFullYear() && m === t.getMonth() + 1) ? null : { y, m };
    closeCalPop();
    renderCalendar(snapshot(model, now()));
  }


  // ─── 到手核对 ──────────────────────────────────────────────────────────────
  // 每月把工资条或到账短信上的实际数填进来，和这里算的比。「实发」一项就够；明细（应发、社保、公积金、个税）填了就逐项对，
  // 哪一项不一样就给出常见原因。存在当前档案的 payslips 里（跟着同步，不给家庭共享的对方）。新加坡档案按新元只比实发。
  const ymKey = (y, m) => `${y}-${pad(m)}`;
  const slipsOf = (s = state) => (s.payslips && typeof s.payslips === "object" ? s.payslips : {});
  const slipNum = (sl, k) => (sl && sl[k] !== "" && sl[k] != null && isFinite(Number(sl[k])) ? Number(sl[k]) : null);
  const CHECK_PARTS = [
    ["gross", "税前应发", "应发不一样：可能是绩效、加班费、补贴或请假扣款；调过薪的话，设置里的月薪也要改。"],
    ["si", "社保（个人）", "社保不一样：社保基数每年 7 月左右调整，也有公司按最低基数交；这里按月薪在当地上下限之间算。"],
    ["hf", "公积金（个人）", "公积金不一样：比例或基数不同（设置里可以改比例），基数也是每年 7 月左右调整。"],
    ["tax", "个税", "个税不一样：看看设置里的专项附加扣除填对没有；年中入职、公司换了预扣口径也会不同。全年多退少补，次年 3–6 月汇算。"],
  ];
  // 某月算出来的数（人民币；新加坡档案换成新元，只有实发）
  function expectedOf(res, m) {
    const d = part(res, m);
    if (!d) return null;
    const paid = paidLeaveIn(state, res.year, m);
    if (model.sg) return { net: d.net / model.sg.rate, lump: 0, ded: d.ded / model.sg.rate, lv: d.lv, paid };
    const si = res.r.si;
    return { net: d.net, gross: d.gross + d.lump, si: si.social, hf: si.housing_ee, tax: d.tax, lump: d.lump, ded: d.ded, lv: d.lv, paid };
  }
  const diffClass = (d, base) => (Math.abs(d) < 1 ? "ok" : Math.abs(d) < Math.max(10, Math.abs(base) * 0.01) ? "small" : "big");
  const signMoney = (d, cur) => `${d > 0 ? "+" : d < 0 ? "−" : ""}${cur}${fmt2(Math.abs(d)).replace(/\.00$/, "")}`;
  // 看板上要用的：某年各月填了的实发（人民币）
  function actualNet(y, m) {
    const v = slipNum(slipsOf()[ymKey(y, m)], "net");
    return v == null ? null : model.sg ? v * model.sg.rate : v;
  }

  // 「逐月到手」图下面的「实到」一行：每月一格，填过的显示实际到账和差额；点格子在旁边的小窗里填（实发，和可选的明细）
  let actPop = null;               // 打开的小窗 { y, m }
  const compactDiff = (d, cur) => (Math.abs(d) < 1000 ? `${d > 0 ? "+" : "−"}${cur}${fmt0(Math.abs(d))}` : `${d > 0 ? "+" : "−"}${(Math.abs(d) / 1000).toFixed(1)}k`);
  function renderActual(win, narrow) {
    const strip = $("actStrip"), notes = $("actNotes"), sg = !!model.sg, cur = sg ? "S$" : "¥";
    if (!win) { strip.innerHTML = ""; notes.innerHTML = ""; return; }
    const t = startOfDay(now()), nowY = t.getFullYear(), nowK = ymKey(nowY, t.getMonth() + 1);
    const slips = slipsOf();
    let cells = "", n = 0, sumA = 0, sumE = 0, worst = null;
    const parts = [], reasons = new Set();
    for (const { y, m, res } of win) {   // 和图上的 12 个月一一对齐（跨年时去年的月份也能填）
      const e = res && expectedOf(res, m), sl = slips[ymKey(y, m)] || {}, a = slipNum(sl, "net");
      const name = y === nowY ? `${m} 月` : `${y} 年 ${m} 月`;
      // 手机上排成一排可以左右滑，每格写上月份；电脑上 12 格和柱子对齐
      const ml = narrow ? `<i>${m} 月</i>` : "";
      if (!e || model.preview || ymKey(y, m) > nowK) { cells += `<span class="act-cell off" aria-hidden="true">${ml}</span>`; continue; }
      let inner = `${ml}<span class="act-add" aria-hidden="true">+</span>`, cls = "", label = `${name}还没填实际到账，点这里填`;
      if (a != null) {
        const d = a - e.net, c = diffClass(d, e.net);
        n++; sumA += a; sumE += e.net;
        if (c === "big" && (!worst || Math.abs(d) > Math.abs(worst.d))) worst = { name, d };
        inner = `${ml}<b>${fmt0(a)}</b><em class="diff ${c}">${c === "ok" ? "✓" : compactDiff(d, cur)}</em>`;
        cls = " filled"; label = `${name}实际到账 ${cur}${fmt2(a)}，算的 ${cur}${fmt2(e.net)}${c === "ok" ? "，一致" : `，差 ${signMoney(d, cur)}`}；点这里修改`;
      }
      // 明细里填过的项：不一样的都写在图下面，不收起来
      if (!sg) {
        const bad = [];
        for (const [k, name, reason] of CHECK_PARTS) {
          const v = slipNum(sl, k);
          if (v == null) continue;
          const d = v - e[k];
          if (diffClass(d, e[k]) !== "ok") { bad.push(`${name.replace("（个人）", "")} <b class="money">${signMoney(d, "¥")}</b>`); reasons.add(reason); }
        }
        if (bad.length || sl.note) parts.push(`<li><b>${name}</b>${bad.length ? "：" + bad.join("、") : ""}${sl.note ? `${bad.length ? " · " : "："}${esc(sl.note)}` : ""}</li>`);
      }
      cells += `<button type="button" class="act-cell${cls}${actPop && actPop.y === y && actPop.m === m ? " on" : ""}" data-y="${y}" data-m="${m}" aria-label="${label}">${inner}</button>`;
    }
    strip.classList.toggle("grid", !!narrow);
    strip.innerHTML = `<span class="act-k">${narrow ? `实际到账${sg ? "（新元）" : ""} · 点一格填` : `实到${sg ? "<small>新元</small>" : ""}`}</span>` +
      (narrow ? `<div class="act-scroll">${cells}</div>` : cells);
    const sc = strip.querySelector(".act-scroll");
    if (sc && !actPop) sc.scrollLeft = sc.scrollWidth;   // 停在最近的月份
    let sum;
    if (!n) sum = `点「实到」的格子，填工资条上的实发，和算的比`;
    else {
      const D = sumA - sumE;
      sum = `已核对 <b>${n}</b> 个月：实际到账 <b class="money">${cur}${fmt0(sumA)}</b>，算的是 <b class="money">${cur}${fmt0(sumE)}</b>` +
        (Math.abs(D) < n ? "，都对得上 ✓" : `，${D > 0 ? "多" : "少"} <b class="money">${cur}${fmt0(Math.abs(D))}</b>（${(Math.abs(D) / sumE * 100).toFixed(1)}%）`) +
        (worst ? `。差得最多的是 <span class="nw">${worst.name}（<span class="money">${signMoney(worst.d, cur)}</span>）</span>${sg ? "" : "，点那一格可以按工资条逐项对"}` : "") + "。";
    }
    notes.innerHTML = `<p class="act-sum">${sum}</p>` + (parts.length ? `<ul class="act-parts">${parts.join("")}</ul>` : "") +
      (reasons.size ? `<ul class="check-why">${[...reasons].map((x) => `<li>${x}</li>`).join("")}</ul>` : "");
    if (actPop && win.some((x) => x.y === actPop.y && x.m === actPop.m)) renderActPop();
  }
  // 小窗：实发（必填）+ 明细（应发、社保、公积金、个税，可以不填）+ 备注；边填边显示差额
  function renderActPop() {
    const pop = $("actPop"), { y, m } = actPop, res = model.yearRes(y), e = res && expectedOf(res, m);
    if (!e) { closeActPop(); return; }
    const sl = slipsOf()[ymKey(y, m)] || {}, sg = !!model.sg, cur = sg ? "S$" : "¥";
    const field = (k, name, exp) => {
      const v = slipNum(sl, k);
      return `<label class="act-f${k === "net" ? " main" : ""}"><span>${name}</span><small>算的 ${cur}${fmt2(exp)}</small>` +
        `<input class="check-in" type="number" inputmode="decimal" step="any" data-k="${k}" data-exp="${exp}" value="${v == null ? "" : v}" placeholder="${k === "net" ? "实发" : "工资条上的数"}">` +
        `<em class="diff"></em></label>`;
    };
    pop.innerHTML = `<div class="act-pop-head"><b>${y} 年 ${m} 月${e.lump ? "（含奖金）" : ""}</b><button type="button" class="cal-pop-x" data-act="close" aria-label="关闭">×</button></div>` +
      (e.ded ? `<p class="act-lv">已按${e.lv ? `${e.lv.names} ${e.lv.days} 天` : "请假"}扣 <b>−${cur}${fmt0(e.ded)}</b></p>` : "") +
      (e.paid ? `<p class="act-lv">${e.paid.names} ${e.paid.days} 天是带薪的，照发工资，没扣</p>` : "") +
      field("net", sg ? "实际到账（新元）" : "实际到账（实发）", e.net) +
      (sg ? "" : `<div class="act-more">按工资条逐项对（可以不填）</div><div class="act-grid">${CHECK_PARTS.map(([k, name]) => field(k, name, e[k])).join("")}</div>`) +
      `<label class="act-f note"><span>备注</span><input class="check-in" type="text" maxlength="60" data-k="note" value="${esc(sl.note || "")}" placeholder="比如：含 10 月补发的加班费"></label>` +
      `<div class="act-actions">${Object.keys(sl).length ? `<button type="button" class="link-btn danger" data-act="clear">清除这个月</button>` : ""}` +
      `<button type="button" class="pill-btn sm" data-act="save">保存</button></div>`;
    pop.hidden = false;
    pop.querySelectorAll("input[data-exp]").forEach(actPopDiff);
    const cell = $("actStrip").querySelector(`.act-cell[data-m="${m}"]`), card = $("monthlyCard").getBoundingClientRect();
    if (cell) {
      const b = cell.getBoundingClientRect(), w = pop.offsetWidth;
      pop.style.left = clamp(b.left - card.left + b.width / 2 - w / 2, 12, Math.max(12, card.width - w - 12)) + "px";
      pop.style.top = (b.bottom - card.top + 8) + "px";
    }
  }
  function actPopDiff(input) {   // 边填边显示和算的差多少
    const em = input.parentElement.querySelector(".diff"), v = String(input.value).trim(), exp = Number(input.dataset.exp);
    if (v === "" || !isFinite(Number(v))) { em.className = "diff"; em.textContent = ""; return; }
    const d = Number(v) - exp, c = diffClass(d, exp);
    em.className = "diff " + c;
    em.textContent = c === "ok" ? "✓ 一致" : signMoney(d, model.sg ? "S$" : "¥");
  }
  function closeActPop() {
    actPop = null;
    fxPopOut($("actPop"));
    $("actStrip").querySelectorAll(".act-cell.on").forEach((c) => c.classList.remove("on"));
  }
  function saveActPop(clear) {
    const { y, m } = actPop, key = ymKey(y, m), all = Object.assign({}, slipsOf()), next = {};
    if (!clear) {
      $("actPop").querySelectorAll("input[data-k]").forEach((el) => {
        const k = el.dataset.k, v = String(el.value).trim();
        if (k === "note") { if (v) next.note = v.slice(0, 60); }
        else if (v !== "" && isFinite(Number(v))) next[k] = Math.round(Number(v) * 100) / 100;
      });
    }
    if (Object.keys(next).length) all[key] = next; else delete all[key];
    closeActPop();
    setState({ payslips: all });
  }

  // ─── 存款 ──────────────────────────────────────────────────────────────────
  // 每个账户单独记：账户自己的货币（人民币或新元）和每次记的余额（history 按天，同一天记多次留最后一次；按月算时用月底以前最后一次）。
  // 合计 = 各账户在那个月（含）以前最近一次的余额，折成主货币相加。新元按现在的每日汇率折，以前的月份也按现在的汇率折，
  // 所以「每月存下多少」只看存取，不受汇率涨跌影响。目标填了就算还差多少、按最近的速度哪个月能到。
  let savEdit = null;              // 「更新余额」的草稿
  let savOpen = null;              // 展开明细的账户 id
  let savSetOpen = null;           // 展开了「账户设置」的账户 id（重画后保持展开）
  let savIcoOpen = null;           // 展开了图标选择的账户 id
  let savSetDraft = null;          // 「账户设置」里改了还没保存的名字、类型、货币（选图标重画时不丢）
  const ACC = window.LaiCaiAcc || { get: () => null, guess: () => null, svg: () => "", groups: [] };
  // 账户前面的小圆标：选过的图标；没选过按名字猜（银行、支付、证券、现金……）；都没有就用名字的第一个字。
  // 银行和支付用品牌色，通用图标和首字用账户所在分类的颜色
  function accIconKey(a) {
    if (a.icon === "letter") return null;
    if (a.icon && ACC.get(a.icon)) return a.icon;
    return ACC.guess(a.name) || { reimb: "reimb", lent: "lend" }[a.kind] || null;
  }
  // 选图标的格子：按银行、支付、证券……分组，cur 是现在用的那个（显示成按下）。账户设置和添加账户共用
  function icoPicker(a, cur) {
    return `<div class="sav-ico-pick" role="group" aria-label="选一个图标">` + ACC.groups.map(([name, keys]) =>
      `<div class="sav-ico-sec"><h4>${name}</h4><div class="sav-ico-grid">${keys.map((k) => {
        const x = ACC.get(k), full = x ? x.n : "用名字的第一个字";
        return `<button type="button" class="sav-ico-opt" data-pick="${k}" aria-pressed="${k === cur}" aria-label="${esc(full)}" title="${esc(full)}">` +
          `${accAvatar(a, k === "letter" ? null : k)}<small>${x ? x.s : "首字"}</small></button>`;
      }).join("")}</div></div>`).join("") + `</div>`;
  }
  function accAvatar(a, key) {
    const k = key === undefined ? accIconKey(a) : key, x = k ? ACC.get(k) : null;
    const style = x && x.c ? ` style="--av:${x.c}${x.d ? `;--av-dk:${x.d}` : ""}"` : "";
    const cls = `sav-av${x && x.c ? " brand" : ""}`;
    if (x) return `<span class="${cls}" data-icon="${k}"${style} aria-hidden="true">${ACC.svg(k)}</span>`;
    const ch0 = Array.from(String(a.name || "").trim())[0] || "新", ch = /^[a-z]$/i.test(ch0) ? ch0.toUpperCase() : ch0;
    return `<span class="sav-av" data-icon="letter" data-ch="${esc(ch)}" aria-hidden="true"></span>`;
  }
  const CUR = { CNY: { sign: "¥", name: "人民币" }, SGD: { sign: "S$", name: "新元" } };
  const savFx = () => fxRate({});  // 1 新元 = ? 元（每日汇率，和档案里手填的无关）
  const toCur = (v, from, to) => (from === to ? v : from === "SGD" ? v * savFx() : v / savFx());
  const toBase = (v, from) => toCur(v, from, store.savings.base);
  const money = (v, cur) => `${Math.round(v) < 0 ? "−" : ""}${CUR[cur].sign}${fmt0(Math.abs(v))}`;
  const signCur = (d, cur) => signMoney(d, CUR[cur].sign).replace(/\.\d+$/, "");
  const monthOf = (d) => ymKey(d.getFullYear(), d.getMonth() + 1);
  const ymLabel = (k) => { const [y, m] = k.split("-").map(Number); return `${y !== now().getFullYear() ? y + " 年 " : ""}${m} 月`; };
  // 日期标签：「12 月 19 日」（不是今年的加上年份）；只有月份的（旧版的合计）显示成「12 月」
  const dLabel = (k) => { if (k.length < 10) return ymLabel(k); const [y, m, d] = k.split("-").map(Number); return `${y !== now().getFullYear() ? y + " 年 " : ""}${m} 月 ${d} 日`; };
  // 走势的横轴：一个月以内按真实的天数间隔放；跨月时每个月一样长（第几个月 + 这一天在这个月里过了几成），2 月不会比 3 月窄
  const dPos = (k) => { const [y, m, d] = k.split("-").map(Number); return y * 12 + (m - 1) + ((d || 1) - 1) / new Date(y, m, 0).getDate(); };
  const monthsBetween = (a, b) => { const [y1, m1] = a.split("-").map(Number), [y2, m2] = b.split("-").map(Number); return (y2 - y1) * 12 + (m2 - m1); };
  // 账户在某月（含）月底以前最近一次的余额；那时还没开始记就是 null
  function accountAt(a, k) {
    let best = null;
    for (const m of Object.keys(a.history)) if (m.slice(0, 7) <= k && (best == null || m > best)) best = m;
    return best == null ? null : a.history[best];
  }
  // 合计（主货币）。k 缺省 = 现在各账户的余额；给了月份 = 那个月的合计（账户都还没开始记的月份，用旧版记的合计）
  function savTotal(k) {
    const S = store.savings;
    if (!k) return S.accounts.reduce((t, a) => t + toBase(a.amount, a.cur), 0);
    let any = false, t = 0;
    for (const a of S.accounts) { const v = accountAt(a, k); if (v != null) { any = true; t += toBase(v, a.cur); } }
    if (any) return t;
    return k in S.history ? toBase(S.history[k], "CNY") : null;
  }
  // 有记录的月份（哪个账户在那个月记过余额，或者旧版记过合计）→ [月份, 合计]
  function savSeries() {
    const S = store.savings, ks = new Set(Object.keys(S.history));
    for (const a of S.accounts) for (const k of Object.keys(a.history)) ks.add(k.slice(0, 7));
    return [...ks].sort().map((k) => [k, savTotal(k)]).filter((x) => x[1] != null);
  }
  // 从月份 a 到 b 存下多少（主货币）：只看两个月都有记录的账户的余额变化。
  // 新开始记的账户不算存进来的钱，删掉的账户也不算取出；两个月都只有旧版合计的，用合计相减
  function savChange(a, b) {
    let any = false, d = 0;
    for (const acc of store.savings.accounts) {
      const va = accountAt(acc, a), vb = accountAt(acc, b);
      if (va != null && vb != null) { any = true; d += toBase(vb - va, acc.cur); }
    }
    if (any) return d;
    const ta = savTotal(a), tb = savTotal(b);
    return ta != null && tb != null ? tb - ta : null;
  }
  // 家人的一份存款：某个月（含）以前的合计、两个月之间存下多少，折成 B。规则和自己的一样（savTotal / savChange）
  function famTotalAt(T, k, B) {
    let any = false, t = 0;
    for (const a of T.accounts) { const v = accountAt(a, k); if (v != null) { any = true; t += toCur(v, a.cur, B); } }
    if (any) return t;
    return k in T.history ? toCur(T.history[k], "CNY", B) : null;
  }
  function famChange(T, a, b, B) {
    let any = false, d = 0;
    for (const acc of T.accounts) {
      const va = accountAt(acc, a), vb = accountAt(acc, b);
      if (va != null && vb != null) { any = true; d += toCur(vb - va, acc.cur, B); }
    }
    if (any) return d;
    const ta = famTotalAt(T, a, B), tb = famTotalAt(T, b, B);
    return ta != null && tb != null ? tb - ta : null;
  }
  // 家庭合计：自己的合计加上家人那时的合计（家人那时还没开始记的不算）
  const famSum = (k, mine, B) => famSavs().reduce((t, f) => t + (famTotalAt(f.S, k, B) || 0), mine);
  // 这个月开始记的账户（第一个开始记账户的月份不算：那是从头记起，或者从旧版的合计接上）
  function savStarted(k) {
    const A = store.savings.accounts;
    if (!A.some((o) => Object.keys(o.history).some((m) => m.slice(0, 7) < k))) return [];
    return A.filter((a) => Object.keys(a.history).sort()[0].slice(0, 7) === k);
  }
  // 最近每月平均存下多少：6 个月内相邻两次记录的「存下」加起来，按相隔的月数平均
  function savPace() {
    const s = savSeries();
    if (s.length < 2) return null;
    const last = s[s.length - 1][0];
    let sum = 0, gap = 0;
    for (let i = s.length - 1; i > 0 && monthsBetween(s[i - 1][0], last) <= 6; i--) {
      sum += savChange(s[i - 1][0], s[i][0]) || 0;
      gap += monthsBetween(s[i - 1][0], s[i][0]);
    }
    if (!gap) { sum = savChange(s[s.length - 2][0], last) || 0; gap = monthsBetween(s[s.length - 2][0], last); }
    return gap > 0 ? { per: sum / gap } : null;
  }
  // 这个月到手（人民币）：填了实际到账用实际的；没填的话，有年终奖的月份只拿工资比（不然一次性收入把比例拉得很低）
  function netThisMonth() {
    const t = now(), y = t.getFullYear(), m = t.getMonth() + 1, res = model.yearRes(y), d = res && part(res, m);
    if (!d) return null;
    const a = actualNet(y, m);
    if (a != null) return { net: a, what: "实际到手" };
    return d.lumpNet > 0 ? { net: d.salNet, what: "工资到手" } : { net: d.net, what: "到手" };
  }
  // 改存款：在一份拷贝上改，过一遍 cleanSavings，存起来（同步），重画
  function savUpdate(fn) {
    const S = JSON.parse(JSON.stringify(store.savings));
    fn(S);
    S.updated = ymd(now());
    store.savings = cleanSavings(S);
    saveState();
    renderSavings();
    if (model) renderSummaries(snapshot(model, now()));
  }

  // 某个月（缺省 = 现在）各账户的余额折成主货币：正的按类别、按货币加成资产，负的（欠款）加成负债
  function savBreak(k) {
    const groups = {}, curs = { CNY: 0, SGD: 0 }, accs = [];
    let assets = 0, debt = 0;
    for (const a of store.savings.accounts) {
      const v = k ? accountAt(a, k) : a.amount;
      if (v == null) continue;
      const b = toBase(v, a.cur);
      if (b < 0) { debt -= b; accs.push({ a, b }); continue; }
      const g = savGroup(a.kind).key;
      groups[g] = (groups[g] || 0) + b;
      curs[a.cur] += b;
      assets += b;
      accs.push({ a, b });
    }
    return { assets, debt, groups, curs, accs };
  }
  const pctOf = (v, t) => (t > 0 ? (v / t * 100).toFixed(v / t < 0.1 ? 1 : 0) + "%" : "");
  let savDim = (() => { try { return localStorage.getItem("laicai.savDim") || "group"; } catch (e) { return "group"; } })();
  let savMv = (() => { try { return localStorage.getItem("laicai.savMv") === "list" ? "list" : "chart"; } catch (e) { return "chart"; } })();
  let savSel = null;   // 「每月变化」里选中的月份；null = 最近一次记录
  let savFlowData = null, savFlowSibs = [];   // savFlowSibs：卡片上能切的几种分法的数据（量高度用）

  function renderSavings() {
    const S = store.savings, B = S.base, other = B === "CNY" ? "SGD" : "CNY", cm = monthOf(now()), total = savTotal(), series = savSeries();
    const empty = !S.accounts.length && !series.length;
    $("savEditCard").hidden = !savEdit;
    $("savEmpty").hidden = !!savEdit || !empty;
    $("savView").hidden = !!savEdit || empty;
    renderSavFamily();
    if (savEdit || empty) return;

    const br = savBreak(), curs = new Set(S.accounts.map((a) => a.cur));
    const mixed = curs.has(other) || B === "SGD";
    const last = series.length ? series[series.length - 1][0] : null;

    // 主卡：净资产（各账户加起来，欠款是负数），什么时候更新的；有欠款时写总资产、负债、负债率
    let upd = "";
    if (S.updated) {
      const [y, m, d] = S.updated.split("-").map(Number);
      upd = `${y !== now().getFullYear() ? y + " 年 " : ""}${m} 月 ${d} 日更新`;
    } else if (last) upd = `${ymLabel(last)}的余额`;
    setHTML($("savWhen"), `存款合计${upd ? `<span class="sav-upd">${upd}</span>` : ""}`);
    setHTML($("savTotal"), `${Math.round(total) < 0 ? "−" : ""}<small>${CUR[B].sign}</small>${fmt0(Math.abs(total))}`);
    const subs = [];
    if (br.debt > 0) {
      subs.push(`总资产 <b class="money">${money(br.assets, B)}</b>`, `负债 <b class="money">${money(br.debt, B)}</b>`,
        `负债率 <b>${br.assets > 0 ? (br.debt / br.assets * 100).toFixed(1) + "%" : "—"}</b>`);
    }
    if (mixed) subs.push(`约 <b class="money">${money(toCur(total, B, other), other)}</b>`);
    if (br.groups.recv > 0) subs.push(`其中待收回 <b class="money">${money(br.groups.recv, B)}</b>`);   // 待报销、待还款
    setHTML($("savSub"), parts(subs.join(" · ")));
    $("savSub").hidden = !subs.length;

    const lines = [];
    if (last && last < cm) lines.push(`<span class="sav-nudge">本月还没更新余额（上次 ${ymLabel(last)}）</span>`);
    setHTML($("savLines"), lines.map((x) => `<div>${x}</div>`).join(""));
    $("savLines").hidden = !lines.length;

    // 目标和每月计划
    let planLine = "";
    if (S.plan) {
      const prev = series.filter((x) => x[0] < cm).pop(), rec = series.find((x) => x[0] === cm);
      if (prev && rec && monthsBetween(prev[0], cm) === 1) {
        const d = savChange(prev[0], cm);
        planLine = `每月计划存 <b class="money">${money(S.plan, B)}</b> · 本月${d >= S.plan ? "已经完成" : `完成 <b>${Math.max(0, Math.round(d / S.plan * 100))}%</b>`}`;
      } else planLine = `每月计划存 <b class="money">${money(S.plan, B)}</b>`;
    }
    let goal = "";
    if (S.goal) {
      const g = S.goal, left = g.amount - total, p = Math.max(0, Math.min(1, total / g.amount)), pace = savPace();
      goal = `<div class="sav-k">目标 <b class="money">${money(g.amount, B)}</b>${g.date ? ` · ${ymLabel(g.date)}前` : ""}</div>` +
        `<div class="sav-goal-pct"><b>${Math.floor(p * 100)}%</b>${left > 0 ? `<span>还差 <b class="money">${money(left, B)}</b></span>` : "<span>已经达到 🎉</span>"}</div>` +
        `<div class="meter sav"><i style="width:${pct(p)}"></i></div>`;
      const notes = [];
      if (left > 0 && g.date) {
        const ml = monthsBetween(cm, g.date);
        notes.push(ml > 0 ? `要按时达到，每月要存 <b class="money">${money(left / ml, B)}</b>` : "目标月份已经过了");
      }
      if (left > 0 && pace) {
        if (pace.per > 0) {
          const k = Math.ceil(left / pace.per), [y0, m0] = cm.split("-").map(Number), d = new Date(y0, m0 - 1 + k, 1);
          notes.push(`最近平均每月存 <b class="money">${money(pace.per, B)}</b> · 约 <b>${d.getFullYear()} 年 ${d.getMonth() + 1} 月</b>达到`);
        } else notes.push("最近存款没有增加，按这个速度达不到目标");
      }
      if (planLine) notes.push(planLine);
      goal += notes.map((x) => `<p>${parts(x)}</p>`).join("");
    } else {
      goal = `<div class="sav-k">还没设目标</div><p>在「更新余额」里设目标和每月计划，这里算还差多少、哪个月能到</p>` +
        (planLine ? `<p>${parts(planLine)}</p>` : "");
    }
    // 家人的目标接在下面：各自的目标、完成度（用对方自己的货币，对方自己记的余额算）
    for (const { user, S: T } of famSavs()) {
      const fb = T.base;
      if (!T.goal) { goal += `<div class="sav-fam-goal"><div class="sav-k">${esc(user)} 还没设目标</div></div>`; continue; }
      const have = savNetOf(T, fb).net, g = T.goal, left = g.amount - have, p = Math.max(0, Math.min(1, have / g.amount));
      goal += `<div class="sav-fam-goal"><div class="sav-k">${esc(user)} 的目标 <b class="money">${money(g.amount, fb)}</b>${g.date ? ` · ${ymLabel(g.date)}前` : ""}</div>` +
        `<div class="sav-goal-pct"><b>${Math.floor(p * 100)}%</b>${left > 0 ? `<span>还差 <b class="money">${money(left, fb)}</b></span>` : "<span>已经达到 🎉</span>"}</div>` +
        `<div class="meter sav"><i style="width:${pct(p)}"></i></div></div>`;
    }
    setHTML($("savGoal"), goal);

    renderSavMonth(series, B, cm);
    renderSavMix(br, B, curs, mixed);

    // 账户：一类一块。块头写这一类的合计、占总资产几成（下面一根细条），块里每个账户两行：
    // 上面名字 / 余额，下面好久没记 / 比上月、折合主货币；欠款单独一块。点一行展开明细（单独更新、补记、走势）
    if (savOpen && !S.accounts.some((a) => a.id === savOpen)) savOpen = null;
    const groups = SAV_GROUPS.map((g) => ({ key: g.key, name: g.name, color: g.color, list: br.accs.filter((x) => x.b >= 0 && savGroup(x.a.kind) === g) }))
      .concat([{ key: "debt", name: "负债", color: "var(--sav-debt)", list: br.accs.filter((x) => x.b < 0) }])
      .filter((g) => g.list.length);
    groups.forEach((g) => { g.sum = g.list.reduce((t, x) => t + x.b, 0); g.list.sort((a, b) => Math.abs(b.b) - Math.abs(a.b)); });
    groups.sort((a, b) => (a.key === "debt") - (b.key === "debt") || b.sum - a.sum);
    const row = ({ a, b }) => {
      const open = a.id === savOpen, ks = Object.keys(a.history).sort(), lastK = ks[ks.length - 1], prevK = ks[ks.length - 2], debt = a.kind === "debt";
      // 右边小字：比上一次记录多了少了（欠款写多欠 / 还了）；外币账户写折合主货币多少
      // 左边小字：好久没记、（外币账户的）较上月。放不下的整项不显示（不截半个词），所以要紧的放前面
      let chg = "";
      if (prevK) {
        const lm = lastK.slice(0, 7), pm = prevK.slice(0, 7), d = a.history[lastK] - a.history[prevK];
        const when = lm === pm ? "较上次" : monthsBetween(pm, lm) === 1 ? "较上月" : `较 ${ymLabel(pm)}`;
        const recv = SAV_RECV.includes(a.kind);
        chg = !d ? `${when}没变` : debt ? `${when}${d < 0 ? "多欠" : "还了"} <span class="money">${money(Math.abs(d), a.cur)}</span>`
          : recv ? `${when}${d < 0 ? "收回" : "多了"} <span class="money">${money(Math.abs(d), a.cur)}</span>` : `${when} <span class="money">${signCur(d, a.cur)}</span>`;
        chg = `<span class="sav-chg" data-dir="${!d || recv ? "flat" : d > 0 ? "up" : "down"}">${chg}</span>`;   // 欠款存的是负数：d > 0 是还了，也算往好的方向
      }
      // 外币账户：右边金额下面写折合主货币多少，「较上月」挪到左边小字的第一项
      const fx = a.cur !== B ? `<span class="sav-fxv">≈ <span class="money">${money(b, B)}</span></span>` : "";
      const meta = [lastK && lastK.slice(0, 7) < cm ? `上次 ${dLabel(lastK)}` : "", fx ? chg : ""]
        .filter(Boolean).map((x) => `<span>${x}</span>`).join("");
      return `<li class="sav-acc${open ? " open" : ""}" data-id="${esc(a.id)}"><button type="button" class="sav-acc-row${meta ? "" : " nometa"}" aria-expanded="${open}">` +
        accAvatar(a) +
        `<span class="sav-an">${esc(a.name)}</span>${accTrend(a)}<b class="sav-amt money">${money(a.amount, a.cur)}</b>` +
        `<svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>` +
        `<span class="sav-l2"><span class="sav-meta">${meta}</span><span class="sav-side">${fx || chg}</span></span></button>` +
        (open ? savAccountDetail(a, cm, lastK) : "") + `</li>`;
    };
    // 桌面上分左右两列：按顺序放进当前矮的那一列（块头算 2.5 行），手机上按 order 排回原来的顺序
    const cols = [[], []], h = [0, 0];
    groups.forEach((g, i) => { const c = h[1] < h[0] ? 1 : 0; cols[c].push([g, i]); h[c] += 2.5 + g.list.length; });
    const block = ([g, i]) => {
      return `<div class="sav-grp" id="savg-${g.key}" style="--gc:${g.color};order:${i}">` +
        `<div class="sav-grp-head"><i></i><span class="sav-grp-n">${g.name}</span><span class="sav-grp-c">${g.list.length} 个账户</span>` +
        `<b class="sav-grp-sum money">${money(g.sum, B)}</b></div>` +
        `<ul class="sav-grp-list">${g.list.map(row).join("")}</ul></div>`;
    };
    setHTML($("savAccounts"), cols.filter((c) => c.length).map((c) => `<div class="sav-gcol">${c.map(block).join("")}</div>`).join(""));

  }

  // 「每月变化」卡：上面（桌面在左边）是走势图或列表，点一个月份；下面（右边）是那个月比上一次记录的变化
  function renderSavMonth(series, B, cm) {
    if (!series.some((x) => x[0] === savSel)) savSel = null;
    const sel = savSel || (series.length ? series[series.length - 1][0] : null), i = series.findIndex((x) => x[0] === sel);
    $("savPrevM").disabled = i <= 0;
    $("savNextM").disabled = i < 0 || i >= series.length - 1;
    $("savMv").querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mv === savMv)));
    $("savChart").hidden = savMv !== "chart";
    $("savHistory").hidden = savMv !== "list";
    // 列表：每月合计和存下多少，点一行选中那个月；旧版留下的合计可以删
    const S = store.savings;
    setHTML($("savHistory"), `<table class="data sav-hist"><thead><tr><th>月份</th><th class="num">合计</th><th class="num">存下</th><th></th></tr></thead><tbody>` +
      [...series].reverse().map(([k, v], j, arr) => {
        const prev = arr[j + 1], d = prev ? savChange(prev[0], k) : null, legacy = !S.accounts.some((a) => accountAt(a, k) != null);
        const started = savStarted(k).map((a) => a.name);
        return `<tr data-k="${k}"${k === sel ? ' class="sel" aria-current="true"' : ""}><th scope="row">${ymLabel(k)}${legacy ? "<small>以前记的合计</small>" : started.length ? `<small title="开始记：${esc(started.join("、"))}">${started.length > 1 ? `开始记 ${started.length} 个账户` : `开始记：${esc(started[0])}`}</small>` : ""}</th><td class="num money">${money(v, B)}</td>` +
          `<td class="num money">${d == null ? "" : signCur(d, B)}</td><td>${legacy ? `<button type="button" class="link-btn danger" data-legacy-del="${k}">删除</button>` : ""}</td></tr>`;
      }).join("") + `</tbody></table><p class="sav-note">合计按各账户当时最近一次的余额算；「存下」只算前后两次都有记录的账户。补记以前的月份在账户明细里。</p>`);
    if (savMv === "chart") renderSavChart(series); else $("savChartFam").hidden = true;
    renderSavChange(series, B, cm, sel);
  }

  // 选中的月份：比上一次记录存下多少（本月的写占到手几成，隔了几个月的写平均每月）、那个月的合计；有新开始记的账户写一句
  function renderSavChange(series, B, cm, sel) {
    const box = $("savChange"), i = series.findIndex((x) => x[0] === sel);
    if (series.length < 2) {
      setText($("savChgTitle"), series.length ? ymLabel(series[0][0]) : "每月变化");
      setHTML(box, `<p class="sav-none">下个月再更新一次余额，就能看出每月存下多少。</p>`);
      return;
    }
    const L = sel, total = series[i][1], legacyL = !store.savings.accounts.some((a) => accountAt(a, L) != null);
    const stat = (k, v, small, cls) => `<div class="sav-stat${cls ? " " + cls : ""}"><span>${k}</span><b class="money">${v}</b>${small ? `<small>${small}</small>` : ""}</div>`;
    const totalStat = stat("合计", money(total, B), "", "sav-stat-total");
    // 开着家庭共享：再写家庭合计（自己加家人），小字写比上一次多存了多少（只看前后两次都有记录的账户）
    const fams = famSavs(), famStat = (P) => {
      if (!fams.length) return "";
      const ft = famSum(L, total, B), fd = P ? fams.reduce((t, f) => t + (famChange(f.S, P, L, B) || 0), savChange(P, L) || 0) : null;
      return stat("家庭合计", money(ft, B), fd == null ? "" : `比上次 <b class="money">${Math.abs(fd) < 0.5 ? "没有变化" : signCur(fd, B)}</b>`, "sav-stat-total sav-stat-fam");
    };
    const notes = [];
    let h;
    if (i === 0) {
      setText($("savChgTitle"), ymLabel(L));
      h = `<div class="sav-stats">${stat("存下", "—", "第一次记录")}${totalStat}${famStat(null)}</div>`;
    } else {
      const P = series[i - 1][0], gap = monthsBetween(P, L), d = savChange(P, L) || 0, net = netThisMonth();
      setText($("savChgTitle"), `${ymLabel(L)}比 ${ymLabel(P)}`);
      let sub = "";
      if (L === cm && gap === 1 && net && net.net > 0 && d > 0) sub = `占本月到手现金 <b>${Math.round(toCur(d, B, "CNY") / net.net * 100)}%</b>`;
      else if (gap > 1) sub = `平均每月 <b class="money">${signCur(d / gap, B)}</b>`;
      h = `<div class="sav-stats">${stat("存下", Math.abs(d) < 0.5 ? "没有变化" : signCur(d, B), sub)}${totalStat}${famStat(P)}</div>`;
      const started = savStarted(L);
      if (started.length) notes.push(`${ymLabel(L)}开始记：${esc(started.map((a) => a.name).join("、"))}，不算存进来的钱`);
    }
    if (legacyL) notes.push(`${ymLabel(L)}是以前记的合计 <button type="button" class="link-btn danger" data-legacy-del="${L}">删除这条</button>`);
    if (notes.length) h += notes.map((x) => `<p class="sav-note">${x}</p>`).join("");
    setHTML(box, h);
  }

  // 「资产组成」卡：净资产 + 负债 → 总资产 → 按分类 / 账户 / 货币分开；每一块多少、占几成直接写在图右边
  // 资产组成的数据：dim = group（分类）/ cur（货币）/ acc（展开的大图：总资产 → 各类 → 每个账户）
  function savMixData(dim, br, B) {
    // 开着家庭共享时，家人的账户也画进来：同一类里自己的是实色，家人的接在下面，同色加斜条纹（vf = 家人那部分）
    const fam = famSavs().map(({ user, S: T }) => ({ user, accs: T.accounts.map((a) => ({ a, b: toCur(a.amount, a.cur, B), who: user })) }));
    const facc = fam.flatMap((f) => f.accs), fpos = facc.filter((x) => x.b > 0);
    const all = br.accs.map((x) => ({ a: x.a, b: x.b, who: null })).concat(facc), pos = all.filter((x) => x.b > 0).sort((a, b) => b.b - a.b);
    const fAssets = fpos.reduce((t, x) => t + x.b, 0), fDebt = facc.filter((x) => x.b < 0).reduce((t, x) => t - x.b, 0), A = br.assets + fAssets;
    // 每一条鼠标停上去（手机上点一下）的浮框：一行一项。账户写全名、是谁的、原币，外币的再写折合多少
    const accName = (x) => `${x.who ? x.who + " · " : ""}${x.a.name}`;
    const accVal = (x) => `${money(x.a.amount, x.a.cur)}${x.a.cur !== B ? `（≈ ${money(x.b, B)}）` : ""}`;
    const list = (xs) => xs.map((x, i) => ({ k: accName(x), v: accVal(x), sep: i === 0 }));
    const share = (v) => ({ k: "占总资产", v: pctOf(v, A) || "0%" });
    let nodes, groups = null;
    // 各类：合计、占比、账户，按金额从大到小（「分类」直接用；「账户」放在中间一列，账户挨着自己那一类）
    const groupNodes = () => SAV_GROUPS.map((g) => {
      const xs = pos.filter((x) => x.a.kind !== "debt" && savGroup(x.a.kind) === g), v = xs.reduce((t, x) => t + x.b, 0), vf = xs.filter((x) => x.who).reduce((t, x) => t + x.b, 0);
      return { key: g.key, name: g.name, v, vf, color: g.color, g: g.key, xs,
        detail: { title: g.name, rows: [{ k: "合计", v: money(v, B) }, share(v), { k: "账户", v: `${xs.length} 个` }].concat(vf ? [{ k: "其中家人的", v: money(vf, B) }] : [], list(xs)) } };
    }).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
    if (dim === "group") {
      nodes = groupNodes();
    } else if (dim === "cur") {
      nodes = ["CNY", "SGD"].map((c) => {
        const xs = pos.filter((x) => x.a.cur === c), v = xs.reduce((t, x) => t + x.b, 0), vf = xs.filter((x) => x.who).reduce((t, x) => t + x.b, 0), raw = xs.reduce((t, x) => t + x.a.amount, 0);
        return { key: c, name: CUR[c].name, v, vf, color: c === "CNY" ? "var(--s-net)" : "var(--s-tax)",
          detail: { title: CUR[c].name, rows: (c !== B ? [{ k: "原币", v: money(raw, c) }, { k: "折合", v: money(v, B) }] : [{ k: "合计", v: money(v, B) }])
            .concat([share(v), { k: "账户", v: `${xs.length} 个` }], vf ? [{ k: "其中家人的", v: money(vf, B) }] : [], list(xs)) } };
      }).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
    } else {
      // 分类图的大图版：总资产 → 各类 → 每个账户（同一类的挨在一起，自己的在前、家人的在后，都按金额从大到小）。
      // 每个账户一条，不合并；家人的账户只写账户名（条纹和图下面的说明写了是谁的），浮框里写全
      groups = groupNodes();
      nodes = groups.flatMap((g, gi) => g.xs.slice().sort((a, b) => (!!a.who - !!b.who) || b.b - a.b).map((x) => {
        const last = Object.keys(x.a.history).sort().pop();
        return { key: (x.who || "") + x.a.id, name: x.a.name, v: x.b, vf: x.who ? x.b : 0, color: g.color, gi,
          detail: { title: x.a.name, rows: [{ k: "是谁的", v: x.who || "我" }, { k: "类别", v: g.name }, { k: "余额", v: money(x.a.amount, x.a.cur) }]
            .concat(x.a.cur !== B ? [{ k: "折合", v: money(x.b, B) }] : [], [share(x.b)], last ? [{ k: "上次记", v: dLabel(last) }] : []) } };
      }));
    }
    const people = [{ who: "我", assets: br.assets, debt: br.debt }].concat(fam.map((f) => ({ who: f.user, assets: f.accs.filter((x) => x.b > 0).reduce((t, x) => t + x.b, 0), debt: f.accs.filter((x) => x.b < 0).reduce((t, x) => t - x.b, 0) })));
    const debts = all.filter((x) => x.b < 0).map((x) => ({ a: x.a, b: -x.b, who: x.who }));
    br = Object.assign({}, br, { assets: A, debt: br.debt + fDebt, fam: fam.length ? fam.map((f) => f.user) : null });
    return { nodes, groups, br, B, people, debts, curs: new Set(all.map((x) => x.a.cur)) };
  }
  const famNote = (b) => (b.fam ? `条纹是 ${b.fam.join("、")} 共享的账户，总资产、净资产和负债都含家人的` : "");
  let savMixArgs = null;   // 画卡片时的 br、B，展开大图时用
  function renderSavMix(br, B, curs, mixed) {
    // 平时只有「分类」「货币」两个视角（有两种货币才有「货币」）；每个账户在「展开」的大图里
    savMixArgs = { br, B };
    const g = savMixData("group", br, B);
    const dims = [["group", "分类"]].concat(g.curs.size > 1 ? [["cur", "货币"]] : []);
    const dim = dims.some((d) => d[0] === savDim) ? savDim : "group";
    setHTML($("savDim"), dims.map(([k, n]) => `<button type="button" role="radio" data-dim="${k}" aria-checked="${k === dim}">${n}</button>`).join(""));
    savFlowData = dim === "group" ? g : savMixData(dim, br, B);
    savFlowSibs = dims.map(([k]) => (k === dim ? savFlowData : k === "group" ? g : savMixData(k, br, B)));   // 两种分法都量一下，图取高的那个
    $("savBigBtn").style.visibility = dim === "group" ? "" : "hidden";   // 「货币」下没有这个按钮，但位置留着，切换时卡片不跳
    setText($("savFlowFam"), famNote(savFlowData.br));
    $("savFlowFam").hidden = !savFlowData.br.fam;
    drawSavFlow();
    if ($("savBig").open) drawSavBig();   // 大图开着：跟着重画
    const fx = $("savFx");
    fx.hidden = !mixed;
    if (mixed) setHTML(fx, parts(`1 新元 = ¥${savFx().toFixed(4)} · ${esc(fxSource({}))} · 以前的月份也按这个汇率折`));
  }

  // ─── 资产组成的大图：在「分类」下点「展开看每个账户」，铺满屏幕画 总资产 → 各类 → 每个账户 ───
  // 手机上自动横屏：先试全屏 + 锁定横屏（安卓的浏览器可以）；锁不了（iPhone 的浏览器不让网页锁方向），
  // 竖着拿时把整张大图转 90° 铺满屏幕（.rot），横过手机正着看；真横过来了就不转
  const savBigRot = () => matchMedia("(orientation: portrait)").matches && innerWidth <= 720 && (navigator.maxTouchPoints > 0 || "ontouchstart" in window);
  let savBigLocked = false;
  function drawSavBig() {
    const dlg = $("savBig");
    if (!savMixArgs || !dlg.open) return;
    dlg.classList.toggle("rot", savBigRot());   // 锁成横屏、屏幕真横过来了就不转；还竖着（锁不了，或者浏览器说锁了但没转）就转 90°
    const rot = dlg.classList.contains("rot");
    const f = savMixData("acc", savMixArgs.br, savMixArgs.B);
    setText($("savBigNote"), famNote(f.br));
    $("savBigNote").hidden = !f.br.fam;
    // 转了 90°：浮框放在大图里面（跟着一起转），位置换成转过之后的坐标
    drawSavFlow($("savFlowBig"), f, rot ? { pos: (e) => ({ x: e.clientY, y: innerWidth - e.clientX, W: innerHeight, H: innerWidth }) } : {});
  }
  async function openSavBig() {
    const dlg = $("savBig");
    if (dlg.open) return;
    $("savBigInner").append($("tooltip"));    // 弹窗在最上层：浮框放进弹窗里才盖得住；转了 90° 时跟着一起转
    if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
    savBigLocked = false;
    drawSavBig();          // 先画出来（竖着拿就先转 90°），不等锁屏：有的浏览器锁方向会一直不回话
    $("savBigClose").focus({ preventScroll: true });
    if (innerWidth <= 720 && matchMedia("(orientation: portrait)").matches && screen.orientation && screen.orientation.lock) {
      const late = (ms) => new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms));
      try {
        const de = document.documentElement;
        if (de.requestFullscreen && !document.fullscreenElement) await Promise.race([de.requestFullscreen({ navigationUI: "hide" }), late(1500)]);
        await Promise.race([screen.orientation.lock("landscape"), late(1500)]);
        savBigLocked = true;   // 真横过来会触发 resize，重画时就不再转
      } catch (e) {            // 锁不了方向（iPhone）：保持转 90° 的样子；全屏也退出来
        if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      }
      if (dlg.open) drawSavBig();
    }
  }
  function closeSavBig() {
    const dlg = $("savBig");
    if (chartTip && chartTip.sav) chartTip.hide();
    $("tooltip").hidden = true;
    document.body.append($("tooltip"));
    if (savBigLocked) { try { screen.orientation.unlock(); } catch (e) { /* 没锁过 */ } savBigLocked = false; }
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    if (dlg.open) dlg.close();
  }
  $("savBigBtn").addEventListener("click", openSavBig);
  $("savBigClose").addEventListener("click", closeSavBig);
  $("savBig").addEventListener("cancel", (e) => { e.preventDefault(); closeSavBig(); });   // Esc
  $("savBig").addEventListener("click", (e) => { if (e.target === $("savBig")) closeSavBig(); });   // 点弹窗外面
  addEventListener("resize", () => { if ($("savBig").open) drawSavBig(); });   // 转过手机、窗口变了：重画

  // 桑基图：左边净资产、负债，中间总资产，右边按选的维度分开。宽度跟着卡片走。
  // 右边每一条都写全：名字按字宽换行，不截断、不合并；每条要多高就留多高，图跟着长高。
  // 每一条（块、连线、文字）鼠标停上去在浮框里写完整内容，手机上点一下（再点或点别处收起）
  function drawSavFlow(box = $("savFlow"), f = savFlowData, view = {}) {
    if (!f || !f.nodes.length || !(f.br.assets > 0)) { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    const { nodes, groups, br, B, people, debts } = f, A = br.assets;
    const W = Math.max(280, box.clientWidth || 320), narrow = W < 520;
    const top = 28, bot = 6, nw = 10, gap = 8, lw = narrow ? 50 : 64, rw = narrow ? 112 : groups ? (W >= 900 ? 300 : 220) : 150;   // 按账户分时卡片占满一行，右边的字宽一些，少换行
    // 右边的字：量真实字宽换行；占比跟在名字最后一行后面，放不下就单独一行；下面一行金额
    const cs = getComputedStyle(box), fs = parseFloat(cs.getPropertyValue("--t-small")) || 12;
    const ctx = drawSavFlow.ctx || (drawSavFlow.ctx = document.createElement("canvas").getContext("2d"));
    ctx.font = `${fs}px ${cs.fontFamily}`;
    const LG = 14;   // 字和色块之间留 14px：被挤开的、特别细的，从色块拉一条引线到自己的名字
    const tw = (t) => ctx.measureText(t).width * 1.04, maxW = rw - nw - LG - 4;   // 右边留 4px；量出来的宽度多算一点余量
    const wrap = (t) => {
      const out = [];
      let line = "";
      for (const ch of [...String(t)]) {
        // 右括号、逗号、句号这些不放在行首：跟着上一行（宁可超出一点点）
        if (line && tw(line + ch) > maxW && !/[）」』】、，。！？：；%)\]]/.test(ch)) { out.push(line.trimEnd()); line = ch === " " ? "" : ch; } else line += ch;
      }
      out.push(line);
      return out;
    };
    const LN = 15, VAL = 17, BG = 6;   // 名字每行 15，金额一行 17，两条之间至少 6
    const blocks = nodes.map((x) => {
      const pctT = pctOf(x.v, A), lines = wrap(x.name);
      if (tw(lines[lines.length - 1]) + 5 + tw(pctT) > maxW) lines.push("");
      return { lines, pctT, h: lines.length * LN + VAL };
    });
    // 先按盒子本来的高度定比例（电脑上和左边的「每月变化」一样高，大图里是弹窗剩下的高度）；
    // 字要的地方比色块多时图跟着长高（下面算完再定 H）。先清掉上次撑高的高度再量，免得越画越高
    const base = narrow ? 220 : 250;
    box.style.minHeight = "";
    const H0 = Math.max(base, Math.round(box.clientHeight) || 0);
    // 有「各类」这一列（按账户分）：总资产在 30%、各类在 62% 的位置；没有就总资产在中间
    // 手机上各类的字写在块的左边，总资产往左挪，给它腾地方
    const xL = lw, xR = W - rw, xM = Math.round(xL + (xR - xL) * (groups ? (narrow ? 0.15 : 0.3) : 0.46)), xG = groups ? Math.round(xL + (xR - xL) * (narrow ? 0.66 : 0.62)) : 0;
    const left = [];
    const netV = A - br.debt, row = (k, v, sep) => ({ k, v, sep });
    const per = people.length > 1;
    if (netV > 0) left.push({ name: "净资产", v: netV, color: "var(--sav-net)",
      detail: { title: "净资产", rows: [row("合计", money(netV, B)), row("占总资产", pctOf(netV, A))].concat(per ? people.map((p, i) => row(p.who, money(p.assets - p.debt, B), i === 0)) : []) } });
    if (br.debt > 0) left.push({ name: "负债", v: Math.min(br.debt, A), color: "var(--sav-debt)",
      detail: { title: "负债", rows: [row("合计", money(br.debt, B)), row("负债率", pctOf(br.debt, A))].concat(debts.map((x, i) => row(`${x.who ? x.who + " · " : ""}${x.a.name}`, money(x.b, B), i === 0))) } });
    const mid = { title: per ? "总资产（含家人）" : "总资产", rows: [row("合计", money(A, B))].concat(per ? people.map((p, i) => row(p.who, money(p.assets, B), i === 0)) : []) };
    const n = Math.max(nodes.length, left.length, groups ? groups.length : 0);
    let k = 0;
    // 从上往下排色块。lh 给了每条字的高度时：每条字的第一行对准自己色块的中间，色块之间按字要的高度拉开
    // （细的、挨得近的往下让，不让字去挪位置），所以每个名字都正对着自己那一条
    const lay = (list, lh) => {
      let y = 0;
      const out = [];
      list.forEach((x, i) => {
        const h = Math.max(1.5, x.v * k);
        if (i) { const p = out[i - 1]; y = Math.max(p.y + p.h + gap, lh ? p.y + p.h / 2 + lh(i - 1) - h / 2 : 0); }
        out.push(Object.assign({}, x, { y, h }));
      });
      return { out, h: out.length ? y + out[out.length - 1].h : 0 };
    };
    const GH = 30;   // 中间各类的字两行（名字 占比 / 金额）
    const measure = () => {
      const R = lay(nodes, (i) => blocks[i].h + BG), Lf = lay(left), G = groups ? lay(groups, () => GH + 2) : { out: [], h: 0 }, span = Math.max(R.h, Lf.h, G.h);
      const lr = R.out[R.out.length - 1];
      return { R, Lf, G, span, ext: Math.max(top + span + bot, top + (span - R.h) / 2 + lr.y + lr.h / 2 - 7 + blocks[blocks.length - 1].h + 2) };
    };
    // 按高度 h0 定比例排一遍（k 跟着定下来）。字要的地方比色块多、图比 h0 高：先把色块按比例收一些（最多收到一半）
    // 争取放下；还放不下才长高（大图里滚着看）
    const fit = (h0) => {
      const k0 = (h0 - top - bot - gap * (n - 1)) / A;
      k = k0;
      const M = measure();
      if (M.ext <= h0) return M;
      let lo = k0 * 0.5, hi = k0;
      k = lo;
      const low = measure();
      if (low.ext > h0) return low;
      for (let it = 0; it < 18; it++) { k = (lo + hi) / 2; if (measure().ext <= h0) lo = k; else hi = k; }
      k = lo;
      return measure();
    };
    let M = fit(H0);
    const own = Math.ceil(Math.max(H0, M.ext));   // 这一张图自己要多高
    // 放到高度 h 里：多出来的高度让色块按比例放大铺满；放大了反而放不下就按原来的排
    const fitTo = (h) => { if (h > own) { M = fit(h); if (M.ext > h) M = fit(H0); } };
    // 量别的分法用（见下面）：measure "h" 要多高，measure "k" 放到 view.H 里时的比例
    if (view.measure === "h") return own;
    if (view.measure === "k") { fitTo(view.H); return k; }
    // 卡片里的图：「分类」「货币」两种分法一样高（取高的那个），来回切换卡片不跳；
    // 比例也一样（取小的那个）：总金额一样，总资产、净资产、负债的块就一样粗
    const sibs = box.id === "savFlow" ? savFlowSibs.filter((x) => x !== f) : [];
    let H = own;
    for (const x of sibs) H = Math.max(H, drawSavFlow(box, x, { measure: "h" }) || 0);
    fitTo(H);
    let kk = k;
    for (const x of sibs) { const kx = drawSavFlow(box, x, { measure: "k", H }); if (kx > 0) kk = Math.min(kk, kx); }
    if (kk < k) { k = kk; M = measure(); }
    if (M.ext > H) H = Math.ceil(M.ext);
    const oy = (H - M.ext) / 2;   // 比例收小了、图没占满：上下居中
    const { R, Lf, G, span } = M, y0 = top + oy;
    R.out.forEach((x) => { x.y += y0 + (span - R.h) / 2; });
    Lf.out.forEach((x) => { x.y += y0 + (span - Lf.h) / 2; });
    G.out.forEach((x) => { x.y += y0 + (span - G.h) / 2; });
    const mH = A * k, mY = y0 + (span - mH) / 2;
    box.style.minHeight = H > H0 ? H + "px" : "";   // 账户多、名字长的时候图跟着长高，字不挤
    const band = (x0, a0, b0, x1, a1, b1) => { const c = (x0 + x1) / 2; return `M${x0},${a0.toFixed(1)}C${c},${a0.toFixed(1)} ${c},${a1.toFixed(1)} ${x1},${a1.toFixed(1)}L${x1},${b1.toFixed(1)}C${c},${b1.toFixed(1)} ${c},${b0.toFixed(1)} ${x0},${b0.toFixed(1)}Z`; };
    // 家人的那一截：同色斜条纹（每种颜色一个条纹图案）。连线是条纹，右边的色块是条纹加一圈同色细边
    const hatchIds = new Map(), hatch = (color) => { if (!hatchIds.has(color)) hatchIds.set(color, `sfH${hatchIds.size}`); return `url(#${hatchIds.get(color)})`; };
    let links = "", rects = "", labels = "", hits = "", my = mY;
    Lf.out.forEach((x, i) => {
      const h = x.v * k;
      links += `<path class="sf-link" data-li="${i}" style="fill:${x.color}" d="${band(xL + nw, x.y, x.y + x.h, xM, my, my + h)}"/>`;
      my += h;
    });
    // 一段连线：自己的那截实色，家人的那截条纹（fr = 家人占几成）
    const flow = (attr, x0, a0, h0, x1, a1, h1, color, fr) => {
      let out = "";
      if (fr < 1) out += `<path class="sf-link" ${attr} style="fill:${color}" d="${band(x0, a0, a0 + h0 * (1 - fr), x1, a1, a1 + h1 * (1 - fr))}"/>`;
      if (fr > 0) out += `<path class="sf-link sf-fam" ${attr} style="fill:${hatch(color)}" d="${band(x0, a0 + h0 * (1 - fr), a0 + h0, x1, a1 + h1 * (1 - fr), a1 + h1)}"/>`;
      return out;
    };
    const frOf = (x) => (x.vf ? Math.min(1, x.vf / x.v) : 0);
    my = mY;
    if (groups) {
      // 总资产 → 各类；各类 → 自己那一类的账户（按顺序从这一类的块里依次流出）
      G.out.forEach((g, gi) => { links += flow(`data-gi="${gi}"`, xM + nw, my, g.v * k, xG, g.y, g.h, g.color, frOf(g)); my += g.v * k; });
      const gy = G.out.map((g) => g.y);
      R.out.forEach((x, i) => { const h = x.v * k * (G.out[x.gi].h / (G.out[x.gi].v * k)); links += flow(`data-ni="${i}"`, xG + nw, gy[x.gi], h, xR, x.y, x.h, x.color, frOf(x)); gy[x.gi] += h; });
    } else {
      R.out.forEach((x, i) => { const h = x.v * k; links += flow(`data-ni="${i}"`, xM + nw, my, h, xR, x.y, x.h, x.color, frOf(x)); my += h; });
    }
    const rect = (x, y, h, color, attr, fam) => `<rect ${attr} x="${x}" y="${y.toFixed(1)}" width="${nw}" height="${h.toFixed(1)}" rx="2" ${fam ? `class="sf-fam-r" style="fill:${hatch(color)};stroke:${color}"` : `style="fill:${color}"`}/>`;
    Lf.out.forEach((x, i) => { rects += rect(xL, x.y, x.h, x.color, `data-li="${i}"`); });
    rects += rect(xM, mY, mH, "var(--sav-total)", `data-mi="0"`);
    const block = (x0, x, attr) => {
      const fr = frOf(x), rm = x.h * (1 - fr);
      return (fr < 1 ? rect(x0, x.y, rm, x.color, attr) : "") + (fr > 0 ? rect(x0, x.y + rm, x.h - rm, x.color, attr, true) : "");
    };
    G.out.forEach((g, gi) => { rects += block(xG, g, `data-gi="${gi}"`); });
    R.out.forEach((x, i) => { rects += block(xR, x, `data-ni="${i}"`); });
    const defs = hatchIds.size ? `<defs>${[...hatchIds].map(([c, id]) => `<pattern id="${id}" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2.4" height="5" style="fill:${c}"/></pattern>`).join("")}</defs>` : "";
    // 左边的字：挤在一起就往下推，出了底再整体往上收
    const spread = (list, minGap, lo, hi) => {
      const ys = list.map((x) => x.y + x.h / 2);
      ys[0] = Math.max(ys[0], lo);
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + minGap);
      ys[ys.length - 1] = Math.min(ys[ys.length - 1], hi);
      for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - minGap);
      return ys;
    };
    // 一条引线：从色块边上的中点，拉到字的第一行中间（色块特别细、或者字被挤开了才画）
    const lead = (attr, color, x0, y0, x1, y1, thin) => (Math.abs(y1 - y0) > 1.5 || thin
      ? `<path class="sf-lead" ${attr} style="stroke:${color}" d="M${x0},${y0.toFixed(1)}h${x1 > x0 ? 3 : -3}L${x1},${y1.toFixed(1)}"/>` : "");
    let leads = "";
    if (Lf.out.length) spread(Lf.out, 16, 0, H - 6).forEach((y, i) => {
      const x = Lf.out[i];
      labels += `<text class="sf-l" data-li="${i}" x="${xL - LG}" y="${(y + 4).toFixed(1)}" text-anchor="end">${x.name}</text>`;
      leads += lead(`data-li="${i}"`, x.color, xL - 1, x.y + x.h / 2, xL - LG + 3, y, x.h < 6);
    });
    // 右边的字：名字第一行正对自己色块的中间（色块已经按字的高度排开了，不会挤）；特别细的色块拉一条引线到名字
    const tops = blocks.map((b, i) => R.out[i].y + R.out[i].h / 2 - 7);
    const tx = xR + nw + LG;
    R.out.forEach((x, i) => {
      const b = blocks[i], t0 = tops[i];
      leads += lead(`data-ni="${i}"`, x.color, xR + nw + 1, x.y + x.h / 2, tx - 3, t0 + 7, x.h < 6);
      // 占比跟在最后一行名字后面；放不下时单独一行（空的 tspan 不会换行，所以占比自己带 x 和 dy）
      labels += `<text class="sf-r" data-ni="${i}" x="${tx}" y="${(t0 + 11).toFixed(1)}">` + b.lines.map((ln, j) => {
        const lastLine = j === b.lines.length - 1;
        if (lastLine && !ln) return `<tspan class="sf-p" x="${tx}" dy="${LN}">${b.pctT}</tspan>`;
        return `<tspan x="${tx}" dy="${j ? LN : 0}">${esc(ln)}</tspan>` + (lastLine ? `<tspan class="sf-p" dx="5">${b.pctT}</tspan>` : "");
      }).join("") + `</text>` +
        `<text class="sf-v money" data-ni="${i}" x="${tx}" y="${(t0 + b.lines.length * LN + 13).toFixed(1)}">${money(x.v, B)}</text>`;
      const y0 = t0 - 3, y1 = t0 + b.h + 3;   // 感应区只罩这一条的字（色块、连线自己也能触发），不会伸到下一条
      hits += `<rect class="sf-hit" data-ni="${i}"${x.g ? ` data-g="${x.g}"` : ""} x="${xR - 4}" y="${y0.toFixed(1)}" width="${rw + 4}" height="${(y1 - y0).toFixed(1)}"/>`;
    });
    // 中间各类的字：写在块的右边，带一圈底色描边，压在连线上也看得清；名字和占比，金额在浮框里也有
    if (G.out.length) {
      const gt = G.out.map((g) => g.y + g.h / 2 - 7);   // 同样正对自己的块（块已经按字的高度排开）
      G.out.forEach((g, gi) => {
        const t0 = gt[gi], gl = narrow ? 8 : LG, gx = narrow ? xG - gl : xG + nw + gl, anc = narrow ? ` text-anchor="end"` : "";
        labels += `<text class="sf-g" data-gi="${gi}" x="${gx}" y="${(t0 + 11).toFixed(1)}"${anc}>${esc(g.name)}<tspan class="sf-p" dx="4">${pctOf(g.v, A)}</tspan></text>` +
          `<text class="sf-g sf-gv money" data-gi="${gi}" x="${gx}" y="${(t0 + 26).toFixed(1)}"${anc}>${money(g.v, B)}</text>`;
        leads += narrow ? lead(`data-gi="${gi}"`, g.color, xG - 1, g.y + g.h / 2, gx + 3, t0 + 7, g.h < 6) : lead(`data-gi="${gi}"`, g.color, xG + nw + 1, g.y + g.h / 2, gx - 3, t0 + 7, g.h < 6);
      });
    }
    labels += `<text class="sf-m" data-mi="0" x="${xM + nw / 2}" y="${(Math.min(mY, R.out[0].y, Lf.out.length ? Lf.out[0].y : mY) - 10).toFixed(1)}" text-anchor="middle">${br.fam ? "总资产（含家人）" : "总资产"} <tspan class="money">${money(A, B)}</tspan></text>`;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="资产组成${br.fam ? "（含家人）" : ""}：${esc(nodes.map((x) => `${x.name} ${money(x.v, B)} ${pctOf(x.v, A)}`).join("，"))}">${defs}${links}${rects}${leads}${labels}${hits}</svg>`;
    // 浮框：电脑上跟着鼠标，手机上点一下固定（再点同一条、点别处或滚动就收起）。和逐月到手共用一个浮框
    const svg = box.querySelector("svg"), tipEl = $("tooltip");
    const detailOf = (el) => {
      const t = el && el.closest && el.closest("[data-ni], [data-li], [data-gi], [data-mi]");
      if (!t) return null;
      if (t.dataset.ni != null) return { key: "n" + t.dataset.ni, d: R.out[Number(t.dataset.ni)].detail, i: Number(t.dataset.ni) };
      if (t.dataset.li != null) return { key: "l" + t.dataset.li, d: Lf.out[Number(t.dataset.li)].detail };
      if (t.dataset.gi != null) return { key: "g" + t.dataset.gi, d: G.out[Number(t.dataset.gi)].detail, gi: Number(t.dataset.gi) };
      return { key: "m", d: mid };
    };
    const dim = (i, gi) => {
      const on = i != null || gi != null, keepG = gi != null ? gi : i != null && R.out[i].gi != null ? R.out[i].gi : null;
      svg.querySelectorAll("[data-ni]").forEach((el) => { const x = R.out[Number(el.dataset.ni)]; el.classList.toggle("dim", on && !(i != null ? Number(el.dataset.ni) === i : x.gi === gi)); });
      svg.querySelectorAll("[data-gi]").forEach((el) => el.classList.toggle("dim", on && Number(el.dataset.gi) !== keepG));
    };
    const show = (e, hit) => {
      tipEl.innerHTML = `<h4>${esc(hit.d.title)}</h4>` + hit.d.rows.map((r) => `<div class="tr${r.sep ? " sum" : ""}"><span>${esc(r.k)}</span><b class="money">${esc(r.v)}</b></div>`).join("");
      tipEl.hidden = false;
      // 浮框的位置：一般就是屏幕坐标；手机上转了 90° 的大图里换成转过之后的坐标（view.pos）
      const P = view.pos ? view.pos(e) : { x: e.clientX, y: e.clientY, W: innerWidth, H: innerHeight };
      const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
      let lx = P.x + 14, ly = P.y - h - 12;
      if (lx + w > P.W - 8) lx = P.x - w - 14;
      if (ly < 8) ly = P.y + 16;
      tipEl.style.left = Math.max(8, lx) + "px";
      tipEl.style.top = Math.max(8, Math.min(ly, P.H - h - 8)) + "px";
      dim(hit.i, hit.gi);
    };
    const hide = () => { tipEl.hidden = true; tipEl.classList.remove("pinned"); if (chartTip && chartTip.sav) chartTip = null; dim(null, null); };
    let ptype = "mouse";
    svg.addEventListener("pointerdown", (e) => { ptype = e.pointerType; });
    svg.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" || chartTip) return;
      const hit = detailOf(e.target);
      if (hit) show(e, hit); else hide();
    });
    svg.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !chartTip) hide(); });
    svg.addEventListener("click", (e) => {
      if (ptype === "mouse") return;            // 电脑上点一类：照旧跳到下面账户列表里那一组
      const hit = detailOf(e.target);
      if (!hit) return;
      e.stopPropagation();                       // 手机上点一下只看浮框，不跳
      if (chartTip && chartTip.key === hit.key) return hide();
      show(e, hit);
      tipEl.classList.add("pinned");
      chartTip = { key: hit.key, hide, sav: true };
    });
  }

  // 账户一行右边的小走势：最近 6 次记录，横着按记录的日期放（规则同 dPos），分类颜色；记录不到 2 次就空着（占位，各行对齐）
  function accTrend(a) {
    const ks = Object.keys(a.history).sort().slice(-6);
    if (ks.length < 2) return `<span class="sav-trend" aria-hidden="true"></span>`;
    const vs = ks.map((k) => (a.kind === "debt" ? -Math.abs(a.history[k]) : a.history[k])), lo = Math.min(...vs), hi = Math.max(...vs);
    const ts = ks.map(dPos), t0 = ts[0], t1 = ts[ts.length - 1];
    const X = (i) => 3 + (t1 > t0 ? (ts[i] - t0) / (t1 - t0) : i / (vs.length - 1)) * 54, Y = (v) => 19 - (hi > lo ? (v - lo) / (hi - lo) : 0.5) * 16;
    const d = vs.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
    return `<svg class="sav-trend" viewBox="0 0 60 22" aria-hidden="true"><path d="${d}"/><circle cx="${X(vs.length - 1).toFixed(1)}" cy="${Y(vs[vs.length - 1]).toFixed(1)}" r="2.2"/></svg>`;
  }
  // 一个账户的明细：记一笔（选日期，默认今天；补以前的也在这里）、走势（按记录的日期踩点）、每次的记录（可删）、
  // 账户设置（图标、名字、类型、货币、删除）。几个账户一起改用上面的「更新余额」
  function savAccountDetail(a, cm, last) {
    const sign = CUR[a.cur].sign, hs = Object.keys(a.history).sort(), debt = a.kind === "debt", recv = SAV_RECV.includes(a.kind);
    const word = debt ? "欠款" : recv ? "待收回" : "余额", today = ymd(now());
    const rows = [...hs].reverse().map((k, i, arr) => {
      const prev = arr[i + 1], d = prev != null ? a.history[k] - a.history[prev] : null;
      return `<tr><th scope="row">${dLabel(k)}</th><td class="num money">${money(a.history[k], a.cur)}</td><td class="num money">${d == null ? "" : signCur(d, a.cur)}</td>` +
        `<td>${hs.length > 1 ? `<button type="button" class="sav-hdel" data-acc-hdel="${k}" aria-label="删除${dLabel(k)}的记录" title="删除这条记录"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>` : ""}</td></tr>`;
    }).join("");
    // 走势：横轴一个月内按真实天数、跨月每个月一样长（dPos），每次记录一个点（零长度的线段 + 圆头，拉伸也还是圆的）；
    // 每个月开头一条淡线，下面写几月；都在一个月里时两头写第一次和最后一次的日期
    let spark = "";
    if (hs.length >= 2) {
      const vs = hs.map((k) => a.history[k]), ts = hs.map(dPos), t0 = ts[0], t1 = ts[ts.length - 1];
      const lo = Math.min(...vs), hi = Math.max(...vs), W = 240, H = 56;
      const X = (t) => 6 + (t1 > t0 ? (t - t0) / (t1 - t0) : 0.5) * (W - 12), Y = (v) => H - 8 - (hi > lo ? (v - lo) / (hi - lo) : 0.5) * (H - 18);
      const pts = hs.map((k, i) => [X(ts[i]), Y(vs[i])]);
      const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
      const dots = pts.map(([x, y], i) => `<path class="dot${i === pts.length - 1 ? " last" : ""}" d="M${x.toFixed(1)},${y.toFixed(1)}h0"><title>${dLabel(hs[i])}：${money(vs[i], a.cur)}</title></path>`).join("");
      const months = [];
      for (let b = Math.floor(t0) + 1; b <= t1; b++) months.push(b);
      const every = Math.ceil(months.length / 6), at = (b) => (X(b) / W) * 100;
      const grid = months.map((b) => `<line class="mg" x1="${X(b).toFixed(1)}" x2="${X(b).toFixed(1)}" y1="0" y2="${H}"/>`).join("");
      const mName = (b) => { const y = Math.floor(b / 12), m = (b % 12) + 1; return `${m === 1 && y !== now().getFullYear() ? y + " 年 " : ""}${m} 月`; };
      const mLabels = months.filter((b, i) => i % every === 0 && at(b) > 4 && at(b) < 96)
        .map((b) => `<span class="am" style="left:${at(b).toFixed(2)}%">${mName(b)}</span>`).join("");
      spark = `<div class="sav-spark-box"><svg class="sav-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(a.name)}的走势，${hs.length} 次记录">` +
        `${grid}<path class="ar" d="${line}L${pts[pts.length - 1][0].toFixed(1)},${H}L${pts[0][0].toFixed(1)},${H}Z"/><path class="ln" d="${line}"/>${dots}</svg>` +
        `<div class="sav-spark-ax">${mLabels || `<span class="a0">${dLabel(hs[0])}</span><span class="a1">${dLabel(hs[hs.length - 1])}</span>`}</div></div>`;
    }
    const opts = (list, v) => Object.entries(list).map(([k, n]) => `<option value="${k}"${k === v ? " selected" : ""}>${n}</option>`).join("");
    const v = savSetDraft && savSetDraft.id === a.id ? savSetDraft : { name: a.name, kind: a.kind, cur: a.cur };
    const cur = accIconKey(a) || "letter", icoOpen = savIcoOpen === a.id;
    const pick = !icoOpen ? "" : icoPicker(a, cur);
    const now_ = `${last === today ? "今天已记" : last ? `上次 ${dLabel(last)}` : "还没记过"}${last ? ` · <b class="money">${money(debt ? Math.abs(a.amount) : a.amount, a.cur)}</b>` : ""}`;
    return `<div class="sav-detail">` +
      `<div class="sav-rec"><div class="sav-rec-head"><span class="sav-d-k">记一笔${word}</span><span class="sav-rec-last">${now_}</span></div>` +
      `<div class="sav-rec-row"><input type="date" data-acc-date max="${today}" value="${today}" aria-label="哪天的${word}">` +
      `<label class="sav-in"><span>${sign}</span><input type="number" inputmode="decimal" step="any" data-acc-amt placeholder="${word}" aria-label="那天的${word}"></label>` +
      `<button type="button" class="pill-btn sm" data-acc-rec>记下</button></div>` +
      `<p class="sav-rec-hint">默认今天，补以前的就选那天；同一天只留最后一次</p></div>` + spark +
      `<table class="data sav-hist"><thead><tr><th>日期</th><th class="num">${word}</th><th class="num">比上次</th><th></th></tr></thead><tbody>${rows}</tbody></table>` +
      `<details class="sav-set"${savSetOpen === a.id ? " open" : ""}><summary>账户设置</summary><div class="sav-set-body">` +
      `<div class="sav-set-ico"><span>图标</span><button type="button" class="sav-ico-cur" data-ico-toggle aria-expanded="${icoOpen}">${accAvatar(a)}` +
      `<span>${cur === "letter" ? "名字的第一个字" : esc(ACC.get(cur).n)}</span><em>${icoOpen ? "收起" : "换一个"}</em></button></div>` + pick +
      `<label class="wide"><span>名字</span><input type="text" data-set="name" maxlength="30" value="${esc(v.name)}"></label>` +
      `<label><span>类型</span><select data-set="kind">${opts(SAV_KINDS, v.kind)}</select></label>` +
      `<label><span>货币</span><select data-set="cur">${opts({ CNY: "人民币", SGD: "新元" }, v.cur)}</select></label>` +
      `<div class="sav-set-actions"><button type="button" class="link-btn danger" data-acc-del>删除这个账户</button><button type="button" class="pill-btn sm" data-acc-setsave>保存设置</button></div>` +
      `</div></details></div>`;
  }

  // 存款走势：上面是每月合计（折线 + 面积），下面是每次比上次多存了多少（按相隔月数平均成每月）
  function renderSavChart(series) {
    const box = $("savChart"), B = store.savings.base;
    const pts = series.slice(-24);
    // 开着家庭共享：多一条虚线，自己加家人的家庭合计（同一根纵轴）
    const fams = famSavs(), fpts = fams.length ? pts.map(([k, v]) => [k, famSum(k, v, B)]) : null;
    const legend = $("savChartFam");
    legend.hidden = !fpts || pts.length < 2;
    if (fpts) setText(legend, `实线是你的，虚线是加上 ${fams.map((f) => f.user).join("、")} 的家庭合计`);
    if (pts.length < 2) { box.innerHTML = `<p class="sav-chart-empty">记满两个月就能看到走势。</p>`; box.classList.add("empty"); return; }
    box.classList.remove("empty");
    const W = Math.max(280, box.clientWidth), H = Math.max(220, Math.round(box.clientHeight) || 220), ml = 44, mr = 10, mt = 14, band = 46, mb = 22 + band;   // 桌面上跟着右边的变化一样高
    const iw = W - ml - mr, ih = H - mt - mb;
    const vals = pts.map((x) => x[1]).concat(fpts ? fpts.map((x) => x[1]) : []), lo0 = Math.min(...vals), hi0 = Math.max(...vals);
    const step = niceStep(Math.max(1, hi0 - Math.min(0, lo0)) || 1);
    const lo = Math.max(0, Math.floor(lo0 / step) * step - (lo0 > 0 ? step : 0)), hi = Math.ceil(hi0 / step) * step || step;
    const x = (i) => ml + (i / (pts.length - 1)) * iw, y = (v) => mt + ih - ((v - lo) / (hi - lo || 1)) * ih;
    let g = `<g class="grid">`, ax = `<g class="axis y">`;
    for (let v = lo; v <= hi + 1; v += step) {
      const yy = Math.round(y(v)) + 0.5;
      g += `<line x1="${ml}" x2="${W - mr}" y1="${yy}" y2="${yy}"/>`;
      ax += `<text x="${ml - 8}" y="${yy + 4}" text-anchor="end">${tickLabel(v)}</text>`;
    }
    g += `</g>`; ax += `</g>`;
    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
    const fline = fpts ? `<path class="sav-line sav-fam-line" d="${fpts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join("")}"/>` +
      `<g class="sav-dots sav-fam-dots">${fpts.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="2"><title>${ymLabel(p[0])} 家庭合计：${money(p[1], B)}</title></circle>`).join("")}</g>` : "";
    const area = `${line}L${x(pts.length - 1).toFixed(1)},${mt + ih}L${x(0).toFixed(1)},${mt + ih}Z`;
    const diffs = pts.map((p, i) => (i ? (savChange(pts[i - 1][0], p[0]) || 0) / Math.max(1, monthsBetween(pts[i - 1][0], p[0])) : null));
    const dmax = Math.max(1, ...diffs.filter((d) => d != null).map(Math.abs));
    const by = H - 8 - band / 2, bw = Math.max(4, Math.min(16, iw / pts.length * 0.5));
    let bars = "", xl = `<g class="axis x">`;
    const every = Math.ceil(pts.length / Math.max(2, Math.floor(iw / 56)));
    pts.forEach((p, i) => {
      if (i % every === 0 || i === pts.length - 1) {
        const anc = pts.length > 1 && i === 0 ? "start" : pts.length > 1 && i === pts.length - 1 ? "end" : "middle";   // 两头的不出界
        xl += `<text x="${x(i)}" y="${mt + ih + 16}" text-anchor="${anc}">${p[0].slice(2).replace("-", ".")}</text>`;
      }
      const d = diffs[i];
      if (d == null) return;
      const hh = Math.max(1, Math.abs(d) / dmax * (band / 2 - 4));
      bars += `<rect class="${d >= 0 ? "up" : "down"}${p[0] === (savSel || pts[pts.length - 1][0]) ? " sel" : ""}" x="${(x(i) - bw / 2).toFixed(1)}" y="${(d >= 0 ? by - hh : by).toFixed(1)}" width="${bw.toFixed(1)}" height="${hh.toFixed(1)}" rx="2"><title>${ymLabel(p[0])}：${signCur(d, B)} / 月</title></rect>`;
    });
    xl += `</g>`;
    const sel = savSel || pts[pts.length - 1][0], si = pts.findIndex((p) => p[0] === sel);
    const dots = pts.map((p, i) => `<circle${i === si ? ' class="sel"' : ""} cx="${x(i).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="${i === si ? 5 : 2.5}"><title>${ymLabel(p[0])}：${money(p[1], B)}</title></circle>`).join("");
    const guide = si >= 0 ? `<line class="sav-guide" x1="${x(si).toFixed(1)}" x2="${x(si).toFixed(1)}" y1="${mt}" y2="${by.toFixed(1)}"/>` : "";
    const hits = pts.map((p, i) => {
      const a = i ? (x(i - 1) + x(i)) / 2 : ml - 8, b = i < pts.length - 1 ? (x(i) + x(i + 1)) / 2 : W;
      return `<rect class="sav-hit" data-k="${p[0]}" x="${a.toFixed(1)}" y="0" width="${(b - a).toFixed(1)}" height="${H}"><title>${ymLabel(p[0])}：${money(p[1], B)}${diffs[i] != null ? `，存下 ${signCur(diffs[i], B)} / 月` : ""}${fpts ? `；家庭合计 ${money(fpts[i][1], B)}` : ""}</title></rect>`;
    }).join("");
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="存款走势，每月合计和每月存下多少；点一个月份看那个月的变化">${g}${ax}${guide}` +
      `<path class="sav-area" d="${area}"/>${fline}<path class="sav-line" d="${line}"/><g class="sav-dots">${dots}</g>` +
      `<line class="sav-base" x1="${ml}" x2="${W - mr}" y1="${by + 0.5}" y2="${by + 0.5}"/><text class="sav-band" x="${ml - 8}" y="${by + 4}" text-anchor="end">每月</text><g class="sav-bars">${bars}</g>${xl}<g class="sav-hits">${hits}</g></svg>`;
  }

  // 「更新余额」：记下每个账户这个月的余额（唯一记余额的地方），也可以加新账户、改合计用的货币、目标和每月计划。
  // 账户的图标、名字、类型、货币在账户展开后的「账户设置」里改
  function openSavEdit(focusId) {
    const S = store.savings;
    savEdit = {
      base: S.base,
      accounts: S.accounts.length ? S.accounts.map((a) => {
        const ks = Object.keys(a.history).sort(), last = ks[ks.length - 1], was = a.kind === "debt" ? Math.abs(a.amount) : a.amount;
        return { id: a.id, name: a.name, kind: a.kind, cur: a.cur, amount: was, was, last, rate: a.rate, icon: a.icon };
      }) : [{ id: newId(), name: "银行卡", kind: "current", cur: S.base, amount: "", rate: null, isNew: true }],
      goal: S.goal ? { amount: S.goal.amount, date: S.goal.date } : { amount: "", date: "" }, plan: S.plan || "",
    };
    renderSavEdit();
    renderSavings();
    fxPage("savings");
    const f = $("savEditForm"), row = focusId && f.querySelector(`.sav-row[data-id="${CSS.escape(focusId)}"]`);
    const input = (row || f).querySelector("input[data-f=amount]");
    if (row) row.scrollIntoView({ block: "center" });
    else if ($("savPage").getBoundingClientRect().top < 0) window.scrollTo(0, 0);
    if (input) { input.focus(); if (row) input.select(); }
  }
  // 编辑中的合计（主货币）：欠款算负的；空着的按上次的数算
  function savEditTotal(e) {
    let t = 0;
    for (const a of e.accounts) {
      const v = String(a.amount).trim() === "" ? (a.was ?? 0) : Number(a.amount) || 0;
      t += toCur(a.kind === "debt" ? -Math.abs(v) : v, a.cur, e.base);
    }
    return t;
  }
  function savEditSum() {   // 边填边更新上面的合计、比现在多了少了；改过的那行标出来
    const e = savEdit, B = e.base, br = savBreak(), t = savEditTotal(e);
    const now_ = store.savings.accounts.length ? toCur(br.assets - br.debt, store.savings.base, B) : null;
    setHTML($("savEdTotal"), money(t, B));
    const d = now_ == null ? 0 : t - now_;
    setHTML($("savEdDiff"), Math.abs(d) < 0.5 ? "和现在一样" : `比现在 <b class="money">${signCur(d, B)}</b>`);
    $("savEditForm").querySelectorAll(".sav-row[data-id]").forEach((r) => {
      const a = e.accounts[Number(r.dataset.i)];
      r.classList.toggle("changed", !!a && !a.isNew && String(a.amount).trim() !== "" && Number(a.amount) !== Number(a.was));
    });
  }
  function renderSavEdit() {
    const e = savEdit, sign = CUR[e.base].sign, cm = monthOf(now());
    const opts = (list, v) => Object.entries(list).map(([k, n]) => `<option value="${k}"${k === v ? " selected" : ""}>${n}</option>`).join("");
    const curs = { CNY: "人民币", SGD: "新元" };
    const amountIn = (a, i) => `<label class="sav-in big"><span>${CUR[a.cur].sign}</span><input type="number" inputmode="decimal" step="any" data-f="amount" value="${a.amount === "" ? "" : esc(a.amount)}" ` +
      `placeholder="${a.kind === "debt" ? "欠多少" : SAV_RECV.includes(a.kind) ? "待收回" : "余额"}" aria-label="${esc(a.name || "新账户")}${a.kind === "debt" ? "欠多少" : SAV_RECV.includes(a.kind) ? "待收回多少" : "的余额"}"></label>`;
    // 已有的账户按分类分组（和账户列表同样的分类、同样的颜色）；新加的放最后
    const idx = e.accounts.map((a, i) => [a, i]), old = idx.filter(([a]) => !a.isNew), fresh = idx.filter(([a]) => a.isNew);
    const groups = SAV_GROUPS.map((g) => ({ g, list: old.filter(([a]) => a.kind !== "debt" && savGroup(a.kind) === g) }))
      .concat([{ g: { key: "debt", name: "负债", color: "var(--sav-debt)" }, list: old.filter(([a]) => a.kind === "debt") }]).filter((x) => x.list.length);
    const hint = (a) => a.last && a.last.slice(0, 7) === cm ? `本月已记 ${money(Number(a.was) || 0, a.cur)}` : a.last ? `上次 ${dLabel(a.last)} · ${money(Number(a.was) || 0, a.cur)}` : "还没记过";
    const oldRow = ([a, i]) => `<div class="sav-row" data-i="${i}" data-id="${esc(a.id)}">${accAvatar(a)}` +
      `<span class="sav-ed-n"><b>${esc(a.name)}</b><small>${hint(a)}</small></span>${amountIn(a, i)}</div>`;
    const newRow = ([a, i]) => `<div class="sav-row new" data-i="${i}">${accAvatar(a)}` +
      `<input type="text" data-f="name" maxlength="30" value="${esc(a.name)}" placeholder="账户名，比如招行储蓄卡" aria-label="账户名">` +
      `<select data-f="kind" aria-label="类型">${opts(SAV_KINDS, a.kind)}</select>` +
      `<select data-f="cur" aria-label="货币">${opts(curs, a.cur)}</select>` + amountIn(a, i) +
      `<button type="button" class="icon-btn sav-del" data-del="${i}" aria-label="不加这个账户">×</button></div>`;
    $("savEditForm").innerHTML =
      `<div class="sav-ed-top"><div><div class="sav-k">${ymLabel(cm)}的余额</div><p class="sav-ed-hint">变了的改成新的数，没变的不用动，保存时一起记成本月的余额</p></div>` +
      `<div class="sav-ed-total"><span>合计</span><b class="money" id="savEdTotal"></b><em id="savEdDiff"></em></div></div>` +
      groups.map(({ g, list }) => `<section class="sav-ed-grp" style="--gc:${g.color}"><h3><i></i>${g.name}</h3>${list.map(oldRow).join("")}</section>`).join("") +
      (fresh.length ? `<section class="sav-ed-grp new" style="--gc:var(--accent)"><h3><i></i>新账户</h3>${fresh.map(newRow).join("")}</section>` : "") +
      `<button type="button" class="sav-add-acc" id="savAddAcc">＋ 添加账户</button>` +
      `<section class="sav-ed-goal"><h3>合计、目标和计划</h3>` +
      `<label><span>合计用</span><select id="savBase">${opts({ CNY: "人民币（¥）", SGD: "新元（S$）" }, e.base)}</select></label>` +
      `<label><span>存款目标</span><span class="sav-in"><span>${sign}</span><input type="number" inputmode="decimal" step="any" id="savGoalAmt" value="${e.goal.amount === "" ? "" : esc(e.goal.amount)}" placeholder="可以不填"></span></label>` +
      `<label><span>在哪个月前</span><input type="month" id="savGoalDate" value="${esc(e.goal.date || "")}"></label>` +
      `<label><span>每月计划存</span><span class="sav-in"><span>${sign}</span><input type="number" inputmode="decimal" step="any" id="savPlan" value="${e.plan === "" ? "" : esc(e.plan)}" placeholder="可以不填"></span></label></section>` +
      `<p class="sav-note">信用卡、房贷车贷选「欠款」，填欠多少，算成负债。新元账户按每日汇率折算。改名字、图标、类型、货币或删除账户：点开那个账户，在「账户设置」里改。</p>` +
      `<div class="sav-actions"><button type="button" class="link-btn" id="savCancel">取消</button><button type="submit" class="pill-btn" id="savSave">保存</button></div>`;
    savEditSum();
  }
  function readSavEdit() {   // 把表单里的数读回草稿（重画前、保存前）
    const f = $("savEditForm");
    f.querySelectorAll(".sav-row").forEach((r) => {
      const a = savEdit.accounts[Number(r.dataset.i)];
      if (!a) return;
      for (const k of ["name", "kind", "cur", "amount"]) { const el = r.querySelector(`[data-f=${k}]`); if (el) a[k] = el.value; }
    });
    savEdit.base = $("savBase").value;
    savEdit.goal = { amount: $("savGoalAmt").value, date: $("savGoalDate").value };
    savEdit.plan = $("savPlan").value;
  }
  function saveSavEdit() {
    readSavEdit();
    const cm = monthOf(now()), e = savEdit;
    savUpdate((S) => {
      const old = new Map(S.accounts.map((a) => [a.id, a]));
      // 已有的账户：框里空着就不记这个月（账户还在，删账户在「账户设置」里）；新加的：名字和余额都空就不加
      S.accounts = e.accounts.filter((a) => !a.isNew || String(a.name).trim() || String(a.amount).trim()).map((a) => {
        const prev = old.get(a.id), blank = String(a.amount).trim() === "", amount = Number(a.amount) || 0;
        const history = Object.assign({}, prev && prev.cur === a.cur ? prev.history : {}, blank && prev ? {} : { [ymd(now())]: amount });   // 换了货币，以前的记录就不能接着用了
        return { id: a.id || newId(), name: String(a.name).trim() || "账户", kind: a.kind, cur: a.cur, amount: blank && prev ? prev.amount : amount, rate: a.rate, history, ...(prev && prev.icon ? { icon: prev.icon } : {}) };
      });
      S.base = e.base; S.goal = e.goal; S.plan = e.plan;
      savEdit = null;
    });
    fxPage("savings");
  }
  // ─── 家庭存款：和收入页的「家庭合计」一样，打开家庭共享以后两个人的存款自动互通 ─────────────
  // 存款和当前档案放在同一份加密的共享记录里。家人的存款按这边的主货币和汇率折算，和自己的加起来
  function savNetOf(S, base) {
    let assets = 0, debt = 0;
    if (S.accounts.length) for (const a of S.accounts) { const v = toCur(a.amount, a.cur, base); if (v < 0) debt -= v; else assets += v; }
    else { const ks = Object.keys(S.history).sort(); if (ks.length) assets = toCur(S.history[ks[ks.length - 1]], "CNY", base); }   // 旧版只记了合计（人民币）
    return { assets, debt, net: assets - debt };
  }
  const savHas = (S) => !!S && (S.accounts.length > 0 || Object.keys(S.history).length > 0);
  // 开着家庭共享、对方的页面传了存款的家人：[{ user, S }]
  const famSavs = () => (session && sharing() ? family.filter((f) => !f.error && savHas(f.savings)).map((f) => ({ user: f.user, S: f.savings })) : []);
  // 家人那一行点开：按类别列出对方的每个账户（只读）——图标、名字、上次记的日期、余额（外币的写约合多少），每类一个小计
  let savFamOpen = new Set();   // 点开了谁
  function famAccsHTML(T, B) {
    const groups = SAV_GROUPS.map((g) => ({ g, list: T.accounts.filter((a) => a.kind !== "debt" && savGroup(a.kind) === g) }))
      .concat([{ g: { name: "负债", color: "var(--sav-debt)" }, list: T.accounts.filter((a) => a.kind === "debt") }])
      .filter((x) => x.list.length);
    if (!groups.length) return `<p class="fam-accs-empty">对方只记了合计，没有分账户</p>`;
    return groups.map(({ g, list }) => {
      const sorted = list.slice().sort((a, b) => Math.abs(toCur(b.amount, b.cur, B)) - Math.abs(toCur(a.amount, a.cur, B)));
      const sum = sorted.reduce((t, a) => t + toCur(a.amount, a.cur, B), 0);
      return `<div class="fam-grp" style="--gc:${g.color}"><div class="fam-grp-head"><i></i><span>${g.name}</span><b class="money">${money(sum, B)}</b></div><ul>` +
        sorted.map((a) => {
          const last = Object.keys(a.history).sort().pop();
          return `<li>${accAvatar(a)}<span class="fam-acc-n">${esc(a.name)}<small>${last ? `上次 ${dLabel(last)}` : ""}</small></span>` +
            `<span class="fam-acc-v"><b class="money">${money(a.amount, a.cur)}</b>${a.cur !== B ? `<small>≈ <span class="money">${money(toCur(a.amount, a.cur, B), B)}</span></small>` : ""}</span></li>`;
        }).join("") + `</ul></div>`;
    }).join("");
  }
  function renderSavFamily() {
    const card = $("savFamCard"), on = !!session && sharing() && !savEdit;
    card.hidden = !on;
    if (!on) return;
    const S = store.savings, B = S.base;
    // 自己还没记存款时，卡片放在「添加第一个账户」下面；记了就放在存款合计下面
    const anchor = savHas(S) ? document.querySelector("#savView .sav-hero") : $("savEmpty");
    if (anchor && card.previousElementSibling !== anchor) anchor.after(card);
    const upd = (x) => (x ? `${dLabel(String(x).slice(0, 10))}更新` : "");
    const fx = (T) => (T.base !== B || T.accounts.some((a) => a.cur !== B) ? `按 1 新元 = ¥${savFx().toFixed(2)} 折算` : "");
    const row = (user, me, T, why) => (savHas(T) ? { user, me, T, net: savNetOf(T, B), meta: [upd(T.updated), me ? "" : fx(T)] } : { user, me, net: null, meta: [why] });
    const rows = [row(session.user, true, S, "还没记存款")].concat(family.map((f) =>
      f.error ? { user: f.user, net: null, meta: [f.error] } : row(f.user, false, f.savings, f.savings ? "对方还没记存款" : "对方的页面还是旧版本，等对方打开一次就好")));
    const total = rows.reduce((t, r) => t + (r.net ? r.net.net : 0), 0);
    // 和收入页的「家庭合计」一样：左边几个人的合计（大数字），下面一行这个月、今年一起存下多少；右边每个人
    setText($("savFamLabel"), `${rows.length > 1 ? `${rows.length} 人` : "家庭"}存款合计`);
    setText($("savFamTotal"), money(total, B));
    const d = now(), y = d.getFullYear(), m = d.getMonth() + 1, k1 = ymKey(y, m);
    const saved = (a) => {   // 从月份 a 到这个月，自己和家人一共存下多少：只算两次都有记录的账户（和「每月变化」一样）
      const xs = [savHas(S) ? savChange(a, k1) : null].concat(famSavs().map((f) => famChange(f.S, a, k1, B))).filter((x) => x != null);
      return xs.length ? xs.reduce((t, x) => t + x, 0) : null;
    };
    const mo = saved(m > 1 ? ymKey(y, m - 1) : ymKey(y - 1, 12)), yr = saved(ymKey(y - 1, 12));
    setHTML($("savFamSub"), parts([mo != null ? `本月存下合计 <b class="money">${signCur(mo, B)}</b>` : "", yr != null ? `今年存下合计 <b class="money">${signCur(yr, B)}</b>` : ""].filter(Boolean).join(" · ")));
    for (const u of savFamOpen) if (!rows.some((r) => !r.me && r.T && r.user === u)) savFamOpen.delete(u);
    setHTML($("savFamPeople"), rows.map((r) => {
      const inner = `<span class="fam-avatar" aria-hidden="true">${esc((r.user || "?").slice(0, 1).toUpperCase())}</span>` +
        `<span class="fam-who"><span class="fam-name">${esc(r.user)}${r.me ? "（我）" : ""}</span><span class="fam-meta">${esc(r.meta.filter(Boolean).join(" · "))}</span></span>` +
        `<span class="fam-v"><b class="money">${r.net ? money(r.net.net, B) : "—"}</b>` +
        `<small>${r.net && r.net.debt > 0 ? `资产 <span class="money">${money(r.net.assets, B)}</span> · 负债 <span class="money">${money(r.net.debt, B)}</span>` : ""}</small></span>`;
      if (r.me || !r.T) return `<li>${inner}</li>`;   // 自己的账户就在下面的「账户」卡片里
      const open = savFamOpen.has(r.user);
      return `<li class="fam-sav" data-user="${esc(r.user)}"><button type="button" class="fam-sav-row" aria-expanded="${open}">${inner}` +
        `<svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>` +
        (open ? `<div class="fam-accs">${famAccsHTML(r.T, B)}</div>` : "") + `</li>`;
    }).join(""));
    const note = familyNote && !family.length ? familyNote : "";   // 对方还没打开家庭共享、没取到数据：和收入页一样写一句
    $("savFamNote").hidden = !note;
    setText($("savFamNote"), note);
  }

  // 家人那一行：点开列出对方的账户，收起先合上再重画
  $("savFamPeople").addEventListener("click", (e) => {
    const btn = e.target.closest(".fam-sav-row");
    if (!btn) return;
    const li = btn.closest("li"), u = li.dataset.user;
    if (savFamOpen.has(u)) {
      btn.setAttribute("aria-expanded", "false");
      fxShrink(li.querySelector(".fam-accs"), () => { savFamOpen.delete(u); renderSavFamily(); });
    } else {
      savFamOpen.add(u);
      renderSavFamily();
      const li2 = $("savFamPeople").querySelector(`li[data-user="${CSS.escape(u)}"]`);
      fxGrow(li2 && li2.querySelector(".fam-accs"));
    }
  });

  // 点开 / 收起一个账户：明细从 0 高长出来、对焦浮现，这一行同时浮起成卡片；收起反过来，放完再重画。
  // 开着一个又点另一个：先收起原来那个，再展开新的。收到一半又点：等收完，按最后一次点的来
  let savClosing = null;   // 正在收起的那个：{ id, next: 收完要展开哪个 }
  function savToggleAcc(id) {
    if (savClosing) { savClosing.next = id === savClosing.id ? null : id; return; }
    const q = (x) => x && $("savAccounts").querySelector(`.sav-acc[data-id="${CSS.escape(x)}"]`);
    const old = q(savOpen), job = { id: savOpen, next: savOpen === id ? null : id };
    const go = () => {
      if (savClosing && savClosing !== job) return;
      savClosing = null;
      savOpen = job.next; savSetDraft = null; savIcoOpen = null; renderSavings();
      const li = q(job.next);
      if (li) { fxGrow(li.querySelector(".sav-detail")); fxRaise(li, true); }
    };
    if (old && old.querySelector(".sav-detail") && fxOn()) { savClosing = job; fxRaise(old, false); fxShrink(old.querySelector(".sav-detail"), go); }
    else go();
  }
  // 账户这一行浮起成卡片（底色、阴影、下面的空隙一起出来，箭头转过去）或落回去
  function fxRaise(li, up) {
    if (!fxOn()) return;
    const cs = getComputedStyle(li), chev = li.querySelector(".sav-acc-row .chev");
    const flat = { backgroundColor: "rgba(0, 0, 0, 0)", boxShadow: "0 0 0 0 rgba(0, 0, 0, 0), 0 0 0 0 rgba(0, 0, 0, 0)", marginBottom: "0px" };
    const raised = { backgroundColor: cs.backgroundColor, boxShadow: cs.boxShadow, marginBottom: cs.marginBottom };
    const t = up ? { duration: 480, easing: FX_EASE } : { duration: 360, delay: 40, easing: FX_SHUT, fill: "forwards" };
    li.animate(up ? [flat, raised] : [raised, flat], t);
    if (chev) chev.animate([{ transform: `rotate(${up ? 0 : 180}deg)` }, { transform: `rotate(${up ? 180 : 0}deg)` }], t);
  }
  // 「添加账户」：在账户卡片里直接加一个，不用进「更新余额」。名字和这个月的余额都要填（新账户从这个月开始记，不算存进来的钱）
  function openSavNew() {
    const f = $("savNewForm"), B = store.savings.base, cm = monthOf(now());
    if (f._fxOut) { f._fxOut = false; f.getAnimations().forEach((x) => x.cancel()); f.style.overflow = ""; }   // 上一次还在收起：不让它收完再把这次的清掉
    const opts = (list, v) => Object.entries(list).map(([k, n]) => `<option value="${k}"${k === v ? " selected" : ""}>${n}</option>`).join("");
    f.innerHTML =
      `<div class="sav-new-head"><button type="button" class="sav-new-ico" data-n="ico" aria-expanded="false" aria-label="选图标" title="选图标">` +
      `${accAvatar({ name: "", kind: "current" })}<span class="sav-new-badge" aria-hidden="true">${ICON("pencil")}</span></button>` +
      `<div><b>新账户</b><small>记下 ${ymLabel(cm)}的余额，以后在「更新余额」里每月更新</small></div></div>` +   // 换图标点左边带小铅笔的图标
      `<div data-n="pick"></div>` +
      `<div class="sav-set-body">` +
      `<label class="wide"><span>名字</span><input type="text" data-n="name" maxlength="30" placeholder="比如招行储蓄卡、Trust Bank" autocomplete="off"></label>` +
      `<label><span>类型</span><select data-n="kind">${opts(SAV_KINDS, "current")}</select></label>` +
      `<label><span>货币</span><select data-n="cur">${opts({ CNY: "人民币", SGD: "新元" }, B)}</select></label>` +
      `<label class="wide"><span data-n="amtk">${ymLabel(cm)}的余额</span><span class="sav-in"><span data-n="sign">${CUR[B].sign}</span>` +
      `<input type="number" inputmode="decimal" step="any" data-n="amount" placeholder="余额"></span></label>` +
      `<p class="sav-new-err" data-n="err" role="alert" hidden></p>` +
      `<div class="sav-set-actions end"><button type="button" class="link-btn" data-n="cancel">取消</button><button type="submit" class="pill-btn sm">添加</button></div></div>`;
    delete f.dataset.icon;                       // 没选图标就按名字、类型猜
    f.style.setProperty("--gc", savGroup("current").color);
    f.hidden = false;
    $("savAddBtn").setAttribute("aria-expanded", "true");
    fxGrow(f);
    f.querySelector("[data-n=name]").focus({ preventScroll: true });
  }
  // 添加账户的小圆标：选过的图标优先，没选过按名字、类型猜；通用图标用所选类型的颜色
  const savNewDraft = () => { const f = $("savNewForm"), q = (k) => f.querySelector(`[data-n=${k}]`); return { name: q("name").value, kind: q("kind").value, icon: f.dataset.icon || undefined }; };
  function savNewAvatar() {
    const f = $("savNewForm"), a = savNewDraft(), av = f.querySelector(".sav-new-ico .sav-av");
    if (av) av.outerHTML = accAvatar(a);
    f.style.setProperty("--gc", savGroup(a.kind).color);
    const pick = f.querySelector("[data-n=pick]");
    if (savNewPickOpen()) pick.innerHTML = icoPicker(a, accIconKey(a) || "letter");
  }
  const savNewPickOpen = () => $("savNewForm").querySelector("[data-n=ico]").getAttribute("aria-expanded") === "true";
  function savNewPicker(open) {
    const f = $("savNewForm"), a = savNewDraft(), pick = f.querySelector("[data-n=pick]");
    f.querySelectorAll("[data-n=ico]").forEach((b) => b.setAttribute("aria-expanded", String(open)));
    if (open) { pick.innerHTML = icoPicker(a, accIconKey(a) || "letter"); fxGrow(pick.firstElementChild); }
    else fxShrink(pick.firstElementChild, () => { if (!savNewPickOpen()) pick.innerHTML = ""; });
  }
  function closeSavNew() {
    const f = $("savNewForm");
    $("savAddBtn").setAttribute("aria-expanded", "false");
    fxShrink(f, () => { f.hidden = true; f.innerHTML = ""; });
  }
  function saveSavNew() {
    const f = $("savNewForm"), q = (k) => f.querySelector(`[data-n=${k}]`);
    const name = q("name").value.trim(), raw = q("amount").value.trim(), kind = q("kind").value, cur = q("cur").value;
    const err = (msg, el) => { q("err").textContent = msg; q("err").hidden = false; el.focus(); };
    if (!name) return err("填一个账户名字", q("name"));
    if (raw === "" || !isFinite(Number(raw))) return err(kind === "debt" ? "填现在欠多少" : SAV_RECV.includes(kind) ? "填还有多少没收回" : "填这个月的余额", q("amount"));
    const id = newId(), cm = monthOf(now()), v = Number(raw), icon = f.dataset.icon;
    closeSavNew();
    savUpdate((S) => { S.accounts.push({ id, name, kind, cur, amount: v, history: { [ymd(now())]: v }, ...(icon ? { icon } : {}) }); });
    const li = $("savAccounts").querySelector(`.sav-acc[data-id="${CSS.escape(id)}"]`);   // 新账户闪一下
    if (li) { li.scrollIntoView({ block: "nearest" }); li.classList.add("flash"); }
  }

  // ─── 渲染：设置或日期变了才重画 ────────────────────────────────────────────
  function niceStep(max) {
    for (const s of [500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1e6]) if (max / s <= 5.5) return s;
    return 2e6;
  }
  const tickLabel = (v) => (v >= 10000 ? +(v / 10000).toFixed(1) + "万" : fmt0(v));

  function barPath(x, y, w, h, rTop) {
    if (h <= 0) return "";
    const r = Math.min(rTop, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  // 逐月到手的小窗：电脑上鼠标移上去就显示、移开就收；手机上点一下柱子显示（手指抬起来也不收），
  // 再点同一根、点小窗或点别处、滚动页面才收起，点另一根就换成那个月
  let chartTip = null;   // 手机上点开的 { m, hide }
  document.addEventListener("pointerdown", (e) => { if (chartTip && !e.target.closest("#monthlyChart .hit, #tooltip, #savFlow svg, #savFlowBig svg")) chartTip.hide(); }, true);
  $("tooltip").addEventListener("click", () => { if (chartTip) chartTip.hide(); });   // 点小窗本身收起（等点击结束再收，免得点穿到下面的柱子）
  addEventListener("scroll", () => { if (chartTip) chartTip.hide(); }, { passive: true });
  // 逐月到手画哪 12 个月：到本月为止的最近 12 个月，跨年就接着画（到了 1 月，去年 12 月还在图上，下个月能填上个月的实到）；
  // 还没入职（预览）画入职那一年的 1–12 月。每个月用它自己那一年的计算结果
  function chartMonths() {
    const out = [];
    if (model.preview) for (let m = 1; m <= 12; m++) out.push({ y: model.year, m });
    else {
      const t = now();
      let y = t.getFullYear(), m = t.getMonth() + 1;
      for (let i = 0; i < 12; i++) { out.unshift({ y, m }); if (--m < 1) { m = 12; y--; } }
    }
    return out.map((x) => Object.assign(x, { res: model.yearRes(x.y) }));
  }
  function renderMonthly() {
    if (chartTip) chartTip.hide();
    const box = $("monthlyChart");
    const snap = snapshot(model, now());
    const y = model.year, res = model.yearRes(y);
    if (!res) { box.innerHTML = ""; renderActual(null); return; }
    const r = res.r;
    const win = chartMonths(), span = win[0].y !== win[11].y, nowY = now().getFullYear();
    const curI = model.preview ? -1 : win.findIndex((x) => x.y === nowY && x.m === now().getMonth() + 1);
    const data = win.map((x) => (x.res ? part(x.res, x.m) : null));
    const hasLump = data.some((d) => d && d.lumpNet > 0);
    const actual = win.map((x, i) => (data[i] ? actualNet(x.y, x.m) : null));
    const hasActual = actual.some((v) => v != null);
    // 深色 = 已经到手：工资过了那个月的发薪日才算（本月还没到发薪日就还是预计）；年终奖、第 13 薪按各自到账那天算
    const today = startOfDay(now()), paysOf = {};
    const pays = (yy) => paysOf[yy] || (paysOf[yy] = (() => { const rr = model.yearRes(yy); return rr ? payments(model, rr) : []; })());
    const salPaid = (i) => !model.preview && today >= salaryPayDate(model, win[i].y, win[i].m);
    const lumpPaid = (i) => !model.preview && pays(win[i].y).filter((it) => it.p.month === win[i].m).every((it) => today >= startOfDay(it.date));

    const showTax = !model.sg;
    const name = span ? "最近 12 个月到手" : `${win[0].y} 年逐月到手`;
    setText($("monthlyTitle"), model.sg ? `${name} · 折人民币` : name);
    const range = span ? `${win[0].y} 年 ${win[0].m} 月到 ${win[11].y} 年 ${win[11].m} 月 · ` : "";
    setText($("monthlySub"), range + (model.sg ? `月薪 S$${fmt0(model.sg.sgd)}，按 1 新元 = ¥${model.sg.rate.toFixed(4)} 折算；实习不算个税、不交 CPF`
      : "累计预扣：税率逐级上调，年初到手多、年底少"));
    setHTML($("monthlyLegend"),
      `<span><i style="background:var(--s-net)"></i>月薪</span>` +
      (hasLump ? `<span><i style="background:var(--s-lump)"></i>奖金</span>` : "") +
      `<span><i class="ghost" style="background:var(--s-net)"></i>浅色 = 预计 · ${payDayText(model)}</span>` +
      (hasActual ? `<span><i class="act"></i>实到</span>` : ""));
    const taxEl = $("monthlyTax");
    taxEl.hidden = !showTax;
    const yr = span ? "今年" : "";   // 跨年时「已缴」「全年预计」说的是今年
    if (showTax) setHTML(taxEl, `<i aria-hidden="true"></i>` + parts(`每月个税${!model.preview && y === nowY ? ` · ${yr}已缴 <b>${yuan(paidToDate(model, res, now()).tax)}</b>` : ""} · ${yr}全年预计 <b>${yuan(r.monthly.reduce((a, x) => a + x.tax, 0))}</b>`));

    const W = Math.max(280, box.clientWidth), H = box.clientHeight || 320;
    // 底下从上到下：月份、分隔线、每月个税（小柱 + 数字）
    const ml = 40, mr = 4, mt = 22, mb = showTax ? 76 : 30;
    const iw = W - ml - mr, ih = H - mt - mb;
    const max = Math.max(1, ...data.filter(Boolean).map((d) => d.net), ...actual.filter((v) => v != null));
    const step = niceStep(max), top = Math.ceil(max / step) * step;
    const sy = (v) => mt + ih - (v / top) * ih;
    const slot = iw / 12, bw = Math.min(24, slot * 0.58);
    const narrow = W < 460;
    const y0 = mt + ih + 30;                                   // 个税区的分隔线
    const taxMax = Math.max(1, ...data.filter(Boolean).map((d) => d.tax));
    const taxH = (v) => Math.max(v > 0 ? 2 : 0, (v / taxMax) * 16);
    const taxText = (v) => (narrow ? (v / 1000).toFixed(1) : fmt0(v));

    let g = `<g class="grid">`, ax = `<g class="axis y">`;
    for (let v = 0; v <= top + 1; v += step) {
      const yy = Math.round(sy(v)) + 0.5;
      g += `<line x1="${ml}" x2="${W - mr}" y1="${yy}" y2="${yy}"/>`;
      ax += `<text x="${ml - 8}" y="${yy + 4}" text-anchor="end">${tickLabel(v)}</text>`;
    }
    if (showTax) {
      g += `<line class="sep" x1="${ml}" x2="${W - mr}" y1="${y0 + 0.5}" y2="${y0 + 0.5}"/>`;
      ax += `<text x="${ml - 8}" y="${narrow ? y0 + 24 : y0 + 41}" text-anchor="end">个税</text>` +
        (narrow ? `<text x="${ml - 8}" y="${y0 + 41}" text-anchor="end">千元</text>` : "");
    }
    g += `</g>`; ax += `</g>`;

    let bars = "", xl = `<g class="axis x">`, labels = "", hits = "";
    const maxNet = Math.max(...data.filter(Boolean).map((d) => d.net));
    data.forEach((d, i) => {
      const m = win[i].m, cx = ml + slot * i + slot / 2, x = cx - bw / 2;
      const isCur = i === curI;
      if (span && i > 0 && m === 1) xl += `<line class="ysep" x1="${ml + slot * i}" x2="${ml + slot * i}" y1="${mt}" y2="${mt + ih + 24}"/>`;   // 跨年：1 月前面一条淡线
      xl += `<text x="${cx}" y="${mt + ih + 18}" text-anchor="middle" class="${isCur ? "now-tick" : ""}">${narrow ? m : m + "月"}</text>`;
      if (!d) return;
      const hasL = d.lumpNet > 0, sp = salPaid(i), lp = !hasL || lumpPaid(i), future = !sp && !(hasL && lp);
      const ySal = sy(d.salNet), hSal = sy(0) - ySal, fut = (paid) => (paid || future ? "" : ' class="fut"');
      let col = `<path fill="var(--s-net)"${fut(sp)} d="${barPath(x, ySal, bw, hSal, hasL ? 0 : 4)}"/>`;
      if (hasL) {
        const yL = sy(d.salNet + d.lumpNet), hL = ySal - yL - 2;
        col += `<path fill="var(--s-lump)"${fut(lp)} d="${barPath(x, yL, bw, Math.max(0, hL), 4)}"/>`;
      }
      if (showTax) {
        const th = taxH(d.tax), ts = hasL ? Math.min(th, taxH(d.salTax)) : th;
        col += `<path fill="var(--s-tax)"${fut(sp)} d="${barPath(x, y0 + 25 - ts, bw, ts, hasL && th - ts > 0.5 ? 0 : 2)}"/>` +
          (hasL && th - ts > 0.5 ? `<path fill="var(--s-tax)"${fut(lp)} d="${barPath(x, y0 + 25 - th, bw, th - ts, 2)}"/>` : "") +
          `<text class="tax-val${isCur ? " now" : ""}" x="${cx}" y="${y0 + 41}" text-anchor="middle">${taxText(d.tax)}</text>`;
      }
      if (actual[i] != null) {
        const ya = sy(Math.max(0, actual[i])).toFixed(1);
        col += `<g class="act"><line x1="${x - 4}" x2="${x + bw + 4}" y1="${ya}" y2="${ya}"/><circle cx="${cx}" cy="${ya}" r="3"/></g>`;
      }
      bars += `<g class="col${future ? " future" : ""}" data-i="${i}" data-m="${m}">${col}</g>`;
      if (isCur || (d.net === maxNet && hasL)) {
        labels += `<text class="label" x="${cx}" y="${sy(d.net) - 7}" text-anchor="middle">${tickLabel(Math.round(d.net))}</text>`;
      }
      hits += `<rect class="hit" data-i="${i}" data-y="${win[i].y}" data-m="${m}" x="${ml + slot * i}" y="${mt}" width="${slot}" height="${H - mt}" fill="transparent"/>`;
    });
    xl += `</g>`;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${name}和每月个税，数据见计算明细里的逐月表">${g}${ax}${xl}${bars}${labels}${hits}</svg>`;
    $("actStrip").style.setProperty("--ml", ml + "px");
    $("actStrip").style.setProperty("--mr", mr + "px");

    const tip = $("tooltip");
    const show = (e) => {
      const i = Number(e.target.dataset.i), d = data[i];
      if (!d) return;
      const { y: yy, m } = win[i];
      box.querySelectorAll(".col").forEach((c) => c.classList.toggle("dim", Number(c.dataset.i) !== i));
      const pending = !salPaid(i) || (d.lumpNet > 0 && !lumpPaid(i));
      tip.innerHTML = `<h4>${yy} 年 ${m} 月${i === curI ? " · 本月" : ""}${!pending ? "" : salPaid(i) ? " · 奖金还没到账" : ` · 预计 ${md2(salaryPayDate(model, yy, m))}${d.lumpNet > 0 && lumpPaid(i) ? "发工资（奖金已到账）" : "到账"}`}</h4>` +
        `<div class="tr"><span>月薪</span><b>${fmt0(d.gross + d.ded)}</b></div>` +
        (d.ded ? `<div class="tr"><span>${d.lv ? `${d.lv.names} ${d.lv.days} 天` : "请假扣款"}</span><b>−${fmt0(d.ded)}</b></div>` : "") +
        (d.lump ? `<div class="tr"><span>奖金</span><b>${fmt0(d.lump)}</b></div>` : "") +
        `<div class="tr"><span>五险一金</span><b>−${fmt0(d.si)}</b></div>` +
        `<div class="tr"><span>个税（预扣率 ${rateStr(d.rate)}）</span><b>−${fmt0(d.tax)}</b></div>` +
        (d.lumpNet > 0 && salPaid(i) !== lumpPaid(i) ? `<div class="tr"><span>其中已扣（${salPaid(i) ? "月薪" : "奖金"}那部分）</span><b>−${fmt0(salPaid(i) ? d.salTax : d.lumpTax)}</b></div>` : "") +
        `<div class="tr sum"><span><i style="background:var(--s-net)"></i>月薪到手</span><b>${fmt0(d.salNet)}</b></div>` +
        (d.lumpNet ? `<div class="tr"><span><i style="background:var(--s-lump)"></i>奖金到手</span><b>${fmt0(d.lumpNet)}</b></div>` : "") +
        `<div class="tr"><span>当月到手现金</span><b>${fmt0(d.net)}</b></div>` +
        (actual[i] != null ? `<div class="tr"><span><i class="act"></i>实际到账</span><b>${fmt0(actual[i])}（${signMoney(actual[i] - d.net, "")}）</b></div>` : "");
      tip.hidden = false;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      let lx = e.clientX + 14, ly = e.clientY - th - 12;
      if (lx + tw > innerWidth - 8) lx = e.clientX - tw - 14;
      if (ly < 8) ly = e.clientY + 16;
      tip.style.left = Math.max(8, lx) + "px";
      tip.style.top = ly + "px";
    };
    const hide = () => {
      tip.hidden = true; tip.classList.remove("pinned"); chartTip = null;
      box.querySelectorAll(".col").forEach((c) => c.classList.remove("dim"));
    };
    renderActual(win, narrow);
    let ptype = "mouse";
    box.querySelectorAll(".hit").forEach((h) => {
      h.addEventListener("pointerdown", (e) => { ptype = e.pointerType; });
      h.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && !chartTip) show(e); });
      h.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !chartTip) hide(); });
      h.addEventListener("click", (e) => {
        if (ptype === "mouse") return;
        const i = Number(h.dataset.i);
        if (chartTip && chartTip.i === i) return hide();
        show(e);
        if (!tip.hidden) { tip.classList.add("pinned"); chartTip = { i, hide }; }
      });
    });
  }

  function renderSgFlow(y, r) {
    const g = model.sg;
    setText($("flowTitle"), "收入构成");
    setHTML($("flowSub"), `${y} 年 · 新加坡实习 · ${r.n} 个月`);
    setHTML($("flowHero"), `月薪 S$${fmt0(g.sgd)} × ${g.rate.toFixed(4)}<b>${yuan(g.sgd * g.rate)} / 月</b>`);
    setHTML($("flowBar"), `<i style="flex-grow:1;background:var(--s-net)"></i>`);
    const rows = [
      ["月薪（新元）", `S$${fmt0(g.sgd)}`], ["汇率", `1 新元 = ¥${g.rate.toFixed(4)}`],
      [`${y} 年实习月数`, `${r.n} 个月`], [`${y} 年合计（人民币）`, yuan(r.cash_net)],
    ];
    if (g.totalMonths) rows.push([`整段实习 ${g.totalMonths} 个月`, yuan(g.sgd * g.rate * g.totalMonths)]);
    setHTML($("flowList"), rows.map(([k, v], i) =>   // 没有占比，不留那一列，数字靠到最右边
      `<li class="no-p"><span class="sw" style="background:${i === 3 ? "var(--s-net)" : "transparent"}"></span><span>${k}</span><span class="v">${v}</span></li>`).join(""));
    setHTML($("flowExtra"), `<div class="xrow"><span>汇率来源：${esc(g.source)}。实际到账按换汇那天的汇率，会有出入。</span></div>` +
      `<div class="xrow"><span>实习不算个税、不交 CPF，月薪就是到手现金。</span></div>`);
  }

  function renderFlow() {
    const y = model.year, res = model.yearRes(y);
    if (!res) return;
    const r = res.r;
    if (model.sg) return renderSgFlow(y, r);
    setText($("flowTitle"), "钱去哪了");
    const items = [
      ["到手现金", r.cash_net, "var(--s-net)"],
      ["个税", r.salary_tax + r.bonus_tax, "var(--s-tax)"],
      ["社保（养老 医疗 失业）", r.si.social * r.n, "var(--s-social)"],
      ["公积金（个人）", r.si.housing_ee * r.n, "var(--s-hf)"],
    ];
    const total = r.cash_gross;
    const period = r.n === 12 ? "全年" : `${r.inp.start_month} 月入职，${r.n} 个月`;
    setHTML($("flowSub"), `${y} 年 · ${r.cfg.name_cn} · ${period}`);
    setHTML($("flowHero"), `税前（月薪 + 奖金）${yuan(total)}，到手现金 ${pct(r.cash_net / total)}<b>${yuan(r.cash_net)}</b>`);
    setHTML($("flowBar"), items.map(([n, v, c]) => `<i title="${n} ${fmt0(v)}" style="flex-grow:${Math.max(0, v)};background:${c}"></i>`).join(""));
    // 最后一行合计到手以外扣掉的：就是综合税率。有股票时把股票个税也算上，按含股票归属的税前总包算（和逐年推算同一个数）
    const stock = r.has_stock || r.stock_tax > 0.5, cut = r.total_tax + r.si_personal, rate = deductRate(r.total_tax, r.si_personal, r.package);
    const sumNote = stock ? `个税合计（含股票个税）加五险一金个人部分；按税前总包 ${fmt0(r.package)}（含股票）算` : "个税加五险一金个人部分";
    setHTML($("flowList"), items.map(([n, v, c]) =>
      `<li><span class="sw" style="background:${c}"></span><span>${n}</span><span class="v">${fmt0(v)}</span><span class="p">${pct(v / total)}</span></li>`).join("") +
      (rate == null ? "" : `<li class="flow-sum" title="${deductHint(stock)}，按全年预计算"><span></span><span class="n"><b>综合税率</b><small>${sumNote}</small></span>` +
        `<span class="v">${fmt0(cut)}</span><span class="p">${pct(rate)}</span></li>`));
    let extra = `<div class="xrow"><span>公司缴的公积金</span><b>+${fmt0(r.si.housing_er * r.n)}</b></div>`;
    if (r.has_stock) {
      extra += `<div class="xrow"><span>股票归属 ${fmt0(r.vest)}，${r.stock.name}${r.stock_tax > 0.5 ? `，个税 ${fmt0(r.stock_tax)}` : ""}</span><b>税后 ${fmt0(r.stock_net)}</b></div>`;
    }
    // 总包 = 现金加奖金（有股票也算上），公积金另算
    extra += `<div class="xrow"><span>税前总包（月薪 + 奖金${r.has_stock ? " + 股票归属" : ""}，公积金另算）</span><b>${yuan(r.package)}</b></div>`;
    if (r.has_stock) extra += `<div class="xrow"><span>税后总包（到手现金 + 股票税后，公积金另算）</span><b>${yuan(r.cash_net + r.stock_net)}</b></div>`;
    setHTML($("flowExtra"), extra);
  }

  function renderYears() {
    const card = $("yearsCard");
    if (!model.rows) { card.hidden = true; return; }
    card.hidden = false;
    const rows = model.rows, cur = now().getFullYear();
    setHTML($("yearsSub"), parts(`${model.ey} 年 ${model.em} 月入职 · 收入按实际发放年份归年 · 没算调薪`));
    // 个税分两列：工资和年终（每月从工资里扣的，和逐月到手的「全年预计」同一个数）、股票（归属时单独计税）；没有股票就不显示那一列
    const stock = rows.some((x) => x.r.has_stock || x.r.stock_tax > 0.5);
    // 综合税率：这一年个税（含股票）加五险一金个人部分，占税前总包（工资 + 年终 + 股票归属）几成（deductRate）
    // 税前总包 = 工资 + 年终一次性 + 股票归属；税后总包 = 到手 + 股票税后（没有股票就是到手，不另列）；公积金账户另算，不进总包
    let h = `<thead><tr><th>年份</th><th>在职</th><th>月薪合计</th><th>奖金</th><th>股票归属</th><th title="月薪合计 + 奖金 + 股票归属，不含公积金">税前总包</th><th>个税</th>${stock ? "<th>股票个税</th>" : ""}` +
      `<th title="${deductHint(stock)}">综合税率</th><th>到手现金</th>${stock ? `<th title="到手现金 + 股票税后，不含公积金">税后总包</th>` : ""}<th title="个人加公司缴的，另算，不进总包">公积金账户</th><th>若政策延续可省</th></tr></thead><tbody>`;
    const tot = { s: 0, l: 0, v: 0, t: 0, st: 0, si: 0, c: 0, h: 0, n: 0, x: 0, p: 0 };
    const rateOf = (tax, si, pkg) => { const v = deductRate(tax, si, pkg); return v == null ? "—" : pct(v); };
    for (const x of rows) {
      const r = x.r, cashTax = r.salary_tax + r.bonus_tax;
      tot.s += r.salary_income; tot.l += r.lump; tot.v += r.vest; tot.t += cashTax; tot.st += r.stock_tax; tot.si += r.si_personal;
      tot.c += r.cash_net; tot.h += r.hf_account; tot.n += r.cash_net + r.stock_net; tot.x += x.lapse_extra; tot.p += r.package;
      h += `<tr class="${x.year === cur ? "current" : ""}"><td>${x.year}${x.year === cur ? " · 今年" : ""}</td><td>${r.n} 个月</td>` +
        `<td>${fmt0(r.salary_income)}</td><td>${r.lump ? fmt0(r.lump) : "—"}</td><td>${r.has_stock ? fmt0(r.vest) : "—"}</td><td><b>${fmt0(r.package)}</b></td>` +
        `<td>${fmt0(cashTax)}</td>${stock ? `<td>${r.stock_tax > 0.5 ? fmt0(r.stock_tax) : "—"}</td>` : ""}` +
        `<td>${rateOf(r.total_tax, r.si_personal, r.package)}</td><td>${fmt0(r.cash_net)}</td>${stock ? `<td>${fmt0(r.cash_net + r.stock_net)}</td>` : ""}<td>${fmt0(r.hf_account)}</td>` +
        `<td>${Math.abs(x.lapse_extra) > 0.5 ? fmt0(x.lapse_extra) : "—"}</td></tr>`;
    }
    const opt = (v) => (Math.abs(v) > 0.5 ? fmt0(v) : "—");
    h += `<tr class="total"><td>合计</td><td></td><td>${fmt0(tot.s)}</td><td>${opt(tot.l)}</td><td>${opt(tot.v)}</td><td>${fmt0(tot.p)}</td><td>${fmt0(tot.t)}</td>${stock ? `<td>${opt(tot.st)}</td>` : ""}` +
      `<td>${rateOf(tot.t + tot.st, tot.si, tot.p)}</td><td>${fmt0(tot.c)}</td>${stock ? `<td>${fmt0(tot.n)}</td>` : ""}<td>${fmt0(tot.h)}</td><td>${opt(tot.x)}</td></tr></tbody>`;
    setHTML($("yearsTable"), h);
    // 年终一次性的规律（上一年的、次年初发）只说一次；首年按在职月数折算的那笔单独点一下
    const notes = [], lumps = rows.filter((x) => x.r.inp.lump_note);
    const nextYear = lumps.some((x) => /年初发/.test(x.r.inp.lump_note));
    const pr = lumps.find((x) => /折算/.test(x.r.inp.lump_note)), prM = pr && (pr.r.inp.lump_note.match(/在职 (\d+) 个月/) || [])[1];
    if (nextYear) notes.push(`奖金都是上一年的，次年初发${pr ? `；${pr.year} 年那笔按 ${pr.year - 1} 年在职 ${prM} 个月折算` : ""}。`);
    else if (pr) notes.push(`${pr.year} 年的奖金按在职 ${prM} 个月折算。`);
    if (rows.some((x) => !x.in_policy && x.lapse_extra > 0.5)) {
      notes.push(`年终奖、股票单独计税的政策到 ${S.POLICY_END_YEAR} 年底，${S.POLICY_END_YEAR + 1} 年起并入综合所得；最后一列是政策万一延续能少交的税。`);
    }
    setHTML($("yearsNotes"), notes.map((n) => `<li>${n}</li>`).join(""));
  }

  function bonusAdvice(r, inp) {
    const b = r.bonus, out = [];
    if (!b) return out;
    out.push(`奖金 ${wan(r.lump)}，按「${b.name}」交税 ${fmt0(b.tax)}（${pct(b.tax / r.lump)}）。`);
    if (inp.preferential && b.trap) {
      const [line, loss] = b.trap;
      out.push(`<span class="warn">⚠ 单独计税的那笔 ${fmt0(b.separate)} 刚过 ${fmt0(line)} 这条线，少发 ${fmt0(b.separate - line)} 反而多到手 ${fmt0(loss)}。</span>`);
    }
    const best = r.bonus_options.reduce((a, o) => (o.tax < a.tax ? o : a));
    if (inp.preferential && best.needs_split && !(inp.bonus_split || r.apart) && best.tax < b.tax - 0.5) {
      out.push(`第 13 薪和绩效如果分开发，按「${best.name}」能再少 ${fmt0(b.tax - best.tax)}；问问 HR，是的话在设置里打开「分开发」。`);
    }
    return out;
  }

  function renderDetails() {
    const y = model.year, res = model.yearRes(y);
    if (!res) return;
    setText($("detailsSub"), model.sg ? "要点 · 逐月到手" : "要点 · 五险一金 · 年终奖算法 · 股票");
    if (model.sg) {
      const g = model.sg, r = res.r;
      let t = `<thead><tr><th>月份</th><th>月薪（新元）</th><th>汇率</th><th>到手现金（人民币）</th></tr></thead><tbody>`;
      for (const x of r.monthly) t += `<tr><td>${x.month} 月</td><td>S$${fmt0(g.sgd)}</td><td>${g.rate.toFixed(4)}</td><td>${fmt0(x.net)}</td></tr>`;
      t += `<tr class="total"><td>合计</td><td>S$${fmt0(g.sgd * r.n)}</td><td></td><td>${fmt0(r.cash_net)}</td></tr></tbody>`;
      setHTML($("detailsBody"), `<section class="wide"><h3>要点 · ${y} 年</h3><ul class="notes">` +
        `<li>新加坡实习：月薪 S$${fmt0(g.sgd)}，不算个税、不交 CPF，按 1 新元 = ¥${g.rate.toFixed(4)}（${esc(g.source)}）折成人民币。</li>` +
        `<li>${y} 年在实习期内 ${r.n} 个月，合计 S$${fmt0(g.sgd * r.n)} ≈ ${yuan(r.cash_net)}。</li>` +
        (g.totalMonths ? `<li>整段实习 ${g.totalMonths} 个月（${model.ey}-${pad(model.em)} 到 ${g.endY}-${pad(g.endM)}），合计 S$${fmt0(g.sgd * g.totalMonths)} ≈ ${yuan(g.sgd * g.rate * g.totalMonths)}。</li>` : "") +
        `<li>汇率每天更新，所有人民币金额都按今天的汇率折算；想锁定一个汇率，在设置里手填。</li></ul></section>` +
        `<section class="wide"><h3>逐月到手</h3><div class="table-wrap"><table class="data">${t}</table></div></section>`);
      return;
    }
    const r = res.r, inp = r.inp, si = r.si, n = r.n;
    const notes = [];
    notes.push(`${y} 年税前总包 ${wan(r.package)} = 月薪 ${wan(r.salary_income)}` + (r.lump > 0.5 ? ` + 奖金 ${wan(r.lump)}` : "（没有奖金）") + (r.has_stock ? ` + 股票归属 ${wan(r.vest)}` : "") +
      `；税后总包 ${wan(r.cash_net + r.stock_net)} = 到手现金 ${wan(r.cash_net)}（月均 ${fmt0(r.cash_net / n)}）` + (r.has_stock ? ` + 股票税后 ${wan(r.stock_net)}` : "") +
      `。公积金账户 ${wan(r.hf_account)}（个人加公司缴的）另算，不进总包。`);
    notes.push(`个税 ${wan(r.salary_tax + r.bonus_tax)}` + (r.stock_tax > 0.5 ? `、股票个税 ${wan(r.stock_tax)}` : "") + `、五险一金个人部分 ${wan(r.si_personal)}；综合税率（${r.stock_tax > 0.5 ? "个税合计" : "个税"}加五险一金个人部分，占税前总包）${r.package ? pct(deductRate(r.total_tax, r.si_personal, r.package)) : "—"}，工资边际税率 ${pct(r.marginal)}。`);
    if (inp.lump_note) notes.push(`奖金是 ${inp.lump_note}。`);
    notes.push(...bonusAdvice(r, inp));
    if (r.has_stock) {
      const base = r.sale - r.cost;
      notes.push(`股票归属 ${wan(r.vest)}，按「${r.stock.name}」交税 ${fmt0(r.stock_tax)}（${base > 0 ? pct(r.stock_tax / base) : "—"}），按归属日市值算。`);
    }
    if (r.settle > 0.5) notes.push(`全年预扣比年度应纳多 ${fmt0(r.settle)}，次年 3–6 月汇算时退回。`);
    if (r.lump || r.has_stock) {
      notes.push(res.row.in_policy
        ? `年终奖按「${S.BONUS_MODES[inp.bonus_mode]}」算${inp.bonus_mode === "auto" && r.bonus ? `（选的是${r.bonus.name}）` : ""}；单独计税的政策到 ${S.POLICY_END_YEAR} 年底。`
        : `单独计税的政策 ${S.POLICY_END_YEAR} 年底到期，${y} 年年终奖、股票并入综合所得` +
          (res.row.lapse_extra > 0.5 ? `；政策延续的话能少交 ${fmt0(res.row.lapse_extra)}。` : "。"));
    }
    const hi = r.monthly.reduce((a, x) => (x.net > a.net ? x : a)), lo = r.monthly.reduce((a, x) => (x.net < a.net ? x : a));
    if (hi.net - lo.net > 1) notes.push(`到手现金最多 ${hi.month} 月 ${fmt0(hi.net)}、最少 ${lo.month} 月 ${fmt0(lo.net)}：累计预扣，税率随累计收入逐级上调。`);
    const lvMonths = res.lv ? r.monthly.filter((x) => x.ded > 0) : [];
    if (lvMonths.length) notes.push(`请假扣工资：${lvMonths.map((x) => `${x.month} 月${res.lv.months[x.month].names} ${res.lv.months[x.month].days} 天扣 ${fmt0(x.ded)}`).join("，")}。按日薪（月薪 ÷ ${state.day_basis === "21.75" ? "21.75 天" : "当月该上班的天数"}）扣，个税跟着少；扣哪几种在设置里改。`);
    if (inp.start_month > 1) notes.push(`${inp.start_month} 月入职，减除费用按 5,000 × 当年月份数累计（税务总局 2020 年第 19 号公告），头几个月扣税少。`);

    // 逐月表（也是柱状图的表格视图）
    const hasLump = r.monthly.some((x) => x.lump);
    let mt = `<thead><tr><th>月份</th><th>月薪</th>${hasLump ? "<th>奖金</th>" : ""}<th>五险一金</th><th>累计应纳税所得额</th><th>预扣税率</th><th>个税</th><th>到手现金</th></tr></thead><tbody>`;
    for (const x of r.monthly) {
      mt += `<tr class="${!model.preview && x.month === now().getMonth() + 1 && y === now().getFullYear() ? "current" : ""}"><td>${x.month} 月</td><td>${fmt0(x.gross != null ? x.gross : inp.gross)}</td>` +
        (hasLump ? `<td>${x.lump ? fmt0(x.lump) : ""}</td>` : "") +
        `<td>${fmt0(si.personal)}</td><td>${fmt0(x.cum_taxable)}</td><td>${rateStr(x.rate)}</td><td>${fmt0(x.tax)}</td><td>${fmt0(x.net)}</td></tr>`;
    }
    mt += `<tr class="total"><td>合计</td><td>${fmt0(r.salary_income)}</td>${hasLump ? `<td>${fmt0(r.lump)}</td>` : ""}<td>${fmt0(r.si_personal)}</td><td></td><td></td>` +
      `<td>${fmt0(r.monthly.reduce((a, x) => a + x.tax, 0))}</td><td>${fmt0(r.monthly.reduce((a, x) => a + x.net, 0))}</td></tr></tbody>`;
    const payNotes = r.payments.map((p) =>
      `${p.month} 月${p.part === "perf" && inp.perf_pay_note ? `（${inp.perf_pay_note}）` : ""}发${partName(r, p)} ${fmt0(p.amount)}：` +
      (p.separate ? `单独计税，当月另扣 ${fmt0(r.sep_tax)}` : "并入当月工资，计入累计应纳税所得额预扣") + "。");

    // 五险一金
    const cfg = r.cfg;
    let st = `<thead><tr><th>项目</th><th>基数</th><th>比例（个人 / 公司）</th><th>个人</th><th>公司</th></tr></thead><tbody>` +
      `<tr><td>养老</td><td>${fmt0(si.si_base)}</td><td>${rateStr(cfg.pension_rate)} / —</td><td>${fmt2(si.pension)}</td><td class="muted">—</td></tr>` +
      `<tr><td>医疗</td><td>${fmt0(si.med_base)}</td><td>${rateStr(cfg.medical_rate)}${cfg.medical_fixed ? ` + ${cfg.medical_fixed} 元` : ""} / —</td><td>${fmt2(si.medical)}</td><td class="muted">—</td></tr>` +
      `<tr><td>失业</td><td>${fmt0(si.si_base)}</td><td>${rateStr(cfg.unemployment_rate)} / —</td><td>${fmt2(si.unemployment)}</td><td class="muted">—</td></tr>` +
      `<tr><td>基本公积金</td><td>${fmt0(si.hf_base)}</td><td>${rateStr(r.ee)} / ${rateStr(r.er)}</td><td>${fmt2(si.hf_ee)}</td><td>${fmt2(si.hf_er)}</td></tr>` +
      (si.supp_ee || si.supp_er ? `<tr><td>补充公积金</td><td>${fmt0(si.hf_base)}</td><td>${rateStr(inp.supp_ee)} / ${rateStr(inp.supp_er)}</td><td>${fmt2(si.supp_ee)}</td><td>${fmt2(si.supp_er)}</td></tr>` : "") +
      `<tr class="total"><td>合计</td><td></td><td></td><td>${fmt2(si.personal)}</td><td>${fmt2(si.housing_er)}</td></tr></tbody>`;
    const siNotes = [];
    if (inp.gross > cfg.si_cap) siNotes.push(`月薪超过社保基数上限 ${fmt0(cfg.si_cap)}，按上限交。`);
    if (inp.gross > cfg.housing_cap) siNotes.push(`月薪超过公积金基数上限 ${fmt0(cfg.housing_cap)}，按上限交。`);
    siNotes.push("公司另交的养老、医疗等社保不进个人账户，没有列出；公司交的公积金进你的账户。");

    // 年终奖算法
    let bt = "";
    if (r.lump) {
      bt = `<thead><tr><th class="l">算法</th><th>个税</th><th>到手现金</th><th>税率</th><th class="l">条件</th><th>采用</th></tr></thead><tbody>`;
      for (const o of r.bonus_options) {
        const cond = !inp.preferential && o.separate > 0 ? "政策到期后不可用" : o.needs_split ? "第 13 薪和绩效分开发" : o.key === "lump" ? "合在一起发" : "随时可选";
        bt += `<tr><td class="l">${o.name}</td><td>${fmt0(o.tax)}</td><td>${fmt0(o.net)}</td><td>${pct(o.tax / r.lump)}</td><td class="l muted">${cond}</td><td class="chosen">${o.chosen ? ICON("check") + `<span class="vh">采用</span>` : ""}</td></tr>`;
      }
      bt += `</tbody>`;
    }

    // 股票
    let sk = "";
    if (r.has_stock) {
      const base = r.sale - r.cost;
      sk = `<thead><tr><th class="l">计税方式</th><th>归属时</th><th>卖出时</th><th>合计</th><th>税后</th><th>税率</th><th>采用</th></tr></thead><tbody>`;
      for (const o of r.stock_options) {
        sk += `<tr><td class="l">${o.name}<br><span class="muted">${o.when}</span></td><td>${fmt0(o.vest_tax)}</td><td>${fmt0(o.sale_tax)}</td><td>${fmt0(o.total)}</td><td>${fmt0(o.net)}</td><td>${base > 0 ? pct(o.total / base) : "—"}</td><td class="chosen">${o.chosen ? ICON("check") + `<span class="vh">采用</span>` : ""}</td></tr>`;
      }
      sk += `</tbody>`;
    }

    const list = (xs) => (xs.length ? `<ul class="notes">${xs.map((x) => `<li>${x}</li>`).join("")}</ul>` : "");
    setHTML($("detailsBody"),
      `<section class="wide"><h3>要点 · ${y} 年</h3>${list(notes)}</section>` +
      `<section class="wide"><h3>逐月预扣与到手现金</h3><div class="table-wrap"><table class="data">${mt}</table></div>${list(payNotes)}</section>` +
      `<section><h3>五险一金（每月）</h3><div class="table-wrap"><table class="data">${st}</table></div>${list(siNotes)}</section>` +
      (bt ? `<section><h3>奖金 · ${fmt0(r.lump)}</h3><div class="table-wrap"><table class="data">${bt}</table></div>` +
        list([`全年一次性奖金单独计税每人每年只能用一次，政策执行至 ${S.POLICY_END}（财政部 税务总局公告 2023 年第 30 号）。`]) + `</section>` : "") +
      (sk ? `<section class="wide"><h3>股票 · 当年归属 ${fmt0(r.vest)}</h3><div class="table-wrap"><table class="data">${sk}</table></div>` +
        list(["卖出时只对归属后的涨幅按 20% 计；递延纳税只适用于未上市公司，要符合条件并备案（财税〔2016〕101 号）。"]) + `</section>` : ""));
  }

  function renderBanner() {
    const b = $("banner");
    if (model.preview) {
      const days = dayDiff(now(), model.entryDate);
      b.innerHTML = model.sg
        ? `实习还没开始：距离 <b>${model.ey} 年 ${model.em} 月</b>开始还有 <b>${days}</b> 天。下面按实习月薪预演今天，累计数字实习开始后才走。`
        : `还没入职：距离 <b>${model.ey} 年 ${model.em} 月</b>入职还有 <b>${days}</b> 天。下面按入职后的薪资预演今天，累计数字入职后开始走。`;
      b.hidden = false;
    } else if (model.sg && model.sg.ended) {
      b.innerHTML = `实习在 <b>${model.sg.endY} 年 ${model.sg.endM} 月</b>结束了，下面是那段实习的汇总。`;
      b.hidden = false;
    } else {
      b.hidden = true;
    }
  }

  function renderFoot() {
    const c = model.cfg;
    if (model.sg) {
      $("foot").innerHTML = `新加坡实习：不算个税、不交 CPF，月薪（新元）按每日汇率折成人民币。汇率：${esc(model.sg.source)}；` +
        `取不到时用上次的汇率。` + (state.holidays !== false
        ? `公共假期按新加坡人力部 ${SG_HOLIDAY_YEARS.join("、")} 年公布的日期（落在周日的次日补假），其他年份按「工作日」设置算。`
        : `没有套用公共假期，按「工作日」设置算。`) + `结果仅供参考，以实际到账为准。` + `<br><a href="https://github.com/AaronCaoZJ/Lai-Cai" target="_blank" rel="noopener">GitHub 上的源代码</a>`;
      return;
    }
    const med = c.med_floor ? `，医疗基数 ${fmt0(c.med_floor)}–${fmt0(c.med_cap)}` : "";
    $("foot").innerHTML =
      `工资个税按累计预扣法；年终奖 ${S.POLICY_END_YEAR} 年及以前按设置的计税方式（默认取税少的），股票单独计税；${S.POLICY_END_YEAR + 1} 年起暂时全部并入综合所得。<br>` +
      `${c.name_cn}社保基数 ${fmt0(c.si_floor)}–${fmt0(c.si_cap)}${med}，公积金基数 ${fmt0(c.housing_floor)}–${fmt0(c.housing_cap)}（${c.data_note}）。` +
      (state.holidays !== false
        ? `法定节假日按国务院 ${HOLIDAY_YEARS.join("、")} 年放假安排（含调休上班），其他年份按「工作日」设置算。`
        : `没有套用法定节假日，按「工作日」设置算。`) + `结果仅供参考，以实际发放为准。` + `<br><a href="https://github.com/AaronCaoZJ/Lai-Cai" target="_blank" rel="noopener">GitHub 上的源代码</a>`;
  }

  function renderAll() {
    renderBanner();
    renderMonthly();
    renderFlow();
    renderSavings();
    renderYears();
    renderDetails();
    renderFoot();
    tick(true);
  }

  let lastSec = -1;
  // ─── 桌面小组件（只在 Android app 里有）：把今天起三周每天的计薪时段和每秒金额交给 app，
  // 小组件自己按「每秒金额 × 今天已工作的秒数」算今日已赚——和主卡片同一个算法（snapshot 的 perSec、workedSeconds）。
  // app 只把 LaiCaiAndroid 放进来财自己的页面（androidx.webkit 的 addWebMessageListener 按来源限定），
  // 市场页沙箱 iframe 里的第三方脚本拿不到它。数变了才发：每 15 秒看一次；换口径、改设置时马上发
  const appBridge = () => (window.LaiCaiAndroid && typeof window.LaiCaiAndroid.postMessage === "function" ? window.LaiCaiAndroid : null);
  let widgetLast = "", widgetAt = 0;
  function widgetPayload(t) {
    const mode = state.mode, sch = model.sch;
    const segs = [];   // 上班到收工，扣掉午休、晚饭：[开始秒, 结束秒]（从当天 0 点算）
    let a = sch.st;
    for (const b of sch.breaks) { if (b.a > a) segs.push([a, b.a]); a = Math.max(a, b.b); }
    if (sch.en > a) segs.push([a, sch.en]);
    const days = [];
    for (let k = 0; k < 21; k++) {
      const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() + k, 12);
      const sn = snapshot(model, d);
      const on = !model.preview && !(model.sg && model.sg.ended) && sn.wd && !!sn.pt;
      const rest = on ? "" : model.preview ? (model.sg ? "实习还没开始" : "还没入职") : model.sg && model.sg.ended ? "实习已结束" : sn.wd ? "不在职" : sn.label;
      days.push({ d: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, rate: on ? sn.perSec(mode) : 0, rest });
    }
    return { v: 1, label: $("heroLabel").textContent, private: !!state.privacy, segs, off: sch.off,
      breaks: sch.breaks.map((b) => ({ a: b.a, b: b.b, name: b.name })), days };
  }
  function pushWidget(force) {
    const app = appBridge();
    if (!app || !model) return;
    const t = now();
    if (!force && t - widgetAt < 15000) return;
    widgetAt = +t;
    const json = JSON.stringify(widgetPayload(t));
    if (json === widgetLast) return;
    widgetLast = json;
    try { app.postMessage(JSON.stringify({ type: "widget", data: json })); } catch (e) { /* 旧版 app */ }
  }

  function tick(force) {
    applySky(false);   // 跨过时段（比如 16 点进入傍晚）就换天色，慢慢过渡
    if (!model) return;
    const t = now();
    if (t.toDateString() !== model.dayKey) { recompute(); return; }
    const snap = snapshot(model, t);
    renderHero(snap);
    pushWidget(force);
    const s = t.getSeconds();
    renderFamily(force || s !== lastSec);
    if (force) renderModePop();
    if (force || s !== lastSec) {
      lastSec = s;
      renderClock(t);
      renderTiles(snap);
      renderEvents(snap);
      if (force || snap.st !== calLastSt) renderCalendar(snap);
      renderSummaries(snap);
    }
  }


  // ─── 收入页显示哪些卡片 ────────────────────────────────────────────────────
  // 页面上每块卡片（连同它的小标题）标着 data-module。显示哪些存在显示偏好 modules 里：只记改过的，
  // 没改过的按这里的默认（第四项），以后加的新卡片也有自己的默认。「今日已赚」主卡一直显示。
  // 显示偏好只存在这台设备上（不同步），所以手机和电脑可以各看各的。
  const MODULES = [
    ["family", "家庭合计", "两个人都打开家庭共享以后才有", true],
    ["tiles", "累计", "本月已赚、今年已到手、今年已缴个税、公积金账户", true],
    ["events", "倒计时", "下次发薪、年终奖、周末和假期", true],
    ["calendar", "日历", "上班、放假、请假，本周上了几天", true],
    ["monthly", "逐月到手", "每月到手现金和个税的柱状图，核对实际到账", true],
    ["flow", "钱去哪了", "税前（月薪 + 奖金）拆成到手现金、个税、社保、公积金（个人）", false],
    ["years", "逐年推算", "首年折算、奖金跨年、股票归属（要填入职年月）", false],
    ["details", "计算明细", "逐月预扣表、五险一金、年终奖算法对比", false],
  ];
  function moduleOn(k) {
    const o = state.modules && typeof state.modules === "object" ? state.modules : {};
    if (k in o) return !!o[k];
    const d = MODULES.find((x) => x[0] === k);
    return d ? d[3] : true;
  }
  const modulesNote = () => { const n = MODULES.filter(([k]) => !moduleOn(k)).length; return n ? `隐藏了 ${n} 块` : "全部显示"; };
  function applyModules() {
    document.querySelectorAll("[data-module]").forEach((el) => el.classList.toggle("mod-off", !moduleOn(el.dataset.module)));
    // 逐月到手和钱去哪了本来并排；只剩一个时占满一行
    $("monthlyCard").classList.toggle("solo", !moduleOn("flow"));
    $("flowCard").classList.toggle("solo", !moduleOn("monthly"));
    setText($("modulesBtnNote"), modulesNote());
  }
  function renderModules() {
    $("modList").innerHTML = `<div class="row"><span class="row-label">今日已赚</span><div class="row-ctl">` +
      `<span class="switch"><input type="checkbox" role="switch" checked disabled aria-label="今日已赚"><span></span></span></div>${hintHTML("主卡，一直显示")}</div>` +
      MODULES.map(([k, name, hint]) => `<div class="row"><label class="row-label" for="mod_${k}">${name}</label><div class="row-ctl">` +
        `<span class="switch"><input id="mod_${k}" type="checkbox" role="switch" data-mod-key="${k}"${moduleOn(k) ? " checked" : ""}><span></span></span></div>${hintHTML(hint)}</div>`).join("");
  }
  function openModules() { renderModules(); $("modSheet").showModal(); }

  // ─── 应用设置 ──────────────────────────────────────────────────────────────
  function applyChrome() {
    const root = document.documentElement;
    if (state.theme === "auto") delete root.dataset.theme; else root.dataset.theme = state.theme;
    document.body.classList.toggle("private", !!state.privacy);
    document.body.classList.toggle("compact", !!state.compact);
    const folded = new Set(state.collapsed || []);
    document.querySelectorAll("[data-mod-body]").forEach((el) => { if (!el._fx) el.classList.toggle("mod-collapsed", folded.has(el.dataset.modBody)); });   // 正在展开收起的那块等动画放完自己改
    document.querySelectorAll(".collapse-btn").forEach((b) => b.setAttribute("aria-expanded", String(!folded.has(b.dataset.mod))));
    $("privacyBtn").setAttribute("aria-pressed", String(!!state.privacy));
    applyModules();
    $("modeSeg").querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === state.mode)));
  }

  function recompute() {
    const m = buildModel(state, now());
    const errBox = $("sheetError");
    if (m.err) {
      errBox.textContent = m.err;
      errBox.hidden = false;
      if (!model) { $("banner").textContent = "设置有误：" + m.err; $("banner").hidden = false; }
      return;
    }
    errBox.hidden = true;
    model = m;
    rebuildFamily();
    renderAll();
  }

  function setState(patch, opts = {}) {
    Object.assign(state, patch);
    saveState();
    applyChrome();
    if (opts.chromeOnly) { tick(true); return; }
    recompute();
    renderProfiles();
    if (sheetBuilt) syncSheet();
  }

  // ─── 企业档案：切换、新建、复制、删除、导入导出 ──────────────────────────
  // fresh：store 已经被改过（比如导入覆盖了当前档案），不要再把屏幕上的旧设置存回去
  function activate(id, fresh) {
    if (!fresh) saveState();
    store.active = id;
    state = compose(pick(state, PREF_KEYS));
    if (params.has("widget")) state.compact = true;
    saveState();
    applyChrome();
    recompute();
    renderProfiles();
    if (sheetBuilt) syncSheet();
  }
  function uniqueName(base) {
    const names = new Set(store.profiles.map((p) => p.name));
    if (!names.has(base)) return base;
    for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
  }
  function createProfile(copy) {
    saveState();
    // 复制的是设置（比如拿来算另一个 offer），请假和工资条记录不带过去
    const p = copy ? Object.assign(makeProfile(uniqueName(`${state.name} 副本`), state), { leaves: null, shifts: null, payslips: null }) : makeProfile(uniqueName("新档案"), {});
    store.profiles.push(p);
    activate(p.id);
    openSheet();
    const name = $("f_name");
    if (name) { name.focus(); name.select(); }
  }
  function deleteProfile() {
    if (store.profiles.length < 2) { alert("至少要留一个档案。"); return; }
    if (!confirm(`删除档案「${state.name}」？删除后找不回来。`)) return;
    const prefs = pick(state, PREF_KEYS);
    store.profiles = store.profiles.filter((p) => p.id !== store.active);
    store.active = store.profiles[0].id;
    state = compose(prefs);
    saveState();
    applyChrome();
    recompute();
    renderProfiles();
    if (sheetBuilt) syncSheet();
  }
  function exportProfiles() {
    saveState();
    const data = { app: "laicai", version: 2, exported_at: new Date().toISOString(), profiles: store.profiles, savings: store.savings };
    const t = now(), name = `laicai-档案-${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}.json`;
    // Android app 里 <a download> 存不了 blob，交给 app 弹「另存为」
    const app = appBridge();
    if (app) { app.postMessage(JSON.stringify({ type: "save", name, content: JSON.stringify(data, null, 2) })); return; }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  function importProfiles(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let data;
      try { data = JSON.parse(reader.result); } catch (e) { alert("文件不是有效的 JSON。"); return; }
      const list = Array.isArray(data) ? data : data && data.profiles;
      if (!Array.isArray(list) || !list.length) { alert("文件里没有找到档案。"); return; }
      saveState();
      let added = 0, replaced = 0, first = null;
      for (const raw of list) {
        if (!raw || typeof raw !== "object") continue;
        const name = String(raw.name || "导入的档案").slice(0, 40);
        const same = store.profiles.find((p) => p.name === name);
        if (same) { Object.assign(same, DEFAULTS, pick(raw, Object.keys(DEFAULTS))); replaced++; first = first || same.id; }
        else { const p = makeProfile(name, raw); store.profiles.push(p); added++; first = first || p.id; }
      }
      if (!first) { alert("文件里没有找到档案。"); return; }
      // 存款：本机还没记过才用文件里的，记过的不覆盖
      let sav = "";
      if (data && data.savings && !Array.isArray(data)) {
        const inc = cleanSavings(data.savings), empty = !store.savings.accounts.length && !Object.keys(store.savings.history).length;
        if (empty && (inc.accounts.length || Object.keys(inc.history).length)) { store.savings = inc; sav = "，存款记录也导入了"; }
        else if (inc.accounts.length) sav = "；这台设备上已经有存款记录，文件里的没有覆盖";
      }
      activate(first, true);
      alert(`导入完成：新增 ${added} 个档案` + (replaced ? `，覆盖了 ${replaced} 个同名档案` : "") + sav + "。");
    };
    reader.readAsText(file);
  }

  // ─── 登录同步 ──────────────────────────────────────────────────────────────
  const hhmm = () => { const t = new Date(); return `${pad(t.getHours())}:${pad(t.getMinutes())}`; };
  function saveSession() {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (e) { /* 存不下就只在这次打开里有效 */ }
  }
  function setSyncStatus(t) { syncStatus = t; renderProfiles(); }
  function scheduleUpload() {
    clearTimeout(syncTimer);
    syncStatus = "有改动，马上同步…";
    syncTimer = setTimeout(upload, 1000);
  }
  async function upload() {
    clearTimeout(syncTimer);
    syncTimer = null;
    const s = session;
    if (!s) return;
    try {
      // 家庭共享的开关和钥匙对跟着账号走：一台设备开启 / 停止，其他设备跟上
      const body = { profiles: store.profiles, active: store.active, share: !!s.share, pair: s.pair || null, savings: store.savings };
      const payload = await SYNC.encrypt(s.key, body);
      const r = await SYNC.save(s, payload, s.updated || 0);
      if (session !== s) return;
      s.updated = r.updated;
      saveSession();
      setSyncStatus(`已同步 ${hhmm()}`);
      uploadShare();
    } catch (e) {
      if (session !== s) return;
      if (e.status === 409) {
        await applyRemote(e.body);
        setSyncStatus(`另一台设备先改过，已换成最新的 ${hhmm()}`);
      } else setSyncStatus(syncError(e, "未同步") + "，改动先存在这台设备上");
    }
  }
  function syncError(e, what) {
    if (e.status === 401) return `${what}：账号或密码不对`;
    if (e.status === 503) return `${what}：云端还没设置账号名单`;
    if (e.status === 404 || e.status === 405) return `${what}：云端服务还没部署`;
    if (e.status === 0) return `${what}：连不上服务器`;
    return `${what}：服务器出错（${e.status || e.message}）`;
  }
  // 用服务器上的档案替换本机的（登录、另一台设备改过、打开页面发现云端更新）
  async function applyRemote(body) {
    const data = await SYNC.decrypt(session.key, body.data, body.iv);
    if (!data || !Array.isArray(data.profiles) || !data.profiles.length) return false;
    const prefs = pick(state, PREF_KEYS);
    store.profiles = data.profiles.map((p) => Object.assign({}, DEFAULTS, upgradeProfile(p), { id: p.id || newId(), name: String(p.name || "未命名") }));
    store.active = store.profiles.some((p) => p.id === data.active) ? data.active : store.profiles[0].id;
    if ("savings" in data) store.savings = cleanSavings(data.savings);     // 旧版本页面传上来的没有这一项：保留本机的
    session.updated = body.updated;
    let familyChanged = false;
    if ("share" in data || "pair" in data) {
      const pair = data.pair && data.pair.pub && data.pair.priv ? data.pair : null;
      const share = !!data.share && !!pair;
      familyChanged = share !== !!session.share || (pair && pair.pub) !== (session.pair && session.pair.pub);
      session.share = share;
      if (pair) session.pair = pair; else delete session.pair;
      if (familyChanged) resetFamily();
    }
    saveSession();
    state = compose(prefs);
    if (params.has("widget")) state.compact = true;
    saveState({ noSync: true });
    applyChrome();
    recompute();
    renderProfiles();
    if (sheetBuilt) syncSheet();
    if (familyChanged) { if (sharing()) syncFamily(true); else renderFamily(true); }
    return true;
  }
  async function login(user, password) {
    const keys = await SYNC.deriveKeys(user, password);
    const r = await SYNC.login(keys);
    saveState({ noSync: true });                         // 先把没登录时的档案存好，退出登录后还在
    const local = { profiles: store.profiles, active: store.active, savings: store.savings };
    session = { user: keys.user, auth: keys.auth, key: keys.key, updated: r.updated || 0 };
    saveSession();
    if (r.data) {
      await applyRemote(r);
      setSyncStatus(`已同步 ${hhmm()}`);
    } else {
      // 账号里还没有档案：把这台设备上的档案带进账号
      store = { prefs: store.prefs, active: local.active, profiles: local.profiles.map((p) => Object.assign({}, p)), savings: cleanSavings(local.savings) };
      saveState({ noSync: true });
      await upload();
      renderProfiles();
    }
    return r.created;
  }
  async function logout() {
    if (syncTimer) await upload();                        // 还没传上去的改动先传
    clearTimeout(syncTimer);
    session = null;
    syncStatus = "";
    try { localStorage.removeItem(SESSION_KEY); localStorage.removeItem(ACCOUNT_KEY); } catch (e) { /* 忽略 */ }
    resetFamily();
    const prefs = pick(state, PREF_KEYS);
    store = loadStore();
    state = compose(prefs);
    if (params.has("widget")) state.compact = true;
    saveState({ noSync: true });
    applyChrome();
    recompute();
    renderProfiles();
    if (sheetBuilt) syncSheet();
  }
  // 打开页面时看一眼云端有没有更新（另一台设备改过）
  async function refreshFromServer() {
    const s = session;
    if (!s || !SYNC.available()) return;
    setSyncStatus("正在检查云端…");
    try {
      const r = await SYNC.login(s);
      if (session !== s) return;
      if (r.data && r.updated > (s.updated || 0)) await applyRemote(r);
      setSyncStatus(`已同步 ${hhmm()}`);
      if (s.familyKey || s.familySync) {                // 以前的家庭口令方式：换成新的（正在共享的自动开启）
        const was = !!s.familyKey;
        delete s.familyKey; delete s.familySync; saveSession();
        if (was && !s.share) { await enableShare(true); return; }
      }
      if (sharing()) syncFamily(true);
    } catch (e) {
      if (session === s) setSyncStatus(syncError(e, "没连上云端") + "，先用这台设备上的");
    }
  }

  // ─── 家庭合计 ──────────────────────────────────────────────────────────────
  // 名单里的账号互相共享，不用口令。每个账号有一对 ECDH 钥匙：私钥加密存在自己的账号档案里（同一账号的设备共用），
  // 公钥公开放在共享记录里。两边用「自己的私钥 + 对方的公钥」算出同一把钥匙，用它加密自己的「当前档案」，
  // 服务器只看得到公钥和密文。对方的今天、本月、今年在这边用同一套算法实时算，和自己的加在一起。
  // 共享记录（laicai_share.data，base64 的 JSON）：{ v: 2, user, pub, to: { 对方: { pub: 加密时用的对方公钥, d, iv } } }
  // shareErr：自己的共享记录没传上去的原因。一直显示到下次传成功，不被「对方还没打开」盖掉
  let family = [], familyNote = "", familyKeyStr = "", shareErr = "", familyFetchedAt = 0, familyBusy = false, familyAgain = false;
  let peers = {}, sentTo = null, famSavKey = "";          // 对方用户名 → 公钥（最近一次取到的）；上次上传时加密给了谁
  const sharing = () => !!(session && session.share && session.pair);
  const peersKey = () => Object.keys(peers).sort().map((u) => u + ":" + peers[u]).join(",");
  function resetFamily() {
    family = []; familyNote = ""; shareErr = ""; familyFetchedAt = 0; peers = {}; sentTo = null;
  }
  // 核对用的数：某一年的全年到手现金（含年终奖税后）。新加坡档案用新元，和各自取到的汇率无关
  function checkOf(M, y) {
    const r = M.yearRes(y), v = r ? r.r.cash_net : 0;
    return Math.round((M.sg ? v / M.sg.rate : v) * 100) / 100;
  }
  async function uploadShare() {
    const s = session;
    if (!sharing()) return;
    if (!familyFetchedAt) return syncFamily(true);          // 还没取过对方的公钥：先取，再传（否则传上去的对方解不开）
    try {
      const profile = pick(activeProfile(), PROFILE_KEYS.filter((k) => k !== "payslips"));   // 工资条记录不给对方
      const M = buildModel(Object.assign({}, DEFAULTS, upgradeProfile(profile)), now());      // 和对方那边的算法一样：默认值 + 档案
      const check = M.err ? null : { year: M.year, net: checkOf(M, M.year) };
      const sending = peersKey(), to = {};
      for (const [u, pub] of Object.entries(peers)) {
        const enc = await SYNC.encrypt(await SYNC.pairKey(s.pair, s.user, u, pub), { v: 2, user: s.user, profile, check, savings: store.savings });
        to[u] = { pub, d: enc.data, iv: enc.iv };
      }
      await SYNC.share(s, SYNC.packShare({ v: 2, user: s.user, pub: s.pair.pub, to }));
      if (session !== s) return;
      sentTo = sending;
      if (shareErr) { shareErr = ""; familyNote = familyNote.replace(/^.*共享没传上去[^\n]*\n?/, ""); renderFamily(true); }
    } catch (e) {
      if (session !== s) return;
      shareErr = syncError(e, "你的共享没传上去") + "，对方暂时看不到你；下次打开页面会自动重试";
      familyNote = shareErr;
      renderFamily(true);
    }
  }
  // 取对方的共享记录 →（需要的话）重传自己的 → 解开对方的。同一时间只跑一个，跑的时候又被叫就跑完再来一次
  async function syncFamily(forceUpload) {
    const s = session;
    if (!sharing() || !SYNC.available()) { family = []; renderFamily(true); return; }
    if (familyBusy) { familyAgain = true; return; }
    familyBusy = true;
    familyFetchedAt = Date.now();
    try {
      let rows;
      try { rows = (await SYNC.shared(s)).shares || []; }
      catch (e) {
        if (session === s) { familyNote = [shareErr, syncError(e, "没取到家人的数据")].filter(Boolean).join("\n"); renderFamily(true); }
        return;
      }
      if (session !== s || !sharing()) return;
      const got = rows.map((x) => ({ x, r: SYNC.unpackShare(x.data) }));
      peers = {};
      for (const { x, r } of got) if (r && typeof r.pub === "string") peers[x.user] = r.pub;
      // 打开页面时、自己的上次没传上去、对方换了钥匙或者新出现：重传自己的
      if (forceUpload || shareErr || peersKey() !== sentTo) await uploadShare();
      if (session !== s || !sharing()) return;
      const list = [];
      for (const { x, r } of got) {
        if (!r || typeof r.pub !== "string") { list.push({ user: x.user, error: "对方的页面还是旧版本，等对方打开一次就好" }); continue; }
        const mine = r.to && r.to[s.user];
        if (!mine || mine.pub !== s.pair.pub) { list.push({ user: x.user, error: "等对方的页面拿到你的钥匙（对方打开一次页面就好）" }); continue; }
        try {
          const d = await SYNC.decrypt(await SYNC.pairKey(s.pair, s.user, x.user, r.pub), mine.d, mine.iv);
          list.push({ user: x.user, profile: Object.assign({}, DEFAULTS, upgradeProfile(d.profile)), updated: x.updated, check: d.check || null,
            savings: d.savings ? cleanSavings(d.savings) : null });   // 对方的页面还是旧版本时没有这一项
        } catch (e) {
          list.push({ user: x.user, error: "解不开对方的数据，等对方打开一次页面" });
        }
      }
      family = list;
      familyNote = [shareErr, list.length ? "" : "对方还没打开家庭共享"].filter(Boolean).join("\n");
      rebuildFamily();
      renderFamily(true);
    } finally {
      familyBusy = false;
      if (familyAgain) { familyAgain = false; syncFamily(); }
    }
  }
  function rebuildFamily() {
    const t = now();
    for (const f of family) {
      if (f.error) continue;
      const m = buildModel(f.profile, t);
      f.M = m.err ? null : m;
      if (m.err) f.error = "对方的设置有误：" + m.err;
      // 两边核对：对方上传时自己算的全年到手 vs 这边用同一份档案算的
      f.verified = null; f.mismatch = "";
      if (f.M && f.check && Number.isFinite(f.check.year) && Number.isFinite(f.check.net)) {
        const mine = checkOf(f.M, f.check.year);
        const unit = f.M.sg ? "S$" : "¥";
        if (Math.abs(mine - f.check.net) <= 1) f.verified = true;
        else f.mismatch = `${f.user} 的数字两边算得不一样：${f.check.year} 年全年到手现金，对方算 ${unit}${fmt2(f.check.net)}，这边算 ${unit}${fmt2(mine)}。可能有一方还是旧版本，两边都刷新一下`;
      }
    }
  }
  // 一个人此刻的数字：今天（按当前口径）、本月和今年（到手）
  function personNow(M, t) {
    const sn = snapshot(M, t);
    const on = !M.preview && !(M.sg && M.sg.ended) && sn.pt;
    return {
      today: on ? sn.today(state.mode) : 0,
      month: on ? sn.monthEarned(state.mode) : 0,
      year: !M.preview && sn.ytd ? sn.ytd.paid.net : (M.sg && M.sg.ended ? (M.yearRes(M.year) || { r: { cash_net: 0 } }).r.cash_net : 0),
      label: M.preview ? (M.sg ? "实习还没开始" : "还没入职") : M.sg && M.sg.ended ? "实习已结束" : sn.label,
      st: sn.st,
    };
  }
  // 家人那一行点开：对方这一年的税前总包、税后总包（总包 = 现金加奖金，有股票也算上，公积金另算）、公积金、个税、五险一金、综合税率，
  // 和截至今天已入账的公积金、已缴的个税（只读）。今年已到手的现金上面那一行已经写了，不重复
  let famIncOpen = new Set();   // 点开了谁
  function famPayHTML(M, t) {
    const y = M.year, res = M.yearRes(y);
    if (!res) return `<p class="fam-accs-empty">还没有 ${y} 年的数字</p>`;
    const r = res.r, row = (k, v, note, cls) => `<li${cls ? ` class="${cls}"` : ""}><span class="fam-pay-k">${k}${note ? `<small>${note}</small>` : ""}</span><b class="money">${v}</b></li>`;
    if (M.sg) {
      const g = M.sg;
      return `<div class="fam-pay-head">${y} 年 · 新加坡实习 · ${r.n} 个月 · 不算个税、不交 CPF</div><ul class="fam-pay-list">` +
        row(`${y} 年合计`, yuan(r.cash_net), `按 1 新元 = ¥${g.rate.toFixed(4)} 折算`, "fam-pay-main") +
        row("月薪", `S$${fmt0(g.sgd)}`, `≈ ${yuan(g.sgd * g.rate)} / 月`) +
        (g.totalMonths ? row(`整段实习 ${g.totalMonths} 个月`, yuan(g.sgd * g.rate * g.totalMonths)) : "") + `</ul>`;
    }
    // 排成一张表：左边是项目，中间是全年预计，右边是截至今天已经入账的（工资、年终按到账日，公积金跟着工资，个税扣掉那天才算）
    const stock = r.has_stock || r.stock_tax > 0.5, rate = deductRate(r.total_tax, r.si_personal, r.package);
    const period = r.n === 12 ? "全年" : `${r.inp.start_month} 月入职，${r.n} 个月`;
    const paid = !M.preview && y === t.getFullYear() ? paidToDate(M, res, t) : null;
    const bar = [["到手现金", r.cash_net, "var(--s-net)"], ["个税", r.salary_tax + r.bonus_tax, "var(--s-tax)"],
      ["社保（养老 医疗 失业）", r.si.social * r.n, "var(--s-social)"], ["公积金（个人）", r.si.housing_ee * r.n, "var(--s-hf)"]];
    const v = (x) => (x == null ? "" : `<b class="money">${x}</b>`);   // 只有全年的，截至今天那一格空着
    const tr = (k, note, year, sofar, cls) => `<tr${cls ? ` class="${cls}"` : ""}><td><span class="fam-pay-k">${k}${note ? `<small>${note}</small>` : ""}</span></td>` +
      `<td>${v(year)}</td>${paid ? `<td>${v(sofar)}</td>` : ""}</tr>`;
    // 奖金（第 13 薪、年终奖）：每一行写清楚带不带；截至今天的，再写哪一笔已经到账算进去了、哪一笔还没发
    const md = (d) => `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
    const lumps = payments(M, res).map((it) => ({ name: partName(r, it.p), date: it.date, got: !!paid && startOfDay(t) >= startOfDay(it.date) }));
    const bn = [...new Set(lumps.map((l) => l.name))].join("、");
    const byDay = [];   // 同一天发的几笔写在一起：「不含第 13 薪和年终奖（12 月 10 日才发）」
    for (const l of lumps) { const k = l.got + "|" + +startOfDay(l.date), g = byDay.find((x) => x.k === k); if (g) { if (!g.names.includes(l.name)) g.names.push(l.name); } else byDay.push({ k, got: l.got, date: l.date, names: [l.name] }); }
    const lumpNote = paid && byDay.length ? `<p class="fam-pay-foot">截至今天${byDay.map((g) => `${g.got ? "含" : "不含"}${g.names.join("和")}（${md(g.date)}${g.got ? "到账" : "才发"}）`).join("，")}。</p>` : "";
    // 奖金是哪几笔写在最上面一行，下面每一行只写含不含奖金，手机上也不会挤成好几行
    return `<div class="fam-pay-head">${parts(`${y} 年 · ${r.cfg.name_cn} · ${period} · 月薪 <span class="money">${yuan(r.inp.gross)}</span> · ${bn ? `奖金：${bn}` : "没有奖金"}`)}</div>` +
      `<div class="segbar fam-pay-bar">${bar.map(([n, x, c]) => `<i title="${n} ${fmt0(x)}" style="flex-grow:${Math.max(0, x)};background:${c}"></i>`).join("")}</div>` +
      `<table class="fam-pay-tbl"><thead><tr><th></th><th>全年预计</th>${paid ? `<th>截至今天</th>` : ""}</tr></thead><tbody>` +
      tr("税前总包", [bn ? "月薪 + 奖金" : "只有月薪", r.has_stock ? "含股票归属" : "", "不含公积金"].filter(Boolean).join("，"), yuan(r.package), null, "fam-pay-main") +
      // 没有股票时税后总包就是税后现金（打到卡上的），只写一行；有股票再拆开
      (r.has_stock ? tr("到手现金", bn ? "打到卡上的，含奖金税后" : "打到卡上的", yuan(r.cash_net), null) + tr("股票税后", `归属 ${fmt0(r.vest)}`, yuan(r.stock_net), null) : "") +
      tr("税后总包", [r.has_stock ? "到手现金 + 股票税后" : bn ? "到手现金，含奖金税后" : "到手现金", "不含公积金"].join("，"), yuan(r.cash_net + r.stock_net), null, "fam-pay-main") +
      tr("公积金账户", bn ? "个人加公司缴的，另算；奖金不缴" : "个人加公司缴的，另算", yuan(r.hf_account), paid && yuan(paid.hf)) +
      tr("个税", [bn ? "月薪和奖金的税" : "月薪的税", paid ? "截至今天是已缴的" : ""].filter(Boolean).join("；"), yuan(r.salary_tax + r.bonus_tax), paid && yuan(paid.tax)) +
      (stock ? tr("股票个税", "归属时单独扣", yuan(r.stock_tax), null) : "") +
      tr("五险一金", bn ? "个人缴的部分，奖金不缴" : "个人缴的部分", yuan(r.si_personal), null) +
      (rate == null ? "" : tr("综合税率", `${stock ? "个税合计" : "个税"}加五险一金个人部分，占税前总包`, pct(rate), null)) +
      `</tbody></table>` + lumpNote;
  }
  function renderFamily(full) {
    const on = sharing();
    $("familyHead").hidden = !on;
    $("mod-family").hidden = !on;
    // 家人的存款变了（取到新的、开关共享）才重画存款页：目标、资产组成、家庭存款都带着家人的。这里每秒都会进来，不能每次都画
    const fk = JSON.stringify([on, familyNote, family.map((f) => [f.user, f.error || "", f.savings || null])]);
    if (fk !== famSavKey) { famSavKey = fk; renderSavings(); }
    if (!on || !model) return;
    const t = now();
    const people = [{ user: session.user, name: state.name, M: model, me: true }]
      .concat(family.map((f) => ({ user: f.user, name: f.profile ? f.profile.name : "", M: f.M, error: f.error, verified: f.verified })));
    const nums = people.map((p) => (p.M ? personNow(p.M, t) : null));
    const sum = (k) => nums.reduce((a, n) => a + (n ? n[k] : 0), 0);
    const key = people.map((p) => p.user + (p.error || "")).join("|");
    for (const u of famIncOpen) if (!people.some((p) => !p.me && p.M && p.user === u)) famIncOpen.delete(u);
    if (full || familyKeyStr !== key) {
      familyKeyStr = key;
      // 每秒都会进来：这里只放不常变的（名字、状态、点开的明细），今天、本月、今年的数字在下面单独填，展开的动画不会被重画打断
      setHTML($("famPeople"), people.map((p, i) => {
        const n = nums[i];
        const inner = `<span class="fam-avatar" aria-hidden="true">${esc((p.user || "?").slice(0, 1).toUpperCase())}</span>` +
          `<span class="fam-who"><span class="fam-name">${esc(p.user)}${p.me ? "（我）" : ""}</span>` +
          `<span class="fam-meta">${p.error ? esc(p.error) : `${esc(p.name || "")} · ${esc(n.label)}${p.verified ? ` · <span class="fam-ok" title="对方自己算的全年到手现金和这边算的一致">✓ 已核对</span>` : ""}`}</span></span>` +
          `<span class="fam-v"><b class="fam-today">${n ? "" : "—"}</b><small></small></span>`;
        if (p.me || !p.M) return `<li data-i="${i}">${inner}</li>`;   // 自己的明细就在这一页下面
        const open = famIncOpen.has(p.user);
        return `<li class="fam-sav" data-i="${i}" data-user="${esc(p.user)}"><button type="button" class="fam-sav-row" aria-expanded="${open}">${inner}` +
          `<svg class="ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>` +
          (open ? `<div class="fam-accs fam-pay">${famPayHTML(p.M, t)}</div>` : "") + `</li>`;
      }).join(""));
      setText($("famLabel"), `${people.length > 1 ? `${people.length} 人` : "家庭"}今日合计 · ${MODE_LABEL[state.mode]}`);
      setHTML($("famSub"), `本月已赚合计 <b>${yuan(sum("month"))}</b> · 今年已到手合计 <b>${yuan(sum("year"))}</b>`);
      const note = [familyNote].concat(family.map((f) => f.mismatch)).filter(Boolean).join("\n");
      $("famNote").hidden = !note;
      setText($("famNote"), note);
      setText($("sum-family"), `今日 ¥${fmt2(sum("today"))} · 本月 ${yuan(sum("month"))} · 今年 ${yuan(sum("year"))}`);
    }
    $("famPeople").querySelectorAll("li[data-i]").forEach((li) => {
      const n = nums[Number(li.dataset.i)];
      if (!n) return;
      setText(li.querySelector(".fam-today"), "¥" + fmt2(n.today));
      setHTML(li.querySelector(".fam-v small"), parts(`本月已赚 ${yuan(n.month)} · 今年已到手 ${yuan(n.year)}`));   // 手机上放不下就分两行，不挤名字
    });
    setText($("famTotal"), "¥" + fmt2(sum("today")));
  }
  // 家人那一行：点开看对方这一年的明细，收起先合上再重画（和存款页的家庭存款一样）
  $("famPeople").addEventListener("click", (e) => {
    const btn = e.target.closest(".fam-sav-row");
    if (!btn) return;
    const li = btn.closest("li"), u = li.dataset.user;
    if (famIncOpen.has(u)) {
      btn.setAttribute("aria-expanded", "false");
      fxShrink(li.querySelector(".fam-pay"), () => { famIncOpen.delete(u); renderFamily(true); });
    } else {
      famIncOpen.add(u);
      renderFamily(true);
      const li2 = $("famPeople").querySelector(`li[data-user="${CSS.escape(u)}"]`);
      fxGrow(li2 && li2.querySelector(".fam-pay"));
    }
  });
  // 开启：没有钥匙对就生成一对，和开关一起存进账号（自己的其他设备打开时跟上），再上传自己的共享记录
  async function enableShare(silent) {
    const s = session;
    if (!s) return;
    if (!silent && !confirm("和家人共享收入？\n\n名单里的另一个账号能看到你当前档案的全部设置（月薪、发放规则等）和你的存款（各账户的余额和记录），你也能看到对方的；收入页和存款页显示两人的合计。\n数据加密后才上传，服务器看不到。你登录的所有设备都会一起开启。")) return;
    const turnOn = async () => { if (!s.pair) s.pair = await SYNC.newPair(); s.share = true; saveSession(); };
    await turnOn();
    resetFamily();
    await upload();
    if (session !== s) return;
    if (!sharing()) { await turnOn(); await upload(); }   // 恰好另一台设备先存过、换成了最新版：再开一次（用账号里已有的钥匙对）
    renderProfiles();
    await syncFamily(true);
  }
  async function stopShare() {
    if (!confirm("停止家庭共享？你登录的所有设备都会停止，对方将看不到你的数据。")) return;
    try { await SYNC.share(session, null); } catch (e) { /* 服务器那边删不掉也先停掉 */ }
    session.share = false;                                // 钥匙对留着，下次开启还用这一对
    saveSession();
    upload();
    resetFamily();
    renderFamily(true);
    renderProfiles();
  }

  function openLogin() {
    $("loginError").hidden = true;
    const dlg = $("loginSheet");
    if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
    $("loginUser").focus();
  }
  async function submitLogin(e) {
    e.preventDefault();
    const user = $("loginUser").value.trim(), pass = $("loginPass").value, err = $("loginError"), btn = $("loginSubmit");
    const fail = (msg) => { err.textContent = msg; err.hidden = false; };
    if (!user) return fail("请填账号。");
    if (pass.length < 6) return fail("密码至少 6 位。");
    btn.disabled = true;
    btn.textContent = "登录中…";
    err.hidden = true;
    try {
      const created = await login(user, pass);
      $("loginPass").value = "";
      $("loginSheet").close();
      if (created) alert(`账号「${SYNC.normUser(user)}」已经启用，刚才的密码就是以后的密码。\n档案是用这个密码加密的：忘了密码就找不回来，请记好。`);
    } catch (ex) {
      fail(ex instanceof SYNC.ApiError ? syncError(ex, "登录失败") : "登录失败：" + ex.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "登录";
    }
  }

  function renderProfiles() {
    setText($("profileName"), state.name || "未命名");
    $("profileBtn").classList.toggle("synced", !!session);
    $("profileBtn").title = session ? `切换企业档案 · 已登录 ${session.user}` : "切换企业档案";
    const menu = $("profileMenu");
    if (menu.hidden) return;
    menu.innerHTML = store.profiles.map((p) => {
      const cfg = S.CITIES[p.city] || S.CITIES.shanghai;
      const on = p.id === store.active;
      return `<button type="button" role="menuitemradio" aria-checked="${on}" data-id="${esc(p.id)}">` +
        `<span class="pm-check">${on ? ICON("check") : ""}</span>` +
        `<span class="pm-text"><span class="pm-name">${esc(p.name)}</span>` +
        (p.region === "sg"
          ? `<span class="pm-sub">新加坡实习 · <span class="pm-money">月薪 S$${fmt0(num(p.sg_gross))}</span></span></span></button>`
          : `<span class="pm-sub">${cfg.name_cn} · <span class="pm-money">月薪 ${fmt0(num(p.gross))}</span> · ${num(p.months, 12)} 薪${num(p.perf) ? ` + ${num(p.perf)} 个月年终奖` : ""}</span></span></button>`);
    }).join("") +
      `<div class="pm-sep" role="separator"></div>` +
      `<button type="button" role="menuitem" data-act="new"><span class="pm-check">${ICON("plus")}</span><span class="pm-text"><span class="pm-name">新建档案</span></span></button>` +
      `<button type="button" role="menuitem" data-act="edit"><span class="pm-check">${ICON("pencil")}</span><span class="pm-text"><span class="pm-name">编辑当前档案…</span></span></button>` +
      (!SYNC || !SYNC.available() ? "" : `<div class="pm-sep" role="separator"></div>` + (session
        ? `<div class="pm-acct"><span class="pm-check">${ICON("user-round")}</span><span class="pm-text"><span class="pm-name">${esc(session.user)}</span><span class="pm-sub">${esc(syncStatus || "已登录")}</span></span></div>` +
          (sharing()
            ? `<button type="button" role="menuitem" data-act="family-off"><span class="pm-check">${ICON("users")}</span><span class="pm-text"><span class="pm-name">停止家庭共享</span><span class="pm-sub">共享中：${family.filter((f) => !f.error).map((f) => esc(f.user)).join("、") || "等对方开启"}</span></span></button>`
            : `<button type="button" role="menuitem" data-act="family-on"><span class="pm-check">${ICON("users")}</span><span class="pm-text"><span class="pm-name">和家人共享收入</span><span class="pm-sub">和另一个账号互相显示收入，看两人合计</span></span></button>`) +
          `<button type="button" role="menuitem" data-act="logout"><span class="pm-check">${ICON("log-out")}</span><span class="pm-text"><span class="pm-name">退出登录</span></span></button>`
        : `<button type="button" role="menuitem" data-act="login"><span class="pm-check">${ICON("cloud")}</span><span class="pm-text"><span class="pm-name">登录同步…</span><span class="pm-sub">手机、电脑看到同一批档案</span></span></button>`));
  }
  function toggleMenu(open) {
    const menu = $("profileMenu"), btn = $("profileBtn");
    open = open == null ? menu.hidden : open;
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open) { renderProfiles(); const cur = menu.querySelector('[aria-checked="true"]'); if (cur) cur.focus(); }
  }

  // ─── 设置面板 ──────────────────────────────────────────────────────────────
  const MONTH_OPTS = Array.from({ length: 12 }, (_, i) => [String(i + 1), `${i + 1} 月`]);
  const cityHasSupp = (s) => (S.CITIES[s.city] || {}).supp_max > 0;
  const isCN = (s) => s.region !== "sg", isSG = (s) => s.region === "sg";
  const hasLumpSetting = (s) => isCN(s) && (num(s.months) > 12 || num(s.perf) > 0);
  const FIELDS = [
    { group: "档案", note: "每个档案一套薪资和发放规则，点左上角的档案名切换。", items: [
      { key: "name", label: "档案名称", hint: "比如公司名", type: "text" },
    ] },
    { group: "薪资", note: (s) => isSG(s)
      ? "新加坡实习不算个税、不交 CPF。月薪按新元填，按每日汇率折成人民币，也可以手填汇率。"
      : `年终奖计税的「自动」= 单独计税和并入综合所得取税少的；单独计税政策到 ${S.POLICY_END}，${S.POLICY_END_YEAR + 1} 年起全部并入。`, items: [
      { key: "region", label: "地区", type: "segmented", options: [["cn", "中国大陆"], ["sg", "新加坡实习"]] },
      { key: "gross", label: "月薪", hint: "税前，合同上的数", type: "number", suffix: "元", min: 1, show: isCN },
      { key: "sg_gross", label: "月薪", hint: "实习不算个税、不交 CPF", type: "number", suffix: "新元", min: 1, show: isSG },
      { key: "fx_manual", label: "汇率", hint: () => `1 新元 = ? 元；留空 = 自动（现在 ${fxRate({}).toFixed(4)}）`, type: "number", suffix: "元", min: 0, show: isSG },
      { key: "city", label: "城市", type: "segmented", options: Object.entries(S.CITIES).map(([k, c]) => [k, c.name_cn]), show: isCN },
      { key: "months", label: "一年几薪", hint: "比如 13 薪；超过 12 的部分是第 13 薪", type: "number", suffix: "薪", min: 12, show: isCN },
      { key: "perf", label: "年终奖", hint: "相当于几个月月薪，没有填 0", type: "number", suffix: "个月", min: 0, show: isCN },
      { key: "split", label: "第 13 薪和年终奖分两笔发", hint: "分两笔时可以只让其中一笔单独计税", type: "toggle", show: (s) => isCN(s) && num(s.months) > 12 && num(s.perf) > 0 },
      { key: "bonus_mode", label: "年终奖计税", hint: `${S.POLICY_END_YEAR} 年及以前有效`, type: "segmented", options: [["auto", "自动"], ["separate", "单独"], ["merged", "并入"]], show: hasLumpSetting },
    ] },
    { group: "发放时间", items: [
      { key: "pay_day", label: "每月发薪日", hint: "工资到账那天；月底发填 31", type: "number", suffix: "日", min: 1, max: 31 },
      { key: "pay_month", label: "那天发的是", hint: "如 1 月发的是 12 月的", type: "segmented", options: [["next", "上个月的"], ["this", "当月的"]] },
      { key: "bonus_next_year", label: "奖金什么时候发", hint: "次年年初发的，算进次年的收入和个税", type: "segmented", options: [["false", "当年年底"], ["true", "次年年初"]], show: hasLumpSetting },
      { key: "fixed_month", label: "第 13 薪在几月发", type: "select", options: MONTH_OPTS, show: (s) => isCN(s) && num(s.months) > 12 },
      { key: "perf_month", label: "年终奖在几月发", type: "select", options: [["", "同第 13 薪"], ...MONTH_OPTS, ["cny", "次年春节前"]], show: (s) => isCN(s) && num(s.perf) > 0 },
      { key: "entry", label: (s) => (isSG(s) ? "实习开始" : "入职年月"), hint: (s) => (isSG(s) ? "留空 = 已经在实习" : "留空 = 已在职满一年；填了会逐年推算"), type: "month" },
      { key: "end", label: "实习结束", hint: "最后一个月；留空 = 还没定", type: "month", show: isSG },
      { key: "prorate", label: "入职当年奖金按在职月数折算", type: "toggle", show: (s) => !!s.entry && hasLumpSetting(s) },
    ] },
    { group: "五险一金与扣除", show: isCN, items: [
      { key: "hf_ee", label: "公积金个人比例", type: "number", suffix: "%", min: 5, max: 12, step: 1 },
      { key: "hf_er", label: "公积金公司比例", type: "number", suffix: "%", min: 5, max: 12, step: 1 },
      { key: "supp", label: "补充公积金", hint: "上海 0–5%，个人和公司相同", type: "number", suffix: "%", min: 0, max: 5, step: 1, show: cityHasSupp },
      { key: "special", label: "每月专项附加扣除", hint: "租房、赡养老人、子女教育、个人养老金等", type: "number", suffix: "元", min: 0, step: 500 },
    ] },
    { group: "股权激励（没有就跳过）", show: isCN, items: [
      { key: "stock", label: "每年归属", hint: "按授予时的价值填", type: "number", suffix: "元", min: 0, step: 10000 },
      { key: "stock_multiple", label: "归属时股价倍数", hint: "个税按归属日市值算", type: "number", suffix: "倍", min: 0.01, step: 0.5, show: (s) => num(s.stock) > 0 },
      { key: "stock_cost", label: "出资", type: "number", suffix: "元", min: 0, step: 1000, show: (s) => num(s.stock) > 0 },
      { key: "stock_start", label: "第一笔年份", hint: "空 = 入职当年", type: "number", min: 2000, max: 2100, step: 1, show: (s) => num(s.stock) > 0 },
      { key: "stock_grants", label: "一共几笔", hint: "空 = 每年都有", type: "number", suffix: "笔", min: 1, step: 1, show: (s) => num(s.stock) > 0 },
      { key: "stock_deferred", label: "递延纳税备案", hint: "仅未上市公司", type: "toggle", show: (s) => num(s.stock) > 0 },
    ] },
    { group: "上班时间", items: [
      { key: "work_start", label: "上班", type: "time" },
      { key: "work_end", label: "下班", type: "time" },
      { key: "lunch_start", label: "午休开始", type: "time" },
      { key: "lunch_end", label: "午休结束", hint: "休息时间不计薪；不午休就设成一样", type: "time" },
      { key: "dinner", label: "晚饭休息", hint: "和午休一样，这段不计薪", type: "toggle" },
      { key: "dinner_start", label: "晚饭开始", type: "time", show: (s) => !!s.dinner },
      { key: "dinner_end", label: "晚饭结束", hint: (s) => dinnerHint(s), type: "time", show: (s) => !!s.dinner },
      { key: "ot_end", label: "加班到", hint: (s) => otHint(s), type: "time" },
      { key: "workdays", label: "工作日", type: "chips", options: () => [1, 2, 3, 4, 5, 6, 0].map((d) => [d, WEEK[d], `周${WEEK[d]}`]) },
      { key: "holidays", label: (s) => (isSG(s) ? "按公共假期放假" : "按法定节假日放假"), type: "toggle",
        hint: (s) => (isSG(s) ? `含 ${SG_HOLIDAY_YEARS.join("、")} 年新加坡公共假期，逢周日次日补假` : `含 ${HOLIDAY_YEARS.join("、")} 年国务院放假安排和调休`) },
      { key: "annual_leave", label: "每年年假", hint: "日历上算还剩几天；0 = 不统计", type: "number", suffix: "天", min: 0, max: 60, step: 1 },
      { key: "comp_leave", label: "每年调休", hint: "日历上算还剩几天；0 = 不统计", type: "number", suffix: "天", min: 0, max: 365, step: 1 },
      { key: "leave_unpaid", label: "扣工资的请假", hint: "选中的按日薪扣，算进那个月的到手现金", type: "chips", stack: true, options: () => Object.entries(LEAVES) },
      { key: "day_basis", label: "日薪口径", hint: "按当月实际工作日，或法定 21.75 天", type: "segmented", options: [["actual", "实际天数"], ["21.75", "21.75 天"]] },
    ] },
    { group: "其他", items: [
      { key: "modules", label: "收入页显示哪些卡片", hint: () => modulesNote(), type: "action" },
      { key: "theme", label: "外观", type: "segmented", options: [["auto", "自动"], ["light", "浅色"], ["dark", "深色"]] },
    ] },
  ];

  // 「加班到」「晚饭」两行下面的小字：算出来的加班时长，或者时间没对上的提醒
  function otHint(s) {
    if (!s.ot_end) return "空 = 不加班";
    const sch = schedule(s);
    if (!(sch.en > sch.off)) return `比「下班」${s.work_end} 晚才算加班`;
    const more = (sch.total - sch.base) / 3600;
    return `每天多 ${+more.toFixed(1)} 小时${sch.total > 0 && more > 0 ? `，时薪摊薄 ${pct(1 - sch.base / sch.total, 0)}` : ""}`;
  }
  function dinnerHint(s) {
    const sch = schedule(s), a = hm(s.dinner_start), b = hm(s.dinner_end);
    if (!(b > a)) return "结束要晚于开始";
    const endName = sch.en > sch.off ? "加班结束" : "下班";
    const tip = sch.en > sch.off ? "" : "；加班就填「加班到」";
    if (b <= sch.st) return "在上班之前，不影响计薪";
    if (a >= sch.en) return `整段在${endName}之后，不影响计薪${tip}`;
    if (b > sch.en) return `${endName}以后那段不算，只扣到 ${hmStr(sch.en)}${tip}`;
    if (a < sch.st) return `只扣上班以后那段`;
    return "";
  }

  let sheetBuilt = false;
  const val = (x) => (typeof x === "function" ? x(state) : x);
  // 设置行：名字一行写完；说明另起一行，占满整行宽度
  const hintHTML = (x) => `<small class="row-hint"${x ? "" : " hidden"}>${x || ""}</small>`;
  function buildSheet() {
    const body = $("sheetBody");
    let h = "";
    FIELDS.forEach((g, gi) => {
      h += `<div class="sheet-group" data-g="${gi}"><div class="group-title">${g.group}</div><div class="group">`;
      for (const f of g.items) {
        h += `<div class="row${f.stack ? " stack" : f.type === "toggle" || f.type === "segmented" ? " tall" : ""}" data-key="${f.key}"><label class="row-label" for="f_${f.key}">${val(f.label)}</label><div class="row-ctl">`;
        if (f.type === "number") {
          h += `<input id="f_${f.key}" type="number" inputmode="decimal" data-key="${f.key}"${f.min != null ? ` min="${f.min}"` : ""}${f.max != null ? ` max="${f.max}"` : ""} step="any">` +
            (f.suffix ? `<span class="suffix">${f.suffix}</span>` : "");
        } else if (f.type === "select") {
          h += `<select id="f_${f.key}" data-key="${f.key}">${f.options.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>`;
        } else if (f.type === "toggle") {
          h += `<span class="switch"><input id="f_${f.key}" type="checkbox" role="switch" data-key="${f.key}"><span></span></span>`;
        } else if (f.type === "segmented") {
          h += `<div class="segmented" role="radiogroup" id="f_${f.key}">${f.options.map(([v, l]) => `<button type="button" role="radio" data-key="${f.key}" data-val="${v}">${l}</button>`).join("")}</div>`;
        } else if (f.type === "text") {
          h += `<input id="f_${f.key}" type="text" data-key="${f.key}" maxlength="40" autocomplete="off">`;
        } else if (f.type === "time") {
          h += `<input id="f_${f.key}" type="time" data-key="${f.key}">`;
        } else if (f.type === "month") {
          h += `<input id="f_${f.key}" type="month" data-key="${f.key}" placeholder="YYYY-MM">`;
        } else if (f.type === "action") {
          h += `<button type="button" class="link-btn strong" id="f_${f.key}" data-act="${f.key}">选择…</button>`;
        } else if (f.type === "chips") {
          h += `<div class="chips${f.key === "workdays" ? "" : " wide"}" id="f_${f.key}">${f.options().map(([v, l, aria]) => `<button type="button" data-key="${f.key}" data-val="${v}"${aria ? ` aria-label="${aria}"` : ""}>${l}</button>`).join("")}</div>`;
        }
        h += `</div>${hintHTML(val(f.hint))}</div>`;
      }
      h += `</div>` + (g.note ? `<p class="group-note"></p>` : "") + `</div>`;
    });
    body.innerHTML = h;
    sheetBuilt = true;
    syncSheet();
  }

  // 多选的小按钮（工作日、扣工资的请假）：值存成数组，工作日是数字
  const chipVal = (key, v) => (key === "workdays" ? Number(v) : v);
  const chipVals = (key) => (key === "leave_unpaid" ? [...unpaidLeaves()] : Array.isArray(state[key]) ? state[key] : []);
  function syncSheet() {
    FIELDS.forEach((g, gi) => {
      const box = $("sheetBody").querySelector(`.sheet-group[data-g="${gi}"]`);
      box.hidden = g.show ? !g.show(state) : false;
      if (g.note) setText(box.querySelector(".group-note"), val(g.note));
    });
    for (const g of FIELDS) for (const f of g.items) {
      const row = $("sheetBody").querySelector(`.row[data-key="${f.key}"]`);
      row.hidden = f.show ? !f.show(state) : false;
      if (typeof f.label === "function") setHTML(row.querySelector(".row-label"), val(f.label));
      if (typeof f.hint === "function") { const x = val(f.hint), s = row.querySelector(".row-hint"); setHTML(s, x || ""); s.hidden = !x; }
      const v = state[f.key];
      const el = $("f_" + f.key);
      if (f.type === "toggle") el.checked = !!v;
      else if (f.type === "segmented") el.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.val === String(v))));
      else if (f.type === "chips") el.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(chipVals(f.key).includes(chipVal(f.key, b.dataset.val)))));
      else if (f.type === "action") { /* 按钮，没有值 */ }
      else if (document.activeElement !== el) el.value = v == null ? "" : String(v);
    }
  }

  function onSheetInput(e) {
    const el = e.target, key = el.dataset && el.dataset.key;
    if (!key) return;
    const f = FIELDS.flatMap((g) => g.items).find((x) => x.key === key);
    if (!f) return;
    if (key === "dinner" && el.checked && !state.ot_end && hm(state.dinner_end) > hm(state.work_end)) {
      // 晚饭排在下班之后：多半是要留下来加班，先按晚饭后再干两小时填上，自己再改
      setState({ dinner: true, ot_end: hmStr(Math.min(hm(state.dinner_end) + 7200, 23 * 3600 + 59 * 60)) });
    }
    else if (f.type === "toggle") setState({ [key]: el.checked });
    else if (f.type === "text") {
      const v = el.value.trim();
      if (v) setState({ [key]: v.slice(0, 40) });
    }
    else if (f.type === "number") {
      if (el.value === "" && !["stock_start", "stock_grants", "fx_manual"].includes(key)) return;
      setState({ [key]: el.value === "" ? "" : Number(el.value) });
    } else if (f.type === "select") {
      setState({ [key]: ["fixed_month"].includes(key) ? Number(el.value) : el.value });
    } else setState({ [key]: el.value });
  }
  function onSheetClick(e) {
    const b = e.target.closest("button[data-key]");
    if (!b) return;
    const key = b.dataset.key;
    if (key === "theme") return setState({ [key]: b.dataset.val }, { chromeOnly: true }), syncSheet();
    if (key === "workdays" || key === "leave_unpaid") {
      const v = chipVal(key, b.dataset.val), cur = new Set(chipVals(key));
      if (cur.has(v)) cur.delete(v); else cur.add(v);
      return setState({ [key]: key === "workdays" ? [...cur].sort() : Object.keys(LEAVES).filter((k) => cur.has(k)) });
    }
    if (key === "bonus_next_year") {
      const next = b.dataset.val === "true", patch = { bonus_next_year: next };
      if (next && num(state.fixed_month) === 12) patch.fixed_month = 1;
      if (!next && num(state.fixed_month) === 1) patch.fixed_month = 12;
      if (!next && state.perf_month === "cny") patch.perf_month = "";
      return setState(patch);
    }
    setState({ [key]: b.dataset.val });
  }

  function openSheet() {
    if (!sheetBuilt) buildSheet(); else syncSheet();
    const dlg = $("sheet");
    if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
  }

  // ─── 事件 ──────────────────────────────────────────────────────────────────
  $("modeSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-mode]");
    if (b) setState({ mode: b.dataset.mode }, { chromeOnly: true });
  });
  $("privacyBtn").addEventListener("click", () => setState({ privacy: !state.privacy }, { chromeOnly: true }));
  $("settingsBtn").addEventListener("click", openSheet);
  $("sheetBody").addEventListener("input", onSheetInput);
  $("sheetBody").addEventListener("change", onSheetInput);
  $("sheetBody").addEventListener("click", onSheetClick);
  $("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) $("sheet").close(); });
  $("resetBtn").addEventListener("click", () => {
    if (!confirm(`把档案「${state.name}」的设置恢复成默认？月薪、发放规则等都会清掉，名字、请假记录和实际到账核对保留。`)) return;
    Object.assign(state, DEFAULTS, pick(state, RECORD_KEYS));
    setState({});
  });
  $("dupBtn").addEventListener("click", () => createProfile(true));
  $("delBtn").addEventListener("click", deleteProfile);
  $("exportBtn").addEventListener("click", exportProfiles);
  // 「计算明细」：点标题展开收起，明细从 0 高长出来、对焦浮现；收起先失焦再合上（不用浏览器自己的瞬间开合）
  $("details").querySelector("summary").addEventListener("click", (e) => {
    const d = $("details"), body = $("detailsBody");
    if (!fxOn()) return;
    e.preventDefault();
    fxDetails(d, body, !d.open || !!body._fxOut);
  });
  $("importBtn").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) importProfiles(f); e.target.value = ""; });
  $("profileBtn").addEventListener("click", (e) => { e.stopPropagation(); toggleMenu(); });
  $("modeInfoBtn").addEventListener("click", (e) => { e.stopPropagation(); toggleModePop(); });
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".collapse-btn");
    if (!b) return;
    const set = new Set(state.collapsed || []), k = b.dataset.mod, open = set.has(k);
    open ? set.delete(k) : set.add(k);
    const body = document.querySelector(`[data-mod-body="${k}"]`);
    // 先存状态、写好收起后的摘要，再量高度开始动；这期间 applyChrome 别直接改这一块
    const prev = body && body._fx;
    if (body) body._fx = prev || [];
    setState({ collapsed: [...set] }, { chromeOnly: true });
    if (body) body._fx = prev;
    // 展开：先去掉收起，逐月到手的图这时候才量得到卡片的宽度，按它重画（收着的时候宽度是 0，会画成手机上的窄图）；
    // 量展开后的高度也在这之后，长出来的高度才对
    const show = (on) => { if (body) body.classList.toggle("mod-collapsed", !on); if (on && k === "monthly") renderMonthly(); };
    if (!body && k === "monthly" && open) renderMonthly();
    if (body) {
      // 卡片：标题栏留着，下面的东西（和标题下的小字、图例）长出来或合上；累计、倒计时这种一排小卡片：整排长出来或合上，小卡片依次浮现
      const card = body.classList.contains("card");
      const head = card && body.querySelector(".card-head");
      const parts = (on) => card
        ? [...(head ? head.querySelectorAll(".card-sub:not(.card-sum), .legend") : []), ...[...body.children].filter((c) => c !== head && !c.hidden && getComputedStyle(c).display !== "none")]
        : [...body.children];
      fxFold(body, open, show, parts,
        () => { if (head) fxFocus(head.querySelectorAll(".card-sum"), { blur: 5, lift: false }); });
    }
  });
  $("modePop").addEventListener("click", (e) => {
    e.stopPropagation();   // 切口径会重画弹窗，被点的按钮随即不在页面上，别让「点外面关闭」误判
    const b = e.target.closest("button[data-mode]");
    if (b) setState({ mode: b.dataset.mode }, { chromeOnly: true });
  });
  document.addEventListener("click", (e) => {
    if (!$("modePop").hidden && !e.target.closest("#modePop, #modeInfoBtn")) toggleModePop(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("modePop").hidden) { toggleModePop(false); $("modeInfoBtn").focus(); }
  });
  addEventListener("scroll", placeModePop, { passive: true });
  addEventListener("resize", placeModePop);
  $("loginForm").addEventListener("submit", submitLogin);
  // 家庭合计的刷新：拿到对方的档案以后，数字都在本地算，只需要偶尔再取一次档案看对方改没改设置。
  // 打开页面取一次；还没看到对方时每 20 秒取一次（刚开启时尽快配上）；看到以后，切回页面时隔 1 小时以上再取，
  // 页面一直开着就每天取一次。自己的共享上次没传上去、或者对方的钥匙变了，就顺便重传。
  function familyPoll(foreground) {
    if (!sharing() || document.hidden || familyBusy) return;
    const waiting = !family.some((f) => f.M);
    const every = waiting ? 20e3 : foreground ? 3600e3 : 86400e3;
    if (Date.now() - familyFetchedAt >= every) syncFamily();
  }
  setInterval(() => familyPoll(false), 5000);
  document.addEventListener("visibilitychange", () => familyPoll(true));
  $("loginCancel").addEventListener("click", () => $("loginSheet").close());
  $("loginSheet").addEventListener("click", (e) => { if (e.target === $("loginSheet")) $("loginSheet").close(); });
  $("profileMenu").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    toggleMenu(false);
    if (b.dataset.id) { if (b.dataset.id !== store.active) activate(b.dataset.id); }
    else if (b.dataset.act === "new") createProfile(false);
    else if (b.dataset.act === "edit") openSheet();
    else if (b.dataset.act === "login") openLogin();
    else if (b.dataset.act === "family-on") enableShare(false);
    else if (b.dataset.act === "family-off") stopShare();
    else if (b.dataset.act === "logout") {
      if (confirm(`退出登录？这台设备上会清掉账号「${session.user}」的档案和钥匙，云端的不受影响，换回没登录时的档案。`)) logout();
    }
  });
  document.addEventListener("click", (e) => {
    if (!$("profileMenu").hidden && !e.target.closest("#profileMenu")) toggleMenu(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("profileMenu").hidden) { toggleMenu(false); $("profileBtn").focus(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest("input, select, textarea, dialog")) return;
    const k = e.key.toLowerCase();
    if (k === "h") setState({ privacy: !state.privacy }, { chromeOnly: true });
    else if (k === ",") openSheet();
    else if (k === "1" || k === "2" || k === "3") setState({ mode: ["net", "gross", "all"][Number(k) - 1] }, { chromeOnly: true });
  });
  if ("ResizeObserver" in window) {
    let w = 0;
    new ResizeObserver((entries) => {
      const nw = Math.round(entries[0].contentRect.width);
      if (!nw) w = 0;   // 收起、切到别的页时宽度是 0：忘掉原来的宽度，再出现时一定重画
      else if (model && nw !== w) { w = nw; renderMonthly(); }
    }).observe($("monthlyChart"));
    let sw = 0, shh = 0;
    new ResizeObserver((entries) => {
      const nw = Math.round(entries[0].contentRect.width), nh = Math.round(entries[0].contentRect.height);
      if (!nw) sw = shh = 0;
      else if (model && (nw !== sw || nh !== shh)) { sw = nw; shh = nh; if (!savEdit && store.savings) renderSavChart(savSeries()); }
    }).observe($("savChart"));
    let fw = 0, fh = 0;
    new ResizeObserver((entries) => {
      const nw = Math.round(entries[0].contentRect.width), nh = Math.round(entries[0].contentRect.height);
      if (!nw) fw = fh = 0;
      else if (model && (nw !== fw || nh !== fh)) { fw = nw; fh = nh; if (!savEdit && savFlowData) drawSavFlow(); }
    }).observe($("savFlow"));
  }

  // 定制收入页
  $("modulesBtn").addEventListener("click", openModules);
  $("modList").addEventListener("change", (e) => {
    const k = e.target.dataset && e.target.dataset.modKey;
    if (k) setState({ modules: Object.assign({}, state.modules, { [k]: e.target.checked }) }, { chromeOnly: true });
  });
  $("modReset").addEventListener("click", () => { setState({ modules: {} }, { chromeOnly: true }); renderModules(); });
  $("modSheet").addEventListener("click", (e) => { if (e.target === $("modSheet")) $("modSheet").close(); });
  $("sheetBody").addEventListener("click", (e) => { if (e.target.closest("[data-act=modules]")) { $("sheet").close(); openModules(); } });
  $("modSheet").addEventListener("close", () => { if (sheetBuilt) syncSheet(); });

  // 「实到」一行：点格子开小窗填；小窗里边填边显示差额，回车保存
  $("actStrip").addEventListener("click", (e) => {
    const c = e.target.closest(".act-cell[data-m]");
    if (!c) return;
    e.stopPropagation();
    const m = Number(c.dataset.m), y = Number(c.dataset.y) || model.year;
    if (actPop && actPop.y === y && actPop.m === m) { closeActPop(); return; }
    closeActPop();
    actPop = { y, m };
    c.classList.add("on");
    renderActPop();
    const pop = $("actPop"), b = c.getBoundingClientRect();
    if (!pop.hidden) fxPopIn(pop, b.left + b.width / 2 - pop.getBoundingClientRect().left);
    const first = $("actPop").querySelector('input[data-k="net"]');
    if (first) first.focus();
  });
  $("actPop").addEventListener("click", (e) => {
    e.stopPropagation();
    const b = e.target.closest("[data-act]");
    if (!b || !actPop) return;
    if (b.dataset.act === "close") closeActPop();
    else if (b.dataset.act === "save") saveActPop(false);
    else if (b.dataset.act === "clear") saveActPop(true);
  });
  $("actPop").addEventListener("input", (e) => { if (e.target.dataset.exp) actPopDiff(e.target); });
  $("actPop").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); saveActPop(false); } });
  document.addEventListener("click", (e) => { if (actPop && !e.target.closest("#actPop")) closeActPop(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && actPop) closeActPop(); });
  // 存款：一次更新所有账户；点开一个账户单独记、补记、删记录
  $("savEditBtn").addEventListener("click", () => openSavEdit());
  $("savAddBtn").addEventListener("click", () => ($("savAddBtn").getAttribute("aria-expanded") !== "true" ? openSavNew() : closeSavNew()));
  $("savNewForm").addEventListener("submit", (e) => { e.preventDefault(); saveSavNew(); });
  $("savNewForm").addEventListener("click", (e) => {
    const f = $("savNewForm"), pickBtn = e.target.closest("[data-pick]");
    if (e.target.closest("[data-n=cancel]")) { closeSavNew(); $("savAddBtn").focus(); return; }
    if (e.target.closest("[data-n=ico]")) { savNewPicker(!savNewPickOpen()); return; }
    if (pickBtn) {   // 选了就收起；之后改名字也不会被按名字猜的盖掉
      f.dataset.icon = pickBtn.dataset.pick;
      savNewPicker(false); savNewAvatar();
      f.querySelector(".sav-new-ico").focus();
    }
  });
  $("savNewForm").addEventListener("keydown", (e) => { if (e.key === "Escape") { closeSavNew(); $("savAddBtn").focus(); } });
  $("savNewForm").addEventListener("input", (e) => {   // 边打名字边换图标；改了就把提示收起来
    const f = $("savNewForm");
    if (e.target.dataset.n === "name") savNewAvatar();
    f.querySelector("[data-n=err]").hidden = true;
  });
  $("savNewForm").addEventListener("change", (e) => {   // 换货币换符号；选欠款写「欠多少」，选待报销、待还款写「待收回」，图标跟着类型换
    const f = $("savNewForm"), q = (k) => f.querySelector(`[data-n=${k}]`), k = e.target.dataset.n;
    if (k === "cur") q("sign").textContent = CUR[e.target.value].sign;
    if (k === "kind") {
      const v = e.target.value, debt = v === "debt", recv = SAV_RECV.includes(v);
      q("amtk").textContent = debt ? "现在欠多少" : v === "reimb" ? "还没报销的金额" : v === "lent" ? "别人还欠你多少" : `${ymLabel(monthOf(now()))}的余额`;
      q("amount").placeholder = debt ? "欠款" : recv ? "待收回" : "余额";
      savNewAvatar();
    }
  });
  $("savStart").addEventListener("click", () => openSavEdit());
  // 手机上底部常驻的大按钮：平时是「更新余额」，正在改的时候是「保存」
  // 每月变化：点图上的月份 / 列表的一行 / 左右箭头，换选中的月份；走势和列表切换
  const savPick = (k) => { if (!k) return; const sr = savSeries(); savSel = k === sr[sr.length - 1][0] ? null : k; renderSavMonth(sr, store.savings.base, monthOf(now())); };
  const savStep = (dir) => { const sr = savSeries(), i = sr.findIndex((x) => x[0] === (savSel || sr[sr.length - 1][0])); if (sr[i + dir]) savPick(sr[i + dir][0]); };
  $("savChart").addEventListener("click", (e) => { const r = e.target.closest("[data-k]"); if (r) savPick(r.dataset.k); });
  $("savHistory").addEventListener("click", (e) => { if (e.target.closest("[data-legacy-del]")) return; const r = e.target.closest("tr[data-k]"); if (r) savPick(r.dataset.k); });
  $("savPrevM").addEventListener("click", () => savStep(-1));
  $("savNextM").addEventListener("click", () => savStep(1));
  $("savMv").addEventListener("click", (e) => {
    const b = e.target.closest("[data-mv]");
    if (!b || b.dataset.mv === savMv) return;
    savMv = b.dataset.mv;
    try { localStorage.setItem("laicai.savMv", savMv); } catch (err) { /* 不记也行 */ }
    renderSavMonth(savSeries(), store.savings.base, monthOf(now()));
  });
  $("savDim").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-dim]");
    if (!b) return;
    savDim = b.dataset.dim;
    try { localStorage.setItem("laicai.savDim", savDim); } catch (err) { /* 不记也行 */ }
    renderSavings();
  });
  $("savFlow").addEventListener("click", (e) => {   // 点图右边的一类：跳到账户列表里这一组
    const b = e.target.closest("[data-g]"), head = b && $("savg-" + b.dataset.g);
    if (!head) return;
    head.scrollIntoView({ behavior: "smooth", block: "center" });
    head.classList.remove("flash"); void head.offsetWidth; head.classList.add("flash");
  });
  $("savEditForm").addEventListener("submit", (e) => { e.preventDefault(); saveSavEdit(); });
  $("savEditForm").addEventListener("click", (e) => {
    if (e.target.closest("#savCancel")) { savEdit = null; renderSavings(); fxPage("savings"); return; }
    if (e.target.closest("#savAddAcc")) {
      readSavEdit();
      savEdit.accounts.push({ id: newId(), name: "", kind: "current", cur: savEdit.base, amount: "", rate: null, isNew: true });
      renderSavEdit();
      const r = $("savEditForm").querySelectorAll(".sav-row.new");
      r[r.length - 1].querySelector("input").focus();
      return;
    }
    const d = e.target.closest("[data-del]");
    if (d) { readSavEdit(); savEdit.accounts.splice(Number(d.dataset.del), 1); renderSavEdit(); }
  });
  $("savEditForm").addEventListener("change", (e) => {
    if (e.target.id === "savBase") {           // 换主货币：目标和计划按汇率换算过去
      const from = savEdit.base;
      readSavEdit();
      const to = savEdit.base, cv = (v) => (String(v).trim() === "" ? "" : Math.round(toCur(Number(v), from, to)));
      savEdit.goal.amount = cv(savEdit.goal.amount); savEdit.plan = cv(savEdit.plan);
      renderSavEdit();
    } else if (e.target.dataset && (e.target.dataset.f === "cur" || e.target.dataset.f === "kind")) { readSavEdit(); renderSavEdit(); }
  });
  $("savEditForm").addEventListener("input", (e) => {   // 边填边更新合计
    if (e.target.dataset && (e.target.dataset.f === "amount" || e.target.dataset.f === "name")) { readSavEdit(); savEditSum(); }
    if (e.target.dataset && e.target.dataset.f === "name") {   // 新账户：边打名字边换图标（招行 → 招商银行的标志）
      const av = e.target.closest(".sav-row").querySelector(".sav-av");
      if (av) av.outerHTML = accAvatar({ name: e.target.value, kind: e.target.closest(".sav-row").querySelector("[data-f=kind]").value });
    }
  });
  $("savAccounts").addEventListener("click", (e) => {
    const li = e.target.closest(".sav-acc");
    if (!li) return;
    const id = li.dataset.id, cm = monthOf(now());
    if (e.target.closest(".sav-acc-row")) { savToggleAcc(id); return; }
    if (e.target.closest(".sav-set > summary")) {   // 账户设置：自己开合，好放动画；记下开着没有，重画后保持
      const d = li.querySelector(".sav-set"), body = d.querySelector(".sav-set-body"), open = !d.open || !!body._fxOut;
      savSetOpen = open ? id : null;
      if (!open) { savSetDraft = null; savIcoOpen = null; }
      if (fxOn()) { e.preventDefault(); fxDetails(d, body, open); }
      return;
    }
    const keepDraft = () => {   // 选图标会重画，先把设置里改了还没保存的值记下来
      const g = (k) => li.querySelector(`[data-set=${k}]`).value;
      savSetDraft = { id, name: g("name"), kind: g("kind"), cur: g("cur") };
    };
    const accLi = () => $("savAccounts").querySelector(`.sav-acc[data-id="${CSS.escape(id)}"]`);
    if (e.target.closest("[data-ico-toggle]")) {   // 图标列表：长出来、对焦浮现；收起先合上再重画
      keepDraft();
      if (savIcoOpen === id) { savIcoOpen = null; fxShrink(li.querySelector(".sav-ico-pick"), () => { if (savIcoOpen !== id) renderSavings(); }); }
      else { savIcoOpen = id; renderSavings(); const l2 = accLi(); fxGrow(l2 && l2.querySelector(".sav-ico-pick")); }
      return;
    }
    const pickBtn = e.target.closest("[data-pick]");
    if (pickBtn) {   // 选了就生效，不用再点「保存设置」；列表先合上
      keepDraft(); savIcoOpen = null;
      const icon = pickBtn.dataset.pick;
      fxShrink(li.querySelector(".sav-ico-pick"), () => {
        savUpdate((S) => { S.accounts.find((x) => x.id === id).icon = icon; });
        const b = accLi() && accLi().querySelector("[data-ico-toggle]");
        if (b) b.focus();
      });
      return;
    }
    const val = (sel) => { const el = li.querySelector(sel); return el && String(el.value).trim() !== "" && isFinite(Number(el.value)) ? Number(el.value) : null; };
    const acc = (S) => S.accounts.find((a) => a.id === id);
    if (e.target.closest("[data-acc-setsave]")) {
      // 账户设置：名字、类型、货币、利率。换了货币，以前每个月的数按今天的汇率换过去
      const get = (k) => li.querySelector(`[data-set=${k}]`).value;
      const name = get("name").trim(), kind = get("kind"), cur = get("cur");
      const a0 = acc(store.savings);
      if (cur !== a0.cur && !confirm(`把「${a0.name}」换成${CUR[cur].name}？以前每个月的数会按今天的汇率换算。`)) return;
      savSetOpen = null; savSetDraft = null; savIcoOpen = null;
      savUpdate((S) => {
        const a = acc(S);
        if (cur !== a.cur) {
          for (const k of Object.keys(a.history)) a.history[k] = Math.round(toCur(a.history[k], a.cur, cur) * 100) / 100;
          a.amount = Math.round(toCur(a.amount, a.cur, cur) * 100) / 100;
        }
        Object.assign(a, { name: name || a.name, kind, cur });
      });
    } else if (e.target.closest("[data-acc-rec]")) {   // 记一笔：那天的余额（同一天再记就替换）
      const k = li.querySelector("[data-acc-date]").value, v = val("[data-acc-amt]");
      if (!/^\d{4}-\d\d-\d\d$/.test(k) || v == null) { alert("选一个日期，再填那天的余额。"); return; }
      if (k > ymd(now())) { alert("不能记以后的日子。"); return; }
      savUpdate((S) => { acc(S).history[k] = v; });
    } else if (e.target.closest("[data-acc-hdel]")) {
      const k = e.target.closest("[data-acc-hdel]").dataset.accHdel;
      if (confirm(`删除这个账户 ${dLabel(k)}的记录？`)) savUpdate((S) => { delete acc(S).history[k]; });
    } else if (e.target.closest("[data-acc-del]")) {
      const a = acc(store.savings);
      if (confirm(`删除账户「${a.name}」和它的全部记录？`)) savUpdate((S) => { S.accounts = S.accounts.filter((x) => x.id !== id); });
    }
  });
  $("savAccounts").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("[data-acc-amt], [data-set]")) {
      e.preventDefault();
      e.target.closest(".sav-detail").querySelector(e.target.matches("[data-acc-amt]") ? "[data-acc-rec]" : "[data-acc-setsave]").click();
    }
  });
  $("savMonthCard").addEventListener("click", (e) => {
    const del = e.target.closest("[data-legacy-del]");
    if (del && confirm(`删除 ${ymLabel(del.dataset.legacyDel)}的合计记录？`)) savUpdate((S) => { delete S.history[del.dataset.legacyDel]; });
  });

  // 日历：翻月、点日子标记请假、叠加另一个地区的假期
  $("calPrev").addEventListener("click", () => calGo(-1));
  $("calNext").addEventListener("click", () => calGo(1));
  $("calToday").addEventListener("click", () => calGo(0));
  $("calGrid").addEventListener("click", (e) => {
    const b = e.target.closest("button.cal-day");
    if (!b) return;
    e.stopPropagation();
    if (calPop && calPop.k === b.dataset.date) { closeCalPop(); return; }
    calPop = { k: b.dataset.date, n: 1 };
    renderCalPop(b);
  });
  $("calPop").addEventListener("click", (e) => {
    e.stopPropagation();
    const b = e.target.closest("button");
    if (!b || !calPop) return;
    const d = dateOf(calPop.k), act = b.dataset.act;
    if (act === "close") return closeCalPop();
    if (act === "settings") { closeCalPop(); return openSheet(); }
    if (act === "minus" || act === "plus") { calPop.n = clamp(calPop.n + (act === "plus" ? 1 : -1), 1, 30); return renderCalPop(); }
    const L = Object.assign({}, state.leaves && typeof state.leaves === "object" ? state.leaves : {});
    const X = Object.assign({}, state.shifts && typeof state.shifts === "object" ? state.shifts : {});
    if (b.dataset.leave) for (const x of workdaysFrom(d, calPop.n)) L[ymd(x)] = b.dataset.leave;
    else if (act === "clear1") delete L[calPop.k];
    else if (act === "clearRun") for (const x of leaveRun(d, leaveOf(d))) delete L[ymd(x)];
    else if (b.dataset.shift) { X[calPop.k] = b.dataset.shift; delete L[calPop.k]; }   // 改了上不上班，这天原来标的请假就不要了
    else if (act === "clearShift") { delete X[calPop.k]; delete L[calPop.k]; }
    else return;
    closeCalPop();
    setState({ leaves: L, shifts: Object.keys(X).length ? X : null });
  });
  document.addEventListener("click", (e) => { if (calPop && !e.target.closest("#calPop")) closeCalPop(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && calPop) closeCalPop(); });
  $("calOther").addEventListener("change", (e) => setState({ cal_other: e.target.checked }, { chromeOnly: true }));
  $("calStats").addEventListener("click", (e) => { if (e.target.closest("[data-act=cal-settings]")) openSheet(); });

  // ─── 三个入口：收入（这个看板）、存款、市场（js/market.js） ─────────────────
  // 记住上次看的是哪个；网址带 #market / #income 时按网址来。手机上入口在屏幕底部，电脑上在顶栏。
  // 两个页面各自记住滚到哪里，切回来还在原来的位置
  const viewScroll = {};
  function setView(v, initial) {
    if (v !== "market" && v !== "savings") v = "income";
    const from = document.body.dataset.view;
    if (from === v && !initial) return;
    if (from) viewScroll[from] = window.scrollY;
    document.body.dataset.view = v;
    $("page").hidden = v !== "income";
    $("marketPage").hidden = v !== "market";
    $("savPage").hidden = v !== "savings";
    for (const b of document.querySelectorAll(".tabs [data-view]")) b.setAttribute("aria-current", b.dataset.view === v ? "page" : "false");
    try { localStorage.setItem("laicai.view", v); } catch (e) { /* 记不住也没关系 */ }
    if (v === "market" && window.LaiCaiMarket) window.LaiCaiMarket.show();
    if (!initial) { window.scrollTo(0, viewScroll[v] || 0); fxPage(v); }
  }
  // 切到一个页面：屏幕里看得到的几块（总览、一张张卡片）从模糊里依次浮现，和主页第一屏一样；顶栏不动
  function fxPage(v) {
    if (!fxOn()) return;
    const root = $(v === "market" ? "marketPage" : v === "savings" ? "savPage" : "page");
    const pieces = [...root.children].flatMap((c) => (c.classList.contains("sav-view") ? [...c.children] : [c]))
      .filter((c) => { if (c.hidden || !c.getClientRects().length) return false; const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
    fxFocus(pieces, { step: 90 });
  }
  for (const nav of document.querySelectorAll(".tabs")) {
    nav.addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (b) setView(b.dataset.view); });
  }
  let firstView = "income";
  try { firstView = localStorage.getItem("laicai.view") || "income"; } catch (e) { /* 默认收入 */ }
  if (["#market", "#income", "#savings"].includes(location.hash)) firstView = location.hash.slice(1);
  setView(firstView, true);

  // ─── 启动 ──────────────────────────────────────────────────────────────────
  applyChrome();
  renderProfiles();
  recompute();
  refreshFromServer();
  refreshFx();
  setInterval(refreshFx, 30 * 60 * 1000);

  // 离线缓存（sw.js）：只在网站上注册，直接打开本地文件时没有；URL 加 ?nosw 可以跳过（调试用）
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !params.has("nosw")) {
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => { /* 不支持就算了 */ }));
  }
  // 自动更新：放在后台的页面（尤其是加到主屏幕的）切回来时不会重新加载，一直跑旧代码。
  // 切回前台、以及每 30 分钟，看一眼网站上的版本号（index.html 里 app.js 的 ?v=），变了就刷新——
  // 正在改设置、登录，或者还有改动没传上去的时候不刷，等下一次。
  const myVersion = ((document.querySelector('script[src*="js/app.js"]') || {}).src || "").split("?v=")[1] || "";
  let lastUpdateCheck = Date.now();
  async function checkUpdate() {
    if (!myVersion || !/^https?:$/.test(location.protocol) || document.hidden || !navigator.onLine) return;
    lastUpdateCheck = Date.now();
    try {
      // 带 update-check 参数：sw.js 见到它就不用缓存回答（否则永远看到旧版本号）
      const html = await (await fetch(location.pathname + "?update-check=" + Date.now(), { cache: "no-store" })).text();
      const v = (html.match(/js\/app\.js\?v=([\w.-]+)/) || [])[1];
      if (v && v !== myVersion && !document.querySelector("dialog[open]") && !syncTimer) location.reload();
    } catch (e) { /* 没网就下次 */ }
  }
  document.addEventListener("visibilitychange", () => { if (Date.now() - lastUpdateCheck > 60e3) checkUpdate(); });
  setInterval(checkUpdate, 30 * 60 * 1000);

  if (!model) openSheet();
  setInterval(tick, 100);
  if (params.has("settings")) openSheet();

  // 调试 / 测试用
  window.LaiCai = { get model() { return model; }, snapshot: () => model && snapshot(model, now()), part: (y, m) => model && model.yearRes(y) && part(model.yearRes(y), m),
    setState, checkUpdate, setView };
})();
