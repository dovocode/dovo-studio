package expo.modules.dovoshareinbox

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle

/** Handles Android text-selection menu "Ask Dovo" -> opens Quick AI with selected text as context. */
class DovoAskProcessTextActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val selected = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      intent?.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()?.trim()?.take(12000)
    } else null
    if (!selected.isNullOrEmpty()) {
      val uri = Uri.Builder()
        .scheme("dovo")
        .authority("quick-ai")
        .appendQueryParameter("context", selected)
        .build()
      runCatching {
        startActivity(
          Intent(Intent.ACTION_VIEW, uri).apply {
            setPackage(packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
          },
        )
      }
    }
    finish()
  }
}

/** Handles Android text-selection menu "Dovo Thread" -> captures text into the durable share inbox and opens Share-to-Thread. */
class DovoThreadProcessTextActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val selected = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      intent?.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()?.trim()?.take(12000)
    } else null
    if (!selected.isNullOrEmpty()) {
      runCatching {
        DovoShareInbox.captureText(this, selected)
        startActivity(
          Intent(Intent.ACTION_VIEW, Uri.parse("dovo://expo-sharing")).apply {
            setPackage(packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
          },
        )
      }
    }
    finish()
  }
}
