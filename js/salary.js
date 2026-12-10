/*
 * 来财 · 薪资计算引擎
 *
 * salary_calculator.py 核心计算的 JavaScript 版本：税率表、五险一金、累计预扣、年终奖各算法、
 * 股票、逐年推算的单年输入。字段名和 Python 保持一致（snake_case），方便对照；
 * tests/parity.py 会拿同一批输入跑两边，结果必须一致。改计税口径时两边一起改。
 *
 * 浏览器里挂在 window.Salary 上；Node 里 module.exports。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Salary = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ─── 税率表与政策常数 ───────────────────────────────────────────────────────
  const ANNUAL_BRACKETS = [
    [36000, 0.03, 0],
    [144000, 0.10, 2520],
    [300000, 0.20, 16920],
    [420000, 0.25, 31920],
    [660000, 0.30, 52920],
    [960000, 0.35, 85920],
    [Infinity, 0.45, 181920],
  ];
  const MONTHLY_BRACKETS = [
    [3000, 0.03, 0],
    [12000, 0.10, 210],
    [25000, 0.20, 1410],
    [35000, 0.25, 2660],
    [55000, 0.30, 4410],
    [80000, 0.35, 7160],
    [Infinity, 0.45, 15160],
  ];
  const BASIC_DEDUCTION = 5000;
  const HOUSING_DEDUCTIBLE_MAX = 0.12;
  const PROPERTY_RATE = 0.20;
  const POLICY_END = "2027-12-31";
  const POLICY_END_YEAR = 2027;

  function bracket(income, brackets) {
    for (const [upper, rate, quick] of brackets) if (income <= upper) return [rate, quick];
    const last = brackets[brackets.length - 1];
    return [last[1], last[2]];
  }

  function annualTax(taxable) {
    if (taxable <= 0) return 0;
    const [rate, quick] = bracket(taxable, ANNUAL_BRACKETS);
    return taxable * rate - quick;
  }

  function bonusTax(bonus) {
    if (bonus <= 0) return 0;
    const [rate, quick] = bracket(bonus / 12, MONTHLY_BRACKETS);
    return bonus * rate - quick;
  }

  function marginalRate(raw) {
    return raw < 0 ? 0 : bracket(raw + 0.01, ANNUAL_BRACKETS)[0];
  }

  function bonusTrap(bonus) {
    let found = null;
    for (const [upper] of MONTHLY_BRACKETS.slice(0, -1)) {
      const line = upper * 12;
      if (bonus > line) {
        const loss = (line - bonusTax(line)) - (bonus - bonusTax(bonus));
        if (loss > 0.5) found = [line, loss];
      }
    }
    return found;
  }

  // Python 的 round() 是银行家舍入（四舍六入五成双），公积金取整要和它一致
  function pyRound(x) {
    const f = Math.floor(x);
    const diff = x - f;
    if (diff > 0.5) return f + 1;
    if (diff < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }

  // ─── 城市配置（2026-11 核对，口径同 Python 版） ────────────────────────────
  function city(o) {
    return Object.assign({
      housing_min: 0.05, housing_max: 0.12, supp_max: 0, housing_default: 0.07,
      med_floor: null, med_cap: null, data_note: "",
    }, o);
  }
  const CITIES = {
    beijing: city({
      name_cn: "北京", pension_rate: 0.08, medical_rate: 0.02, medical_fixed: 3, unemployment_rate: 0.005,
      si_floor: 7270, si_cap: 36348, housing_floor: 2540, housing_cap: 36348,
      data_note: "2026 年度（2026-07 ~ 2027-06）",
    }),
    shanghai: city({
      name_cn: "上海", pension_rate: 0.08, medical_rate: 0.02, medical_fixed: 0, unemployment_rate: 0.005,
      si_floor: 7546, si_cap: 37731, housing_floor: 2740, housing_cap: 37731,
      housing_max: 0.07, supp_max: 0.05,
      data_note: "2026 年度（2026-07 ~ 2027-06）",
    }),
    shenzhen: city({
      name_cn: "深圳", pension_rate: 0.08, medical_rate: 0.02, medical_fixed: 0, unemployment_rate: 0.002,
      si_floor: 5521, si_cap: 27603, housing_floor: 2700, housing_cap: 48471,
      med_floor: 6727, med_cap: 33633,
      data_note: "养老 2026-07 起、医疗 2026 自然年、公积金 2026 年度；失业基数未核实",
    }),
    hangzhou: city({
      name_cn: "杭州", pension_rate: 0.08, medical_rate: 0.02, medical_fixed: 0, unemployment_rate: 0.005,
      si_floor: 5122, si_cap: 25611, housing_floor: 2660, housing_cap: 42151,
      data_note: "社保 2026 自然年（浙江省口径）、公积金 2026 年度",
    }),
  };

  // ─── 五险一金 ──────────────────────────────────────────────────────────────
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function calcSi(gross, cfg, ee, er, suppEe = 0, suppEr = 0) {
    const si_base = clamp(gross, cfg.si_floor, cfg.si_cap);
    const med_base = clamp(gross, cfg.med_floor || cfg.si_floor, cfg.med_cap || cfg.si_cap);
    const hf_base = clamp(gross, cfg.housing_floor, cfg.housing_cap);
    const pension = si_base * cfg.pension_rate;
    const medical = med_base * cfg.medical_rate + cfg.medical_fixed;
    const unemployment = si_base * cfg.unemployment_rate;
    const hf_ee = pyRound(hf_base * ee), hf_er = pyRound(hf_base * er);
    const supp_ee = pyRound(hf_base * suppEe), supp_er = pyRound(hf_base * suppEr);
    const hf_deductible = Math.min(hf_ee + supp_ee, hf_base * HOUSING_DEDUCTIBLE_MAX);
    const deductible = pension + medical + unemployment + hf_deductible;
    const housing_ee = hf_ee + supp_ee, housing_er = hf_er + supp_er;
    return {
      si_base, med_base, hf_base, pension, medical, unemployment,
      hf_ee, hf_er, supp_ee, supp_er, deductible,
      personal: pension + medical + unemployment + hf_ee + supp_ee,
      social: pension + medical + unemployment,
      housing_ee, housing_er, housing_total: housing_ee + housing_er,
    };
  }

  // ─── 输入与校验 ────────────────────────────────────────────────────────────
  const BONUS_MODES = { auto: "自动选税少的", separate: "单独计税", merged: "并入综合所得" };

  const INPUT_DEFAULTS = {
    gross: 0, city: "shanghai", months: 12, perf_months: 0, bonus_mode: "auto", bonus_split: false,
    housing_ee: null, housing_er: null, supp_ee: 0, supp_er: 0, special_deduction: 0,
    start_month: 1, stock_vest: 0, stock_cost: 0, stock_sale: null, stock_deferred: false,
    preferential: true, tax_year: null, lump_note: "", fixed_pay_month: 12, perf_pay_month: 12,
    perf_pay_note: "",
    deductions: null,   // 某几个月从工资里扣的钱（比如事假）：{ 月份: 金额 }，只减当月应发，社保公积金基数不变。Python 版没有这一项
  };
  const makeInputs = (o) => Object.assign({}, INPUT_DEFAULTS, o);

  const isInt = (v) => Number.isInteger(Number(v));
  const g = (v) => String(+(v * 100).toFixed(6));

  function validate(inp) {
    const cfg = CITIES[inp.city];
    if (!cfg) return "城市无效。";
    if (!(inp.gross > 0)) return "税前月薪必须大于 0。";
    if (inp.months < 12) return "固定薪月数至少是 12（13 薪填 13）。";
    if (inp.perf_months < 0) return "绩效月数不能小于 0。";
    if (!isInt(inp.start_month) || inp.start_month < 1 || inp.start_month > 12) return "入职月份要是 1–12 的整数。";
    if (!(inp.bonus_mode in BONUS_MODES)) return "年终奖计税方式无效。";
    for (const [label, v] of [["第 13 薪", inp.fixed_pay_month], ["年终奖", inp.perf_pay_month]]) {
      if (!isInt(v) || v < 1 || v > 12) return `${label}发放月份要是 1–12 的整数。`;
    }
    const ee = inp.housing_ee == null ? cfg.housing_default : inp.housing_ee;
    const er = inp.housing_er == null ? ee : inp.housing_er;
    for (const [label, v] of [["个人", ee], ["公司", er]]) {
      if (!(cfg.housing_min - 1e-9 <= v && v <= cfg.housing_max + 1e-9)) {
        return `${cfg.name_cn}基本公积金${label}比例要在 ${g(cfg.housing_min)}%~${g(cfg.housing_max)}% 之间。`;
      }
    }
    for (const [label, v] of [["个人", inp.supp_ee], ["公司", inp.supp_er]]) {
      if (v < 0 || v > cfg.supp_max + 1e-9) {
        if (cfg.supp_max === 0) return `${cfg.name_cn}没有单独的补充公积金，比例并在基本公积金里填。`;
        return `补充公积金${label}比例要在 0~${g(cfg.supp_max)}% 之间。`;
      }
    }
    if (inp.special_deduction < 0) return "专项附加扣除不能为负数。";
    if (inp.stock_vest < 0 || inp.stock_cost < 0 || (inp.stock_sale != null && inp.stock_sale < 0)) {
      return "股票金额不能为负数。";
    }
    return null;
  }

  // ─── 核心计算 ──────────────────────────────────────────────────────────────
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const minBy = (arr, f) => arr.reduce((best, x) => (best === null || f(x) < f(best) ? x : best), null);

  function compute(input) {
    const inp = makeInputs(input);
    const cfg = CITIES[inp.city];
    const ee = inp.housing_ee == null ? cfg.housing_default : inp.housing_ee;
    const er = inp.housing_er == null ? ee : inp.housing_er;
    const si = calcSi(inp.gross, cfg, ee, er, inp.supp_ee, inp.supp_er);
    const n = 13 - inp.start_month;
    const D = inp.deductions || {};
    const ded = (m) => Math.min(inp.gross, Math.max(0, Number(D[m]) || 0));
    let dedTotal = 0;
    for (let m = inp.start_month; m <= 12; m++) dedTotal += ded(m);

    const salary_income = inp.gross * n - dedTotal;
    const raw_salary = salary_income - BASIC_DEDUCTION * 12 - si.deductible * n - inp.special_deduction * 12;
    const salary_tax = annualTax(Math.max(0, raw_salary));

    // 年终一次性收入
    const extra_months = Math.max(0, inp.months - 12);
    const fixed_extra = inp.gross * extra_months;
    const perf_amt = inp.gross * inp.perf_months;
    const lump = fixed_extra + perf_amt;
    const fixed_m = Math.trunc(clamp(inp.fixed_pay_month, inp.start_month, 12));
    const perf_m = Math.trunc(clamp(inp.perf_pay_month, inp.start_month, 12));
    const apart = fixed_extra > 0 && perf_amt > 0 && fixed_m !== perf_m;

    const bonusOption = (key, name, separate, merged, needs_split) => {
      const tax = bonusTax(separate) + annualTax(Math.max(0, raw_salary + merged)) - salary_tax;
      return {
        key, name, separate, merged, tax, net: separate + merged - tax, needs_split,
        trap: separate > 0 ? bonusTrap(separate) : null,
      };
    };
    const bonus_options = [];
    if (lump > 0) {
      bonus_options.push(bonusOption("merged", "全部并入综合所得", 0, lump, false));
      bonus_options.push(bonusOption("lump", "合成一笔单独计税", lump, 0, false));
      if (fixed_extra > 0 && perf_amt > 0) {
        bonus_options.push(bonusOption("split_perf", "绩效单独计税，固定部分并入", perf_amt, fixed_extra, true));
        bonus_options.push(bonusOption("split_fixed", "固定部分单独计税，绩效并入", fixed_extra, perf_amt, true));
      }
    }
    const can_split = (inp.bonus_split || apart) && fixed_extra > 0 && perf_amt > 0;
    let allowed = can_split
      ? bonus_options.filter((o) => o.key !== "lump")
      : bonus_options.filter((o) => !o.needs_split);
    if (!inp.preferential || inp.bonus_mode === "merged") allowed = allowed.filter((o) => o.separate === 0);
    else if (inp.bonus_mode === "separate") allowed = allowed.filter((o) => o.separate > 0);
    const bonus = allowed.length ? minBy(allowed, (o) => o.tax) : null;
    for (const o of bonus_options) {
      o.allowed = allowed.includes(o);
      o.chosen = o === bonus;
    }

    const merged_bonus = bonus ? bonus.merged : 0;
    const bonus_tax = bonus ? bonus.tax : 0;
    const raw_comp = raw_salary + merged_bonus;
    const comp_tax = annualTax(Math.max(0, raw_comp));

    // 逐月预扣（累计预扣法）
    const sepPart = { lump: ["fixed", "perf"], split_perf: ["perf"], split_fixed: ["fixed"] }[bonus ? bonus.key : ""] || [];
    const payments = [["fixed", fixed_m, fixed_extra], ["perf", perf_m, perf_amt]]
      .filter(([, , amount]) => amount > 0)
      .map(([part, month, amount]) => ({ part, month, amount, separate: sepPart.includes(part) }));
    const sep_tax = bonus && bonus.separate > 0 ? bonusTax(bonus.separate) : 0;
    const monthly = [];
    let withheld = 0, cumMerged = 0, cumGross = 0;
    for (let m = inp.start_month, i = 1; m <= 12; m++, i++) {
      const here = payments.filter((p) => p.month === m), gross_m = inp.gross - ded(m);
      cumMerged += sum(here.filter((p) => !p.separate), (p) => p.amount);
      cumGross += gross_m;
      const cum_taxable = Math.max(0, cumGross + cumMerged - si.deductible * i
        - (BASIC_DEDUCTION + inp.special_deduction) * m);
      const tax = Math.max(0, annualTax(cum_taxable) - withheld);
      withheld += tax;
      const s_tax = here.some((p) => p.separate) ? sep_tax : 0;
      const lump_m = sum(here, (p) => p.amount);
      monthly.push({
        month: m, lump: lump_m, payments: here, cum_taxable, tax: tax + s_tax, sep_tax: s_tax,
        salary_tax: tax, gross: gross_m, ded: ded(m),
        net: gross_m + lump_m - si.personal - tax - s_tax,
        rate: cum_taxable > 0 ? bracket(cum_taxable, ANNUAL_BRACKETS)[0] : 0,
      });
    }
    const settle = withheld - comp_tax;

    // 股票
    const vest = inp.stock_vest, cost = inp.stock_cost;
    const sale = inp.stock_sale == null ? vest : inp.stock_sale;
    const stock_income = Math.max(0, vest - cost);
    const gainAfterVest = Math.max(0, sale - vest);
    const lapsedBase = raw_salary + lump;
    const stock_options = [
      { key: "separate", name: "单独计税", when: `现行政策，至 ${POLICY_END}`,
        vest_tax: annualTax(stock_income), sale_tax: gainAfterVest * PROPERTY_RATE },
      { key: "merged", name: "并入综合所得", when: "政策到期且不延续",
        vest_tax: annualTax(Math.max(0, lapsedBase + stock_income)) - annualTax(Math.max(0, lapsedBase)),
        sale_tax: gainAfterVest * PROPERTY_RATE },
      { key: "deferred", name: "递延纳税", when: "未上市公司，符合条件并备案",
        vest_tax: 0, sale_tax: Math.max(0, sale - cost) * PROPERTY_RATE },
    ];
    const stockKey = inp.stock_deferred ? "deferred" : (inp.preferential ? "separate" : "merged");
    for (const o of stock_options) {
      o.total = o.vest_tax + o.sale_tax;
      o.net = sale - cost - o.total;
      o.chosen = o.key === stockKey;
    }
    const stock = stock_options.find((o) => o.chosen);
    const has_stock = vest > 0 || inp.stock_sale != null;
    const stock_tax = has_stock ? stock.total : 0;
    const stock_net = has_stock ? stock.net : 0;

    // 汇总
    const cash_gross = salary_income + lump;
    const si_personal = si.personal * n;
    const cash_net = cash_gross - si_personal - salary_tax - bonus_tax;
    const hf_account = si.housing_total * n;
    const total_tax = salary_tax + bonus_tax + stock_tax;
    const package_ = cash_gross + vest;

    return {
      inp, cfg, si, ee, er, n,
      monthly, withheld, settle, payments, sep_tax,
      salary_income, raw_salary, salary_tax,
      extra_months, fixed_extra, perf_amt, lump, apart,
      bonus_options, bonus, bonus_tax, merged_bonus, raw_comp, comp_tax,
      has_stock, vest, cost, sale, stock_income, stock_options, stock, stock_tax, stock_net,
      cash_gross, si_personal, cash_net, hf_account, total_tax, package: package_,
      total_net: cash_net + hf_account + stock_net,
      marginal: marginalRate(raw_comp),
    };
  }

  // ─── 逐年推算 ──────────────────────────────────────────────────────────────
  const SPRING_FESTIVAL = {
    2026: [2, 17], 2027: [2, 6], 2028: [1, 26], 2029: [2, 13], 2030: [2, 3],
    2031: [1, 23], 2032: [2, 11], 2033: [1, 31], 2034: [2, 19], 2035: [2, 8],
  };

  function springFestival(year) {
    return SPRING_FESTIVAL[year] || [2, 1];
  }

  function preFestival(year) {
    const [m, d] = springFestival(year);
    return [d > 7 ? m : m - 1, `春节（${m}/${d}）前`];
  }

  const PLAN_DEFAULTS = {
    years: 3, bonus_next_year: false, prorate: true, fixed_month: null, perf_month: null,
    stock_start: null, stock_grants: null, stock_multiple: 1,
  };
  const makePlan = (o) => Object.assign({}, PLAN_DEFAULTS, o);

  function parseEntry(s) {
    const m = /^\s*(\d{4})\s*[-./年]?\s*(\d{1,2})\s*月?\s*$/.exec(s || "");
    if (!m) throw new Error(`入职年月要写成 2027-03 这样：${s}`);
    return [Number(m[1]), Number(m[2])];
  }

  function validatePlan(p) {
    if (!(p.entry_year >= 2000 && p.entry_year <= 2100)) return "入职年份无效。";
    if (!(p.entry_month >= 1 && p.entry_month <= 12)) return "入职月份要是 1–12。";
    if (!(p.years >= 1 && p.years <= 10)) return "推算年数要在 1–10 之间。";
    if (p.fixed_month != null && !(p.fixed_month >= 1 && p.fixed_month <= 12)) return "第 13 薪发放月份要是 1–12。";
    if (p.perf_month === "cny") {
      if (!p.bonus_next_year) return "年终奖春节前发，说明是次年发，要把「年终什么时候发」选成「次年年初」。";
    } else if (p.perf_month != null && !(p.perf_month >= 1 && p.perf_month <= 12)) {
      return "年终奖发放月份要是 1–12，或者春节前。";
    }
    if (p.stock_start != null && p.stock_start < p.entry_year) return "股票第一笔的年份不能早于入职年份。";
    if (p.stock_grants != null && p.stock_grants < 1) return "股票笔数至少是 1。";
    if (!(p.stock_multiple > 0)) return "股价倍数要大于 0。";
    return null;
  }

  function stockYears(plan) {
    const first = plan.stock_start || plan.entry_year;
    return [first, plan.stock_grants ? first + plan.stock_grants - 1 : null];
  }

  /** 逐年推算里 year 那一年的输入（与 Python project() 循环体一致）。year 早于入职年份返回 null。 */
  function inputsForYear(base, plan, year) {
    base = makeInputs(base);
    plan = makePlan(plan);
    if (year < plan.entry_year) return null;
    const extra = Math.max(0, base.months - 12), perf = base.perf_months;
    const firstMonths = 13 - plan.entry_month;
    const firstRatio = plan.prorate ? firstMonths / 12 : 1;
    const earned = (y) => {
      if (y < plan.entry_year) return [0, 0];
      const ratio = y === plan.entry_year ? firstRatio : 1;
      return [extra * ratio, perf * ratio];
    };
    const src = plan.bonus_next_year ? year - 1 : year;
    const [e, p] = earned(src);
    const fixed_m = plan.fixed_month || (plan.bonus_next_year ? 1 : 12);
    let perf_m, perf_note;
    if (plan.perf_month === "cny") [perf_m, perf_note] = preFestival(year);
    else [perf_m, perf_note] = [plan.perf_month || fixed_m, ""];
    let note = "";
    const prorated = src === plan.entry_year && plan.prorate && firstMonths < 12;
    if ((e || p) && (prorated || plan.bonus_next_year)) {
      const parts = [`${src} 年的`];
      if (prorated) parts.push(`按在职 ${firstMonths} 个月折算`);
      if (plan.bonus_next_year) parts.push(`${year} 年初发`);
      note = parts.join("，");
    }
    const [sFirst, sLast] = stockYears(plan);
    const granted = sFirst <= year && (sLast == null || year <= sLast);
    const vest = granted ? base.stock_vest * plan.stock_multiple : 0;
    return Object.assign({}, base, {
      months: 12 + e, perf_months: p,
      start_month: year === plan.entry_year ? plan.entry_month : 1,
      stock_vest: vest, stock_cost: vest ? base.stock_cost : 0,
      stock_sale: vest ? base.stock_sale : null,
      tax_year: year, lump_note: note,
      fixed_pay_month: fixed_m, perf_pay_month: perf_m, perf_pay_note: perf_note,
    });
  }

  /** 单独一年：返回 {year, src, r, ext, lapse, in_policy, lapse_extra}，和 Python project() 的一行一致。 */
  function projectYear(base, plan, year) {
    const inp = inputsForYear(base, plan, year);
    if (!inp) return null;
    const p = makePlan(plan);
    const in_policy = year <= POLICY_END_YEAR;
    const ext = compute(Object.assign({}, inp, { preferential: true }));
    const lapse = compute(Object.assign({}, inp, { preferential: false }));
    const main = in_policy || makeInputs(base).preferential ? ext : lapse;
    return {
      year, src: p.bonus_next_year ? year - 1 : year, r: main, ext, lapse, in_policy,
      lapse_extra: in_policy ? 0 : lapse.total_tax - ext.total_tax,
    };
  }

  function project(base, plan) {
    plan = makePlan(plan);
    const rows = [];
    for (let k = 0; k < plan.years; k++) rows.push(projectYear(base, plan, plan.entry_year + k));
    return rows;
  }

  return {
    ANNUAL_BRACKETS, MONTHLY_BRACKETS, BASIC_DEDUCTION, POLICY_END, POLICY_END_YEAR, PROPERTY_RATE,
    CITIES, BONUS_MODES, SPRING_FESTIVAL,
    bracket, annualTax, bonusTax, bonusTrap, marginalRate, calcSi,
    makeInputs, makePlan, validate, validatePlan, compute,
    springFestival, preFestival, parseEntry, stockYears, inputsForYear, projectYear, project,
  };
});
