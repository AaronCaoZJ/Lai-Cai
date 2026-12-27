<div align="center">

<img src="icons/icon.svg" width="96" alt="来财的图标：顶着金币的小象">

# 来财

上班赚钱实时看板：按秒累计当天收入，附带存款记账和市场数据解读。纯静态页面，没有构建步骤，可以离线使用。

在线地址：**[caozhijun.top/Lai-Cai](https://caozhijun.top/Lai-Cai/)**

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/income-dark.webp">
  <img src="docs/income-light.webp" alt="收入页">
</picture>

<sub>截图是示例数据。</sub>

## 功能

**💰 收入**
- 按秒累计：所选口径的月金额 ÷ 当月工作日 ÷ 每天有效工时（扣掉午休、晚饭），可以设加班时段。
- 个税按累计预扣法逐月算；五险一金按城市基数上下限（北京、上海、深圳、杭州，2026 年度）。
- 第 13 薪、年终奖、股票归属按各自的到账日入账；年终奖可选单独计税或并入综合所得，默认取税少的。
- 法定节假日和调休（国务院 2026、2027 年安排）、新加坡公共假期；请假分年假、调休、病假、事假，哪几种扣工资可以设。
- 日历上每一天都能设：工作日请假或改成休息日（公司调休），休息日设加班或公司调班；年假、调休可以填每年几天（不填就不统计），算已休、已安排、还剩几天。
- 逐月到手图、实际到账逐项核对、逐年推算、计算明细。
- 多个企业档案；新加坡实习按新元和每日汇率折算。
- 家庭共享：两人今天、本月、今年的合计；点开对方那一行，看对方的税前总包、税后总包、公积金、个税、五险一金、综合税率（全年预计），和截至今天已入账的公积金、已缴个税。

**🏦 存款**
- 多账户、人民币和新元，按天记余额；类型有活钱、定期、股票、基金、待报销、待还款、欠款。
- 每月存下多少（只算前后两次都有记录的账户）、目标进度和按现在速度的预计达成月份。
- 资产组成桑基图：按分类、货币，或者展开到每个账户；常见银行和支付按名字匹配图标。

**📈 市场**
- 8 个指数（A 股、港股、美股），中美利率、LPR、M1、PMI、CPI、PPI、失业率，美元兑人民币、布伦特原油、两融余额，都带近 10 年走势。
- 每个指标写一句现在在什么位置（按固定规则生成，不经过 AI），名词解释和高了低了说明什么收在 ⓘ 里；颜色只表示涨跌（涨红跌绿）。

**🧰 其他**
- PWA：可以添加到主屏幕，Service Worker 离线缓存页面和脚本。
- 深浅色；总览卡片的底色随时段（清晨、白天、傍晚、夜里）变化；隐私模式模糊所有金额，模糊程度跟着字号走，大数字也看不出来。
- 快捷键：`1` / `2` / `3` 切换到手 / 税前 / 总包，`H` 隐私模式，`,` 设置；网址加 `?now=2026-11-30T15:05:39` 固定时间。

## 计算口径

| 口径 | 定义 |
| --- | --- |
| 税前 | 合同月薪，没扣五险一金和个税，不含奖金 |
| 到手 | 打到卡上的钱：扣掉个税和五险一金个人部分，不含公积金账户和股票 |
| 总包 | 税前总包 ÷ 在职月数，把奖金摊进每个月 |

- 总包是现金加奖金：税前总包 = 月薪 × 在职月数 + 奖金（第 13 薪、年终奖）+ 股票归属；税后总包 = 全年到手 + 股票税后。两个都不含公积金，公积金账户（个人和公司缴的）另算。
- 年终奖、股权激励的单独计税政策执行到 2027-12-31，2028 年起暂时全部并入综合所得；年终奖按实际发放的年份适用规则。
- 没算调薪；以后年度的社保、公积金基数按 2026 年度估；请假按整天算。结果仅供参考。

## 数据与加密

| 数据 | 存在哪 | 怎么保护 |
| --- | --- | --- |
| 档案、存款 | 浏览器 localStorage，可以导出、导入 JSON | 默认不上传 |
| 登录同步 | Cloudflare Worker + D1（主站仓库的 `worker/src/laicai.js`），只开放给白名单账号 | 浏览器里用 PBKDF2 派生密钥、AES-GCM 加密后才上传，服务器只存密文 |
| 家庭共享 | 同上；两个账号都开启后收入和存款互通 | ECDH 协商共享密钥，端到端加密，服务器只有公钥和密文 |
| 汇率、行情 | 浏览器直接请求公开接口（ExchangeRate-API、Frankfurter、腾讯行情、东方财富、新浪期货），缓存在本机 | 只能用 `<script>` 取的数据放在 `sandbox="allow-scripts"` 的 iframe 里取，只传回校验过的数字 |

## 架构

- 原生 HTML、CSS、JavaScript，没有框架和打包；GitHub Pages 托管，主站的 Cloudflare Worker 把 caozhijun.top/Lai-Cai/ 转到这里。
- 计税引擎 `js/salary.js` 是从 `salary_calculator.py` 逐个函数移植的，靠对拍测试保持两边结果一致。
- 字号、颜色、排版、动效的规范见 [docs/design.md](docs/design.md)。

```
index.html            页面
css/style.css         样式
js/salary.js          计税引擎（浏览器和 Node 通用）
js/app.js             收入、存款：时间、节假日、累计、渲染、设置、档案
js/market.js          市场：取数、缓存、解读规则
js/sync.js            登录同步和家庭共享：加密、接口
js/icons.js           Lucide 图标；js/accicons.js 是账户图标
sw.js                 Service Worker
salary_calculator.py  同一套算法的命令行 / Gradio 计算器（-h 看用法）
lai_cai.py            启动器：独立窗口，--widget 是置顶小组件（需要 pywebview）
tests/                对拍、浏览器测试、市场真实接口检查、登录同步测试
```

## 致谢

- [Lucide](https://lucide.dev)（ISC）：界面图标，许可声明见 `js/icons.js` 开头。
- 账户图标（`js/accicons.js`）：[icongo / Bank Logos](https://github.com/jaywcjlove/icongo)（MIT）、[Simple Icons](https://simpleicons.org)（CC0 1.0）、[selfh.st/icons](https://github.com/selfhst/icons)（CC BY 4.0，花旗）、[Keyline Icons](https://github.com/keyline-icons/keyline-icons)（MIT，黄金）、[Material Symbols](https://fonts.google.com/icons)（Apache 2.0）；Trust Bank 取自它官网的标志。银行和支付的标志是各家公司的商标，这里只用来认出是哪个账户。
