package expo.modules.dovokeyboardcommands

import android.content.Context
import android.view.KeyEvent
import android.view.View
import android.webkit.WebView
import android.widget.EditText
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class DovoKeyboardCommandsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DovoKeyboardCommands")

    View(DovoKeyboardCommandsView::class) {
      Prop("enabledCommands") { view: DovoKeyboardCommandsView, commands: List<String> ->
        view.setEnabledCommands(commands)
      }

      Events("onCommand", "onJump", "onJumpHold")
    }
  }
}

/**
 * Hardware keyboard shortcut bridge for Android tablets, DeX, and Chromebooks.
 * Mirrors iOS DovoKeyboardCommandsView: dispatches search, newThread, back, and
 * Ctrl/Meta+1..9 jump shortcuts while yielding text shortcuts to focused editors and WebViews.
 */
class DovoKeyboardCommandsView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  private val onCommand by EventDispatcher()
  private val onJump by EventDispatcher()
  private val onJumpHold by EventDispatcher()

  private var enabledCommands: Set<String> = emptySet()
  private val heldModifierCodes = mutableSetOf<Int>()

  fun setEnabledCommands(commands: List<String>) {
    enabledCommands = commands.toSet()
    if (!enabledCommands.contains("jump") && heldModifierCodes.isNotEmpty()) {
      heldModifierCodes.clear()
      onJumpHold(mapOf("held" to false))
    }
  }

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    if (!hasWindowFocus && heldModifierCodes.isNotEmpty()) {
      heldModifierCodes.clear()
      onJumpHold(mapOf("held" to false))
    }
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    updateJumpHoldState(event)
    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
      if (handleShortcut(event)) {
        return true
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun isJumpModifierKey(keyCode: Int): Boolean {
    return keyCode == KeyEvent.KEYCODE_CTRL_LEFT ||
      keyCode == KeyEvent.KEYCODE_CTRL_RIGHT ||
      keyCode == KeyEvent.KEYCODE_META_LEFT ||
      keyCode == KeyEvent.KEYCODE_META_RIGHT
  }

  private fun updateJumpHoldState(event: KeyEvent) {
    if (!isJumpModifierKey(event.keyCode)) return
    val wasHeld = heldModifierCodes.isNotEmpty()
    when (event.action) {
      KeyEvent.ACTION_DOWN -> heldModifierCodes.add(event.keyCode)
      KeyEvent.ACTION_UP -> heldModifierCodes.remove(event.keyCode)
      else -> return
    }
    val nowHeld = heldModifierCodes.isNotEmpty()
    if (wasHeld != nowHeld && (!nowHeld || enabledCommands.contains("jump"))) {
      onJumpHold(mapOf("held" to nowHeld))
    }
  }

  private fun isFocusInsideWebView(view: View?): Boolean {
    var current: View? = view
    while (current != null) {
      if (current is WebView) return true
      current = current.parent as? View
    }
    return false
  }

  private fun handleShortcut(event: KeyEvent): Boolean {
    val focused = findFocus()
    if (isFocusInsideWebView(focused)) return false

    val primaryMod = (event.isCtrlPressed || event.isMetaPressed) && !event.isAltPressed && !event.isShiftPressed
    val jumpNumber = when (event.keyCode) {
      KeyEvent.KEYCODE_1 -> 1
      KeyEvent.KEYCODE_2 -> 2
      KeyEvent.KEYCODE_3 -> 3
      KeyEvent.KEYCODE_4 -> 4
      KeyEvent.KEYCODE_5 -> 5
      KeyEvent.KEYCODE_6 -> 6
      KeyEvent.KEYCODE_7 -> 7
      KeyEvent.KEYCODE_8 -> 8
      KeyEvent.KEYCODE_9 -> 9
      else -> null
    }

    // Ctrl/Meta + 1..9 type nothing, so allow them even when a text editor is focused.
    if (primaryMod && jumpNumber != null && enabledCommands.contains("jump")) {
      onJump(mapOf("number" to jumpNumber))
      return true
    }

    val editingText = focused is EditText
    if (editingText) return false

    if (primaryMod) {
      if ((event.keyCode == KeyEvent.KEYCODE_F || event.keyCode == KeyEvent.KEYCODE_K) &&
        enabledCommands.contains("search")
      ) {
        onCommand(mapOf("command" to "search"))
        return true
      }
      if (event.keyCode == KeyEvent.KEYCODE_N && enabledCommands.contains("newThread")) {
        onCommand(mapOf("command" to "newThread"))
        return true
      }
      if (event.keyCode == KeyEvent.KEYCODE_LEFT_BRACKET && enabledCommands.contains("back")) {
        onCommand(mapOf("command" to "back"))
        return true
      }
    }

    if (enabledCommands.contains("back") &&
      (event.keyCode == KeyEvent.KEYCODE_ESCAPE ||
        (event.isAltPressed && !event.isCtrlPressed && !event.isMetaPressed && event.keyCode == KeyEvent.KEYCODE_DPAD_LEFT))
    ) {
      onCommand(mapOf("command" to "back"))
      return true
    }

    return false
  }
}
