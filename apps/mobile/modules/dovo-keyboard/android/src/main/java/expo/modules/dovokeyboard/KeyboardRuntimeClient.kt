package expo.modules.dovokeyboard

import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONArray
import org.json.JSONObject

/**
 * Runs one keyboard action on a paired computer. Every request of an action uses the address that
 * was resolved at its start. A failed request is reported and never sent to another address.
 */
internal class KeyboardRuntimeClient(private val machine: DovoKeyboardStore.MachineItem) {
  fun runQuickAi(question: String, contextText: String?): String {
    check(machine.quickAiSupported) {
      "${machine.name} does not support Quick AI yet. Update Dovo Studio on that computer."
    }
    val base = machine.route.resolve()
    val payload = JSONObject()
      .put("model", quickAiModelId(base))
      .put("question", question)
      .put("history", JSONArray())
    val context = contextText?.trim().orEmpty()
    if (context.isNotEmpty()) payload.put("context", context.take(16000))
    val answer = send(base, "POST", "/api/desktop/quick-ai", payload, 60000).optString("answer")
    return answer.ifEmpty { throw IllegalStateException("Quick AI returned an empty answer.") }
  }

  private fun quickAiModelId(base: String): String {
    machine.quickAiModels.firstOrNull()?.id?.takeIf { it.isNotEmpty() }?.let { return it }
    val models = send(base, "GET", "/api/desktop/quick-ai", null, 15000).optJSONArray("models")
    return models?.optJSONObject(0)?.optString("id")?.takeIf { it.isNotEmpty() }
      ?: throw IllegalStateException("No Quick AI model configured.")
  }

  fun startQuickThread(attempt: KeyboardThreadAttempt): String {
    val base = machine.route.resolve()
    for (request in attempt.requests()) {
      send(base, request.method, request.path, request.body, request.timeoutMs)
    }
    return attempt.taskId
  }

  private fun send(
    base: String,
    method: String,
    path: String,
    body: JSONObject?,
    timeoutMs: Int,
  ): JSONObject {
    val connection = (URL("$base$path").openConnection() as HttpURLConnection).apply {
      requestMethod = method
      connectTimeout = timeoutMs
      readTimeout = timeoutMs
      // A redirect could move the device token to a computer that was never verified.
      instanceFollowRedirects = false
      setRequestProperty("Authorization", "Bearer ${machine.token}")
      setRequestProperty("Content-Type", "application/json")
      doOutput = body != null
    }
    try {
      body?.let { connection.outputStream.use { stream -> stream.write(it.toString().toByteArray()) } }
      val status = connection.responseCode
      val succeeded = status in 200..299
      val stream = if (succeeded) connection.inputStream else connection.errorStream
      val response = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
      if (!succeeded) throw IllegalStateException(requestError(status, response))
      return parseObject(response)
    } finally {
      connection.disconnect()
    }
  }
}

private fun parseObject(text: String) = runCatching { JSONObject(text) }.getOrDefault(JSONObject())

internal fun requestError(status: Int, body: String): String {
  val response = parseObject(body)
  return response.optString("error").ifEmpty { response.optString("message") }
    .ifEmpty { "Request failed (HTTP $status)." }
}
