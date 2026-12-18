package expo.modules.dovokeyboard

import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.Executors

internal data class KeyboardGifItem(
  val id: String,
  val title: String,
  val previewUrl: String,
  val gifUrl: String,
)

internal data class KeyboardAttachmentPayload(
  val name: String,
  val base64Data: String,
  val summary: String,
)

internal object DovoKeyboardClient {
  private val executor = Executors.newCachedThreadPool()
  private val mainHandler = Handler(Looper.getMainLooper())

  private fun executeJson(
    machine: DovoKeyboardStore.MachineItem,
    path: String,
    method: String,
    body: JSONObject? = null,
    timeoutMs: Int = 30000,
  ): Pair<Int, String> {
    val base = machine.address.trimEnd('/')
    val url = URL("$base$path")
    val conn = (url.openConnection() as HttpURLConnection).apply {
      requestMethod = if (method == "PATCH") "PATCH" else method
      connectTimeout = timeoutMs
      readTimeout = timeoutMs
      setRequestProperty("Authorization", "Bearer ${machine.token}")
      setRequestProperty("Content-Type", "application/json")
      doInput = true
      if (body != null) {
        doOutput = true
      }
    }
    try {
      if (body != null) {
        OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
          writer.write(body.toString())
        }
      }
      val status = conn.responseCode
      val stream = if (status in 200..299) conn.inputStream else conn.errorStream
      val text = stream?.let { input ->
        BufferedReader(InputStreamReader(input, Charsets.UTF_8)).use { it.readText() }
      } ?: ""
      return status to text
    } finally {
      conn.disconnect()
    }
  }

  private fun extractError(status: Int, body: String): String {
    val parsed = runCatching { JSONObject(body) }.getOrNull()
    val msg = parsed?.optString("error")?.takeIf { it.isNotEmpty() }
      ?: parsed?.optString("message")?.takeIf { it.isNotEmpty() }
    return msg ?: "Request failed (HTTP $status)."
  }

  fun runQuickAi(
    machine: DovoKeyboardStore.MachineItem,
    question: String,
    contextText: String?,
    onResult: (Result<String>) -> Unit,
  ) {
    executor.execute {
      val result = runCatching {
        var modelId = machine.quickAiModels.firstOrNull()?.id ?: ""
        if (modelId.isEmpty()) {
          val (status, resp) = executeJson(machine, "/api/desktop/quick-ai", "GET", null, 15000)
          if (status !in 200..299) throw IllegalStateException(extractError(status, resp))
          val models = JSONObject(resp).optJSONArray("models")
          modelId = models?.optJSONObject(0)?.optString("id") ?: ""
          if (modelId.isEmpty()) throw IllegalStateException("No Quick AI model configured.")
        }
        val payload = JSONObject()
          .put("model", modelId)
          .put("question", question)
          .put("history", org.json.JSONArray())
        val trimmedContext = contextText?.trim()
        if (!trimmedContext.isNullOrEmpty()) {
          payload.put("context", trimmedContext.take(16000))
        }
        val (status, resp) = executeJson(machine, "/api/desktop/quick-ai", "POST", payload, 60000)
        if (status !in 200..299) throw IllegalStateException(extractError(status, resp))
        val answer = JSONObject(resp).optString("answer")
        if (answer.isEmpty()) throw IllegalStateException("Quick AI returned an empty answer.")
        answer
      }
      mainHandler.post { onResult(result) }
    }
  }

  fun startQuickThread(
    machine: DovoKeyboardStore.MachineItem,
    project: DovoKeyboardStore.ProjectItem,
    model: DovoKeyboardStore.ModelItem,
    promptText: String,
    attachment: KeyboardAttachmentPayload?,
    stableTaskId: String = UUID.randomUUID().toString().lowercase(),
    stableMessageId: String = UUID.randomUUID().toString().lowercase(),
    onResult: (Result<String>) -> Unit,
  ) {
    executor.execute {
      val result = runCatching {
        val trimmed = promptText.trim()
        if (trimmed.isEmpty() && attachment == null) {
          throw IllegalStateException("Enter a prompt or attach a clip first.")
        }
        val taskId = stableTaskId
        val messageId = stableMessageId
        val title = (if (trimmed.isEmpty()) "New thread" else trimmed).take(80)
        val isAuto = project.kind == "auto"
        val repositoryId = if (project.kind == "project") project.id else machine.scratchRepositoryId

        val harness = JSONObject()
          .put("provider", model.provider)
          .put("model", model.model)
          .put("reasoning", model.reasoning)
          .put("instructions", model.instructions)
          .put("permission", model.permission)
          .put("endpoint", model.endpoint)
        if (!model.acpInstallationId.isNullOrEmpty()) {
          harness.put("acpInstallationId", model.acpInstallationId)
        }
        if (!model.approvalPolicy.isNullOrEmpty()) {
          harness.put("approvalPolicy", model.approvalPolicy)
        }
        if (!model.sandboxMode.isNullOrEmpty()) {
          harness.put("sandboxMode", model.sandboxMode)
        }

        val taskObj = JSONObject()
          .put("id", taskId)
          .put("repositoryId", repositoryId)
          .put("title", title)
          .put("agentId", model.agentId)
          .put("harness", harness)
          .put("execution", "main")
          .put("status", "draft")
          .put("createdAt", DovoKeyboardStore.nowIso())
          .put("messages", JSONArray())
          .put("files", JSONArray())
          .put("draft", "")
          .put("example", false)
        if (isAuto) {
          taskObj.put("autoProject", true)
        }

        val turnSettings = JSONObject()
          .put("provider", model.provider)
          .put("model", model.model)
          .put("reasoning", model.reasoning)
        if (!model.acpInstallationId.isNullOrEmpty()) {
          turnSettings.put("acpInstallationId", model.acpInstallationId)
        }

        val attachmentIds = JSONArray()
        val useAtomic = machine.threadStartSupported && attachment == null
        if (!useAtomic) {
          val patchPayload = JSONObject()
            .put("collection", "tasks")
            .put("id", taskId)
            .put("create", taskObj)
            .put("changes", JSONObject())
          val (patchStatus, patchResp) = executeJson(machine, "/api/workspace", "PATCH", patchPayload, 25000)
          if (patchStatus !in 200..299) {
            throw IllegalStateException(extractError(patchStatus, patchResp))
          }
          if (attachment != null) {
            val attachmentId = UUID.randomUUID().toString().lowercase()
            val uploadPayload = JSONObject()
              .put("taskId", taskId)
              .put("id", attachmentId)
              .put("name", attachment.name)
              .put("data", attachment.base64Data)
            val (upStatus, upResp) = executeJson(machine, "/api/attachments/upload", "POST", uploadPayload, 40000)
            if (upStatus !in 200..299) {
              throw IllegalStateException(extractError(upStatus, upResp))
            }
            attachmentIds.put(attachmentId)
          }
        }

        val msgPayload = JSONObject()
          .put("id", taskId)
          .put("messageId", messageId)
          .put("text", trimmed)
          .put("attachmentIds", attachmentIds)
          .put("turnSettings", turnSettings)
          .put("initialTitle", JSONObject().put("before", "New thread").put("after", title))
        if (useAtomic) {
          msgPayload.put("createTask", taskObj)
        }

        val (msgStatus, msgResp) = executeJson(machine, "/api/tasks/message", "POST", msgPayload, 30000)
        if (msgStatus !in 200..299) {
          throw IllegalStateException(extractError(msgStatus, msgResp))
        }
        taskId
      }
      mainHandler.post { onResult(result) }
    }
  }

  fun searchGifs(
    provider: String,
    apiKey: String,
    query: String,
    onResult: (Result<List<KeyboardGifItem>>) -> Unit,
  ) {
    executor.execute {
      val result = runCatching {
        val key = apiKey.trim()
        if (key.isEmpty()) {
          throw IllegalStateException("Add a free Klipy, GIPHY, or Tenor API key in Settings → Keyboard.")
        }
        val q = query.trim()
        val encodedQ = URLEncoder.encode(q, "UTF-8")
        val encodedKey = URLEncoder.encode(key, "UTF-8")
        val urlStr = when (provider) {
          "giphy" -> if (q.isEmpty()) {
            "https://api.giphy.com/v1/gifs/trending?api_key=$encodedKey&limit=16&rating=pg-13"
          } else {
            "https://api.giphy.com/v1/gifs/search?api_key=$encodedKey&q=$encodedQ&limit=16&rating=pg-13"
          }
          "tenor" -> if (q.isEmpty()) {
            "https://tenor.googleapis.com/v2/featured?key=$encodedKey&limit=16&media_filter=tinygif,gif"
          } else {
            "https://tenor.googleapis.com/v2/search?key=$encodedKey&q=$encodedQ&limit=16&media_filter=tinygif,gif"
          }
          else -> if (q.isEmpty()) {
            "https://api.klipy.com/api/v1/$encodedKey/gifs/trending?per_page=16"
          } else {
            "https://api.klipy.com/api/v1/$encodedKey/gifs/search?q=$encodedQ&per_page=16"
          }
        }
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
          requestMethod = "GET"
          connectTimeout = 12000
          readTimeout = 12000
          setRequestProperty("Accept", "application/json")
        }
        val body = try {
          val status = conn.responseCode
          val stream = if (status in 200..299) conn.inputStream else conn.errorStream
          val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { r -> r.readText() } } ?: ""
          if (status !in 200..299) throw IllegalStateException("GIF search failed (HTTP $status). Check your API key in Settings.")
          text
        } finally {
          conn.disconnect()
        }
        val root = JSONObject(body)
        val items = mutableListOf<KeyboardGifItem>()
        if (provider == "giphy") {
          val arr = root.optJSONArray("data") ?: JSONArray()
          for (i in 0 until arr.length()) {
            val row = arr.optJSONObject(i) ?: continue
            val images = row.optJSONObject("images") ?: continue
            val preview = images.optJSONObject("fixed_height_small_still")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: images.optJSONObject("fixed_height_small")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: images.optJSONObject("downsized_medium")?.optString("url")?.takeIf { it.isNotEmpty() }
            val gif = images.optJSONObject("downsized_medium")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: images.optJSONObject("fixed_height")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: images.optJSONObject("original")?.optString("url")?.takeIf { it.isNotEmpty() }
            if (!preview.isNullOrEmpty() && !gif.isNullOrEmpty()) {
              items.add(KeyboardGifItem(row.optString("id", "$i"), row.optString("title", "GIF"), preview, gif))
            }
          }
        } else if (root.has("results")) {
          val arr = root.optJSONArray("results") ?: JSONArray()
          for (i in 0 until arr.length()) {
            val row = arr.optJSONObject(i) ?: continue
            val fmts = row.optJSONObject("media_formats") ?: continue
            val preview = fmts.optJSONObject("tinygif")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: fmts.optJSONObject("gif")?.optString("url")?.takeIf { it.isNotEmpty() }
            val gif = fmts.optJSONObject("gif")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: fmts.optJSONObject("tinygif")?.optString("url")?.takeIf { it.isNotEmpty() }
            if (!preview.isNullOrEmpty() && !gif.isNullOrEmpty()) {
              items.add(KeyboardGifItem(row.optString("id", "$i"), row.optString("content_description", "GIF"), preview, gif))
            }
          }
        } else {
          val arr = root.optJSONObject("data")?.optJSONArray("data") ?: root.optJSONArray("data") ?: JSONArray()
          for (i in 0 until arr.length()) {
            val row = arr.optJSONObject(i) ?: continue
            val file = row.optJSONObject("file") ?: continue
            val sm = file.optJSONObject("sm")
            val md = file.optJSONObject("md")
            val hd = file.optJSONObject("hd")
            val preview = sm?.optJSONObject("jpg")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: sm?.optJSONObject("gif")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: md?.optJSONObject("jpg")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: md?.optJSONObject("gif")?.optString("url")?.takeIf { it.isNotEmpty() }
            val gif = md?.optJSONObject("gif")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: sm?.optJSONObject("gif")?.optString("url")?.takeIf { it.isNotEmpty() }
              ?: hd?.optJSONObject("gif")?.optString("url")?.takeIf { it.isNotEmpty() }
            if (!preview.isNullOrEmpty() && !gif.isNullOrEmpty()) {
              items.add(KeyboardGifItem(row.optString("id", "$i"), row.optString("title", "GIF"), preview, gif))
            }
          }
        }
        items.toList()
      }
      mainHandler.post { onResult(result) }
    }
  }
}
