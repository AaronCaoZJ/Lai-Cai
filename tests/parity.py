#!/usr/bin/env python3
"""
JS 引擎（js/salary.js）和 Python 计算器（salary_calculator.py）对拍：同一批随机输入，两边结果必须一致。
用法: python tests/parity.py [用例数，默认 400]      需要 node。
"""
import json
import os
import random
import subprocess
import sys
from dataclasses import asdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import salary_calculator as S  # noqa: E402

FIELDS = ("cash_net", "total_tax", "salary_tax", "bonus_tax", "stock_tax", "stock_net", "hf_account",
          "total_net", "settle", "comp_tax", "marginal", "package")


def pick(r):
    d = {k: r[k] for k in FIELDS}
    d["bonus_key"] = r["bonus"]["key"] if r["bonus"] else None
    d["monthly_net"] = [x["net"] for x in r["monthly"]]
    d["monthly_tax"] = [x["tax"] for x in r["monthly"]]
    return d


def random_inputs(rng):
    city = rng.choice(list(S.CITIES))
    cfg = S.CITIES[city]
    ee = rng.choice([None, cfg.housing_min, cfg.housing_max, 0.06])
    supp = rng.choice([0, 0, cfg.supp_max]) if cfg.supp_max else 0
    gross = rng.choice([4000, 8000, 15000, 25000, 30000, 36348, 37731, 45000, 52000, 80000, 150000])
    gross += rng.choice([0, 0, rng.randint(1, 999)]) + rng.choice([0, 0.5])
    sale = rng.choice([None, None, 0, 200000])
    return S.Inputs(
        gross=gross, city=city, months=rng.choice([12, 13, 14, 15, 13.5]),
        perf_months=rng.choice([0, 0, 1, 2, 3, 0.83]),
        bonus_mode=rng.choice(list(S.BONUS_MODES)), bonus_split=rng.random() < 0.4,
        housing_ee=ee, housing_er=None if ee is None else rng.choice([ee, cfg.housing_min]),
        supp_ee=supp, supp_er=supp, special_deduction=rng.choice([0, 1500, 3000, 6000]),
        start_month=rng.choice([1, 1, 3, 7, 12]),
        stock_vest=rng.choice([0, 0, 50000, 150000, 1200000]), stock_cost=rng.choice([0, 0, 10000]),
        stock_sale=sale, stock_deferred=rng.random() < 0.2, preferential=rng.random() < 0.8,
        fixed_pay_month=rng.choice([12, 1, 6]), perf_pay_month=rng.choice([12, 1, 2]),
    )


def random_plan(rng):
    nxt = rng.random() < 0.6
    return S.Plan(
        entry_year=rng.choice([2025, 2026, 2027]), entry_month=rng.choice([1, 3, 7, 11]),
        years=rng.choice([1, 3, 6]), bonus_next_year=nxt, prorate=rng.random() < 0.8,
        fixed_month=rng.choice([None, 1, 12]),
        perf_month=rng.choice(["cny", None, 2]) if nxt else rng.choice([None, 12]),
        stock_start=rng.choice([None, 2028]), stock_grants=rng.choice([None, 5, 2]),
        stock_multiple=rng.choice([1.0, 3.0]),
    )


def close(a, b):
    if isinstance(a, list):
        return len(a) == len(b) and all(close(x, y) for x, y in zip(a, b))
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) < 1e-6 * max(1.0, abs(a))
    return a == b


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 400
    rng = random.Random(20261130)
    cases, expected = [], []
    while len(cases) < n:
        inp = random_inputs(rng)
        if S.validate(inp):
            continue
        if rng.random() < 0.35:
            plan = random_plan(rng)
            if (plan.stock_start or 0) and plan.stock_start < plan.entry_year or S.validate_plan(plan):
                continue
            rows = S.project(inp, plan)
            expected.append([dict(pick(x["r"]), year=x["year"], lapse_extra=x["lapse_extra"]) for x in rows])
            cases.append({"inp": asdict(inp), "plan": asdict(plan)})
        else:
            expected.append(pick(S.compute(inp)))
            cases.append({"inp": asdict(inp)})

    out = subprocess.run(["node", os.path.join(ROOT, "tests", "run_js.js")], input=json.dumps(cases),
                         capture_output=True, text=True, check=True).stdout
    got = json.loads(out)
    bad = 0
    for i, (c, e, g) in enumerate(zip(cases, expected, got)):
        es, gs = (e, g) if isinstance(e, list) else ([e], [g])
        for ei, gi in zip(es, gs):
            diff = {k: (ei[k], gi.get(k)) for k in ei if not close(ei[k], gi.get(k))}
            if diff:
                bad += 1
                if bad <= 5:
                    print(f"✗ 用例 {i}: {json.dumps(c, ensure_ascii=False)}")
                    for k, (a, b) in diff.items():
                        print(f"    {k}: python={a}  js={b}")
    total = sum(len(e) if isinstance(e, list) else 1 for e in expected)
    if bad:
        print(f"不一致 {bad} / {total}")
        sys.exit(1)
    print(f"✓ {n} 个用例（{total} 个年度结果）Python 和 JS 结果一致")


if __name__ == "__main__":
    main()
