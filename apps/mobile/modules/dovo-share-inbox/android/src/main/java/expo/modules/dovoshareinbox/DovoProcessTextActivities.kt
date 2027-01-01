package expo.modules.dovoshareinbox

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast

private const val SELECTION_LIMIT = 12_000

private fun Activity.tell(message: String) = Toast.makeText(applicationContext, message, Toast.LENGTH_LONG).show()

/** Returns the selected text, and tells the user when Dovo cannot use all of it. */
private fun Activity.selectedText(limit: Int? = null): String? {
  val selected = intent?.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()?.trim()
  if (selected.isNullOrEmpty()) {
    tell("Select some text first, then try again.")
    return null
  }
  if (limit == null || selected.length <= limit) return selected
  tell("The selection is too long. Dovo uses the first 12,000 characters.")
  return selected.take(limit)
}

private fun Activity.openDovo(uri: Uri) = startActivity(
  Intent(Intent.ACTION_VIEW, uri).apply {
    setPackage(packageName)
    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
  },
)

/** Handles Android text-selection menu "Ask Dovo" -> opens Quick AI with selected text as context. */
class DovoAskProcessTextActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    selectedText(SELECTION_LIMIT)?.let { selected ->
      runCatching {
        openDovo(
          Uri.Builder().scheme("dovo").authority("quick-ai").appendQueryParameter("context", selected).build(),
        )
      }.onFailure { tell("Dovo could not open the selected text. Try again.") }
    }
    finish()
  }
}

/** Handles Android text-selection menu "Dovo Thread" -> captures text into the durable share inbox and opens Share-to-Thread. */
class DovoThreadProcessTextActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val selected = selectedText() ?: return finish()
    DovoShareInbox.captureText(this, selected) { saved ->
      if (isFinishing || isDestroyed) return@captureText
      if (!saved || runCatching { openDovo(Uri.parse("dovo://expo-sharing")) }.isFailure) {
        tell("Dovo could not save the selected text. Try again.")
      }
      finish()
    }
  }
}
