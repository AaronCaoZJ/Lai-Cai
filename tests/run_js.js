// 读 stdin 里的用例（JSON 数组），用 js/salary.js 算，结果写到 stdout。tests/parity.py 调用。
const path = require("path");
const S = require(path.join(__dirname, "..", "js", "salary.js"));

const pick = (r) => ({
  cash_net: r.cash_net, total_tax: r.total_tax, salary_tax: r.salary_tax, bonus_tax: r.bonus_tax,
  stock_tax: r.stock_tax, stock_net: r.stock_net, hf_account: r.hf_account, total_net: r.total_net,
  settle: r.settle, comp_tax: r.comp_tax, marginal: r.marginal, package: r.package,
  bonus_key: r.bonus ? r.bonus.key : null,
  monthly_net: r.monthly.map((x) => x.net), monthly_tax: r.monthly.map((x) => x.tax),
});

let buf = "";
process.stdin.on("data", (d) => (buf += d));
process.stdin.on("end", () => {
  const out = JSON.parse(buf).map((c) => {
    if (c.plan) {
      return S.project(c.inp, c.plan).map((row) => Object.assign(pick(row.r), {
        year: row.year, lapse_extra: row.lapse_extra,
      }));
    }
    return pick(S.compute(c.inp));
  });
  process.stdout.write(JSON.stringify(out));
});
