package top.caozhijun.laicai

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews
import java.util.Calendar

/**
 * 桌面小组件「今日已赚」。数据是网页交过来的（存在 SharedPreferences），这里只按 WidgetLogic 算、画。
 * 上班时每分钟刷新一次（闹钟用 RTC，不叫醒手机：屏幕关着时不刷，亮屏后马上补一次）；不上班时到下一个时刻再刷。
 */
class EarnWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = refresh(context)

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        when (intent.action) {
            ACTION_TICK, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> refresh(context)
        }
    }

    override fun onDisabled(context: Context) = schedule(context, null)

    companion object {
        const val ACTION_TICK = "top.caozhijun.laicai.TICK"
        const val PREFS = "widget"
        const val KEY = "data"

        fun save(context: Context, json: String) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
            refresh(context)
        }

        fun refresh(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, EarnWidget::class.java))
            if (ids.isEmpty()) { schedule(context, null); return }
            val data = WidgetLogic.parse(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null))
            val v = WidgetLogic.render(data, Calendar.getInstance())
            val rv = RemoteViews(context.packageName, R.layout.widget_earn)
            rv.setTextViewText(R.id.w_label, v.label)
            rv.setTextViewText(R.id.w_amount, v.amount)
            rv.setTextViewText(R.id.w_status, v.status)
            val open = PendingIntent.getActivity(
                context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            rv.setOnClickPendingIntent(R.id.w_root, open)
            manager.updateAppWidget(ids, rv)
            schedule(context, v.nextAt)
        }

        private fun schedule(context: Context, at: Long?) {
            val am = context.getSystemService(AlarmManager::class.java) ?: return
            val pi = PendingIntent.getBroadcast(
                context, 1, Intent(context, EarnWidget::class.java).setAction(ACTION_TICK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            if (at == null) { am.cancel(pi); return }
            // 能定准时的闹钟就定准时（每分钟整点跳一次）；系统不让就退一步，交给系统合并（可能晚几分钟）
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) am.setAndAllowWhileIdle(AlarmManager.RTC, at, pi)
            else am.setExactAndAllowWhileIdle(AlarmManager.RTC, at, pi)
        }
    }
}
