package expo.modules.dovokeyboard

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import org.json.JSONObject
import java.io.File

/** Android home-screen widget displaying live waiting-agent count and top thread (#48). */
class DovoTasksWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    val summary = readSummary(context)
    for (widgetId in appWidgetIds) {
      val views = RemoteViews(context.packageName, R.layout.dovo_tasks_widget)
      val headline = if (summary.waiting > 0) "${summary.waiting} need you" else "Dovo · All clear"
      views.setTextViewText(R.id.dovo_widget_headline, headline)
      views.setTextViewText(R.id.dovo_widget_subtitle, summary.subtitle)

      val targetUri = if (summary.waiting > 0) "dovo://agents" else "dovo://new"
      val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse(targetUri)).apply {
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      val pending = PendingIntent.getActivity(
        context,
        widgetId,
        openIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      views.setOnClickPendingIntent(R.id.dovo_widget_root, pending)
      appWidgetManager.updateAppWidget(widgetId, views)
    }
  }

  private data class WidgetSummary(val waiting: Int, val subtitle: String)

  private fun readSummary(context: Context): WidgetSummary {
    return runCatching {
      val file = File(context.filesDir, "dovo-keyboard/catalog.json")
      if (!file.exists()) return WidgetSummary(0, "Tap to start a new thread")
      val json = JSONObject(file.readText())
      val attention = json.optJSONArray("attentionItems")
      val waiting = attention?.length() ?: 0
      if (waiting > 0) {
        val top = attention?.optJSONObject(0)
        val title = top?.optString("threadTitle").orEmpty().ifBlank {
          top?.optString("title").orEmpty()
        }
        return WidgetSummary(waiting, title.ifBlank { "Open Dovo Studio" })
      }
      val recent = json.optJSONArray("recentThreads")
      val firstRecent = recent?.optJSONObject(0)?.optString("title").orEmpty()
      WidgetSummary(0, firstRecent.ifBlank { "Tap to start a new thread" })
    }.getOrDefault(WidgetSummary(0, "Tap to open Dovo Studio"))
  }
}
