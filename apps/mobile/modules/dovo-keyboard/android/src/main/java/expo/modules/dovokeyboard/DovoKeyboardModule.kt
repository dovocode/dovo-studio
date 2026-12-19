package expo.modules.dovokeyboard

import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Base64
import android.view.inputmethod.InputMethodManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class DovoKeyboardModule : Module() {
  private val secureRandom = SecureRandom()

  private fun decodeBase64Flexible(value: String): ByteArray {
    val clean = value.replace('-', '+').replace('_', '/')
    val pad = (4 - (clean.length % 4)) % 4
    return Base64.decode(clean + "=".repeat(pad), Base64.DEFAULT)
  }

  private fun encodeBase64Url(bytes: ByteArray): String =
    Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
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

    AsyncFunction("sealClipboardClip") {
        keyBase64: String,
        vault: String,
        id: String,
        expires: Double,
        payloadJson: String,
      ->
      val keyBytes = decodeBase64Flexible(keyBase64)
      require(keyBytes.size == 32) { "Invalid clipboard vault key." }
      val nonce = ByteArray(12).also { secureRandom.nextBytes(it) }
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(128, nonce))
      cipher.updateAAD("""["$vault","$id",${expires.toLong()}]""".toByteArray(Charsets.UTF_8))
      val encrypted = cipher.doFinal(payloadJson.toByteArray(Charsets.UTF_8))
      val combined = ByteArray(nonce.size + encrypted.size)
      System.arraycopy(nonce, 0, combined, 0, nonce.size)
      System.arraycopy(encrypted, 0, combined, nonce.size, encrypted.size)
      encodeBase64Url(combined)
    }

    AsyncFunction("openClipboardClip") {
        keyBase64: String,
        vault: String,
        id: String,
        expires: Double,
        ciphertext: String,
      ->
      val keyBytes = decodeBase64Flexible(keyBase64)
      require(keyBytes.size == 32) { "Invalid clipboard vault key." }
      val combined = decodeBase64Flexible(ciphertext)
      require(combined.size >= 28) { "Malformed clipboard envelope." }
      val nonce = combined.copyOfRange(0, 12)
      val body = combined.copyOfRange(12, combined.size)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(keyBytes, "AES"), GCMParameterSpec(128, nonce))
      cipher.updateAAD("""["$vault","$id",${expires.toLong()}]""".toByteArray(Charsets.UTF_8))
      String(cipher.doFinal(body), Charsets.UTF_8)
    }
  }
}
