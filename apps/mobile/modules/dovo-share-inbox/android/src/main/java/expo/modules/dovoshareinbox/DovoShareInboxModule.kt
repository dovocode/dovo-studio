package expo.modules.dovoshareinbox

import android.app.Service
import android.content.Context
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.widget.Toast
import java.util.concurrent.Executors
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

private val shareWorker = Executors.newSingleThreadExecutor()
private val main = Handler(Looper.getMainLooper())

// Android keeps the incoming ClipData read grants until this service finishes the copy.
class DovoShareCaptureService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null) {
      stopSelf(startId)
      return START_NOT_STICKY
    }
    DovoShareInbox.enqueue(applicationContext, intent) { stopSelf(startId) }
    return START_NOT_STICKY
  }
}

// Snapshot SEND before Expo rewrites it into VIEW.
object DovoShareInbox {
  private const val ID = "com.dovo.studio.shareId"
  @Volatile var onPublished: (() -> Unit)? = null
  private const val BUDGET = 50L * 1024 * 1024
  private const val THREAD_SHORTCUT = "dovo-thread-"
  private fun root(context: Context) = File(context.filesDir, "dovo-share-inbox").apply { mkdirs() }

  /** Android returns only this ID when a user picks a Direct Share target, so it names the computer too. */
  private fun threadShortcutId(runtimeId: String, threadId: String): String =
    THREAD_SHORTCUT + (if (runtimeId.isEmpty()) "" else "${Uri.encode(runtimeId)}/") + Uri.encode(threadId)

  /** Any app can set this extra, so it only preselects a thread. The user still sends the share. */
  private fun putShareTarget(manifest: JSONObject, intent: Intent) {
    val shortcutId = intent.getStringExtra(Intent.EXTRA_SHORTCUT_ID) ?: return
    if (!shortcutId.startsWith(THREAD_SHORTCUT)) return
    val target = shortcutId.removePrefix(THREAD_SHORTCUT)
    val threadId = Uri.decode(target.substringAfterLast('/'))
    val runtimeId = Uri.decode(target.substringBeforeLast('/', ""))
    if (threadId.isEmpty()) return
    val destination = JSONObject().put("kind", "existing").put("threadId", threadId)
    if (runtimeId.isNotEmpty()) destination.put("runtimeId", runtimeId)
    manifest.put("destination", destination)
    manifest.put("targetThreadId", threadId)
    if (runtimeId.isNotEmpty()) manifest.put("targetRuntimeId", runtimeId)
  }

  fun captureText(context: Context, rawText: String, done: (Boolean) -> Unit) {
    val app = context.applicationContext
    shareWorker.execute {
      val saved = runCatching { saveText(app, rawText) != null }.getOrDefault(false)
      main.post {
        if (saved) onPublished?.invoke()
        done(saved)
      }
    }
  }

  @Synchronized private fun saveText(context: Context, rawText: String): String? {
    val trimmed = rawText.trim()
    if (trimmed.isEmpty()) return null
    val id = UUID.randomUUID().toString()
    val directory = File(root(context), id)
    check(directory.mkdirs()) { "Could not create shared draft storage." }
    val payloads = JSONArray().put(JSONObject().put("shareType", "text").put("value", trimmed))
    val manifest = JSONObject().put("id", id).put("payloads", payloads)
    val temporary = File(directory, "handoff.tmp")
    temporary.outputStream().use { it.write(manifest.toString().toByteArray()); it.fd.sync() }
    check(temporary.renameTo(File(directory, "handoff.json"))) { "Could not save shared draft." }
    return id
  }

  @JvmStatic fun capture(context: Context, intent: Intent?, restoredId: String? = null) {
    if (intent == null || intent.action !in listOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)) return
    // Extras belong to an untrusted sender. Only Activity saved state may restore our UUID.
    val id = restoredId?.takeIf { candidate ->
      runCatching { UUID.fromString(candidate).toString().equals(candidate, ignoreCase = true) }.getOrDefault(false)
    } ?: UUID.randomUUID().toString()
    intent.putExtra(ID, id)
    val copy = Intent(context, DovoShareCaptureService::class.java).apply {
      action = intent.action
      type = intent.type
      replaceExtras(intent)
      clipData = intent.clipData
      flags = intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION
    }
    try {
      context.startService(copy)
    } catch (_: IllegalStateException) {
      // If service startup is restricted, use the activity's original grant.
      enqueue(context.applicationContext, copy) {}
    }
  }

  internal fun enqueue(context: Context, intent: Intent, done: () -> Unit) {
    shareWorker.execute {
      val result = runCatching { save(context, intent) }
      main.post {
        try {
          if (result.isFailure) {
            Toast.makeText(context, "Could not save shared files.", Toast.LENGTH_LONG).show()
          } else if (result.getOrNull() == true) {
            onPublished?.invoke()
          }
        } finally {
          done()
        }
      }
    }
  }

  @Synchronized private fun save(context: Context, intent: Intent): Boolean {
    val id = requireNotNull(intent.getStringExtra(ID))
    if (context.getSharedPreferences("dovo-share-receipts", Context.MODE_PRIVATE).getBoolean(id, false)) return false
    val directory = File(root(context), id)
    if (File(directory, "handoff.json").exists()) return false
    if (directory.exists()) check(directory.deleteRecursively()) { "Could not remove interrupted share." }
    check(directory.mkdirs()) { "Could not create shared draft storage." }
    val payloads = JSONArray()
    var issue: String? = null
    try {
      intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.let {
        payloads.put(JSONObject().put("shareType", "text").put("value", it))
      }
      @Suppress("DEPRECATION")
      val streams = if (intent.action == Intent.ACTION_SEND_MULTIPLE)
        intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.toList() ?: emptyList()
      else listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
      val uris = (streams + (0 until (intent.clipData?.itemCount ?: 0)).mapNotNull { intent.clipData?.getItemAt(it)?.uri }).distinct()
      require(uris.size <= 5) { "Attach up to 5 files per message." }
      var remaining = BUDGET - root(context).walkTopDown().filter { it.isFile }.sumOf { it.length() }
      uris.forEachIndexed { index, uri ->
        // External callers must grant provider access. A file:// URI would be opened as Dovo
        // and could name app-private data that the sending app cannot itself read.
        require(uri.scheme == "content") { "Share files using a content provider. Direct file addresses are not supported." }
        val resolver = context.contentResolver
        var name = uri.lastPathSegment ?: "attachment"
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
          if (cursor.moveToFirst()) name = cursor.getString(0) ?: name
        }
        val target = File(directory, "file-$index")
        resolver.openInputStream(uri)?.use { input ->
          target.outputStream().use { output ->
            val buffer = ByteArray(8192)
            while (true) {
              val count = input.read(buffer)
              if (count < 0) break
              remaining -= count
              require(remaining >= 0) { "Shared drafts can use up to 50 MB. Open or discard a saved share first." }
              output.write(buffer, 0, count)
            }
            output.fd.sync()
          }
        } ?: error("Could not read shared file.")
        val mimeType = resolver.getType(uri) ?: intent.type ?: "application/octet-stream"
        if (!name.contains('.')) {
          val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType)
          if (!ext.isNullOrBlank()) name = "$name.$ext"
        }
        payloads.put(JSONObject().put("shareType", "file").put("value", Uri.fromFile(target).toString())
          .put("name", name).put("mimeType", mimeType))
      }
    } catch (cause: Exception) {
      var cleanupFailed = false
      directory.listFiles()?.forEach { if (!it.delete()) cleanupFailed = true }
      issue = (cause.message ?: "Could not save shared files.") +
        if (cleanupFailed) " Could not remove the incomplete copy; discard this share to retry." else ""
    }
    val manifest = JSONObject().put("id", id).put("payloads", if (issue == null) payloads else JSONArray())
    if (issue != null) manifest.put("error", issue)
    putShareTarget(manifest, intent)
    val temporary = File(directory, "handoff.tmp")
    temporary.outputStream().use { it.write(manifest.toString().toByteArray()); it.fd.sync() }
    check(temporary.renameTo(File(directory, "handoff.json"))) { "Could not save shared draft." }
    return true
  }

  @Synchronized fun pending(context: Context): String = JSONArray().also { result ->
    root(context).listFiles()?.sortedBy { it.lastModified() }?.forEach { originalDirectory ->
      val originalManifest = File(originalDirectory, "handoff.json")
      if (!originalManifest.exists()) {
        check(originalDirectory.deleteRecursively()) { "Could not remove interrupted share." }
        return@forEach
      }
      // The directory is the ownership boundary; never trust an ID from manifest contents.
      val validId = runCatching {
        UUID.fromString(originalDirectory.name).toString().equals(originalDirectory.name, ignoreCase = true)
      }.getOrDefault(false)
      val directory = if (validId) originalDirectory else File(root(context), UUID.randomUUID().toString()).also {
        check(originalDirectory.renameTo(it)) { "Could not isolate damaged share." }
      }
      val envelope = JSONObject().put("id", directory.name)
      try {
        // JSON is parsed per handoff in JS. Corrupt bytes remain untouched until explicit discard.
        envelope.put("manifest", File(directory, "handoff.json").readText())
      } catch (cause: Exception) {
        envelope.put("error", "This saved share could not be read. Discard it and share the content again.")
      }
      result.put(envelope)
    }
  }.toString()

  @Synchronized fun acknowledge(context: Context, id: String) {
    require(runCatching { UUID.fromString(id) }.isSuccess) { "Invalid share ID" }
    check(context.getSharedPreferences("dovo-share-receipts", Context.MODE_PRIVATE).edit().putBoolean(id, true).commit()) {
      "Could not acknowledge incoming share."
    }
    val directory = File(root(context), id)
    check(!directory.exists() || directory.deleteRecursively()) { "Could not clear incoming share." }
  }
  /** Publish Android Direct Share targets (#50) and launcher actions (#48). */
  @JvmStatic fun publishAndroidShortcuts(context: Context, targetsJson: String, waitingCount: Int): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N_MR1) return false
    val manager = context.getSystemService(ShortcutManager::class.java) ?: return false
    val activity = context.packageManager.getLaunchIntentForPackage(context.packageName)?.component ?: return false
    val staticCount = manager.manifestShortcuts.count { it.activity == activity }
    val capacity = (manager.maxShortcutCountPerActivity - staticCount).coerceAtLeast(0)
    val iconRes = context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_menu_send
    val icon = Icon.createWithResource(context, iconRes)
    val actions = mutableListOf<ShortcutInfo>()
    val threads = mutableListOf<ShortcutInfo>()

    val newThreadIntent = Intent(Intent.ACTION_VIEW, Uri.parse("dovo://new")).setPackage(context.packageName)
    actions.add(
      ShortcutInfo.Builder(context, "dovo-action-new")
        .setShortLabel("New thread")
        .setLongLabel("Start a new Dovo thread")
        .setIcon(icon)
        .setIntent(newThreadIntent)
        .build()
    )
    val attentionIntent = Intent(Intent.ACTION_VIEW, Uri.parse("dovo://agents")).setPackage(context.packageName)
    actions.add(
      ShortcutInfo.Builder(context, "dovo-action-attention")
        .setShortLabel(if (waitingCount > 0) "$waitingCount need you" else "Check agents")
        .setLongLabel(if (waitingCount > 0) "$waitingCount agents need you" else "Check active Dovo agents")
        .setIcon(icon)
        .setIntent(attentionIntent)
        .build()
    )

    val parsed = runCatching { JSONArray(targetsJson) }.getOrNull()
    if (parsed != null) {
      val shareCategories = setOf("com.dovo.studio.category.SHARE_TARGET")
      for (i in 0 until minOf(parsed.length(), 4)) {
        val item = parsed.optJSONObject(i) ?: continue
        val id = item.optString("id").trim()
        val runtimeId = item.optString("runtimeId").trim()
        val title = item.optString("title").trim().take(36)
        if (id.isEmpty() || title.isEmpty()) continue
        val computer = if (runtimeId.isEmpty()) "" else "&runtimeId=${Uri.encode(runtimeId)}"
        val shareIntent = Intent(Intent.ACTION_VIEW, Uri.parse("dovo://thread?id=${Uri.encode(id)}$computer"))
          .setPackage(context.packageName)
        val builder = ShortcutInfo.Builder(context, threadShortcutId(runtimeId, id))
          .setShortLabel(title)
          .setLongLabel(title)
          .setIcon(icon)
          .setCategories(shareCategories)
          .setIntent(shareIntent)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          builder.setLongLived(true)
        }
        threads.add(builder.setActivity(activity).build())
      }
    }
    return manager.setDynamicShortcuts((threads + actions).take(capacity))
  }
}

class DovoShareInboxModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DovoShareInbox")
    Events("onSharePublished")
    OnStartObserving { DovoShareInbox.onPublished = { sendEvent("onSharePublished", emptyMap<String, Any>()) } }
    OnStopObserving { DovoShareInbox.onPublished = null }
    OnDestroy { DovoShareInbox.onPublished = null }
    AsyncFunction("pending") { ->
      val context = appContext.reactContext ?: return@AsyncFunction "[]"
      DovoShareInbox.pending(context)
    }
    AsyncFunction("acknowledge") { id: String ->
      val context = appContext.reactContext ?: return@AsyncFunction Unit
      DovoShareInbox.acknowledge(context, id)
    }
    AsyncFunction("publishShortcuts") { targetsJson: String, waitingCount: Int ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      DovoShareInbox.publishAndroidShortcuts(context, targetsJson, waitingCount)
    }
  }
}
