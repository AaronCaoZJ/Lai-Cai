package top.caozhijun.laicai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar

class WidgetLogicTest {
    // 和网页测试同一组数：09:30–12:00、13:30–18:30，每秒 ¥0.0335
    private val json = """{"v":1,"label":"今日已赚 · 到手","private":false,"segs":[[34200,43200],[48600,66600]],"off":66600,
        "breaks":[{"a":43200,"b":48600,"name":"午休"}],
        "days":[{"d":"2026-12-08","rate":0.0335,"rest":""},{"d":"2026-12-12","rate":0,"rest":"休息日"}]}"""

    private fun at(y: Int, m: Int, d: Int, h: Int, mi: Int, s: Int = 0): Calendar =
        Calendar.getInstance().apply { clear(); set(y, m - 1, d, h, mi, s) }

    @Test fun earnedFollowsWorkedSeconds() {
        val data = WidgetLogic.parse(json)!!
        val v = WidgetLogic.render(data, at(2026, 12, 8, 15, 5, 39))
        // 上午 9000 秒 + 下午 13:30–15:05:39 共 5739 秒
        assertEquals(WidgetLogic.money(0.0335 * (9000 + 5739)), v.amount)
        assertEquals("今日已赚 · 到手", v.label)
        assertEquals("上班中 · 距下班 3:25", v.status)
        // 上班时下一分钟整刷新
        val next = Calendar.getInstance().apply { timeInMillis = v.nextAt!! }
        assertEquals(6, next.get(Calendar.MINUTE)); assertEquals(1, next.get(Calendar.SECOND))
    }

    @Test fun lunchBeforeAndAfter() {
        val data = WidgetLogic.parse(json)!!
        val lunch = WidgetLogic.render(data, at(2026, 12, 8, 12, 40))
        assertEquals(WidgetLogic.money(0.0335 * 9000), lunch.amount)
        assertEquals("午休中 · 13:30 继续", lunch.status)
        assertEquals("还没上班 · 9:30 上班", WidgetLogic.render(data, at(2026, 12, 8, 8, 0)).status)
        val off = WidgetLogic.render(data, at(2026, 12, 8, 19, 0))
        assertEquals("已下班", off.status)
        assertEquals(WidgetLogic.money(0.0335 * 27000), off.amount)
    }

    @Test fun restDayPrivacyAndStale() {
        val data = WidgetLogic.parse(json)!!
        val sat = WidgetLogic.render(data, at(2026, 12, 12, 10, 0))
        assertEquals("休息日", sat.status); assertEquals("¥0.00", sat.amount)
        val priv = WidgetLogic.render(data.copy(private = true), at(2026, 12, 8, 15, 0))
        assertTrue(priv.amount.contains("•"))
        assertEquals("打开来财更新数据", WidgetLogic.render(data, at(2027, 2, 1, 10, 0)).status)
        assertEquals("打开来财同步一次", WidgetLogic.render(null, at(2026, 12, 8, 10, 0)).status)
        assertNull(WidgetLogic.parse("not json"))
    }
}
