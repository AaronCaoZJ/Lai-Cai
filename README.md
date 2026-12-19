<div align="center">

<img src="icons/icon.svg" width="96" alt="来财的图标：顶着金币的小象">

# 来财

**上班赚钱实时看板**：按秒看今天赚了多少，顺手记存款、看市场

[**在线使用 →**](https://caozhijun.top/Lai-Cai/)

[![测试](https://github.com/AaronCaoZJ/Lai-Cai/actions/workflows/test.yml/badge.svg)](https://github.com/AaronCaoZJ/Lai-Cai/actions/workflows/test.yml)
![纯前端，打开就用](https://img.shields.io/badge/%E7%BA%AF%E5%89%8D%E7%AB%AF-%E6%89%93%E5%BC%80%E5%B0%B1%E7%94%A8-387aae)
![离线可用](https://img.shields.io/badge/%E7%A6%BB%E7%BA%BF%E5%8F%AF%E7%94%A8-PWA-5a9e6a)
![同步端到端加密](https://img.shields.io/badge/%E5%90%8C%E6%AD%A5-%E7%AB%AF%E5%88%B0%E7%AB%AF%E5%8A%A0%E5%AF%86-be6e52)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/income-dark.webp">
  <img src="docs/income-light.webp" alt="收入页：今日已赚按秒滚动，下面是累计和倒计时">
</picture>

<table>
<tr>
<td width="33%"><b>⏱ 按秒到账</b><br>今日已赚一秒一秒往上走，带上下班时间轴和下班倒计时；午休、晚饭不计薪</td>
<td width="33%"><b>🧾 和工资条对得上</b><br>五险一金按城市基数，个税按累计预扣逐月算，年终奖、股票按到账日单独算</td>
<td width="33%"><b>📅 懂放假</b><br>国务院的放假安排和调休、新加坡公共假期；请假扣不扣钱、年假还剩几天</td>
</tr>
<tr>
<td><b>🐷 存款一目了然</b><br>每个账户单独记，人民币、新元混着记；每月存下多少，离目标还差多少</td>
<td><b>📈 市场说人话</b><br>指数和宏观数据配近 10 年走势，一句话讲清现在是什么情况</td>
<td><b>🔒 数据在你手里</b><br>默认只存在本机；登录同步和家庭共享都是端到端加密</td>
</tr>
</table>

截图里是编的示例数据，市场页是真实行情。GitHub 用深色主题时，截图也是深色的。

## 收入

默认按**实际到手**算，所以年底每秒赚的比年初少，和工资条一致。支持北京、上海、深圳、杭州，以及按新元算的新加坡实习；可以建多个企业档案（现在的公司、谈着的 offer）来回切换。

- **累计和倒计时**：本月已赚、今年已到手、已缴个税、公积金账户；下次发薪、下一笔年终奖、下一个假期。
- **日历**：已上班、要上班、放假、补班、发薪日一眼看清，点一天就能标请假。
- **逐月到手**：最近 12 个月的柱状图，到账了才是深色；填上实际到账，和算的逐项对。
- **钱去哪了、逐年推算、计算明细**：税前怎么变成到手，几年下来一共拿多少，每一步怎么算的。

<table>
<tr>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/calendar-dark.webp"><img src="docs/calendar-light.webp" alt="日历：上班、放假、补班、请假和发薪日"></picture></td>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/monthly-dark.webp"><img src="docs/monthly-light.webp" alt="逐月到手：每月到手、个税和实际到账"></picture></td>
</tr>
</table>

## 存款

每个账户记自己的余额：活钱、定期、股票、基金、待报销、待还款、欠款。每月更新一次，就能看出存下了多少、占到手的几成、按现在的速度哪个月能到目标。常见的银行和支付按名字自动配图标。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/savings-dark.webp">
  <img src="docs/savings-light.webp" alt="存款页：存款合计、目标、每月变化和资产组成">
</picture>

资产组成可以按分类或货币分。点「展开看每个账户」弹出大图，每个账户一条，名字都写全；手机上会自动横过来。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/accounts-dark.webp">
  <img src="docs/accounts-light.webp" alt="资产组成的大图：总资产到各类再到每个账户">
</picture>

## 市场

把公开的市场和宏观数据翻译成白话，只解释数据是什么意思，不预测涨跌，也不给买卖建议。

- **8 个指数**：上证、沪深 300、创业板、科创 50、恒生、恒生科技、标普 500、纳斯达克。
- **钱松不松、经济冷不冷**：中美 10 年国债利率、LPR、M1、美联储利率；中国的 PMI、CPI、PPI，美国的 PMI、CPI、失业率。
- **汇率、油价和情绪**：美元兑人民币、布伦特原油、两融余额。
- 每张卡带近 10 年走势和一句「现在怎么理解」，由固定规则写出来，不经过 AI。颜色只表示涨跌：涨红跌绿。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/market-dark.webp">
  <img src="docs/market-light.webp" alt="市场页：今天的指数和钱松不松">
</picture>

## 手机上

在手机浏览器里打开，「添加到主屏幕」后像 App 一样全屏，没网也能用。

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/mobile-dark.webp">
  <img src="docs/mobile-light.webp" width="720" alt="手机上的收入、存款、市场">
</picture>
</p>

## 怎么算

| 口径 | 是什么 | 用来 |
| --- | --- | --- |
| 税前 | 合同上的月薪，没扣五险一金和个税，不含年终奖 | 和合同对 |
| 到手 | 打到卡上的钱：扣掉个税和五险一金个人部分，不含公积金账户和股票 | 日常看，和工资条对 |
| 全包 | 全年的到手 + 公积金账户（个人加公司）+ 股票税后，÷ 在职月数 | 比较两份工作的总待遇 |

- 滚动的数字 = 所选口径的月金额 ÷ 当月工作日 ÷ 每天的有效工时，按秒累加。
- 法定节假日按国务院 2026、2027 年的放假安排；下一年公布后在 `js/app.js` 的 `HOLIDAY_DATA` 里加。
- 年终奖、股权激励的单独计税政策执行到 2027-12-31：之前可以选单独计税或并入综合所得（默认取税少的），2028 年起暂时全部并入。
- 没算调薪；以后年度的社保、公积金基数按 2026 年度估；请假只能按整天。结果仅供参考，以公司实际发放为准。

## 数据和隐私

| | 存在哪 | 服务器看得到什么 |
| --- | --- | --- |
| 档案、存款 | 本机浏览器，可以导出、导入 JSON | 什么都不上传 |
| 登录同步 | 只开放给名单里的账号，用密码加密（PBKDF2 + AES-GCM）后上传 | 只有密文；忘了密码找不回来 |
| 家庭共享 | 两个账号都开启后，收入和存款自动互通（ECDH 端到端加密） | 只有公钥和密文；停止共享就删掉 |
| 市场数据 | 浏览器直接取腾讯行情、东方财富的公开接口，存在本机 | 不经过服务器 |

服务端是主站仓库（AaronCaoZJ.github.io）里的 Worker：`worker/src/laicai.js`。

## 开发

不需要构建：直接双击 `index.html` 就能用（本地打开没有登录同步和离线缓存），或者用独立窗口打开（需要 `pip install pywebview`，加 `--widget` 是置顶的小组件）：

```bash
python lai_cai.py
```

快捷键：`1` / `2` / `3` 切换到手 / 税前 / 全包，`H` 隐藏金额，`,` 打开设置。网址加 `?now=2026-11-30T15:05:39` 可以固定时间，方便截图。

```
index.html            页面
css/style.css         样式（字号、颜色、排版、动效的规范见 docs/design.md）
js/salary.js          计税引擎（浏览器和 Node 通用）
js/app.js             收入、存款：时间、节假日、累计、渲染、设置、档案
js/market.js          市场页：取数、缓存、「现在怎么理解」的规则
js/sync.js            登录同步和家庭共享：加密、接口
js/icons.js           Lucide 图标；js/accicons.js 是账户图标
sw.js                 离线缓存
salary_calculator.py  同一套算法的命令行 / Gradio 计算器（-h 看用法）
lai_cai.py            启动器（独立窗口 / 小组件）
tests/                对拍、浏览器测试、市场真实接口检查、登录同步测试
```

装依赖，再跑测试（推到 GitHub 时也会自动跑）：

```bash
npm install
```

```bash
npx playwright install chromium
```

```bash
npm test
```

- **对拍**（`tests/parity.py`）：`js/salary.js` 是从 `salary_calculator.py` 一一移植的，几百组随机输入同时跑两边，结果必须一致。改计税口径时两边一起改。
- **浏览器测试**（`tests/ui/run.js`）：时间用 `?now=` 固定，汇率和市场接口用假数据。只跑一项：`node tests/ui/run.js 节假日`。
- 市场页的真实接口检查（要联网）：`npm run test:market-live`。
- 登录同步（本地起 Worker 和 D1，不碰线上数据）：`LAICAI_WORKER_DIR=../AaronCaoZJ.github.io/worker npm run test:sync`。

**发布**：GitHub Pages 从 `main` 分支的根目录发布，主站的 Cloudflare Worker 把 caozhijun.top/Lai-Cai/ 转到这里。改了 `css/`、`js/` 里的文件后，要把 `index.html` 里所有 `?v=` 一起改掉，浏览器和离线缓存才会换成新版。

## 致谢

- 图标：[Lucide](https://lucide.dev)（ISC，许可声明见 `js/icons.js` 开头）。
- 账户图标（`js/accicons.js`）：[icongo / Bank Logos](https://github.com/jaywcjlove/icongo)（MIT）、[Simple Icons](https://simpleicons.org)（CC0 1.0）、[selfh.st/icons](https://github.com/selfhst/icons)（CC BY 4.0，花旗）、[Keyline Icons](https://github.com/keyline-icons/keyline-icons)（MIT，黄金）、[Material Symbols](https://fonts.google.com/icons)（Apache 2.0）；Trust Bank 取自它官网的标志。银行和支付的标志是各家公司的商标，这里只用来认出是哪个账户。
