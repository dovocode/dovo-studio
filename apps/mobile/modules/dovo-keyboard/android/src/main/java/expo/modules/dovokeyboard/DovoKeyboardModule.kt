package expo.modules.dovokeyboard

import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.view.inputmethod.InputMethodManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DovoKeyboardModule : Module() {
  private fun requireContext(): Context =
    appContext.reactContext ?: throw IllegalStateException("Android context is unavailable.")

  override fun definition() = ModuleDefinition {
    Name("DovoKeyboard")

    AsyncFunction("readFile") { name: String ->
      DovoKeyboardStore.readText(requireContext(), name)
    }

    AsyncFunction("writeFile") { name: String, content: String ->
      DovoKeyboardStore.writeText(requireContext(), name, content)
    }

    AsyncFunction("getStatus") {
      val context = requireContext()
      val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
      val pkg = context.packageName
      val enabled = imm?.enabledInputMethodList?.any {
        it.packageName == pkg && it.serviceName.contains("DovoInputMethodService")
      } ?: false
      val defaultIme = runCatching {
        Settings.Secure.getString(context.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
      }.getOrNull() ?: ""
      val active = defaultIme.contains(pkg) && defaultIme.contains("DovoInputMethodService")
      mapOf(
        "enabled" to enabled,
        "fullAccessLikely" to true,
        "active" to active,
      )
    }

    AsyncFunction("openKeyboardSettings") {
      val context = requireContext()
      val intent = Intent(Settings.ACTION_INPUT_METHOD_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    }

    AsyncFunction("showInputMethodPicker") {
      val context = requireContext()
      val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
      imm?.showInputMethodPicker()
      imm != null
    }
  }
}
