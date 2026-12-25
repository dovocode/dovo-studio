package expo.modules.dovokeyboard

import java.net.URLEncoder

/** Opens an unsent draft in Dovo Studio, which can use Dovo Connect. The app only prefills it. */
internal object KeyboardHandoff {
  /** Dovo Studio refuses a longer thread draft, so the text stays in the keyboard instead. */
  private const val MAX_THREAD_CHARACTERS = 12000

  fun thread(prompt: String): String? {
    val text = prompt.trim()
    if (text.isEmpty() || text.length > MAX_THREAD_CHARACTERS) return null
    return link("task", listOf("title" to text.take(80), "text" to text))
  }

  fun quickAi(question: String, context: String?, machineId: String): String =
    link(
      "quick-ai",
      listOf("question" to question, "context" to context, "runtimeId" to machineId),
    )

  private fun link(host: String, fields: List<Pair<String, String?>>): String {
    val query = fields.mapNotNull { (name, value) ->
      value?.let { "$name=${URLEncoder.encode(it, "UTF-8").replace("+", "%20")}" }
    }
    return "dovo://$host?${query.joinToString("&")}"
  }
}
