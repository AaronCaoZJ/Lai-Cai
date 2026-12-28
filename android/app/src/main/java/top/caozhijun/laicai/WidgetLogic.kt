package top.caozhijun.laicai

import org.json.JSONObject
import java.util.Calendar
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

/**
 * 桌面小组件的计算：不依赖 Android，单元测试直接在电脑上跑。
 *
 * 网页（js/app.js 的 widgetPayload）每 15 秒、换口径、改设置时把数据交过来：
 *   label    主卡片的标题，比如「今日已赚 · 到手」
 *   private  隐私模式：金额换成圆点
 *   segs     计薪时段 [开始秒, 结束秒]（从当天 0 点算，已经扣掉午休、晚饭）
 *   off      合同上的下班时间（秒）；有加班时 segs 会延到加班结束
 *   breaks   午休、晚饭 {a, b, name}
 *   days     今天起 21 天：{d: "2026-12-28", rate: 每秒多少钱（0 = 不上班）, rest: 不上班时写什么}
 * 今日已赚 = 今天的 rate × 今天已经落在 segs 里的秒数，和网页主卡片同一个算法。
 */
data class Brk(val a: Int, val b: Int, val name: String)
data class Day(val d: String, val rate: Double, val rest: String)
data class WidgetData(
    val label: String,
    val private: Boolean,
    val segs: List<Pair<Int, Int>>,
    val off: Int,
    val breaks: List<Brk>,
    val days: List<Day>,
)

/** 小组件现在处在哪一段：决定圆环的颜色 */
enum class Phase { NONE, REST, BEFORE, WORK, BREAK, OFF }

/**
 * 小组件上要画的东西。
 * status 是没有倒计时时显示的那行字；countdownTo 不为空时改显示按秒跳的倒计时（系统的 Chronometer 自己跳，不用 app 醒着），
 * 格式是 countdownFmt（%s 换成剩下的时间）。nextAt 是下一次该重画的时间（毫秒，null = 不用定时刷新）。
 */
data class WidgetView(
    val label: String,
    val amount: String,
    val status: String,
    val nextAt: Long?,
    val phase: Phase = Phase.NONE,
    val progress: Float = 0f,          // 今天的计薪时段过了多少（0–1），画圆环
    val countdownTo: Long? = null,
    val countdownFmt: String = "%s",
)

object WidgetLogic {
    fun parse(json: String?): WidgetData? {
        if (json.isNullOrBlank()) return null
        return try {
            val o = JSONObject(json)
            val segs = o.getJSONArray("segs").let { a -> (0 until a.length()).map { val s = a.getJSONArray(it); s.getInt(0) to s.getInt(1) } }
            val breaks = o.optJSONArray("breaks")?.let { a ->
                (0 until a.length()).map { val b = a.getJSONObject(it); Brk(b.getInt("a"), b.getInt("b"), b.optString("name", "休息")) }
            } ?: emptyList()
            val days = o.getJSONArray("days").let { a ->
                (0 until a.length()).map { val d = a.getJSONObject(it); Day(d.getString("d"), d.optDouble("rate", 0.0), d.optString("rest", "")) }
            }
            WidgetData(o.optString("label", "今日已赚"), o.optBoolean("private", false), segs, o.optInt("off", segs.lastOrNull()?.second ?: 0), breaks, days)
        } catch (e: Exception) {
            null
        }
    }

    fun dayKey(c: Calendar): String =
        String.format(Locale.US, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))

    fun secOfDay(c: Calendar): Double =
        c.get(Calendar.HOUR_OF_DAY) * 3600.0 + c.get(Calendar.MINUTE) * 60 + c.get(Calendar.SECOND) + c.get(Calendar.MILLISECOND) / 1000.0

    /** 今天已经落在计薪时段里的秒数 */
    fun worked(segs: List<Pair<Int, Int>>, sec: Double): Double =
        segs.sumOf { (a, b) -> max(0.0, min(sec, b.toDouble()) - a) }

    fun money(v: Double): String = "¥" + String.format(Locale.US, "%,.2f", v)

    private fun hm(sec: Int): String = String.format(Locale.US, "%d:%02d", sec / 3600, sec / 60 % 60)

    /** now = 现在（按手机的时区）。返回要显示的字、圆环和下一次刷新的时间 */
    fun render(data: WidgetData?, now: Calendar): WidgetView {
        if (data == null) return WidgetView("今日已赚", "—", "打开来财同步一次", null)
        val day = data.days.find { it.d == dayKey(now) }
            ?: return WidgetView(data.label, "—", "打开来财更新数据", null)
        val sec = secOfDay(now)
        val ms = now.timeInMillis
        val midnight = (now.clone() as Calendar).apply {
            add(Calendar.DAY_OF_MONTH, 1); set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 1); set(Calendar.MILLISECOND, 0)
        }.timeInMillis
        val at = { s: Int -> ms + ((s - sec) * 1000).toLong() }   // 今天某个时刻（秒）对应的毫秒
        val total = data.segs.sumOf { (a, b) -> max(0, b - a) }.toDouble()
        val w = worked(data.segs, sec)
        val earned = day.rate * w
        val amount = if (data.private) "¥ ••••" else money(earned)
        val progress = if (total > 0) (w / total).toFloat().coerceIn(0f, 1f) else 0f

        if (day.rate <= 0 || data.segs.isEmpty()) {
            return WidgetView(data.label, amount, day.rest.ifBlank { "休息日" }, midnight, Phase.REST, 0f)
        }
        val st = data.segs.first().first
        val en = data.segs.last().second
        val brk = data.breaks.find { sec >= it.a && sec < it.b }
        // 下一分钟整（秒数对齐到 :00，再晚一秒），金额和圆环每分钟重画
        val nextMinute = ms + ((60 - sec % 60) * 1000).toLong() + 1000
        // 午休、晚饭一开始就切过去（不等下一分钟）
        val nextBreak = data.breaks.filter { it.a > sec }.minOfOrNull { it.a }?.let { at(it) + 1000 } ?: Long.MAX_VALUE
        return when {
            sec < st -> WidgetView(data.label, amount, "${hm(st)} 上班", at(st) + 1000, Phase.BEFORE, 0f, at(st), "距上班 %s")
            brk != null -> {
                val name = if (brk.name.contains("午休")) "午休" else if (brk.name.contains("晚饭")) "晚饭" else "休息"
                WidgetView(data.label, amount, "$name · ${hm(brk.b)} 继续", at(brk.b) + 1000, Phase.BREAK, progress, at(brk.b), "${name}还剩 %s")
            }
            sec < en -> {
                if (sec >= data.off) {
                    WidgetView(data.label, amount, "加班中", minOf(nextMinute, nextBreak, at(en) + 1000), Phase.WORK, progress, at(en), "加班还剩 %s")
                } else {
                    // 下班点落在晚饭里，就数到晚饭开始（和网页一样）
                    val b = if (en > data.off) data.breaks.find { it.a < data.off && data.off <= it.b } else null
                    val target = b?.a ?: data.off
                    WidgetView(data.label, amount, "上班中", minOf(nextMinute, nextBreak, at(target) + 1000), Phase.WORK, progress, at(target), "距下班 %s")
                }
            }
            else -> WidgetView(data.label, amount, "已下班", midnight, Phase.OFF, 1f)
        }
    }
}
