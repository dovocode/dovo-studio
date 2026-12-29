package expo.modules.dovopower

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DovoPowerModule : Module() {
  private var receiver: BroadcastReceiver? = null
  private var thermalListener: Any? = null

  override fun definition() = ModuleDefinition {
    Name("DovoPower")
    Events("onLowPowerModeChange", "onThermalStateChange")
    Function("isLowPowerMode") { isPowerSaveMode() }
    Function("getThermalState") { getThermalStateName() }
    AsyncFunction("getBattery") {
      val battery = appContext.reactContext?.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
      val percent = battery?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
      mapOf("level" to percent / 100.0, "charging" to (battery?.isCharging == true))
    }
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

  private fun mapThermalStatus(status: Int): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "nominal"
    return when (status) {
      PowerManager.THERMAL_STATUS_NONE,
      PowerManager.THERMAL_STATUS_LIGHT -> "nominal"
      PowerManager.THERMAL_STATUS_MODERATE -> "fair"
      PowerManager.THERMAL_STATUS_SEVERE -> "serious"
      PowerManager.THERMAL_STATUS_CRITICAL,
      PowerManager.THERMAL_STATUS_EMERGENCY,
      PowerManager.THERMAL_STATUS_SHUTDOWN -> "critical"
      else -> "nominal"
    }
  }

  private fun getThermalStateName(): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "nominal"
    val manager = appContext.reactContext?.getSystemService(Context.POWER_SERVICE) as? PowerManager
    return if (manager != null) mapThermalStatus(manager.currentThermalStatus) else "nominal"
  }

  private fun startObserving() {
    val context = appContext.reactContext?.applicationContext ?: return
    if (receiver == null) {
      val next = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
          sendEvent("onLowPowerModeChange", mapOf("enabled" to isPowerSaveMode()))
        }
      }
      // This protected system broadcast needs no export flag.
      context.registerReceiver(next, IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED))
      receiver = next
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && thermalListener == null) {
      val manager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      if (manager != null) {
        val listener = PowerManager.OnThermalStatusChangedListener { status ->
          sendEvent("onThermalStateChange", mapOf("state" to mapThermalStatus(status)))
        }
        manager.addThermalStatusListener(listener)
        thermalListener = listener
      }
    }
  }

  private fun stopObserving() {
    val context = appContext.reactContext?.applicationContext
    receiver?.let { context?.unregisterReceiver(it) }
    receiver = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val listener = thermalListener as? PowerManager.OnThermalStatusChangedListener
      if (listener != null) {
        val manager = context?.getSystemService(Context.POWER_SERVICE) as? PowerManager
        manager?.removeThermalStatusListener(listener)
      }
    }
    thermalListener = null
  }
}
