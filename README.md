<div align="center">

<img src="icons/icon.svg" width="96" alt="来财图标">

# 来财

记录工资收入和存款的网页应用：按秒显示当天已赚的收入，按个税、五险一金规则计算到手现金，并提供存款记账和市场数据。

纯静态页面，无需构建，支持离线使用。

[在线使用](https://caozhijun.top/Lai-Cai/)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/income-dark.webp">
  <img src="docs/income-light.webp" alt="收入页截图">
</picture>

<sub>截图使用示例数据。</sub>

## 功能

### 收入

- 按秒累计当天收入：所选口径的月金额 ÷ 当月工作日 ÷ 每天有效工时（扣除午休、晚饭），支持设置加班时段。
- 个税按累计预扣法逐月计算；五险一金按城市缴费基数上下限计算（北京、上海、深圳、杭州，2026 年度）。
- 第 13 薪、年终奖、股票归属按各自的到账日入账；年终奖可选单独计税或并入综合所得，默认取税少的一种。
- 内置法定节假日和调休安排（国务院 2026、2027 年）及新加坡公共假期。
- 日历可逐日设置：工作日请假（年假、调休、病假、事假）或改为休息日，休息日设为加班或公司调班；可填写每年年假、调休天数，统计已休、已安排和剩余天数。
- 逐月到手图表、实际到账逐项核对、逐年推算、计算明细。
- 支持多个企业档案；新加坡实习按新元和每日汇率折算。
- 家庭共享：显示两人今天、本月、今年的合计，可展开查看对方的税前总包、税后总包、公积金账户、个税、五险一金和综合税率。

### 存款

- 多账户，支持人民币和新元，按日期记录余额；账户类型包括活钱、定期、股票、基金、待报销、待还款、欠款。
- 每月存下金额（只计算前后两次都有记录的账户）、存款目标进度和预计达成月份。
- 资产组成桑基图，可按分类、货币或单个账户展开；常见银行和支付平台自动匹配图标。

### 市场

- 8 个股票指数（A 股、港股、美股）；中美国债利率、LPR、M1、PMI、CPI、PPI、美国失业率；美元兑人民币、布伦特原油、两融余额。均附近 10 年走势。
- 每个指标附一句当前位置的说明，由固定规则生成；名词解释放在 ⓘ 中。涨跌按红涨绿跌显示。

### 其他

- PWA：可添加到主屏幕，Service Worker 离线缓存页面和脚本。
- 浅色、深色主题；隐私模式模糊所有金额。
- 快捷键：`1` / `2` / `3` 切换到手 / 税前 / 总包，`H` 隐私模式，`,` 打开设置。
- 网址参数 `?now=2026-11-30T15:05:39` 可固定当前时间，用于演示和测试。

## 快速开始

直接打开[在线版本](https://caozhijun.top/Lai-Cai/)，数据保存在浏览器本地。

本地运行：

```bash
git clone https://github.com/AaronCaoZJ/Lai-Cai.git
```

```bash
cd Lai-Cai && python3 -m http.server 8000
```

然后访问 http://localhost:8000 。

桌面窗口（需要 `pip install pywebview`）：

```bash
python3 lai_cai.py
```

`--widget` 打开置顶小窗口，只显示今日已赚；`--browser` 改用浏览器打开。

命令行计算器（同一套计税算法，可选依赖 rich、gradio、matplotlib）：

```bash
python3 salary_calculator.py -h
```

### Android 应用（含桌面小组件）

`android/` 是一个 Android 外壳：全屏打开在线版本，网页更新不用重装；另带一个「今日已赚」桌面小组件。

- 小组件 2×2：中间一圈是今天的工时进度（上班青到蓝、午休琥珀、下班绿），圈里是今日已赚和倒计时（距下班、午休还剩、距上班）。
- 金额和圆环按网页交来的数据计算（今天起 21 天每天的计薪时段和每秒金额），和主卡片同一个算法，上班时每分钟刷新；倒计时用系统的计时器，按秒跳，不依赖 app 在后台。超过 21 天没打开 app，会提示打开更新。
- 部分国产系统默认不让被关掉的 app 在后台定时刷新：需要在系统设置里允许来财「自启动」、省电策略设为「无限制」。
- 网页只在 app 里才向 `LaiCaiAndroid` 发数据。这个对象只放进来源为 `https://caozhijun.top` 的主页面，市场页沙箱 iframe 拿不到。
- 浏览器里的档案不会自动进 app：在浏览器里「导出全部档案」，再到 app 里导入；或者登录同步。

编译需要 JDK 17+、Android SDK（platform 35）和 Gradle 8.x：

```bash
cd android && gradle assembleRelease
```

设置环境变量 `LAICAI_KEYSTORE`（密钥库路径）、`LAICAI_KEYSTORE_PASSWORD`、`LAICAI_KEY_ALIAS`（默认 `laicai`）时用该密钥签名，否则用调试签名。覆盖安装需要每次使用同一个密钥库。

## 计算口径

顶部切换的三个口径决定「今日已赚」「本月已赚」按什么金额累计：

| 口径 | 定义 |
| --- | --- |
| 税前 | 当月月薪，未扣五险一金和个税，不含奖金 |
| 到手 | 当月月薪的到手现金：扣除个税和五险一金个人部分，不含奖金 |
| 总包 | 税前总包 ÷ 在职月数，奖金和股票平摊到每个月 |

页面上的用词：

| 用词 | 含义 |
| --- | --- |
| 月薪 | 合同月薪，税前 |
| 奖金 | 第 13 薪和年终奖 |
| 到手现金 | 实际打到卡上的金额：月薪和奖金扣除个税和五险一金个人部分；不含公积金和股票 |
| 税前总包 | 月薪 × 在职月数 + 奖金 + 股票归属，不含公积金 |
| 税后总包 | 到手现金 + 股票税后，不含公积金 |
| 公积金账户 | 个人和公司缴纳的公积金合计，单独统计；从工资中扣除的部分记为「公积金（个人）」 |
| 个税 | 月薪和奖金的个税；股票归属的个税记为「股票个税」，两者之和为「个税合计」 |
| 今年已到手、今年已缴个税 | 已经到账的部分：月薪按发薪日，奖金按发放日 |
| 预计累计 | 截至今天应得的部分，包括本月按天累计、尚未发放的金额 |
| 全年预计 | 全年合计 |

- 年终奖、股权激励单独计税政策执行至 2027-12-31，2028 年起按并入综合所得计算；年终奖按实际发放年份适用规则。
- 未考虑调薪；以后年度的社保、公积金基数按 2026 年度估算；请假按整天计算。计算结果仅供参考。

## 数据与隐私

| 数据 | 存储位置 | 保护方式 |
| --- | --- | --- |
| 档案、存款 | 浏览器 localStorage，可导出、导入 JSON | 默认不上传 |
| 登录同步 | Cloudflare Worker + D1（主站仓库的 `worker/src/laicai.js`），仅对白名单账号开放 | 浏览器内用 PBKDF2 派生密钥、AES-GCM 加密后上传，服务器只保存密文 |
| 家庭共享 | 同上，双方都开启后共享收入和存款 | ECDH 协商共享密钥，端到端加密，服务器只保存公钥和密文 |
| 汇率、行情 | 浏览器直接请求公开接口（ExchangeRate-API、Frankfurter、腾讯行情、东方财富、新浪期货），缓存在本地 | 需要用 `<script>` 获取的数据在 `sandbox="allow-scripts"` 的 iframe 中请求，只传回校验过的数字 |

## 项目结构

原生 HTML、CSS、JavaScript，不依赖框架和打包工具。部署在 GitHub Pages，由主站的 Cloudflare Worker 转发到 caozhijun.top/Lai-Cai/。

```
index.html            页面
css/style.css         样式
js/salary.js          计税引擎（浏览器和 Node 通用）
js/app.js             收入、存款：时间、节假日、累计、渲染、设置、档案
js/market.js          市场：取数、缓存、指标说明
js/sync.js            登录同步和家庭共享：加密、接口
js/icons.js           界面图标；js/accicons.js 为账户图标
sw.js                 Service Worker
salary_calculator.py  命令行 / Gradio 计算器
lai_cai.py            桌面启动器（pywebview）
android/              Android 外壳和「今日已赚」桌面小组件（Kotlin）
tests/                对拍测试、浏览器测试、行情接口检查、同步测试
docs/design.md        字号、颜色、排版、动效规范
```

`js/salary.js` 由 `salary_calculator.py` 逐函数移植，通过对拍测试保证两边结果一致。

## 开发

```bash
npm install && npx playwright install chromium
```

```bash
npm test
```

`npm test` 运行 Python 与 JS 计税对拍（`test:parity`）和 Playwright 浏览器测试（`test:ui`）。其他测试：

- `cd android && gradle testDebugUnitTest`：小组件计算的单元测试。

- `npm run test:market-live`：请求真实行情接口，检查返回格式。
- `LAICAI_WORKER_DIR=<主站仓库>/worker npm run test:sync`：用 wrangler 在本地运行 Worker 和 D1，测试登录同步和家庭共享；未设置该变量时跳过。

修改 CSS 或 JS 后，需要同步更新 `index.html` 中所有 `?v=` 版本号。

## 致谢

- [Lucide](https://lucide.dev)（ISC）：界面图标，许可声明见 `js/icons.js` 开头。
- 账户图标（`js/accicons.js`）：[icongo / Bank Logos](https://github.com/jaywcjlove/icongo)（MIT）、[Simple Icons](https://simpleicons.org)（CC0 1.0）、[selfh.st/icons](https://github.com/selfhst/icons)（CC BY 4.0，花旗）、[Keyline Icons](https://github.com/keyline-icons/keyline-icons)（MIT，黄金）、[Material Symbols](https://fonts.google.com/icons)（Apache 2.0）；Trust Bank 图标取自其官网。各银行和支付平台的标志为其所有者的商标，此处仅用于识别账户。
