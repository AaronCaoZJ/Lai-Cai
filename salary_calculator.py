#!/usr/bin/env python3
"""
中国一线城市薪资计算器：工资、年终奖、股票三部分，五险一金和个税逐项拆开。

用法:
    交互 CLI:   python salary_calculator.py
    算一年:     python salary_calculator.py --gross 52000 --months 13 --perf 2 --stock 150000
    逐年推算:   python salary_calculator.py --gross 52000 --months 13 --perf 2 --split --stock 150000 \\
                    --entry 2027-03 --bonus-next-year
                按入职年月一年一年算：首年在职月数、年终奖跨年发放、股票从哪年开始归属、
                每年适用的政策（2028 年起单独计税是否延续未定，两种情况都算）。
    套用公司规则: python salary_calculator.py --preset agibot --gross 52000 --stock 150000 --entry 2027-03
                智元：第 13 薪次年 1 月 10 日随工资发（并入当月预扣），2 个月年终奖次年春节前发（单独计税），
                股票每年一笔、共 5 笔。可再加 --stock-start 2028（上市推迟）、--stock-multiple 3（归属时 3 倍）。
    输出 Markdown（方便贴进笔记）: 上面再加 --markdown
    Web:        python salary_calculator.py --gradio            （浏览器打开 http://127.0.0.1:7860）
                可选参数：--port 7861 换端口；--host 127.0.0.1 只让本机访问；--share 生成临时公网链接
    全部参数:   python salary_calculator.py -h
依赖（都可选）: rich（CLI）、gradio（Web）、matplotlib（税负曲线）

计税口径（居民个人）:
    工资    累计预扣法逐月预扣，年度按综合所得税率表汇算。
            年中首次入职，累计减除费用按 5000 × 当年月份数（国家税务总局公告 2020 年第 19 号）。
    年终奖  全年一次性奖金可以单独计税，也可以并入综合所得（财政部 税务总局公告 2023 年第 30 号），
            默认取税少的一种；第 13 薪和绩效分开发时，再比较哪一笔单独计税更省。
    股票    股权激励不并入综合所得，全额单独按年度税率表计税（2023 年第 25 号公告）；
            卖出时，相对归属价值的涨幅按 20% 财产转让所得计。
            未上市公司符合条件并备案的，可以递延到卖出时按（卖价 − 出资）× 20% 一次计税（财税〔2016〕101 号）。
    两项单独计税政策都执行至 2027-12-31，之后是否延续未定；--no-preferential 按并入综合所得估算。
    年终奖、第 13 薪按实际发放的那一年计税：次年 1–2 月发的，适用次年的政策。
数据基准（2026-11 核对）: 各城市 2026 年度社保、公积金缴费基数，每个城市的口径写在 CITIES 里；
    以后的年度按同一基数估算。税率表、专项附加扣除标准 2026 年没有调整。
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
from dataclasses import dataclass, field, replace


def _import_rich():
    from rich.console import Console
    from rich.table import Table
    from rich.panel import Panel
    from rich.columns import Columns
    from rich.prompt import Prompt
    from rich.text import Text
    from rich import box
    return Console, Table, Panel, Columns, Prompt, Text, box


def _import_gradio():
    import gradio as gr
    return gr


def _is_conda_env() -> bool:
    return bool(os.environ.get("CONDA_PREFIX") or os.environ.get("CONDA_DEFAULT_ENV"))


def _install_rich_in_conda() -> bool:
    conda_exe = os.environ.get("CONDA_EXE", "conda")
    cmd = [conda_exe, "install", "-y", "rich"]
    try:
        subprocess.run(cmd, check=True)
        return True
    except Exception:
        return False


def _confirm_install() -> bool:
    try:
        ans = input("检测到 conda 环境且缺少 rich，是否自动安装？[y/N]: ").strip().lower()
    except EOFError:
        return False
    return ans in ("y", "yes")


Console = Table = Panel = Columns = Prompt = Text = box = None
console = None


def _ensure_rich() -> None:
    global Console, Table, Panel, Columns, Prompt, Text, box, console
    if console is not None:
        return

    try:
        Console, Table, Panel, Columns, Prompt, Text, box = _import_rich()
    except ImportError:
        installed = False
        if _is_conda_env():
            if _confirm_install():
                print("正在自动安装 rich ...")
                installed = _install_rich_in_conda()
                if installed:
                    try:
                        Console, Table, Panel, Columns, Prompt, Text, box = _import_rich()
                    except ImportError:
                        installed = False
            else:
                print("已取消自动安装。")

        if not installed:
            print("请先安装依赖: conda install rich  或  pip install rich")
            sys.exit(1)

    console = Console()


# ─── 税率表与政策常数 ──────────────────────────────────────────────────────────

# 年度综合所得税率表：(应纳税所得额上限, 税率, 速算扣除数)。股权激励单独计税也用这张表。
ANNUAL_BRACKETS = [
    (36_000,        0.03, 0),
    (144_000,       0.10, 2_520),
    (300_000,       0.20, 16_920),
    (420_000,       0.25, 31_920),
    (660_000,       0.30, 52_920),
    (960_000,       0.35, 85_920),
    (float("inf"),  0.45, 181_920),
]

# 按月换算后的综合所得税率表：年终奖单独计税时，用 奖金 ÷ 12 查税率和速算扣除数。
MONTHLY_BRACKETS = [
    (3_000,        0.03, 0),
    (12_000,       0.10, 210),
    (25_000,       0.20, 1_410),
    (35_000,       0.25, 2_660),
    (55_000,       0.30, 4_410),
    (80_000,       0.35, 7_160),
    (float("inf"), 0.45, 15_160),
]

BASIC_DEDUCTION = 5_000          # 基本减除费用（每月）；年度汇算固定 6 万，与工作几个月无关
HOUSING_DEDUCTIBLE_MAX = 0.12    # 公积金个人缴存超过基数 12% 的部分不能税前扣除
PROPERTY_RATE = 0.20             # 财产转让所得税率（卖出股票）
POLICY_END = "2027-12-31"        # 年终奖、股权激励单独计税政策的执行期限
POLICY_END_YEAR = 2027


def bracket(income: float, brackets: list) -> tuple[float, float]:
    """返回 income 所在档的 (税率, 速算扣除数)。"""
    for upper, rate, quick in brackets:
        if income <= upper:
            return rate, quick
    return brackets[-1][1], brackets[-1][2]


def annual_tax(taxable: float) -> float:
    """综合所得应纳税额；股权激励单独计税也用它（不减 6 万，直接查表）。"""
    if taxable <= 0:
        return 0.0
    rate, quick = bracket(taxable, ANNUAL_BRACKETS)
    return taxable * rate - quick


def bonus_tax(bonus: float) -> float:
    """全年一次性奖金单独计税：奖金 ÷ 12 查月度表，再用整笔奖金 × 税率 − 速算扣除数。"""
    if bonus <= 0:
        return 0.0
    rate, quick = bracket(bonus / 12, MONTHLY_BRACKETS)
    return bonus * rate - quick


def marginal_rate(raw_taxable: float) -> float:
    """再多 1 元综合所得要交的税率；扣除额还没用完（raw < 0）时是 0。"""
    return 0.0 if raw_taxable < 0 else bracket(raw_taxable + 0.01, ANNUAL_BRACKETS)[0]


def bonus_trap(bonus: float) -> tuple[float, float] | None:
    """
    单独计税只按 奖金 ÷ 12 跳档，速算扣除数却是按月的，所以在 12 × 月度档位上限处税额会跳一截：
    刚过线时多发的部分不够补多交的税。返回 (线, 少发到这条线反而多到手的金额)，不在陷阱区返回 None。
    """
    found = None
    for upper, _, _ in MONTHLY_BRACKETS[:-1]:
        line = upper * 12
        if bonus > line:
            loss = (line - bonus_tax(line)) - (bonus - bonus_tax(bonus))
            if loss > 0.5:
                found = (line, loss)
    return found


# ─── 城市配置 ──────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class CityConfig:
    name_cn: str
    pension_rate: float          # 养老（个人）
    medical_rate: float          # 医疗（个人）
    medical_fixed: float         # 医疗固定额（北京大额互助 3 元/月）
    unemployment_rate: float     # 失业（个人）
    si_floor: float              # 社保缴费基数下限
    si_cap: float                # 社保缴费基数上限
    housing_floor: float         # 公积金缴存基数下限
    housing_cap: float           # 公积金缴存基数上限
    housing_min: float = 0.05    # 基本公积金比例下限
    housing_max: float = 0.12    # 基本公积金比例上限
    supp_max: float = 0.0        # 补充公积金比例上限（上海 5%；其他城市并在基本比例里）
    housing_default: float = 0.07
    med_floor: float | None = None   # 医疗基数和养老不同时单独填（深圳），None = 同社保基数
    med_cap: float | None = None
    data_note: str = ""          # 数据口径，写进报告的说明


# 2026-11 核对。公积金下限是当地最低工资，不跟社保下限走。
CITIES: dict[str, CityConfig] = {
    "beijing": CityConfig(
        "北京", 0.08, 0.02, 3, 0.005,
        si_floor=7_270, si_cap=36_348,
        housing_floor=2_540, housing_cap=36_348,
        data_note="2026 年度（2026-07 ~ 2027-06）",
    ),
    "shanghai": CityConfig(
        # 基本公积金 5%~7%，另有补充公积金 1%~5%
        "上海", 0.08, 0.02, 0, 0.005,
        si_floor=7_546, si_cap=37_731,
        housing_floor=2_740, housing_cap=37_731,
        housing_max=0.07, supp_max=0.05,
        data_note="2026 年度（2026-07 ~ 2027-06）",
    ),
    "shenzhen": CityConfig(
        # 养老按广东省 2026-07 起的口径；医疗按 2026 自然年；失业基数没查到，按养老基数算。
        # 公积金下限 2,700 是 2026-09 起新参加工作职工的标准。
        "深圳", 0.08, 0.02, 0, 0.002,
        si_floor=5_521, si_cap=27_603,
        housing_floor=2_700, housing_cap=48_471,
        med_floor=6_727, med_cap=33_633,
        data_note="养老 2026-07 起、医疗 2026 自然年、公积金 2026 年度；失业基数未核实",
    ),
    "hangzhou": CityConfig(
        # 社保按浙江省 2026 自然年口径；公积金 2026 年度
        "杭州", 0.08, 0.02, 0, 0.005,
        si_floor=5_122, si_cap=25_611,
        housing_floor=2_660, housing_cap=42_151,
        data_note="社保 2026 自然年（浙江省口径）、公积金 2026 年度",
    ),
}


# ─── 五险一金 ──────────────────────────────────────────────────────────────────

def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


@dataclass(frozen=True)
class SocialInsurance:
    """每月五险一金。公司交的社保不进个人账户，这里只算公司交的公积金。"""
    si_base: float
    med_base: float
    hf_base: float
    pension: float
    medical: float
    unemployment: float
    hf_ee: float          # 基本公积金（个人）
    hf_er: float          # 基本公积金（公司）
    supp_ee: float        # 补充公积金（个人）
    supp_er: float        # 补充公积金（公司）
    deductible: float     # 个人部分里能税前扣除的金额

    @property
    def personal(self) -> float:
        return self.pension + self.medical + self.unemployment + self.hf_ee + self.supp_ee

    @property
    def housing_ee(self) -> float:
        return self.hf_ee + self.supp_ee

    @property
    def housing_er(self) -> float:
        return self.hf_er + self.supp_er

    @property
    def housing_total(self) -> float:
        return self.housing_ee + self.housing_er


def calc_si(gross: float, cfg: CityConfig, ee: float, er: float,
            supp_ee: float = 0.0, supp_er: float = 0.0) -> SocialInsurance:
    si_base = clamp(gross, cfg.si_floor, cfg.si_cap)
    med_base = clamp(gross, cfg.med_floor or cfg.si_floor, cfg.med_cap or cfg.si_cap)
    hf_base = clamp(gross, cfg.housing_floor, cfg.housing_cap)
    pension = si_base * cfg.pension_rate
    medical = med_base * cfg.medical_rate + cfg.medical_fixed
    unemployment = si_base * cfg.unemployment_rate
    # 公积金月缴存额个人、公司各自取整到元（上海 37,731 × 7% → 2,641，合计 5,282，和公告一致）
    hf_ee, hf_er = round(hf_base * ee), round(hf_base * er)
    sp_ee, sp_er = round(hf_base * supp_ee), round(hf_base * supp_er)
    hf_deductible = min(hf_ee + sp_ee, hf_base * HOUSING_DEDUCTIBLE_MAX)
    deductible = pension + medical + unemployment + hf_deductible
    return SocialInsurance(
        si_base, med_base, hf_base, pension, medical, unemployment,
        hf_ee, hf_er, sp_ee, sp_er, deductible,
    )


# ─── 输入与校验 ────────────────────────────────────────────────────────────────

BONUS_MODES = {"auto": "自动选税少的", "separate": "单独计税", "merged": "并入综合所得"}


@dataclass
class Inputs:
    gross: float                       # 税前月薪
    city: str = "shanghai"
    months: float = 12                 # 固定薪月数：13 薪填 13，第 13 个月起按年底一次性发放处理
    perf_months: float = 0             # 绩效 / 浮动月数
    bonus_mode: str = "auto"           # auto / separate / merged
    bonus_split: bool = False          # 第 13 薪起的固定部分和绩效分开发
    housing_ee: float | None = None    # 基本公积金个人比例，None = 城市默认（7%）
    housing_er: float | None = None    # 基本公积金公司比例，None = 同个人
    supp_ee: float = 0.0               # 补充公积金个人比例（上海）
    supp_er: float = 0.0               # 补充公积金公司比例（上海）
    special_deduction: float = 0.0     # 每月专项附加扣除合计（可含个人养老金 ≤1000/月）
    start_month: int = 1               # 入职月份；1 = 全年
    stock_vest: float = 0.0            # 当年归属的股票价值（按归属日价格）
    stock_cost: float = 0.0            # 这部分股票的出资
    stock_sale: float | None = None    # 卖出总额；None = 按归属价值卖出
    stock_deferred: bool = False       # 递延纳税备案（只适用于未上市公司）
    preferential: bool = True          # 年终奖、股权激励单独计税政策有效（执行至 2027-12-31）
    tax_year: int | None = None        # 计税年度；逐年推算时填，报告里据此说明政策状态
    lump_note: str = ""                # 年终一次性收入的来历（逐年推算时填，比如"2027 年的，次年 1 月发"）
    fixed_pay_month: int = 12          # 第 13 薪起的固定部分在当年几月发（智元：次年 1 月 10 日随工资）
    perf_pay_month: int = 12           # 绩效 / 年终奖在当年几月发（智元：春节前，1 月或 2 月）
    perf_pay_note: str = ""            # 年终奖发放时间的说明，比如"春节（1/26）前"


def validate(inp: Inputs) -> str | None:
    cfg = CITIES.get(inp.city)
    if cfg is None:
        return "城市无效。"
    if inp.gross <= 0:
        return "税前月薪必须大于 0。"
    if inp.months < 12:
        return "固定薪月数至少是 12（13 薪填 13）。"
    if inp.perf_months < 0:
        return "绩效月数不能小于 0。"
    if int(inp.start_month) != inp.start_month or not 1 <= inp.start_month <= 12:
        return "入职月份要是 1–12 的整数。"
    if inp.bonus_mode not in BONUS_MODES:
        return "年终奖计税方式无效。"
    for label, v in (("第 13 薪", inp.fixed_pay_month), ("年终奖", inp.perf_pay_month)):
        if int(v) != v or not 1 <= v <= 12:
            return f"{label}发放月份要是 1–12 的整数。"
    ee = cfg.housing_default if inp.housing_ee is None else inp.housing_ee
    er = ee if inp.housing_er is None else inp.housing_er
    for label, v in (("个人", ee), ("公司", er)):
        if not cfg.housing_min - 1e-9 <= v <= cfg.housing_max + 1e-9:
            return (f"{cfg.name_cn}基本公积金{label}比例要在 "
                    f"{cfg.housing_min * 100:g}%~{cfg.housing_max * 100:g}% 之间。")
    for label, v in (("个人", inp.supp_ee), ("公司", inp.supp_er)):
        if v < 0 or v > cfg.supp_max + 1e-9:
            if cfg.supp_max == 0:
                return f"{cfg.name_cn}没有单独的补充公积金，比例并在基本公积金里填。"
            return f"补充公积金{label}比例要在 0~{cfg.supp_max * 100:g}% 之间。"
    if inp.special_deduction < 0:
        return "专项附加扣除不能为负数。"
    if inp.stock_vest < 0 or inp.stock_cost < 0 or (inp.stock_sale is not None and inp.stock_sale < 0):
        return "股票金额不能为负数。"
    return None


# ─── 核心计算 ──────────────────────────────────────────────────────────────────

def compute(inp: Inputs) -> dict:
    cfg = CITIES[inp.city]
    ee = cfg.housing_default if inp.housing_ee is None else inp.housing_ee
    er = ee if inp.housing_er is None else inp.housing_er
    si = calc_si(inp.gross, cfg, ee, er, inp.supp_ee, inp.supp_er)
    n = 13 - inp.start_month                      # 当年工作月数

    salary_income = inp.gross * n
    raw_salary = (salary_income - BASIC_DEDUCTION * 12
                  - si.deductible * n - inp.special_deduction * 12)
    salary_tax = annual_tax(max(0.0, raw_salary))

    # ── 年终一次性收入：列出所有算法，再按输入挑一种 ──
    extra_months = max(0.0, inp.months - 12)
    fixed_extra = inp.gross * extra_months
    perf_amt = inp.gross * inp.perf_months
    lump = fixed_extra + perf_amt
    fixed_m = int(clamp(inp.fixed_pay_month, inp.start_month, 12))   # 入职前的月份发不了
    perf_m = int(clamp(inp.perf_pay_month, inp.start_month, 12))
    apart = fixed_extra > 0 and perf_amt > 0 and fixed_m != perf_m   # 不同月发，本来就是两笔

    def bonus_option(key: str, name: str, separate: float, merged: float, needs_split: bool) -> dict:
        tax = bonus_tax(separate) + annual_tax(max(0.0, raw_salary + merged)) - salary_tax
        return dict(key=key, name=name, separate=separate, merged=merged, tax=tax,
                    net=separate + merged - tax, needs_split=needs_split,
                    trap=bonus_trap(separate) if separate > 0 else None)

    bonus_options = []
    if lump > 0:
        bonus_options.append(bonus_option("merged", "全部并入综合所得", 0.0, lump, False))
        bonus_options.append(bonus_option("lump", "合成一笔单独计税", lump, 0.0, False))
        if fixed_extra > 0 and perf_amt > 0:
            bonus_options.append(bonus_option(
                "split_perf", "绩效单独计税，固定部分并入", perf_amt, fixed_extra, True))
            bonus_options.append(bonus_option(
                "split_fixed", "固定部分单独计税，绩效并入", fixed_extra, perf_amt, True))

    can_split = (inp.bonus_split or apart) and fixed_extra > 0 and perf_amt > 0
    if can_split:   # 分开发就不能再合成一笔
        allowed = [o for o in bonus_options if o["key"] != "lump"]
    else:
        allowed = [o for o in bonus_options if not o["needs_split"]]
    if not inp.preferential or inp.bonus_mode == "merged":
        allowed = [o for o in allowed if o["separate"] == 0]
    elif inp.bonus_mode == "separate":
        allowed = [o for o in allowed if o["separate"] > 0]
    bonus = min(allowed, key=lambda o: o["tax"]) if allowed else None
    for o in bonus_options:
        o["allowed"] = o in allowed
        o["chosen"] = o is bonus

    merged_bonus = bonus["merged"] if bonus else 0.0
    bonus_tax_total = bonus["tax"] if bonus else 0.0
    raw_comp = raw_salary + merged_bonus
    comp_tax = annual_tax(max(0.0, raw_comp))

    # ── 逐月预扣：累计预扣法，一次性收入落在实际发放的月份 ──
    # 每月用「年初到本月」的累计应纳税所得额查年度表，减去之前已预扣的税。
    # 减除费用和专项附加按当年月份数 m 累计（年中首次入职），五险一金按实际缴纳月数 i 累计。
    # 并入综合所得的那笔，计入发放当月的累计收入；单独计税的那笔，发放当月另扣。
    sep_part = {"lump": ("fixed", "perf"), "split_perf": ("perf",),
                "split_fixed": ("fixed",)}.get(bonus["key"] if bonus else "", ())
    payments = [dict(part=part, month=month, amount=amount, separate=part in sep_part)
                for part, month, amount in (("fixed", fixed_m, fixed_extra), ("perf", perf_m, perf_amt))
                if amount > 0]
    sep_tax = bonus_tax(bonus["separate"]) if bonus and bonus["separate"] > 0 else 0.0
    monthly, withheld, cum_merged = [], 0.0, 0.0
    for i, m in enumerate(range(inp.start_month, 13), start=1):
        here = [p for p in payments if p["month"] == m]
        cum_merged += sum(p["amount"] for p in here if not p["separate"])
        cum_taxable = max(0.0, inp.gross * i + cum_merged - si.deductible * i
                          - (BASIC_DEDUCTION + inp.special_deduction) * m)
        tax = max(0.0, annual_tax(cum_taxable) - withheld)
        withheld += tax
        s_tax = sep_tax if any(p["separate"] for p in here) else 0.0
        lump_m = sum(p["amount"] for p in here)
        monthly.append(dict(
            month=m, lump=lump_m, payments=here, cum_taxable=cum_taxable, tax=tax + s_tax, sep_tax=s_tax,
            net=inp.gross + lump_m - si.personal - tax - s_tax,
            rate=bracket(cum_taxable, ANNUAL_BRACKETS)[0] if cum_taxable > 0 else 0.0,
        ))
    settle = withheld - comp_tax   # > 0：预扣多了，次年汇算退回

    # ── 股票 ──
    vest, cost = inp.stock_vest, inp.stock_cost
    sale = vest if inp.stock_sale is None else inp.stock_sale
    stock_income = max(0.0, vest - cost)
    gain_after_vest = max(0.0, sale - vest)
    lapsed_base = raw_salary + lump    # 政策到期：年终奖、股票都并入综合所得
    stock_options = [
        dict(key="separate", name="单独计税", when=f"现行政策，至 {POLICY_END}",
             vest_tax=annual_tax(stock_income), sale_tax=gain_after_vest * PROPERTY_RATE),
        dict(key="merged", name="并入综合所得", when="政策到期且不延续",
             vest_tax=annual_tax(max(0.0, lapsed_base + stock_income))
             - annual_tax(max(0.0, lapsed_base)),
             sale_tax=gain_after_vest * PROPERTY_RATE),
        dict(key="deferred", name="递延纳税", when="未上市公司，符合条件并备案",
             vest_tax=0.0, sale_tax=max(0.0, sale - cost) * PROPERTY_RATE),
    ]
    stock_key = "deferred" if inp.stock_deferred else ("separate" if inp.preferential else "merged")
    for o in stock_options:
        o["total"] = o["vest_tax"] + o["sale_tax"]
        o["net"] = sale - cost - o["total"]
        o["chosen"] = o["key"] == stock_key
    stock = next(o for o in stock_options if o["chosen"])
    has_stock = vest > 0 or inp.stock_sale is not None
    stock_tax_total = stock["total"] if has_stock else 0.0
    stock_net = stock["net"] if has_stock else 0.0

    # ── 汇总 ──
    cash_gross = salary_income + lump
    si_personal = si.personal * n
    cash_net = cash_gross - si_personal - salary_tax - bonus_tax_total
    hf_account = si.housing_total * n
    total_tax = salary_tax + bonus_tax_total + stock_tax_total
    package = cash_gross + vest

    return dict(
        inp=inp, cfg=cfg, si=si, ee=ee, er=er, n=n,
        monthly=monthly, withheld=withheld, settle=settle, payments=payments, sep_tax=sep_tax,
        salary_income=salary_income, raw_salary=raw_salary, salary_tax=salary_tax,
        extra_months=extra_months, fixed_extra=fixed_extra, perf_amt=perf_amt, lump=lump, apart=apart,
        bonus_options=bonus_options, bonus=bonus, bonus_tax=bonus_tax_total,
        merged_bonus=merged_bonus, raw_comp=raw_comp, comp_tax=comp_tax,
        has_stock=has_stock, vest=vest, cost=cost, sale=sale, stock_income=stock_income,
        stock_options=stock_options, stock=stock, stock_tax=stock_tax_total, stock_net=stock_net,
        cash_gross=cash_gross, si_personal=si_personal, cash_net=cash_net,
        hf_account=hf_account, total_tax=total_tax, package=package,
        total_net=cash_net + hf_account + stock_net,
        marginal=marginal_rate(raw_comp),
    )


# ─── 逐年推算 ──────────────────────────────────────────────────────────────────

# 春节日期（公历）。年终奖"过年前发"时，用它判断落在 1 月还是 2 月；只影响逐月到手，不影响全年个税。
SPRING_FESTIVAL = {
    2026: (2, 17), 2027: (2, 6), 2028: (1, 26), 2029: (2, 13), 2030: (2, 3),
    2031: (1, 23), 2032: (2, 11), 2033: (1, 31), 2034: (2, 19), 2035: (2, 8),
}


def pre_festival(year: int) -> tuple[int, str]:
    """春节前发放的月份和说明：春节在 2 月上旬（7 号及以前）时，按 1 月底发算。"""
    m, d = SPRING_FESTIVAL.get(year, (2, 1))
    return (m if d > 7 else m - 1), f"春节（{m}/{d}）前"


# 公司的发放规则预设：只放发放规则，不放个人的薪资数字（月薪、股票金额照常用参数给）。
PRESETS = {
    "agibot": dict(
        desc="智元（2026-11-26 HR 电话口径）：固定 15 薪，第 13 薪次年 1 月 10 日随工资发，"
             "2 个月年终奖次年春节前发；股票每年授予一笔、共 5 笔",
        months=13, perf=2, split=True, bonus_next_year=True, fixed_month=1, perf_month="cny",
        stock_grants=5, years=6, city="shanghai",
    ),
}


@dataclass
class Plan:
    entry_year: int
    entry_month: int
    years: int = 3
    bonus_next_year: bool = False   # 第 13 薪起的固定部分和绩效在次年发（算进次年）
    prorate: bool = True            # 入职当年的第 13 薪和绩效按在职月数折算
    fixed_month: int | None = None  # 第 13 薪起的发放月份；None = 次年发时 1 月、当年发时 12 月
    perf_month: int | str | None = None   # 年终奖发放月份；"cny" = 春节前；None = 同第 13 薪
    stock_start: int | None = None  # 股票第一笔的年份；None = 入职当年
    stock_grants: int | None = None # 一共几笔（每年一笔）；None = 每年都有
    stock_multiple: float = 1.0     # 归属时的股价 ÷ 授予时的折股价；计税按归属日市值


def parse_entry(s: str) -> tuple[int, int]:
    """'2027-03'、'2027.3'、'2027年3月'、'202703' → (2027, 3)。"""
    import re
    m = re.fullmatch(r"\s*(\d{4})\s*[-./年]?\s*(\d{1,2})\s*月?\s*", s or "")
    if not m:
        raise ValueError(f"入职年月要写成 2027-03 这样：{s!r}")
    return int(m.group(1)), int(m.group(2))


def validate_plan(p: Plan) -> str | None:
    if not 2000 <= p.entry_year <= 2100:
        return "入职年份无效。"
    if not 1 <= p.entry_month <= 12:
        return "入职月份要是 1–12。"
    if not 1 <= p.years <= 10:
        return "推算年数要在 1–10 之间。"
    if p.fixed_month is not None and not 1 <= p.fixed_month <= 12:
        return "第 13 薪发放月份要是 1–12。"
    if p.perf_month == "cny":
        if not p.bonus_next_year:
            return "年终奖春节前发，说明是次年发，要同时加 --bonus-next-year。"
    elif p.perf_month is not None and not 1 <= p.perf_month <= 12:
        return "年终奖发放月份要是 1–12，或者 cny（春节前）。"
    if p.stock_start is not None and p.stock_start < p.entry_year:
        return "股票第一笔的年份不能早于入职年份。"
    if p.stock_grants is not None and p.stock_grants < 1:
        return "股票笔数至少是 1。"
    if p.stock_multiple <= 0:
        return "股价倍数要大于 0。"
    return None


def stock_years(plan: Plan) -> tuple[int, int | None]:
    """股票授予的（第一年, 最后一年）；最后一年 None = 一直有。"""
    first = plan.stock_start or plan.entry_year
    return first, (first + plan.stock_grants - 1) if plan.stock_grants else None


def project(base: Inputs, plan: Plan) -> list[dict]:
    """
    一年一年算，收入按实际发放的时间归年、归月：
    工资按在职月份；第 13 薪起的固定部分和绩效，次年发的算进次年，并落在发放的那个月；
    股票每年固定授予一笔（从 stock_start 起、共 stock_grants 笔），按归属日市值计税。
    2028 年起单独计税是否延续未定，每年都算「延续」和「到期」两种，主数字按延续算
    （--no-preferential 时按到期算）。
    """
    extra, perf = max(0.0, base.months - 12), base.perf_months
    first_months = 13 - plan.entry_month
    first_ratio = first_months / 12 if plan.prorate else 1.0

    def earned(year: int) -> tuple[float, float]:
        """year 这一年的工作对应的（第 13 薪起月数, 绩效月数）。"""
        if year < plan.entry_year:
            return 0.0, 0.0
        ratio = first_ratio if year == plan.entry_year else 1.0
        return extra * ratio, perf * ratio

    s_first, s_last = stock_years(plan)
    rows = []
    for k in range(plan.years):
        year = plan.entry_year + k
        src = year - 1 if plan.bonus_next_year else year
        e, p = earned(src)
        fixed_m = plan.fixed_month or (1 if plan.bonus_next_year else 12)
        if plan.perf_month == "cny":
            perf_m, perf_note = pre_festival(year)
        else:
            perf_m, perf_note = (plan.perf_month or fixed_m), ""
        note = ""
        prorated = src == plan.entry_year and plan.prorate and first_months < 12
        if (e or p) and (prorated or plan.bonus_next_year):
            parts = [f"{src} 年的"]
            if prorated:
                parts.append(f"按在职 {first_months} 个月折算")
            if plan.bonus_next_year:
                parts.append(f"{year} 年初发")
            note = "，".join(parts)
        granted = s_first <= year and (s_last is None or year <= s_last)
        vest = base.stock_vest * plan.stock_multiple if granted else 0.0
        inp = replace(
            base, months=12 + e, perf_months=p,
            start_month=plan.entry_month if k == 0 else 1,
            stock_vest=vest, stock_cost=base.stock_cost if vest else 0.0,
            stock_sale=base.stock_sale if vest else None,
            tax_year=year, lump_note=note,
            fixed_pay_month=fixed_m, perf_pay_month=perf_m, perf_pay_note=perf_note,
        )
        in_policy = year <= POLICY_END_YEAR
        ext = compute(replace(inp, preferential=True))
        lapse = compute(replace(inp, preferential=False))
        main = ext if (in_policy or base.preferential) else lapse
        rows.append(dict(year=year, src=src, r=main, ext=ext, lapse=lapse, in_policy=in_policy,
                         lapse_extra=0.0 if in_policy else lapse["total_tax"] - ext["total_tax"]))
    return rows


# ─── 报告：先组装成表，再渲染成终端表格或 Markdown ─────────────────────────────

def money(v: float) -> str:
    return f"{round(v):,}"


def money2(v: float) -> str:
    return f"{v:,.2f}"


def pct(v: float) -> str:
    return f"{v * 100:.1f}%"


def mstr(v: float) -> str:
    """月数：整数不带小数，折算出来的保留两位（10/12 → 0.83）。"""
    return f"{v:g}" if abs(v - round(v)) < 1e-9 else f"{v:.2f}"


def wan(v: float) -> str:
    """要点里用的万元写法：136,920 → 13.7 万。"""
    return f"{v / 10_000:.1f} 万"


def rate_str(r: float) -> str:
    return f"{r * 100:g}%"


@dataclass
class Block:
    title: str
    headers: list[str] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    align: str = ""                              # 每列 l / r；默认首列左对齐、其余右对齐
    bold: set[int] = field(default_factory=set)  # 加粗的行号，负数从末尾数

    def col_align(self, i: int) -> str:
        return self.align[i] if i < len(self.align) else ("l" if i == 0 else "r")

    def is_bold(self, i: int) -> bool:
        return i in self.bold or (i - len(self.rows)) in self.bold


def _overview(r: dict) -> Block:
    inp, si, n = r["inp"], r["si"], r["n"]
    period = "全年" if n == 12 else f"{inp.start_month} 月入职，工作 {n} 个月"
    rows = [["税前总包", money(r["package"]),
             "现金 + 股票归属价值" if r["has_stock"] else "工资 + 年终一次性"]]
    rows.append(["└ 工资", money(r["salary_income"]), f"{money(inp.gross)} × {n}"])
    if r["lump"]:
        rows.append(["└ 年终一次性", money(r["lump"]),
                     f"{money(inp.gross)} × {mstr(r['extra_months'] + inp.perf_months)}"
                     f"（第 13 薪起 {mstr(r['extra_months'])} + 绩效 {mstr(inp.perf_months)}）"
                     + (f"，{inp.lump_note}" if inp.lump_note else "")])
    if r["has_stock"]:
        rows.append(["└ 股票归属", money(r["vest"]), "按归属日的价值"])

    tax_parts = [f"工资 {money(r['salary_tax'])}"]
    if r["lump"]:
        tax_parts.append(f"年终奖 {money(r['bonus_tax'])}")
    if r["has_stock"]:
        tax_parts.append(f"股票 {money(r['stock_tax'])}")
    rows += [
        ["五险一金（个人）", money(r["si_personal"]),
         f"其中公积金 {money(si.housing_ee * n)}，进你的公积金账户"],
        ["个税", money(r["total_tax"]), " · ".join(tax_parts)],
        ["现金到手", money(r["cash_net"]), f"月均 {money(r['cash_net'] / n)}"],
        ["公积金账户", money(r["hf_account"]),
         f"个人 {money(si.housing_ee * n)} + 公司 {money(si.housing_er * n)}"],
    ]
    if r["has_stock"]:
        rows.append(["股票税后", money(r["stock_net"]),
                     f"{r['stock']['name']}，按卖出 {money(r['sale'])} 估算"])
    rows.append(["合计到手", money(r["total_net"]),
                 "现金 + 公积金" + (" + 股票税后" if r["has_stock"] else "")])
    bold_row = len(rows) - 1
    rows += [
        ["个税 ÷ 税前总包", pct(r["total_tax"] / r["package"]) if r["package"] else "—", "平均税率"],
        ["工资边际税率", pct(r["marginal"]),
         "多 1 元工资多交的税；公积金个人多缴 1 元，少交这么多"],
    ]
    return Block(f"总览 · {r['cfg'].name_cn} · {period}", ["项目", "金额（元）", "说明"],
                 rows, align="lrl", bold={bold_row})


def _si_block(r: dict) -> Block:
    cfg, si, inp = r["cfg"], r["si"], r["inp"]
    rows = [
        ["养老", money(si.si_base), f"{rate_str(cfg.pension_rate)} / —", money2(si.pension), "—"],
        ["医疗", money(si.med_base),
         f"{rate_str(cfg.medical_rate)}" + (f" + {cfg.medical_fixed:g} 元" if cfg.medical_fixed else "")
         + " / —", money2(si.medical), "—"],
        ["失业", money(si.si_base), f"{rate_str(cfg.unemployment_rate)} / —",
         money2(si.unemployment), "—"],
        ["基本公积金", money(si.hf_base), f"{rate_str(r['ee'])} / {rate_str(r['er'])}",
         money2(si.hf_ee), money2(si.hf_er)],
    ]
    if si.supp_ee or si.supp_er:
        rows.append(["补充公积金", money(si.hf_base),
                     f"{rate_str(inp.supp_ee)} / {rate_str(inp.supp_er)}",
                     money2(si.supp_ee), money2(si.supp_er)])
    rows.append(["合计", "", "", money2(si.personal), money2(si.housing_er)])

    notes = []
    if inp.gross > cfg.si_cap:
        notes.append(f"月薪超过社保基数上限 {money(cfg.si_cap)}，按上限交。")
    if inp.gross > cfg.housing_cap:
        notes.append(f"月薪超过公积金基数上限 {money(cfg.housing_cap)}，按上限交。")
    notes.append("公司另交的养老、医疗等社保不进个人账户，没有列出；公司交的公积金进你的账户。")
    over = si.personal - si.deductible
    if over > 0.5:
        notes.append(f"公积金个人比例超过 12% 的部分（每月 {money2(over)}）不能税前扣除。")
    return Block("五险一金（每月）", ["项目", "基数", "比例（个人 / 公司）", "个人", "公司"],
                 rows, notes, bold={-1})


def _part_name(r: dict, part: str) -> str:
    if part == "perf":
        return "年终奖"
    return "第 13 薪" if abs(r["extra_months"] - 1) < 1e-9 else "第 13 薪起的固定部分"


def _monthly_block(r: dict) -> Block:
    inp, si = r["inp"], r["si"]
    has_lump = any(x["lump"] for x in r["monthly"])
    rows = []
    for x in r["monthly"]:
        row = [f"{x['month']} 月", money(inp.gross)]
        if has_lump:
            row.append(money(x["lump"]) if x["lump"] else "")
        row += [money(si.personal), money(x["cum_taxable"]), rate_str(x["rate"]),
                money(x["tax"]), money(x["net"])]
        rows.append(row)
    nets = [x["net"] for x in r["monthly"]]
    taxes = [x["tax"] for x in r["monthly"]]
    total = ["合计", money(r["salary_income"])] + ([money(r["lump"])] if has_lump else [])
    rows.append(total + [money(r["si_personal"]), "", "", money(sum(taxes)), money(sum(nets))])

    hi = max(r["monthly"], key=lambda x: x["net"])
    lo = min(r["monthly"], key=lambda x: x["net"])
    notes = [
        "累计预扣法：每月用「年初到本月」的累计应纳税所得额查年度税率表，算出累计应交的税，"
        "再减去之前已预扣的。税率一步步上台阶，所以年初到手多、年底到手少。",
    ]
    for p in r["payments"]:
        when = f"{p['month']} 月" + (f"（{inp.perf_pay_note}）" if p["part"] == "perf" and inp.perf_pay_note else "")
        how = (f"单独计税，当月另扣 {money(r['sep_tax'])}" if p["separate"]
               else "并入当月工资，计入累计应纳税所得额预扣")
        notes.append(f"{when}发{_part_name(r, p['part'])} {money(p['amount'])}：{how}。")
    if r["settle"] > 0.5:
        notes.append(f"全年预扣比年度应纳多 {money(r['settle'])}，次年 3–6 月汇算时退回"
                     "（一次性收入集中在年初，累计所得后来又被减除费用摊薄）。")
    if hi["net"] - lo["net"] > 1:
        notes.append(f"到手最多是 {hi['month']} 月 {money(hi['net'])}，最少是 {lo['month']} 月 "
                     f"{money(lo['net'])}，差 {money(hi['net'] - lo['net'])}。")
    if inp.start_month > 1:
        notes.append(f"{inp.start_month} 月入职：累计减除费用按 5,000 × 当年月份数算（国家税务总局公告"
                     " 2020 年第 19 号，前提是当年入职前没有其他工资），所以头几个月扣税很少。")
    if inp.special_deduction:
        notes.append(f"专项附加扣除每月 {money(inp.special_deduction)}，同样按当年月份数累计。")
    headers = ["月份", "工资"] + (["一次性"] if has_lump else []) + \
              ["五险一金", "累计应纳税所得额", "预扣税率", "个税", "到手"]
    return Block("逐月预扣与到手", headers, rows, notes, bold={-1})


def _annual_block(r: dict) -> Block:
    inp, si, n = r["inp"], r["si"], r["n"]
    rows = [["工资收入", money(r["salary_income"]), f"{n} 个月"]]
    if r["merged_bonus"]:
        rows.append(["+ 并入的年终奖", money(r["merged_bonus"]), r["bonus"]["name"]])
    rows += [
        ["− 基本减除费用", money(BASIC_DEDUCTION * 12), "5,000 × 12，和工作几个月无关"],
        ["− 五险一金（个人）", money(si.deductible * n), f"{n} 个月"],
    ]
    if inp.special_deduction:
        rows.append(["− 专项附加扣除", money(inp.special_deduction * 12),
                     f"{money(inp.special_deduction)} × 12"])
    taxable = max(0.0, r["raw_comp"])
    rate, quick = bracket(taxable, ANNUAL_BRACKETS) if taxable > 0 else (0.0, 0.0)
    rows += [
        ["= 应纳税所得额", money(taxable), ""],
        ["应纳税额", money(r["comp_tax"]), f"{money(taxable)} × {rate_str(rate)} − {money(quick)}"],
    ]
    notes = []
    if r["merged_bonus"]:
        notes.append(f"其中工资部分 {money(r['salary_tax'])}，"
                     f"并入的{_part_name(r, 'fixed') if r['bonus']['key'] == 'split_perf' else '年终收入'}"
                     f"多交 {money(r['comp_tax'] - r['salary_tax'])}。")
    return Block("综合所得年度计算", ["项目", "金额（元）", "说明"], rows, notes,
                 align="lrl", bold={-1})


def _bonus_block(r: dict) -> Block | None:
    if not r["lump"]:
        return None
    inp = r["inp"]
    rows = []
    for o in r["bonus_options"]:
        if not inp.preferential and o["separate"] > 0:
            cond = "政策到期后不可用"
        elif o["needs_split"]:
            cond = "第 13 薪和绩效分开发"
        elif o["key"] == "lump":
            cond = "合在一起发"
        else:
            cond = "随时可选"
        rows.append([o["name"], money(o["tax"]), money(o["net"]),
                     pct(o["tax"] / r["lump"]), cond, "✓" if o["chosen"] else ""])

    notes = []
    b = r["bonus"]
    if b and b["separate"] > 0:
        s = b["separate"]
        rate, quick = bracket(s / 12, MONTHLY_BRACKETS)
        notes.append(f"单独计税的算法：{money(s)} ÷ 12 = {money(s / 12)}，查月度税率表得 {rate_str(rate)}、"
                     f"速算扣除 {money(quick)}；税 = {money(s)} × {rate_str(rate)} − {money(quick)}"
                     f" = {money(bonus_tax(s))}。")
    seen = set()
    for o in r["bonus_options"]:
        if o["trap"] and o["separate"] not in seen and inp.preferential:
            seen.add(o["separate"])
            line, loss = o["trap"]
            notes.append(f"⚠ 年终奖陷阱：{money(o['separate'])} 单独计税时刚过 {money(line)} 这条线，"
                         f"少发 {money(o['separate'] - line)} 反而多到手 {money(loss)}。")
    if inp.preferential and b:
        best = min(r["bonus_options"], key=lambda o: o["tax"])
        if best["tax"] < b["tax"] - 0.5 and best["needs_split"] and not (inp.bonus_split or r["apart"]):
            notes.append(f"如果公司把第 13 薪和绩效分开发，按「{best['name']}」个税能再少 "
                         f"{money(b['tax'] - best['tax'])}。可以问 HR 这两部分是不是一起发。")
    notes += [
        f"全年一次性奖金单独计税每人每年只能用一次，政策执行至 {POLICY_END}"
        "（财政部 税务总局公告 2023 年第 30 号）。",
        "年终奖在次年 1–2 月才发的，算在发放那一年的收入里，适用那一年的政策。",
    ]
    return Block(f"年终一次性收入 · {money(r['lump'])}",
                 ["算法", "个税", "到手", "税率", "条件", "采用"], rows, notes, align="lrrrlc")


def _stock_block(r: dict) -> Block | None:
    if not r["has_stock"]:
        return None
    inp = r["inp"]
    base = r["sale"] - r["cost"]
    rows = [[o["name"], money(o["vest_tax"]), money(o["sale_tax"]), money(o["total"]),
             money(o["net"]), pct(o["total"] / base) if base > 0 else "—", o["when"],
             "✓" if o["chosen"] else ""] for o in r["stock_options"]]

    income = r["stock_income"]
    rate, quick = bracket(income, ANNUAL_BRACKETS) if income > 0 else (0.0, 0.0)
    sale_note = "（没填卖出价，按归属价值卖出）" if inp.stock_sale is None else ""
    notes = [
        f"应税所得 = 归属价值 {money(r['vest'])} − 出资 {money(r['cost'])} = {money(income)}；"
        f"卖出总额 {money(r['sale'])}{sale_note}。",
        f"单独计税：{money(income)} 直接查年度税率表（不减 6 万），{rate_str(rate)} − {money(quick)}"
        f" = {money(annual_tax(income))}。同一年多次归属要合并起来算。",
        "并入综合所得：叠在工资和年终奖上面，按边际税率交，这一行假设年终奖也一起并入。",
        "归属时按归属日的价格计税，不是授予时的金额；上市前按公平市场价格（净资产法、类比法等）。",
        "卖出时只对归属后的涨幅按 20% 计；归属后跌了，归属时交的税不退，亏损也不能抵扣工资的税。",
        "递延纳税：归属时不交，卖出时按（卖价 − 出资）× 20% 一次交清（财税〔2016〕101 号），"
        "只适用于未上市公司，要符合条件并备案。",
        "通过有限合伙持股平台卖出的，有的地方按经营所得 5%–35% 计，各地口径不同，这里统一按 20% 估。",
        f"单独计税政策执行至 {POLICY_END}（2023 年第 25 号公告），之后不延续的话，看「并入综合所得」那一行。",
    ]
    return Block(f"股票 · 当年归属 {money(r['vest'])}",
                 ["计税方式", "归属时", "卖出时", "合计", "税后到手", "税率", "适用", "采用"],
                 rows, notes, align="lrrrrrlc")


# ─── 要点：把结论放在最前面 ────────────────────────────────────────────────────

def _bonus_advice(r: dict, prefix: str = "") -> list[str]:
    """年终奖：采用哪种算法、是否落在陷阱区、分开发能不能再省。"""
    b, inp = r["bonus"], r["inp"]
    if not b:
        return []
    out = [f"{prefix}年终一次性 {wan(r['lump'])}，按「{b['name']}」交税 {money(b['tax'])}"
           f"（{pct(b['tax'] / r['lump'])}）。"]
    if inp.preferential and b["trap"]:
        line, loss = b["trap"]
        out.append(f"⚠ 单独计税的那笔 {money(b['separate'])} 刚过 {money(line)} 这条线，"
                   f"少发 {money(b['separate'] - line)} 反而多到手 {money(loss)}。")
    best = min(r["bonus_options"], key=lambda o: o["tax"])
    if inp.preferential and best["needs_split"] and not (inp.bonus_split or r["apart"]) and best["tax"] < b["tax"] - 0.5:
        out.append(f"第 13 薪和绩效分开发的话，按「{best['name']}」能再少 {money(b['tax'] - best['tax'])}，"
                   "可以问 HR 是不是分开发（是的话加 --split）。")
    return out


def _lapse_parts(ext: dict, lapse: dict) -> str:
    parts = []
    for key, label in (("bonus_tax", "年终奖"), ("stock_tax", "股票")):
        d = lapse[key] - ext[key]
        if d > 0.5:
            parts.append(f"{label} +{money(d)}")
    return "、".join(parts)


def _highlights_single(r: dict) -> Block:
    inp, n = r["inp"], r["n"]
    pieces = [f"现金 {wan(r['cash_net'])}（月均 {money(r['cash_net'] / n)}）",
              f"公积金账户 {wan(r['hf_account'])}"]
    if r["has_stock"]:
        pieces.append(f"股票税后 {wan(r['stock_net'])}")
    notes = [
        f"税前总包 {wan(r['package'])}，合计到手 {wan(r['total_net'])} = " + " + ".join(pieces) + "。",
        f"个税 {wan(r['total_tax'])}、五险一金个人部分 {wan(r['si_personal'])}；"
        f"个税占税前总包 {pct(r['total_tax'] / r['package']) if r['package'] else '—'}，"
        f"工资边际税率 {pct(r['marginal'])}。",
    ]
    notes += _bonus_advice(r)
    if r["has_stock"]:
        base = r["sale"] - r["cost"]
        notes.append(f"股票归属 {wan(r['vest'])}，按「{r['stock']['name']}」交税 {money(r['stock_tax'])}"
                     f"（{pct(r['stock_tax'] / base) if base > 0 else '—'}）。")
    if inp.preferential and (r["lump"] or r["has_stock"]) and \
            (inp.tax_year is None or inp.tax_year > POLICY_END_YEAR):
        lapse = compute(replace(inp, preferential=False))
        extra = lapse["total_tax"] - r["total_tax"]
        if extra > 0.5:
            notes.append(f"年终奖、股票单独计税执行到 {POLICY_END}。之后不延续的话，同样的收入个税多 "
                         f"{money(extra)}（{_lapse_parts(r, lapse)}）；按到期估算加 --no-preferential。")
    return Block("要点", notes=notes)


def representative(rows: list[dict], plan: Plan) -> dict:
    """「典型的一年」：全年在职、拿到完整一份年终收入，有股票的话优先有股票的那年。"""
    full = [x for x in rows if x["r"]["n"] == 12
            and (x["src"] > plan.entry_year or not plan.prorate or plan.entry_month == 1)]
    with_stock = [x for x in full if x["r"]["has_stock"]]
    return (with_stock or full or rows[-1:])[0]


def _plan_highlights(rows: list[dict], plan: Plan, base: Inputs) -> Block:
    first = rows[0]
    rep = representative(rows, plan)
    first_months = 13 - plan.entry_month
    notes = []

    r = rep["r"]
    pieces = [f"现金 {wan(r['cash_net'])}（月均 {money(r['cash_net'] / r['n'])}）",
              f"公积金 {wan(r['hf_account'])}"]
    if r["has_stock"]:
        pieces.append(f"股票税后 {wan(r['stock_net'])}")
    span = "全年在职" if r["n"] == 12 else f"在职 {r['n']} 个月"
    notes.append(f"典型的一年（{rep['year']} 年，{span}）：税前总包 {wan(r['package'])}，合计到手 "
                 f"{wan(r['total_net'])} = " + " + ".join(pieces) + "。")

    # 发放日历：以典型年为例，哪个月到什么钱、怎么扣税
    cal = []
    for p in r["payments"]:
        when = r["inp"].perf_pay_note if p["part"] == "perf" and r["inp"].perf_pay_note else f"{p['month']} 月"
        how = f"单独计税 {money(r['sep_tax'])}" if p["separate"] else "并入当月工资预扣"
        cal.append(f"{when}发{_part_name(r, p['part'])} {money(p['amount'])}（{how}）")
    if r["has_stock"]:
        cal.append(f"股票归属 {money(r['vest'])}（{r['stock']['name']} {money(r['stock_tax'])}）")
    if cal:
        notes.append(f"{rep['year']} 年的发放：" + "；".join(cal) + "。")

    if len(rows) > 1:
        r0 = first["r"]
        s = f"入职当年 {first['year']} 年在职 {r0['n']} 个月，现金到手 {wan(r0['cash_net'])}"
        if plan.bonus_next_year and (base.months > 12 or base.perf_months > 0):
            s += (f"；当年没有第 13 薪和年终奖，{first['year']} 年的那份 {first['year'] + 1} 年初发，"
                  f"算进 {first['year'] + 1} 年")
        notes.append(s + "。")
    if base.stock_vest:
        s_first, s_last = stock_years(plan)
        span_s = f"{s_first}–{s_last} 年每年一笔，共 {plan.stock_grants} 笔" if s_last else f"{s_first} 年起每年一笔"
        s = f"股票：{span_s}，每笔授予 {wan(base.stock_vest)}"
        if plan.stock_start is None:
            s += f"（第一笔按入职当年算，晚一年开始加 --stock-start {plan.entry_year + 1}）"
        if abs(plan.stock_multiple - 1) > 1e-9:
            s += (f"。计税按归属日市值：股价按授予价的 {plan.stock_multiple:g} 倍算，每笔按 "
                  f"{wan(base.stock_vest * plan.stock_multiple)} 交税，不是按授予的 {wan(base.stock_vest)}")
        shown = [x for x in rows if x["r"]["has_stock"]]
        if s_last and s_last > rows[-1]["year"]:
            s += f"；表里只推算到 {rows[-1]['year']} 年，加 --years 看全"
        if shown:
            s += f"。表里 {len(shown)} 笔的股票税合计 {money(sum(x['r']['stock_tax'] for x in shown))}"
        notes.append(s + "。")
    if plan.prorate and first_months < 12 and (base.months > 12 or base.perf_months > 0):
        notes.append(f"入职当年的第 13 薪和绩效按在职 {first_months} 个月折算。这是常见做法，以公司规定为准；"
                     "不折算加 --no-prorate。")

    risky = [x for x in rows if not x["in_policy"] and x["lapse_extra"] > 0.5]
    if risky:
        x = risky[0]
        msg = (f"年终奖、股票单独计税执行到 {POLICY_END}，{x['year']} 年起是否延续未定。不延续的话，"
               f"{x['year']} 年个税多 {money(x['lapse_extra'])}（{_lapse_parts(x['ext'], x['lapse'])}）。"
               f"表里主数字按{'延续' if base.preferential else '到期'}算，最后一列是每年的差额。")
        if plan.bonus_next_year and x["src"] == POLICY_END_YEAR and x["r"]["lump"]:
            msg += f"注意 {x['src']} 年的年终收入 {x['year']} 年初才发，已经出了政策期。"
        notes.append(msg)

    notes += [s for s in _bonus_advice(rep["r"], prefix=f"{rep['year']} 年")[1:]]  # 第一条已在发放日历里
    return Block("要点", notes=notes)


def _plan_table(rows: list[dict], plan: Plan) -> Block:
    keys = ("salary_income", "lump", "vest", "total_tax", "cash_net", "hf_account", "total_net")
    tot = dict.fromkeys(keys, 0.0)
    tot_lapse = 0.0
    body, notes = [], []
    for x in rows:
        r = x["r"]
        for k in keys:
            tot[k] += r[k]
        tot_lapse += x["lapse_extra"]
        body.append([
            str(x["year"]), f"{r['n']} 个月", money(r["salary_income"]),
            money(r["lump"]) if r["lump"] else "—",
            money(r["vest"]) if r["has_stock"] else "—",
            money(r["total_tax"]), money(r["cash_net"]), money(r["hf_account"]), money(r["total_net"]),
            money(x["lapse_extra"]) if abs(x["lapse_extra"]) > 0.5 else "—",
        ])
        if r["inp"].lump_note:
            notes.append(f"{x['year']} 年的年终一次性 {money(r['lump'])}：{r['inp'].lump_note}。")

    def opt(v: float) -> str:
        return money(v) if abs(v) > 0.5 else "—"

    body.append(["合计", "", money(tot["salary_income"]), opt(tot["lump"]), opt(tot["vest"]),
                 money(tot["total_tax"]), money(tot["cash_net"]), money(tot["hf_account"]),
                 money(tot["total_net"]), opt(tot_lapse)])
    cfg = rows[0]["r"]["cfg"]
    if any(x["lapse_extra"] < -0.5 for x in rows):
        notes.append("「政策到期多交」是负数的年份，并入综合所得反而少交：当年工资低，6 万减除费用没用完，"
                     "并进来的股票能用上；单独计税用不上这部分扣除。")
    notes += [
        "合计到手 = 现金到手 + 公积金账户（个人 + 公司）+ 股票税后。收入按实际发放的年份归年。",
        f"没算调薪；以后年度的社保、公积金基数按{cfg.name_cn} {cfg.data_note}估。",
    ]
    return Block(f"逐年推算 · {plan.entry_year} 年 {plan.entry_month} 月入职",
                 ["年份", "在职", "工资", "年终一次性", "股票归属", "个税", "现金到手",
                  "公积金账户", "合计到手", "政策到期多交"],
                 body, notes, bold={-1})


def _data_note(cfg: CityConfig) -> str:
    med = f"，医疗基数 {money(cfg.med_floor)}–{money(cfg.med_cap)}" if cfg.med_floor else ""
    return (f"{cfg.name_cn}社保基数 {money(cfg.si_floor)}–{money(cfg.si_cap)}{med}，公积金基数 "
            f"{money(cfg.housing_floor)}–{money(cfg.housing_cap)}（{cfg.data_note}）。")


def build_report(r: dict, highlights: bool = True, in_plan: bool = False) -> list[Block]:
    inp, cfg = r["inp"], r["cfg"]
    blocks = [_highlights_single(r)] if highlights else []
    blocks += [_overview(r), _si_block(r), _monthly_block(r), _annual_block(r)]
    blocks += [b for b in (_bonus_block(r), _stock_block(r)) if b]
    notes = [_data_note(cfg)]
    if not in_plan:
        notes.append("第 13 薪起的固定月份和绩效按当年发放、计入当年；次年 1–2 月才发的，"
                     "用 --entry 2027-03 --bonus-next-year 逐年推算。")
    if not inp.preferential:
        notes.insert(0, "已按单独计税政策到期估算：年终奖和股票都并入综合所得。")
    blocks.append(Block("说明", notes=notes))
    return blocks


def build_plan_report(rows: list[dict], plan: Plan, base: Inputs,
                      detail_year: int | None = None) -> list[Block]:
    """要点 + 逐年表 + 某一年的明细（默认典型的一年）。"""
    blocks = [_plan_highlights(rows, plan, base), _plan_table(rows, plan)]
    pick = next((x for x in rows if x["year"] == detail_year), None) or representative(rows, plan)
    for b in build_report(pick["r"], highlights=False, in_plan=True):
        if b.headers:
            b.title = f"{pick['year']} 年明细 · {b.title}"
        blocks.append(b)
    return blocks


def render_markdown(blocks: list[Block]) -> str:
    out = []
    for b in blocks:
        out += [f"### {b.title}", ""]
        if b.headers:
            sep = {"l": ":---", "r": "---:", "c": ":---:"}
            out.append("| " + " | ".join(b.headers) + " |")
            out.append("|" + "|".join(sep[b.col_align(i)] for i in range(len(b.headers))) + "|")
            for i, row in enumerate(b.rows):
                cells = [f"**{c}**" if b.is_bold(i) and c else c for c in row]
                out.append("| " + " | ".join(cells) + " |")
            out.append("")
        out += [f"- {note}" for note in b.notes]
        out.append("")
    return "\n".join(out)


def render_rich(blocks: list[Block]) -> None:
    justify = {"l": "left", "r": "right", "c": "center"}
    for b in blocks:
        if b.headers:
            t = Table(title=f"[bold]{b.title}[/]", title_justify="left",
                      box=box.SIMPLE_HEAD, header_style="bold cyan", padding=(0, 1))
            for i, h in enumerate(b.headers):
                t.add_column(h, justify=justify[b.col_align(i)])
            for i, row in enumerate(b.rows):
                t.add_row(*row, style="bold" if b.is_bold(i) else None)
            console.print(t)
        else:
            console.print(f"[bold]{b.title}[/]")
        if b.notes:
            # 两列网格：中文长句没有空格，rich 会把整句当成一个词；放在单独一格里才会从行首折行
            grid = Table.grid(padding=(0, 1))
            grid.add_column(width=3, justify="right", style="dim")
            grid.add_column(style="dim", overflow="fold")
            for note in b.notes:
                grid.add_row("·", Text(note))
            console.print(grid)
        console.print()


# ─── 税负曲线 ──────────────────────────────────────────────────────────────────

def _setup_matplotlib_chinese() -> None:
    import matplotlib.pyplot as plt
    import matplotlib.font_manager as fm
    plt.rcParams['axes.unicode_minus'] = False
    available = {f.name for f in fm.fontManager.ttflist}
    for font in ('PingFang SC', 'Heiti SC', 'STHeiti', 'SimHei', 'Microsoft YaHei', 'WenQuanYi Micro Hei'):
        if font in available:
            plt.rcParams['font.family'] = [font, 'sans-serif']
            break


def generate_tax_rate_figure(perf_months: float = 0.0, base_months: float = 12.0):
    """各城市（个税 + 五险一金个人）÷ 税前现金，随月薪变化的曲线。"""
    import matplotlib.pyplot as plt
    _setup_matplotlib_chinese()
    salaries = list(range(5_000, 102_000, 1_000))
    fig, ax = plt.subplots(figsize=(10, 6))
    colors = ['#1f77b4', '#ff7f0e', '#d62728', '#9467bd']
    for (key, cfg), color in zip(CITIES.items(), colors):
        rates = []
        for g in salaries:
            r = compute(Inputs(g, key, base_months, perf_months))
            rates.append((r["salary_tax"] + r["bonus_tax"] + r["si_personal"]) / r["cash_gross"] * 100)
        ax.plot(salaries, rates, label=cfg.name_cn, color=color, linewidth=2)
    ax.set_xlabel('税前月薪（元）', fontsize=12)
    ax.set_ylabel('（个税 + 五险一金个人）÷ 税前现金', fontsize=12)
    title_bonus = f"{perf_months:.4g} 个月绩效" if perf_months > 0 else "无绩效"
    ax.set_title(f'各城市税负对比\n（{base_months:.4g} 薪 · {title_bonus} · 年终奖取税少的算法）', fontsize=14)
    ax.legend(fontsize=11)
    ax.grid(True, alpha=0.3)
    ax.xaxis.set_major_formatter(plt.FuncFormatter(
        lambda x, _: f'{int(x / 10_000)}万' if x >= 10_000 else str(int(x))
    ))
    ax.yaxis.set_major_formatter(plt.FuncFormatter(lambda y, _: f'{y:.0f}%'))
    fig.tight_layout()
    return fig


# ─── Web ───────────────────────────────────────────────────────────────────────

def _num(v, default: float = 0.0) -> float:
    return default if v is None else float(v)


def _web_calculate(gross, city_name, start_month, months, perf, bonus_mode_label, split,
                   hf_ee_pct, hf_er_pct, supp_pct, special,
                   stock_vest, stock_cost, stock_sale, stock_deferred, preferential,
                   entry="", years=3, bonus_next_year=False, prorate=True,
                   fixed_month=0, perf_month="", stock_start=0, stock_grants=0, stock_multiple=1.0) -> str:
    key = {cfg.name_cn: k for k, cfg in CITIES.items()}.get(city_name)
    if key is None:
        return "输入错误：城市无效。"
    supp = _num(supp_pct) / 100
    in_plan = bool(entry and str(entry).strip())
    fm = int(_num(fixed_month)) or None
    try:
        pm = _month_or_cny(str(perf_month)) if str(perf_month or "").strip() else None
    except ValueError:
        return "输入错误：年终奖发放月份要是 1–12，或者 cny（春节前）。"
    mult = _num(stock_multiple, 1.0) or 1.0
    single_fixed = fm or 12
    single_perf = 1 if pm == "cny" else (pm or single_fixed)
    inp = Inputs(
        gross=_num(gross), city=key, months=_num(months, 12), perf_months=_num(perf),
        bonus_mode={v: k for k, v in BONUS_MODES.items()}.get(bonus_mode_label, "auto"),
        bonus_split=bool(split),
        housing_ee=_num(hf_ee_pct, 7) / 100, housing_er=_num(hf_er_pct, 7) / 100,
        supp_ee=supp, supp_er=supp, special_deduction=_num(special),
        start_month=int(_num(start_month, 1)),
        stock_vest=_num(stock_vest) * (1.0 if in_plan else mult), stock_cost=_num(stock_cost),
        stock_sale=None if not stock_sale else float(stock_sale),
        stock_deferred=bool(stock_deferred), preferential=bool(preferential),
        fixed_pay_month=single_fixed, perf_pay_month=single_perf,
        perf_pay_note="春节前（1 月或 2 月，这里按 1 月算）" if pm == "cny" else "",
    )
    err = validate(inp)
    plan = None
    if not err and in_plan:
        try:
            plan = Plan(*parse_entry(str(entry)), years=int(_num(years, 3)),
                        bonus_next_year=bool(bonus_next_year), prorate=bool(prorate),
                        fixed_month=fm, perf_month=pm,
                        stock_start=int(_num(stock_start)) or None,
                        stock_grants=int(_num(stock_grants)) or None, stock_multiple=mult)
            err = validate_plan(plan)
        except ValueError as e:
            err = str(e)
    if err:
        return f"输入错误：{err}"
    if plan:
        return render_markdown(build_plan_report(project(inp, plan), plan, inp))
    return render_markdown(build_report(compute(inp)))


def build_gradio_app():
    gr = _import_gradio()
    city_names = [cfg.name_cn for cfg in CITIES.values()]

    with gr.Blocks(title="薪资计算器") as demo:
        gr.Markdown("# 薪资计算器\n工资 + 年终奖 + 股票 · 五险一金和个税逐项拆开 · 可按入职年月逐年推算 · 2026 年度基数")
        with gr.Tabs():
            with gr.TabItem("薪资计算"):
                with gr.Row():
                    gross = gr.Number(label="税前月薪（元）", value=30000, minimum=1)
                    city = gr.Dropdown(choices=city_names, value=CITIES["shanghai"].name_cn, label="城市")
                    start_month = gr.Number(label="入职月份（1 = 全年）", value=1,
                                            minimum=1, maximum=12, precision=0)
                with gr.Row():
                    months = gr.Number(label="固定薪月数（13 薪填 13）", value=12, minimum=12)
                    perf = gr.Number(label="绩效 / 浮动月数", value=0, minimum=0)
                    bonus_mode = gr.Radio(choices=list(BONUS_MODES.values()),
                                          value=BONUS_MODES["auto"], label="年终奖计税方式")
                    split = gr.Checkbox(label="第 13 薪起的固定部分和绩效分开发", value=False)
                with gr.Row():
                    hf_ee = gr.Number(label="基本公积金个人比例（%）", value=7, minimum=5, maximum=12)
                    hf_er = gr.Number(label="基本公积金公司比例（%）", value=7, minimum=5, maximum=12)
                    supp = gr.Number(label="补充公积金比例（%，仅上海 0~5）", value=0, minimum=0, maximum=5)
                    special = gr.Number(
                        label="每月专项附加扣除（元）", value=0, minimum=0,
                        info="住房租金、赡养老人、子女教育、个人养老金等，不确定填 0",
                    )
                with gr.Accordion("股票（股权激励）", open=False):
                    with gr.Row():
                        stock_vest = gr.Number(label="股票（元）", value=0, minimum=0,
                                               info="只算一年：当年归属的价值；逐年推算：每笔授予的价值")
                        stock_cost = gr.Number(label="出资（元）", value=0, minimum=0)
                        stock_sale = gr.Number(label="卖出总额（元，0 = 按归属价值）", value=0, minimum=0)
                    stock_deferred = gr.Checkbox(label="公司做了递延纳税备案（仅未上市公司）", value=False)
                with gr.Accordion("逐年推算与发放时间（填入职年月才逐年推算）", open=True):
                    preset_btn = gr.Button("填入智元的发放规则", size="sm")
                    with gr.Row():
                        entry = gr.Textbox(label="入职年月", placeholder="2027-03，留空 = 只算一年")
                        years = gr.Number(label="推算几年", value=3, minimum=1, maximum=10, precision=0)
                        bonus_next_year = gr.Checkbox(label="第 13 薪和年终奖在次年发", value=False)
                        prorate = gr.Checkbox(label="入职当年的第 13 薪和绩效按在职月数折算", value=True)
                    with gr.Row():
                        fixed_month = gr.Number(label="第 13 薪几月发（0 = 默认）", value=0,
                                                minimum=0, maximum=12, precision=0)
                        perf_month = gr.Textbox(label="年终奖几月发", placeholder="1–12，cny = 春节前，留空 = 同第 13 薪")
                    with gr.Row():
                        stock_start = gr.Number(label="股票第一笔年份（0 = 入职当年）", value=0, precision=0)
                        stock_grants = gr.Number(label="股票一共几笔（0 = 每年都有）", value=0, minimum=0, precision=0)
                        stock_multiple = gr.Number(label="归属时股价是授予价的几倍", value=1, minimum=0.01,
                                                   info="个税按归属日市值算")
                preferential = gr.Checkbox(
                    label=f"年终奖、股票单独计税政策 {POLICY_END} 后延续（按到期估算就取消勾选）",
                    value=True,
                )
                run_btn = gr.Button("计算", variant="primary")
                output = gr.Markdown()
                run_btn.click(
                    fn=_web_calculate,
                    inputs=[gross, city, start_month, months, perf, bonus_mode, split,
                            hf_ee, hf_er, supp, special,
                            stock_vest, stock_cost, stock_sale, stock_deferred, preferential,
                            entry, years, bonus_next_year, prorate,
                            fixed_month, perf_month, stock_start, stock_grants, stock_multiple],
                    outputs=output,
                )
                ag = PRESETS["agibot"]
                preset_btn.click(
                    fn=lambda: (ag["months"], ag["perf"], ag["split"], ag["bonus_next_year"],
                                ag["fixed_month"], ag["perf_month"], ag["stock_grants"], ag["years"],
                                CITIES[ag["city"]].name_cn),
                    inputs=[],
                    outputs=[months, perf, split, bonus_next_year, fixed_month, perf_month,
                             stock_grants, years, city],
                )

            with gr.TabItem("各城市税负曲线"):
                gr.Markdown("### 各城市税负对比\n（个税 + 五险一金个人部分）÷ 税前现金")
                with gr.Row():
                    chart_months = gr.Number(label="固定薪月数", value=12, minimum=12)
                    chart_perf = gr.Number(label="绩效月数", value=0, minimum=0)
                chart_btn = gr.Button("生成对比图", variant="primary")
                chart_output = gr.Plot(label="税负曲线")

                def _web_chart(base_m: float, perf_m: float):
                    import matplotlib
                    matplotlib.use('Agg')
                    return generate_tax_rate_figure(_num(perf_m), max(12.0, _num(base_m, 12)))

                chart_btn.click(fn=_web_chart, inputs=[chart_months, chart_perf], outputs=chart_output)
    return demo


def launch_gradio_app(host: str, port: int, share: bool, auth: str | None) -> None:
    try:
        demo = build_gradio_app()
    except ImportError:
        print("请先安装依赖: pip install gradio")
        sys.exit(1)
    auth_pair = tuple(auth.split(":", 1)) if auth and ":" in auth else None
    demo.queue().launch(server_name=host, server_port=port, share=share,
                        auth=auth_pair, show_error=True)


# ─── 交互 CLI ──────────────────────────────────────────────────────────────────

def ask(prompt: str, default: str = "") -> str:
    suffix = f" [dim](默认 {default})[/]" if default else ""
    return Prompt.ask(f"[bold cyan]  {prompt}[/]{suffix}", console=console, default=default,
                      show_default=False)


def ask_float(prompt: str, default: float | None = None) -> float:
    while True:
        raw = ask(prompt, "" if default is None else f"{default:g}")
        try:
            return float(raw)
        except ValueError:
            console.print("  [red]请输入有效数字[/]")


def ask_yes(prompt: str, default: bool = False) -> bool:
    raw = ask(f"{prompt}（y/n）", "y" if default else "n").strip().lower()
    return raw in ("y", "yes", "是")


def ask_city(default: str = "shanghai") -> str:
    console.print("  [bold]选择城市:[/]")
    keys = list(CITIES.keys())
    for i, (k, cfg) in enumerate(CITIES.items(), 1):
        mark = " [green]◀ 默认[/]" if k == default else ""
        console.print(f"    [cyan]{i}[/]  {cfg.name_cn}{mark}")
    while True:
        raw = ask("城市序号", str(keys.index(default) + 1))
        if raw.isdigit() and 1 <= int(raw) <= len(keys):
            return keys[int(raw) - 1]
        console.print(f"  [red]请输入 1-{len(keys)}[/]")


def ask_inputs() -> tuple[Inputs, Plan | None]:
    gross = ask_float("税前月薪（元）")
    pre = {}
    if ask_yes("套用智元的发放规则吗（15 薪：第 13 薪次年 1 月 10 日、年终奖春节前；股票每年一笔共 5 笔）",
               False):
        pre = PRESETS["agibot"]
    key = pre.get("city") or ask_city()
    cfg = CITIES[key]
    if pre:
        months, perf, split = pre["months"], pre["perf"], pre["split"]
    else:
        months = ask_float("固定薪月数（13 薪填 13）", 12.0)
        perf = ask_float("绩效 / 浮动月数（0 = 无）", 0.0)
        split = months > 12 and perf > 0 and ask_yes("第 13 薪起的固定部分和绩效分开发吗", False)
    mode_keys = list(BONUS_MODES)
    mode = "auto"
    if (months > 12 or perf > 0) and not pre:
        labels = "  ".join(f"{i}={v}" for i, v in enumerate(BONUS_MODES.values(), 1))
        raw = ask(f"年终奖计税方式（{labels}）", "1")
        mode = mode_keys[int(raw) - 1] if raw.isdigit() and 1 <= int(raw) <= 3 else "auto"
    ee = ask_float(f"基本公积金个人比例 %（{cfg.housing_min * 100:g}~{cfg.housing_max * 100:g}）",
                   cfg.housing_default * 100) / 100
    er = ask_float("基本公积金公司比例 %", ee * 100) / 100
    supp = 0.0
    if cfg.supp_max > 0:
        supp = ask_float(f"补充公积金比例 %（0~{cfg.supp_max * 100:g}，个人和公司相同）", 0.0) / 100
    special = ask_float("每月专项附加扣除合计（元）", 0.0)

    plan, start = None, 1
    has_lump = months > 12 or perf > 0
    fixed_m, perf_m = pre.get("fixed_month"), pre.get("perf_month")
    raw = ask("入职年月（如 2027-03，按年逐年推算；留空 = 只算一年）", "")
    if raw.strip():
        y, m = parse_entry(raw)
        nxt = bool(pre) or (has_lump and ask_yes("第 13 薪和年终奖在次年发吗", False))
        if nxt and not pre:
            fixed_m = int(ask_float("第 13 薪几月发", 1))
            perf_m = _month_or_cny(ask("年终奖几月发（1–12，cny = 春节前）", "cny"))
        prorate = not (has_lump and m > 1) or ask_yes("入职当年的第 13 薪和绩效按在职月数折算吗", True)
        plan = Plan(y, m, int(ask_float("推算几年", pre.get("years", 3))), nxt, prorate, fixed_m, perf_m)
    else:
        start = int(ask_float("入职月份（1 = 全年）", 1))

    vest = ask_float(f"{'每笔授予' if plan else '当年归属'}的股票价值（元，0 = 无）", 0.0)
    cost, sale, deferred = 0.0, None, False
    if vest > 0:
        mult = ask_float("归属时股价是授予价的几倍（个税按归属日市值算）", 1.0)
        cost = ask_float("这部分股票的出资（元）", 0.0)
        raw = ask("卖出总额（元，留空 = 按归属日市值）", "")
        sale = float(raw) if raw.strip() else None
        deferred = ask_yes("公司做了递延纳税备案吗（仅未上市公司）", False)
        if plan:
            plan.stock_start = int(ask_float("股票第一笔是哪一年", plan.entry_year))
            plan.stock_grants = int(ask_float("一共几笔（0 = 每年都有）", pre.get("stock_grants") or 0)) or None
            plan.stock_multiple = mult
        else:
            vest *= mult
    pref = ask_yes(f"年终奖、股票单独计税政策 {POLICY_END} 后会延续吗（不确定就按 y）", True)
    single_fixed = fixed_m or 12
    inp = Inputs(gross, key, months, perf, mode, split, ee, er, supp, supp, special, start,
                 vest, cost, sale, deferred, pref,
                 fixed_pay_month=single_fixed,
                 perf_pay_month=1 if perf_m == "cny" else (perf_m or single_fixed),
                 perf_pay_note="春节前（1 月或 2 月，这里按 1 月算）" if perf_m == "cny" else "")
    return inp, plan


def screen_calc() -> None:
    console.rule("[bold yellow]薪资计算[/]")
    try:
        inp, plan = ask_inputs()
    except (ValueError, IndexError) as e:
        console.print(f"  [red]输入有误，请重新开始：{e}[/]")
        return
    err = validate(inp) or (validate_plan(plan) if plan else None)
    if err:
        console.print(f"  [red]输入错误：{err}[/]")
        return
    console.print()
    if plan:
        render_rich(build_plan_report(project(inp, plan), plan, inp))
    else:
        render_rich(build_report(compute(inp)))


def screen_city_compare() -> None:
    console.rule("[bold yellow]各城市横向对比[/]")
    gross = ask_float("税前月薪（元）")
    months = max(12.0, ask_float("固定薪月数", 12.0))
    perf = ask_float("绩效月数", 0.0)
    special = max(0.0, ask_float("每月专项附加扣除合计（元）", 0.0))

    results = {k: compute(Inputs(gross, k, months, perf, special_deduction=special)) for k in CITIES}
    best = max(r["cash_net"] for r in results.values())
    table = Table(title=f"[bold]城市对比 · 月薪 {money(gross)} · {months:g} 薪 + {perf:g} 个月绩效[/]",
                  box=box.ROUNDED, header_style="bold magenta")
    for h in ("城市", "现金到手/年", "月均", "五险一金/月", "公积金/年", "现金 + 公积金", "个税 + 五险一金占比"):
        table.add_column(h, justify="center" if h == "城市" else "right")
    for key, cfg in CITIES.items():
        r = results[key]
        is_best = abs(r["cash_net"] - best) < 1
        burden = (r["salary_tax"] + r["bonus_tax"] + r["si_personal"]) / r["cash_gross"]
        table.add_row(
            f"[bold green]{cfg.name_cn} ★[/]" if is_best else cfg.name_cn,
            money(r["cash_net"]), money(r["cash_net"] / 12), money(r["si"].personal),
            f"[blue]{money(r['hf_account'])}[/]", money(r["cash_net"] + r["hf_account"]), pct(burden),
        )
    console.print()
    console.print(table)
    console.print("  [dim]· 公积金按各城市默认 7%；★ 是现金到手最多的城市。[/]")
    console.print()


def screen_tax_rate_chart() -> None:
    console.rule("[bold yellow]各城市税负曲线[/]")
    try:
        import matplotlib.pyplot as plt
    except ImportError:
        console.print("  [red]请先安装 matplotlib: pip install matplotlib[/]")
        return
    perf = ask_float("绩效月数（0 = 无）", 0.0)
    base = max(12.0, ask_float("固定薪月数", 12.0))
    console.print("  [dim]正在生成图表，请稍候…[/]")
    generate_tax_rate_figure(perf, base)
    plt.show()
    console.print()


def main() -> None:
    _ensure_rich()
    console.print()
    console.print(Panel.fit(
        "[bold yellow]  薪资计算器  [/]\n"
        "[dim]  工资 + 年终奖 + 股票 · 五险一金和个税逐项拆开 · 可按入职年月逐年推算 · 2026 年度基数  [/]",
        border_style="yellow", padding=(0, 2),
    ))
    while True:
        console.print()
        console.rule("[dim]主菜单[/]")
        console.print("  [cyan]1[/]  薪资计算（工资、年终奖、股票）")
        console.print("  [cyan]2[/]  各城市横向对比")
        console.print("  [cyan]3[/]  各城市税负曲线")
        console.print("  [cyan]4[/]  退出")
        console.print()
        choice = ask("选项", "1").strip()
        if choice == "1":
            screen_calc()
        elif choice == "2":
            screen_city_compare()
        elif choice == "3":
            screen_tax_rate_chart()
        elif choice in ("4", "q", "quit", "exit"):
            console.print("\n[dim]再见！[/]\n")
            break
        else:
            console.print("  [red]请输入 1–4[/]")


# ─── 命令行入口 ────────────────────────────────────────────────────────────────

def _month_or_cny(s: str) -> int | str:
    s = s.strip().lower()
    if s in ("cny", "春节", "春节前"):
        return "cny"
    return int(s)


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(
        description="薪资计算器：工资 + 年终奖 + 股票",
        epilog="预设：" + "；".join(f"{k} = {v['desc']}" for k, v in PRESETS.items()),
    )
    web = p.add_argument_group("Web")
    web.add_argument("--gradio", action="store_true", help="启动 Gradio Web 服务")
    web.add_argument("--host", default="0.0.0.0", help="Web 监听地址")
    web.add_argument("--port", type=int, default=7860, help="Web 端口")
    web.add_argument("--share", action="store_true", help="创建 Gradio 临时公网链接")
    web.add_argument("--auth", default=None, help="基础认证，格式 user:password")

    # 能被 --preset 覆盖的参数默认值写成 None，在 _resolve_args 里再定
    c = p.add_argument_group("直接计算（给了 --gross 就不进交互）")
    c.add_argument("--preset", choices=list(PRESETS), help="套用公司的发放规则；显式给的参数优先")
    c.add_argument("--gross", type=float, help="税前月薪")
    c.add_argument("--city", default=None, choices=list(CITIES), help="城市，默认 shanghai")
    c.add_argument("--months", type=float, default=None, help="固定薪月数，13 薪填 13，默认 12")
    c.add_argument("--perf", type=float, default=None, help="绩效 / 浮动月数，默认 0")
    c.add_argument("--split", action="store_true", default=None, help="第 13 薪起的固定部分和绩效分开发")
    c.add_argument("--bonus-mode", choices=list(BONUS_MODES), default="auto", help="年终奖计税方式")
    c.add_argument("--fixed-month", type=int, default=None,
                   help="第 13 薪起在几月发；只算一年时默认 12，次年发时默认 1")
    c.add_argument("--perf-month", type=_month_or_cny, default=None,
                   help="年终奖在几月发；cny = 春节前；默认同第 13 薪")
    c.add_argument("--hf", type=float, help="基本公积金个人比例 %%，默认 7")
    c.add_argument("--hf-er", type=float, help="基本公积金公司比例 %%，默认同个人")
    c.add_argument("--supp", type=float, default=0, help="补充公积金比例 %%（上海 0~5，个人和公司相同）")
    c.add_argument("--special", type=float, default=0, help="每月专项附加扣除合计")
    c.add_argument("--start-month", type=int, default=1, help="入职月份，默认 1（全年）")
    c.add_argument("--stock", type=float, default=0,
                   help="股票：只算一年时是当年归属的价值，逐年推算时是每笔授予的价值")
    c.add_argument("--stock-multiple", type=float, default=1.0,
                   help="归属时的股价是授予价的几倍，默认 1；个税按归属日市值算")
    c.add_argument("--stock-cost", type=float, default=0, help="这部分股票的出资")
    c.add_argument("--stock-sale", type=float, default=None, help="卖出总额，默认按归属日市值")
    c.add_argument("--stock-deferred", action="store_true", help="递延纳税备案（未上市公司）")
    c.add_argument("--no-preferential", action="store_true",
                   help=f"按单独计税政策到期（{POLICY_END} 后）估算")
    c.add_argument("--markdown", action="store_true", help="输出 Markdown 而不是终端表格")

    y = p.add_argument_group("逐年推算（给了 --entry 才生效）")
    y.add_argument("--entry", help="入职年月，如 2027-03")
    y.add_argument("--years", type=int, default=None, help="推算几年，默认 3（agibot 预设 6）")
    y.add_argument("--bonus-next-year", action="store_true", default=None,
                   help="第 13 薪起和年终奖在次年发，算进次年")
    y.add_argument("--no-prorate", action="store_true", help="入职当年的第 13 薪和绩效不按在职月数折算")
    y.add_argument("--stock-start", type=int, default=None, help="股票第一笔的年份，默认入职当年")
    y.add_argument("--stock-grants", type=int, default=None, help="股票一共几笔（每年一笔），默认每年都有")
    y.add_argument("--detail-year", type=int, help="展开哪一年的明细，默认典型的一年")
    return _resolve_args(p.parse_args())


def _resolve_args(a: argparse.Namespace) -> argparse.Namespace:
    pre = PRESETS[a.preset] if a.preset else {}
    defaults = dict(city="shanghai", months=12.0, perf=0.0, split=False, bonus_next_year=False,
                    years=3, fixed_month=None, perf_month=None, stock_grants=None)
    for name, default in defaults.items():
        if getattr(a, name) is None:
            setattr(a, name, pre.get(name, default))
    return a


def _inputs_from_args(a: argparse.Namespace, plan_mode: bool) -> Inputs:
    hf = None if a.hf is None else a.hf / 100
    fixed_m = a.fixed_month or 12
    if a.perf_month == "cny":
        perf_m, perf_note = 1, "春节前（1 月或 2 月，这里按 1 月算）"
    else:
        perf_m, perf_note = (a.perf_month or fixed_m), ""
    return Inputs(
        gross=a.gross, city=a.city, months=a.months, perf_months=a.perf,
        bonus_mode=a.bonus_mode, bonus_split=a.split,
        housing_ee=hf, housing_er=None if a.hf_er is None else a.hf_er / 100,
        supp_ee=a.supp / 100, supp_er=a.supp / 100, special_deduction=a.special,
        start_month=a.start_month,
        stock_vest=a.stock if plan_mode else a.stock * a.stock_multiple,   # 逐年推算时在 project 里乘倍数
        stock_cost=a.stock_cost, stock_sale=a.stock_sale, stock_deferred=a.stock_deferred,
        preferential=not a.no_preferential,
        fixed_pay_month=fixed_m, perf_pay_month=perf_m, perf_pay_note=perf_note,
    )


if __name__ == "__main__":
    args = _parse_args()
    if args.gradio:
        launch_gradio_app(args.host, args.port, args.share, args.auth)
    elif args.gross is not None:
        inp = _inputs_from_args(args, plan_mode=bool(args.entry))
        err = validate(inp)
        plan = None
        if not err and args.entry:
            try:
                plan = Plan(*parse_entry(args.entry), years=args.years,
                            bonus_next_year=args.bonus_next_year, prorate=not args.no_prorate,
                            fixed_month=args.fixed_month, perf_month=args.perf_month,
                            stock_start=args.stock_start, stock_grants=args.stock_grants,
                            stock_multiple=args.stock_multiple)
                err = validate_plan(plan)
            except ValueError as e:
                err = str(e)
        if err:
            print(f"输入错误：{err}")
            sys.exit(2)
        if plan:
            blocks = build_plan_report(project(inp, plan), plan, inp, args.detail_year)
        else:
            blocks = build_report(compute(inp))
        if args.preset:
            blocks[0].notes.insert(0, f"发放规则按预设 {args.preset}：{PRESETS[args.preset]['desc']}。")
        if args.markdown:
            print(render_markdown(blocks))
        else:
            _ensure_rich()
            render_rich(blocks)
    else:
        main()
