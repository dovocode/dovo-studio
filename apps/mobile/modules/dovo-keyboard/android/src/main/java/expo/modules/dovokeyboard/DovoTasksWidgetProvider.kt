package expo.modules.dovokeyboard

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject

/** Android home-screen widget with the waiting and working counts, the top thread, and quick actions (#48). */
class DovoTasksWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    val summary = readSummary(context)
    for (widgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, widgetId, summary)
    }
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: Bundle,
  ) {
    updateWidget(context, appWidgetManager, appWidgetId, readSummary(context))
  }

  private fun updateWidget(
    context: Context,
    appWidgetManager: AppWidgetManager,
    widgetId: Int,
    summary: WidgetSummary,
  ) {
    val views = RemoteViews(context.packageName, R.layout.dovo_tasks_widget)
    val status = summary.status
    views.setTextViewText(R.id.dovo_widget_status, status.label(summary.count))
    views.setTextColor(R.id.dovo_widget_status, Color.parseColor(status.textColor))
    views.setInt(R.id.dovo_widget_status, "setBackgroundResource", status.pill)
    views.setTextViewText(R.id.dovo_widget_title, summary.title)
    views.setTextViewText(R.id.dovo_widget_context, summary.context)

    // Widgets placed before the two-row layout keep their one-row height.
    val height = appWidgetManager.getAppWidgetOptions(widgetId)
      .getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
    val detail = if (height in 1 until FULL_LAYOUT_HEIGHT_DP) View.GONE else View.VISIBLE
    views.setViewVisibility(R.id.dovo_widget_context, detail)
    views.setViewVisibility(R.id.dovo_widget_actions, detail)

    views.setOnClickPendingIntent(
      R.id.dovo_widget_root,
      openLink(context, widgetId, 0, summary.link),
    )
    views.setOnClickPendingIntent(
      R.id.dovo_widget_quick_ai,
      openLink(context, widgetId, 1, "dovo://quick-ai"),
    )
    views.setOnClickPendingIntent(
      R.id.dovo_widget_new_thread,
      openLink(context, widgetId, 2, NEW_THREAD_LINK),
    )
    appWidgetManager.updateAppWidget(widgetId, views)
  }

  private fun openLink(context: Context, widgetId: Int, slot: Int, link: String): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    return PendingIntent.getActivity(
      context,
      widgetId * 4 + slot,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private enum class WidgetStatus(val pill: Int, val textColor: String) {
    WAITING(R.drawable.dovo_widget_pill_warning, "#E2B254"),
    RUNNING(R.drawable.dovo_widget_pill_accent, "#76BEE9"),
    CLEAR(R.drawable.dovo_widget_pill_success, "#71D29D");

    fun label(count: Int): String = when (this) {
      WAITING -> "$count need you"
      RUNNING -> "$count working"
      CLEAR -> "All clear"
    }
  }

  private data class WidgetSummary(
    val status: WidgetStatus,
    val count: Int,
    val title: String,
    val context: String,
    val link: String,
  )

  private fun readSummary(context: Context): WidgetSummary {
    return runCatching {
      val raw = DovoKeyboardStore.readText(context, DovoKeyboardStore.FILE_CATALOG)
      if (!raw.isNullOrBlank()) summarize(JSONObject(raw)) else EMPTY_SUMMARY
    }.getOrDefault(EMPTY_SUMMARY)
  }

  private fun summarize(catalog: JSONObject): WidgetSummary {
    val attention = catalog.objects("attentionItems")
    val threads = catalog.objects("recentThreads")
    val running = threads.filter { it.optString("status") == "running" }

    attention.firstOrNull()?.let { top ->
      return WidgetSummary(
        status = WidgetStatus.WAITING,
        count = attention.size,
        title = top.optString("title").ifBlank { "Open Dovo Studio" },
        context = joined(top.optString("threadTitle"), top.optString("machineName")),
        link = "dovo://agents",
      )
    }
    running.firstOrNull()?.let { top ->
      val runtimeId = Uri.encode(top.optString("runtimeId"))
      val threadId = Uri.encode(top.optString("id"))
      return WidgetSummary(
        status = WidgetStatus.RUNNING,
        count = running.size,
        title = top.optString("title"),
        context = joined(top.optString("projectName"), top.optString("machineName")),
        link = "dovo://thread/$runtimeId/$threadId",
      )
    }
    val latest = threads.firstOrNull() ?: return EMPTY_SUMMARY
    return EMPTY_SUMMARY.copy(
      title = latest.optString("title"),
      context = joined(latest.optString("projectName"), latest.optString("machineName")),
    )
  }

  private fun JSONObject.objects(name: String): List<JSONObject> {
    val items = optJSONArray(name) ?: JSONArray()
    return (0 until items.length()).mapNotNull { items.optJSONObject(it) }
  }

  private fun joined(vararg parts: String): String =
    parts.filter { it.isNotBlank() }.joinToString(" · ")

  private companion object {
    const val NEW_THREAD_LINK = "dovo://launch"

    /** Height the header, thread, and action rows need together. */
    const val FULL_LAYOUT_HEIGHT_DP = 120

    val EMPTY_SUMMARY = WidgetSummary(
      status = WidgetStatus.CLEAR,
      count = 0,
      title = "Ready for a new thread",
      context = "Tap to start",
      link = NEW_THREAD_LINK,
    )
  }
}
