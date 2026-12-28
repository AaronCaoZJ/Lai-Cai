package top.caozhijun.laicai

import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.SweepGradient
import kotlin.math.cos
import kotlin.math.sin

/**
 * 小组件中间那一圈：今天的计薪时段过了多少（和网页主卡片「今日工时」那一圈一个意思）。
 * 底下一圈淡色的轨道，上面一段渐变的进度，头上一颗发光的小圆点。颜色按现在处在哪一段换：
 * 上班青到蓝、午休琥珀、下班绿、休息日只有轨道。
 */
object RingPainter {
    data class Colors(val track: Int, val from: Int, val to: Int, val glow: Int)

    fun colors(phase: Phase, night: Boolean): Colors {
        val track = if (night) Color.argb(40, 255, 255, 255) else Color.argb(120, 255, 255, 255)
        return when (phase) {
            Phase.BREAK -> if (night) Colors(track, 0xFFE9C58B.toInt(), 0xFFD9A35A.toInt(), 0xFFFFE2B0.toInt())
                           else Colors(track, 0xFFF0B45A.toInt(), 0xFFD9822B.toInt(), 0xFFFFD08A.toInt())
            Phase.OFF -> if (night) Colors(track, 0xFFAEC3A6.toInt(), 0xFF8FC3B5.toInt(), 0xFFD6F0E2.toInt())
                         else Colors(track, 0xFF3FB39B.toInt(), 0xFF1F9688.toInt(), 0xFFA6F0DC.toInt())
            else -> if (night) Colors(track, 0xFFAEC3A6.toInt(), 0xFFA8B9D1.toInt(), 0xFFE6EEFF.toInt())
                    else Colors(track, 0xFF1F9688.toInt(), 0xFF5267B8.toInt(), 0xFFFFFFFF.toInt())
        }
    }

    fun draw(size: Int, progress: Float, phase: Phase, night: Boolean): Bitmap {
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val col = colors(phase, night)
        val stroke = size * 0.07f
        val pad = stroke * 1.2f
        val r = RectF(pad, pad, size - pad, size - pad)
        val cx = size / 2f
        val cy = size / 2f
        val radius = (size - 2 * pad) / 2f

        val track = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = stroke; color = col.track }
        c.drawArc(r, 0f, 360f, false, track)

        val p = progress.coerceIn(0f, 1f)
        if (p <= 0f || phase == Phase.REST || phase == Phase.NONE) return bmp
        val sweep = 360f * p
        // 渐变顺时针从 12 点钟方向开始。起点的圆头会伸到 12 点钟前面一点，渐变在那里首尾相接，
        // 所以把渐变的起点再往前挪一个圆头的角度，圆头用的是起点的颜色
        val cap = Math.toDegrees((stroke / 2f / radius).toDouble()).toFloat() * 1.6f
        val span = (sweep + cap) / 360f
        val grad = SweepGradient(cx, cy, intArrayOf(col.from, col.from, col.to, col.to), floatArrayOf(0f, cap / 360f, span.coerceIn(0.02f, 0.999f), 1f))
        grad.setLocalMatrix(Matrix().apply { setRotate(-90f - cap, cx, cy) })
        val arc = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; strokeWidth = stroke; strokeCap = Paint.Cap.ROUND; shader = grad
        }
        c.drawArc(r, -90f, sweep, false, arc)

        // 进度头上的小圆点：先画一圈柔光，再画实心点
        val ang = Math.toRadians((-90f + sweep).toDouble())
        val hx = cx + radius * cos(ang).toFloat()
        val hy = cy + radius * sin(ang).toFloat()
        val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = col.glow; alpha = 150; maskFilter = BlurMaskFilter(stroke * 0.9f, BlurMaskFilter.Blur.NORMAL) }
        c.drawCircle(hx, hy, stroke * 0.75f, glow)
        val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
        c.drawCircle(hx, hy, stroke * 0.32f, dot)
        return bmp
    }
}
