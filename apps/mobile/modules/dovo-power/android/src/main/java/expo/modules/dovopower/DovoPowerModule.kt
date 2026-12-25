package expo.modules.dovopower

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DovoPowerModule : Module() {
  private var receiver: BroadcastReceiver? = null

  override fun definition() = ModuleDefinition {
    Name("DovoPower")
    Events("onLowPowerModeChange")
    Function("isLowPowerMode") { isPowerSaveMode() }
    // React Native stops JavaScript timers while the activity is paused, so work that must end
    // in the background needs a native deadline.
    AsyncFunction("waitInBackground") { milliseconds: Double, promise: Promise ->
      Handler(Looper.getMainLooper()).postDelayed({ promise.resolve(null) }, milliseconds.toLong())
    }
    OnStartObserving { startObserving() }
    OnStopObserving { stopObserving() }
    OnDestroy { stopObserving() }
  }

  private fun isPowerSaveMode(): Boolean {
    val manager = appContext.reactContext?.getSystemService(Context.POWER_SERVICE) as? PowerManager
    return manager?.isPowerSaveMode == true
  }

  private fun startObserving() {
    if (receiver != null) return
    val context = appContext.reactContext?.applicationContext ?: return
    val next = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        sendEvent("onLowPowerModeChange", mapOf("enabled" to isPowerSaveMode()))
      }
    }
    // This protected system broadcast needs no export flag.
    context.registerReceiver(next, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED))
    receiver = next
  }

  private fun stopObserving() {
    receiver?.let { appContext.reactContext?.applicationContext?.unregisterReceiver(it) }
    receiver = null
  }
}
