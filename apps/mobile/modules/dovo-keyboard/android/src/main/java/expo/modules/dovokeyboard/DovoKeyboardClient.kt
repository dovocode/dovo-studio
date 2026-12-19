package expo.modules.dovokeyboard

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal data class KeyboardGifItem(
  val id: String,
  val title: String,
  val previewUrl: String,
  val gifUrl: String,
  val slug: String? = null,
  val fallbackGifUrl: String? = null,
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
    locale: String = "en",
    onResult: (Result<List<KeyboardGifItem>>) -> Unit,
  ) {
    executor.execute {
      val result = runCatching {
        val key = apiKey.trim()
        if (key.isEmpty()) {
          throw IllegalStateException("Add a free KLIPY or GIPHY API key in Settings → Keyboard.")
        }
        val q = query.trim()
        val encodedQ = URLEncoder.encode(q, "UTF-8")
        val encodedKey = URLEncoder.encode(key, "UTF-8")
        val lang = if (locale == "nl") "nl" else "en"
        val urlStr = when (provider) {
          "giphy" -> if (q.isEmpty()) {
            "https://api.giphy.com/v1/gifs/trending?api_key=$encodedKey&limit=16&rating=pg-13"
          } else {
            "https://api.giphy.com/v1/gifs/search?api_key=$encodedKey&q=$encodedQ&limit=16&rating=pg-13&lang=$lang"
          }
          else -> if (q.isEmpty()) {
            "https://api.klipy.com/api/v1/$encodedKey/gifs/trending?per_page=16&locale=$lang&content_filter=medium"
          } else {
            "https://api.klipy.com/api/v1/$encodedKey/gifs/search?q=$encodedQ&per_page=16&locale=$lang&content_filter=medium"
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
            val fallbackGif = images.optJSONObject("fixed_height_small")?.optString("url")?.takeIf { it.isNotEmpty() && it != gif }
            if (!preview.isNullOrEmpty() && !gif.isNullOrEmpty()) {
              items.add(KeyboardGifItem(row.optString("id", "$i"), row.optString("title", "GIF"), preview, gif, null, fallbackGif))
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
            val fallbackGif = fmts.optJSONObject("tinygif")?.optString("url")?.takeIf { it.isNotEmpty() && it != gif }
            if (!preview.isNullOrEmpty() && !gif.isNullOrEmpty()) {
              items.add(KeyboardGifItem(row.optString("id", "$i"), row.optString("content_description", "GIF"), preview, gif, null, fallbackGif))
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
            val fallbackGif = sm?.optJSONObject("gif")?.optString("url")?.takeIf { it.isNotEmpty() && it != gif }
            val slug = row.optString("slug", "").takeIf { it.isNotEmpty() }
            if (!preview.isNullOrEmpty() && !gif.isNullOrEmpty()) {
              items.add(KeyboardGifItem(row.optString("id", "$i"), row.optString("title", "GIF"), preview, gif, slug, fallbackGif))
            }
          }
        }
        items.toList()
      }
      mainHandler.post { onResult(result) }
    }
  }

  fun reportKlipyShare(provider: String, apiKey: String, slug: String?, query: String) {
    if (provider == "giphy" || slug.isNullOrEmpty() || apiKey.isBlank()) return
    executor.execute {
      runCatching {
        val encodedKey = URLEncoder.encode(apiKey.trim(), "UTF-8")
        val encodedSlug = URLEncoder.encode(slug, "UTF-8")
        val conn = (URL("https://api.klipy.com/api/v1/$encodedKey/gifs/share/$encodedSlug").openConnection() as HttpURLConnection).apply {
          requestMethod = "POST"
          connectTimeout = 6000
          readTimeout = 6000
          doOutput = true
          setRequestProperty("Content-Type", "application/json")
        }
        try {
          val trimmed = query.trim()
          val payload = if (trimmed.isNotEmpty()) JSONObject().put("q", trimmed).toString() else "{}"
          conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
          conn.responseCode
        } finally {
          conn.disconnect()
        }
      }
    }
  }

  fun downloadGifBytes(primaryUrl: String, fallbackUrl: String?): ByteArray? {
    val maxBytes = 12 * 1024 * 1024
    fun fetchOne(urlStr: String): ByteArray? = runCatching {
      val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 10000
        readTimeout = 12000
      }
      try {
        if (conn.responseCode !in 200..299) return@runCatching null
        val buf = java.io.ByteArrayOutputStream()
        conn.inputStream.use { input ->
          val chunk = ByteArray(16384)
          var total = 0
          while (true) {
            val read = input.read(chunk)
            if (read <= 0) break
            total += read
            if (total > maxBytes) return@runCatching null
            buf.write(chunk, 0, read)
          }
        }
        buf.toByteArray().takeIf { it.isNotEmpty() }
      } finally {
        conn.disconnect()
      }
    }.getOrNull()

    return fetchOne(primaryUrl) ?: fallbackUrl?.takeIf { it.isNotEmpty() && it != primaryUrl }?.let { fetchOne(it) }
  }

  private val clipboardRandom = SecureRandom()

  private fun decodeBase64Flexible(value: String): ByteArray {
    val clean = value.replace('-', '+').replace('_', '/')
    val pad = (4 - (clean.length % 4)) % 4
    return Base64.decode(clean + "=".repeat(pad), Base64.DEFAULT)
  }

  private fun encodeBase64Url(bytes: ByteArray): String =
    Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

  private fun isUuid(value: String): Boolean =
    runCatching { UUID.fromString(value); true }.getOrDefault(false)

  private fun parseIsoMs(iso: String): Long {
    return runCatching {
      val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
      sdf.timeZone = TimeZone.getTimeZone("UTC")
      sdf.parse(iso)?.time ?: System.currentTimeMillis()
    }.getOrElse { System.currentTimeMillis() }
  }

  private fun formatIsoMs(ms: Long): String {
    val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    sdf.timeZone = TimeZone.getTimeZone("UTC")
    return sdf.format(Date(ms))
  }

  fun syncClipboardWithVault(
    context: Context,
    pushEntries: List<DovoKeyboardStore.ClipboardItem> = emptyList(),
    removeIds: List<String> = emptyList(),
    onResult: (Result<List<DovoKeyboardStore.ClipboardItem>>) -> Unit,
  ) {
    executor.execute {
      val result = runCatching {
        val sync = DovoKeyboardStore.loadClipboardSyncConfig(context)
        if (sync == null || !sync.enabled || sync.endpoint.isBlank() || sync.token.isBlank() || sync.vault.isBlank()) {
          return@runCatching DovoKeyboardStore.loadClipboard(context)
        }
        val keyBytes = decodeBase64Flexible(sync.keyBase64)
        if (keyBytes.size != 32) return@runCatching DovoKeyboardStore.loadClipboard(context)
        val keySpec = SecretKeySpec(keyBytes, "AES")
        val nowMs = System.currentTimeMillis()
        val ttlMs = sync.retentionDays.coerceIn(1, 30).toLong() * 86_400_000L

        val combinedRemoves = (sync.pendingRemove + removeIds).filter { isUuid(it) }.distinct().take(200)
        val envelopes = JSONArray()
        val pushedMap = mutableMapOf<String, String>()
        for (entry in pushEntries.take(25)) {
          val clipId = if (isUuid(entry.id)) entry.id.lowercase(Locale.ROOT) else UUID.randomUUID().toString().lowercase(Locale.ROOT)
          val expires = nowMs + ttlMs
          val created = parseIsoMs(entry.createdAt)
          val payload = JSONObject()
            .put("text", entry.text.take(8000))
            .put("source", (entry.sourceLabel ?: sync.deviceLabel).take(256))
            .put("created", created)
            .toString()
          val nonce = ByteArray(12).also { clipboardRandom.nextBytes(it) }
          val cipher = Cipher.getInstance("AES/GCM/NoPadding")
          cipher.init(Cipher.ENCRYPT_MODE, keySpec, GCMParameterSpec(128, nonce))
          cipher.updateAAD("""["${sync.vault}","$clipId",$expires]""".toByteArray(Charsets.UTF_8))
          val enc = cipher.doFinal(payload.toByteArray(Charsets.UTF_8))
          val combined = ByteArray(nonce.size + enc.size)
          System.arraycopy(nonce, 0, combined, 0, nonce.size)
          System.arraycopy(enc, 0, combined, nonce.size, enc.size)
          envelopes.put(
            JSONObject()
              .put("id", clipId)
              .put("expires", expires)
              .put("ciphertext", encodeBase64Url(combined)),
          )
          pushedMap[entry.id] = clipId
        }

        val removeArr = JSONArray()
        for (id in combinedRemoves) removeArr.put(id)
        val body = JSONObject()
          .put("vault", sync.vault)
          .put("add", envelopes)
          .put("remove", removeArr)
        if (!sync.cursor.isNullOrEmpty() && envelopes.length() == 0 && combinedRemoves.isEmpty()) {
          body.put("cursor", sync.cursor)
        }

        val base = sync.endpoint.trimEnd('/')
        val conn = (URL("$base/api/desktop/clipboard").openConnection() as HttpURLConnection).apply {
          requestMethod = "POST"
          connectTimeout = 8000
          readTimeout = 8000
          setRequestProperty("Authorization", "Bearer ${sync.token}")
          setRequestProperty("Content-Type", "application/json")
          doOutput = true
        }
        val (status, resp) = try {
          OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body.toString()) }
          val code = conn.responseCode
          val stream = if (code in 200..299) conn.inputStream else conn.errorStream
          val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { r -> r.readText() } } ?: ""
          code to text
        } finally {
          conn.disconnect()
        }
        if (status !in 200..299) {
          if (removeIds.isNotEmpty()) {
            DovoKeyboardStore.saveClipboardSyncConfig(
              context,
              sync.copy(pendingRemove = (sync.pendingRemove + removeIds).filter { isUuid(it) }.distinct()),
            )
          }
          throw IllegalStateException(extractError(status, resp))
        }

        val json = JSONObject(resp)
        val nextCursor = json.optString("cursor").takeIf { it.isNotEmpty() } ?: sync.cursor
        DovoKeyboardStore.saveClipboardSyncConfig(
          context,
          sync.copy(
            cursor = nextCursor,
            pendingRemove = sync.pendingRemove.filterNot { combinedRemoves.contains(it) },
            lastSyncedAt = DovoKeyboardStore.nowIso(),
          ),
        )

        var current = DovoKeyboardStore.loadClipboard(context).map { item ->
          val newId = pushedMap[item.id]
          if (newId != null) {
            item.copy(id = newId, source = "synced", sourceLabel = item.sourceLabel ?: sync.deviceLabel)
          } else {
            item
          }
        }

        val rawEntries = json.optJSONArray("entries")
        if (rawEntries != null) {
          val pinnedTexts = current.filter { it.pinned }.map { it.text }.toSet()
          val localOnly = current.filter { it.source != "synced" }
          val syncedList = mutableListOf<DovoKeyboardStore.ClipboardItem>()
          val seenTexts = mutableSetOf<String>()
          for (i in 0 until rawEntries.length()) {
            val row = rawEntries.optJSONObject(i) ?: continue
            val id = row.optString("id")
            val ct = row.optString("ciphertext")
            val expires = row.optLong("expires", 0L)
            if (id.isEmpty() || ct.isEmpty() || expires <= 0L) continue
            val opened = runCatching {
              val combined = decodeBase64Flexible(ct)
              if (combined.size < 28) return@runCatching null
              val cipher = Cipher.getInstance("AES/GCM/NoPadding")
              cipher.init(Cipher.DECRYPT_MODE, keySpec, GCMParameterSpec(128, combined.copyOfRange(0, 12)))
              cipher.updateAAD("""["${sync.vault}","$id",$expires]""".toByteArray(Charsets.UTF_8))
              JSONObject(String(cipher.doFinal(combined.copyOfRange(12, combined.size)), Charsets.UTF_8))
            }.getOrNull() ?: continue
            val text = opened.optString("text").trim()
            if (text.isEmpty() || !seenTexts.add(text)) continue
            val source = opened.optString("source").ifBlank { sync.runtimeName }
            val iso = formatIsoMs(opened.optLong("created", nowMs))
            syncedList.add(
              DovoKeyboardStore.ClipboardItem(
                id = id,
                text = text,
                source = "synced",
                sourceLabel = source,
                pinned = pinnedTexts.contains(text),
                createdAt = iso,
                updatedAt = iso,
              ),
            )
          }
          val merged = syncedList + localOnly.filterNot { seenTexts.contains(it.text) }
          DovoKeyboardStore.saveClipboard(context, merged)
          current = DovoKeyboardStore.loadClipboard(context)
        } else if (pushedMap.isNotEmpty()) {
          DovoKeyboardStore.saveClipboard(context, current)
          current = DovoKeyboardStore.loadClipboard(context)
        }
        current
      }
      mainHandler.post { onResult(result) }
    }
  }
}
