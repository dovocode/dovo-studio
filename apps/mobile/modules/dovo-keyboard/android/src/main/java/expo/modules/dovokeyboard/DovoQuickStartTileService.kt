package expo.modules.dovokeyboard

import android.annotation.TargetApi
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import org.json.JSONObject
import java.io.File

/** Android Quick Settings tile showing live waiting count ("N need you") or launching a new thread (#48). */
@TargetApi(Build.VERSION_CODES.N)
class DovoQuickStartTileService : TileService() {
  private fun cachedWaitingCount(): Int {
    return runCatching {
      val file = File(filesDir, "dovo-keyboard/catalog.json")
      if (!file.exists()) return 0
      val json = JSONObject(file.readText())
      json.optJSONArray("attentionItems")?.length() ?: 0
    }.getOrDefault(0)
  }

  override fun onStartListening() {
    super.onStartListening()
    val waiting = cachedWaitingCount()
    qsTile?.apply {
      state = if (waiting > 0) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
      label = if (waiting > 0) "$waiting need you" else "Dovo Thread"
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        subtitle = if (waiting > 0) "Open Dovo Studio" else "New thread"
      }
      updateTile()
    }
  }

  override fun onClick() {
    super.onClick()
    val target = if (cachedWaitingCount() > 0) "dovo://agents" else "dovo://new"
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target)).apply {
      setPackage(packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val pending = PendingIntent.getActivity(
          this,
          0,
          intent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        startActivityAndCollapse(pending)
      } else {
        @Suppress("DEPRECATION")
        startActivityAndCollapse(intent)
      }
    }
  }
}
