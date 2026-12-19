# 来财

上班赚钱实时看板：按秒显示今天赚了多少，顺手记存款、看市场。线上地址：**https://caozhijun.top/Lai-Cai/**

![收入](docs/income.webp)

<table><tr>
<td><img src="docs/savings.webp" alt="存款"></td>
<td><img src="docs/market.webp" alt="市场"></td>
</tr></table>

<p align="center"><img src="docs/mobile.webp" width="640" alt="手机上的收入、存款、市场（深色）"></p>

截图里是编的示例数据，市场页是真实行情。

## 三个页面

**收入**：默认按实际到手算。五险一金按城市基数，个税按累计预扣逐月算，第 13 薪、年终奖、股票按各自的到账日记，和工资条一致。
- 今日已赚按秒滚动，带上下班时间轴和下班倒计时；三个圆环是今日工时、本月工作日、今年到手进度。
- 累计、倒计时（发薪、年终奖、假期）、日历（法定节假日、调休、请假）、逐月到手（可以填实际到账逐项核对）、钱去哪了、逐年推算、计算明细；不常用的卡片可以关掉。
- 多个企业档案（现在的公司、谈着的 offer）；新加坡实习按新元和每日汇率算。

**存款**：每个账户单独记余额（人民币或新元），看每月存下多少和目标进度。
- 资产组成是桑基图，按分类或货币分；「展开看每个账户」弹出大图，手机上自动横过来。
- 账户分活钱、定期、股票、基金、待报销、待还款、欠款；常见的银行和支付按名字自动配图标。

**市场**：把公开的指数和宏观数据翻译成白话，不预测涨跌，也不给买卖建议。
- 8 个指数（A 股、港股、美股），利率、PMI、CPI、PPI、汇率、油价、两融；每张卡带近 10 年走势和一句「现在怎么理解」（固定规则写的，不经过 AI）。
- 颜色只表示涨跌：涨红跌绿，在高处还是低处写在灰色小标签里。

## 怎么用

打开网址，点右上角齿轮填月薪。手机上「添加到主屏幕」后像 App 一样全屏，没网也能用。

本地直接双击 `index.html`（本地打开没有登录同步和离线缓存），或者用独立窗口（需要 `pip install pywebview`，加 `--widget` 是置顶的小组件）：

```bash
python lai_cai.py
```

快捷键：`1` / `2` / `3` 切换到手 / 税前 / 全包，`H` 隐藏金额，`,` 打开设置。网址加 `?now=2026-11-30T15:05:39` 可以固定时间，方便截图。

## 怎么算

- **三种口径**：税前是合同月薪；到手是打到卡上的钱（扣掉个税和五险一金个人部分，不含公积金账户和股票）；全包是全年的到手 + 公积金账户（个人加公司）+ 股票税后，÷ 在职月数。
- 滚动的数字 = 所选口径的月金额 ÷ 当月工作日 ÷ 每天的有效工时，按秒累加。
- 法定节假日按国务院 2026、2027 年的放假安排，新加坡用人力部的公共假期；下一年公布后在 `js/app.js` 的 `HOLIDAY_DATA` 里加。
- 年终奖、股权激励的单独计税政策执行到 2027-12-31：之前可以选单独计税或并入综合所得（默认取税少的），2028 年起暂时全部并入。
- 没算调薪；以后年度的社保、公积金基数按 2026 年度估；请假只能按整天。结果仅供参考，以公司实际发放为准。

## 数据和隐私

- 档案和存款默认只存在本机浏览器里，可以导出、导入 JSON。
- 登录同步只开放给名单里的账号：在浏览器里用密码加密（PBKDF2 + AES-GCM）后才上传，服务器上只有密文，所以忘了密码找不回来。
- 家庭共享：两个账号都开启后，收入和存款自动互通，用 ECDH 端到端加密；停止共享就删掉服务器上的共享记录。
- 市场数据由浏览器直接取腾讯行情、东方财富的公开接口，存在本机；油价历史放在隔离的 iframe 里取。
- 服务端是主站仓库（AaronCaoZJ.github.io）的 Worker：`worker/src/laicai.js`。

## 开发

```
index.html            页面
css/style.css         样式（规范见 docs/design.md）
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

装依赖：

```bash
npm install
```

```bash
npx playwright install chromium
```

跑测试（推到 GitHub 时也会自动跑）：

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
