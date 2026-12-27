package expo.modules.dovokeyboard

import android.content.Context
import android.content.pm.PackageManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

internal object DovoKeyboardStore {
  const val FILE_CLIPBOARD = "clipboard-history.json"
  const val FILE_CLIPBOARD_SYNC = "clipboard-sync.json"
  private const val FILE_DELETED_CLIP = "clipboard-deleted.json"
  const val FILE_SNIPPETS = "snippets.json"
  const val FILE_CONFIG = "config.json"
  const val FILE_CATALOG = "catalog.json"
  const val FILE_PENDING_DICTATION = "pending-dictation.json"
  const val FILE_RECENT_EMOJIS = "recent-emojis.json"
  const val FILE_EMOJI_SKIN_TONES = "emoji-skin-tones.json"
  const val FILE_USER_PREDICTIONS = "user-predictions.json"

  private const val MAX_CLIPBOARD_ITEMS = 50
  private const val MAX_CLIPBOARD_CHARS = 8000

  private val allowedFiles = setOf(
    FILE_CLIPBOARD,
    FILE_CLIPBOARD_SYNC,
    FILE_DELETED_CLIP,
    FILE_SNIPPETS,
    FILE_CONFIG,
    FILE_CATALOG,
    FILE_PENDING_DICTATION,
    FILE_RECENT_EMOJIS,
    FILE_EMOJI_SKIN_TONES,
    FILE_USER_PREDICTIONS,
  )

  // Store tokens and clipboard history in noBackupFilesDir so Android Auto Backup never uploads them.
  private fun rootDir(context: Context): File {
    val secureDir = File(context.noBackupFilesDir, "dovo-keyboard")
    if (!secureDir.exists()) {
      secureDir.mkdirs()
      val legacyDir = File(context.filesDir, "dovo-keyboard")
      if (legacyDir.exists() && legacyDir.isDirectory) {
        legacyDir.listFiles()?.forEach { oldFile ->
          if (oldFile.isFile && allowedFiles.contains(oldFile.name)) {
            val dest = File(secureDir, oldFile.name)
            if (!dest.exists()) {
              runCatching { oldFile.copyTo(dest, overwrite = false) }
            }
            runCatching { oldFile.delete() }
          }
        }
        runCatching { legacyDir.delete() }
      }
    }
    return secureDir
  }

  /** Changes on every write that a running keyboard has to load again. */
  @Volatile
  var revision = 0
    private set

  fun isAllowed(name: String): Boolean = allowedFiles.contains(name)

  @Synchronized
  fun readText(context: Context, name: String): String? {
    require(isAllowed(name)) { "Unsupported keyboard storage file: $name" }
    val target = File(rootDir(context), name)
    if (!target.exists()) return null
    return runCatching { target.readText(Charsets.UTF_8) }.getOrNull()
  }

  @Synchronized
  fun writeText(context: Context, name: String, content: String): Boolean {
    replaceFile(context, name, content)
    revision += 1
    return true
  }

  @Synchronized
  private fun replaceFile(context: Context, name: String, content: String) {
    require(isAllowed(name)) { "Unsupported keyboard storage file: $name" }
    val dir = rootDir(context)
    val tmp = File(dir, "$name.tmp")
    val target = File(dir, name)
    tmp.writeText(content, Charsets.UTF_8)
    if (!tmp.renameTo(target)) {
      target.writeText(content, Charsets.UTF_8)
      tmp.delete()
    }
  }

  fun nowIso(): String {
    val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    sdf.timeZone = TimeZone.getTimeZone("UTC")
    return sdf.format(Date())
  }

  data class ClipboardItem(
    val id: String,
    val text: String,
    val source: String,
    val sourceLabel: String?,
    val pinned: Boolean,
    val createdAt: String,
    val updatedAt: String,
  )

  data class SnippetItem(
    val id: String,
    val title: String,
    val text: String,
    val shortcut: String?,
  )

  data class ProjectItem(
    val id: String,
    val name: String,
    val branch: String?,
    val kind: String,
    val pinned: Boolean,
  )

  data class ModelItem(
    val id: String,
    val label: String,
    val agentId: String,
    val provider: String,
    val model: String,
    val reasoning: String,
    val acpInstallationId: String?,
    val instructions: String,
    val endpoint: String,
    val permission: String,
    val approvalPolicy: String?,
    val sandboxMode: String?,
    val args: List<String> = emptyList(),
  )

  data class QuickAiModelItem(
    val id: String,
    val name: String,
  )

  data class MachineItem(
    val id: String,
    val name: String,
    val address: String,
    val runtimeId: String?,
    val alternateAddresses: List<String>,
    val token: String,
    val online: Boolean,
    val quickAiSupported: Boolean,
    val threadStartSupported: Boolean,
    val autoProjectSupported: Boolean,
    val scratchRepositoryId: String,
    val projects: List<ProjectItem>,
    val models: List<ModelItem>,
    val quickAiModels: List<QuickAiModelItem>,
    val defaultModelId: String?,
  ) {
    val route by lazy { KeyboardRuntimeRoute(address, alternateAddresses, runtimeId) }
  }

  data class RuntimeCatalog(
    val selectedMachineId: String?,
    val machines: List<MachineItem>,
  )

  data class KeyboardSettings(
    val language: String = "en",
    val secondaryLanguage: String = "nl",
    val keyHeight: String = "normal",
    val showNumberRow: Boolean = false,
    val keyPreviewPopup: Boolean = true,
    val autoCorrection: Boolean = true,
    val autoCapitalization: Boolean = true,
    val doubleSpacePeriod: Boolean = true,
    val textReplacements: Boolean = true,
    val quickPasteBar: Boolean = true,
    val spacebarTrackpad: Boolean = true,
    val showToolbar: Boolean = true,
    val showSuggestions: Boolean = true,
    val clipboardCaptureEnabled: Boolean = true,
    val hapticFeedback: Boolean = true,
    val hapticStrength: String = "light",
    val dictationEnabled: Boolean = true,
    val quickAiEnabled: Boolean = true,
    val quickThreadEnabled: Boolean = true,
    val gifProvider: String = "klipy",
    val gifApiKey: String = "",
  )

  fun loadConfig(context: Context): KeyboardSettings {
    val raw = readText(context, FILE_CONFIG) ?: return KeyboardSettings()
    return runCatching {
      val obj = JSONObject(raw)
      val language = if (obj.optString("language") == "nl") "nl" else "en"
      val secondary = obj.optString("secondaryLanguage").takeIf { it == "en" || it == "nl" }
        ?: if (language == "en") "nl" else "en"
      val keyHeight = obj.optString("keyHeight", "normal").takeIf {
        it == "compact" || it == "normal" || it == "tall"
      } ?: "normal"
      val hapticStrength = obj.optString("hapticStrength", "light").takeIf {
        it == "off" || it == "light" || it == "medium"
      } ?: "light"
      KeyboardSettings(
        language = language,
        secondaryLanguage = secondary,
        keyHeight = keyHeight,
        showNumberRow = obj.optBoolean("showNumberRow", false),
        keyPreviewPopup = obj.optBoolean("keyPreviewPopup", true),
        autoCorrection = obj.optBoolean("autoCorrection", true),
        autoCapitalization = obj.optBoolean("autoCapitalization", true),
        doubleSpacePeriod = obj.optBoolean("doubleSpacePeriod", true),
        textReplacements = obj.optBoolean("textReplacements", true),
        quickPasteBar = obj.optBoolean("quickPasteBar", true),
        spacebarTrackpad = obj.optBoolean("spacebarTrackpad", true),
        showToolbar = obj.optBoolean("showToolbar", true),
        showSuggestions = obj.optBoolean("showSuggestions", true),
        clipboardCaptureEnabled = obj.optBoolean("clipboardCaptureEnabled", true),
        hapticFeedback = obj.optBoolean("hapticFeedback", true),
        hapticStrength = hapticStrength,
        dictationEnabled = obj.optBoolean("dictationEnabled", true),
        quickAiEnabled = obj.optBoolean("quickAiEnabled", true),
        quickThreadEnabled = obj.optBoolean("quickThreadEnabled", true),
        gifProvider = obj.optString("gifProvider", "klipy").takeIf { it == "giphy" || it == "tenor" } ?: "klipy",
        gifApiKey = obj.optString("gifApiKey", "").trim(),
      )
    }.getOrDefault(KeyboardSettings())
  }

  fun saveLanguage(context: Context, language: String) {
    val existing = runCatching {
      JSONObject(readText(context, FILE_CONFIG) ?: "{}")
    }.getOrDefault(JSONObject())
    existing.put("language", if (language == "nl") "nl" else "en")
    existing.put("secondaryLanguage", if (language == "nl") "en" else "nl")
    writeText(context, FILE_CONFIG, existing.toString())
  }

  fun loadClipboard(context: Context): MutableList<ClipboardItem> {
    val raw = readText(context, FILE_CLIPBOARD) ?: return mutableListOf()
    val result = mutableListOf<ClipboardItem>()
    runCatching {
      val array = JSONArray(raw)
      for (i in 0 until array.length()) {
        val row = array.optJSONObject(i) ?: continue
        val id = row.optString("id").trim()
        val text = row.optString("text").trim()
        if (id.isEmpty() || text.isEmpty()) continue
        result.add(
          ClipboardItem(
            id = id,
            text = text,
            source = if (row.optString("source") == "synced") "synced" else "local",
            sourceLabel = row.optString("sourceLabel").trim().takeIf { it.isNotEmpty() },
            pinned = row.optBoolean("pinned", false),
            createdAt = row.optString("createdAt", nowIso()),
            updatedAt = row.optString("updatedAt", nowIso()),
          ),
        )
      }
    }
    return sortClipboard(result)
  }

  fun saveClipboard(context: Context, items: List<ClipboardItem>) {
    val sorted = trimClipboard(items)
    val array = JSONArray()
    for (item in sorted) {
      val row = JSONObject()
        .put("id", item.id)
        .put("text", item.text)
        .put("source", item.source)
        .put("pinned", item.pinned)
        .put("createdAt", item.createdAt)
        .put("updatedAt", item.updatedAt)
      if (!item.sourceLabel.isNullOrEmpty()) row.put("sourceLabel", item.sourceLabel)
      array.put(row)
    }
    writeText(context, FILE_CLIPBOARD, array.toString())
  }

  fun recordClipboard(context: Context, rawText: String): List<ClipboardItem> {
    val text = clipText(rawText)
    val current = loadClipboard(context)
    if (text.isEmpty() || isLatestClip(current, text)) return current
    val trimmed = trimClipboard(withRecordedClip(current, text, nowIso()))
    saveClipboard(context, trimmed)
    return trimmed
  }

  fun clipText(rawText: String): String = rawText.trim().take(MAX_CLIPBOARD_CHARS)

  /** Keeps the source of a known clip. A shared clip must stay `synced`, or a delete stays local. */
  fun withRecordedClip(items: List<ClipboardItem>, text: String, now: String): List<ClipboardItem> {
    if (items.any { it.text == text }) {
      return items.map { if (it.text == text) it.copy(updatedAt = now) else it }
    }
    val clip = ClipboardItem(
      id = UUID.randomUUID().toString(),
      text = text,
      source = "local",
      sourceLabel = null,
      pinned = false,
      createdAt = now,
      updatedAt = now,
    )
    return listOf(clip) + items
  }

  fun isLatestClip(items: List<ClipboardItem>, text: String): Boolean =
    items.maxByOrNull { it.updatedAt }?.text == text

  /**
   * Clips that auto share sends when the clipboard panel opens. Dovo Studio uses the same rule. A
   * clip is usually recorded before that, when it is copied, and stays `local` until it is sent.
   */
  fun clipsToShare(items: List<ClipboardItem>, autoShare: Boolean): List<ClipboardItem> =
    if (autoShare) items.filter { it.source == "local" } else emptyList()

  /** The copy time of a deleted clip that is still on the system clipboard. */
  fun loadDeletedClipTimestamp(context: Context): Long? =
    readText(context, FILE_DELETED_CLIP)?.trim()?.toLongOrNull()

  fun saveDeletedClipTimestamp(context: Context, timestamp: Long) {
    writeText(context, FILE_DELETED_CLIP, timestamp.toString())
  }

  fun togglePin(context: Context, id: String): List<ClipboardItem> {
    val now = nowIso()
    val updated = loadClipboard(context).map { item ->
      if (item.id == id) item.copy(pinned = !item.pinned, updatedAt = now) else item
    }
    val sorted = trimClipboard(updated)
    saveClipboard(context, sorted)
    return sorted
  }

  fun deleteClipboard(context: Context, id: String): List<ClipboardItem> {
    val updated = loadClipboard(context).filterNot { it.id == id }
    saveClipboard(context, updated)
    return updated
  }

  private fun sortClipboard(items: List<ClipboardItem>): MutableList<ClipboardItem> =
    items.sortedWith(
      compareByDescending<ClipboardItem> { it.pinned }
        .thenByDescending { it.updatedAt },
    ).toMutableList()

  private fun trimClipboard(items: List<ClipboardItem>): List<ClipboardItem> {
    val sorted = sortClipboard(items)
    if (sorted.size <= MAX_CLIPBOARD_ITEMS) return sorted
    val pinned = sorted.filter { it.pinned }.take(MAX_CLIPBOARD_ITEMS)
    val unpinned = sorted.filterNot { it.pinned }.take((MAX_CLIPBOARD_ITEMS - pinned.size).coerceAtLeast(0))
    return pinned + unpinned
  }

  fun loadSnippets(context: Context): List<SnippetItem> {
    val raw = readText(context, FILE_SNIPPETS) ?: return emptyList()
    val result = mutableListOf<SnippetItem>()
    runCatching {
      val array = JSONArray(raw)
      for (i in 0 until array.length()) {
        val row = array.optJSONObject(i) ?: continue
        val id = row.optString("id").trim()
        val title = row.optString("title").trim()
        val text = row.optString("text").trim()
        if (id.isEmpty() || title.isEmpty() || text.isEmpty()) continue
        result.add(
          SnippetItem(
            id = id,
            title = title,
            text = text,
            shortcut = row.optString("shortcut").trim().takeIf { it.isNotEmpty() },
          ),
        )
      }
    }
    return result
  }

  fun loadCatalog(context: Context): RuntimeCatalog {
    val raw = readText(context, FILE_CATALOG) ?: return RuntimeCatalog(null, emptyList())
    return parseCatalog(raw)
  }

  internal fun parseCatalog(raw: String): RuntimeCatalog {
    return runCatching {
      val obj = JSONObject(raw)
      val selectedMachineId = obj.optString("selectedMachineId").takeIf { it.isNotEmpty() }
      val machinesArray = obj.optJSONArray("machines") ?: JSONArray()
      val machines = mutableListOf<MachineItem>()
      for (i in 0 until machinesArray.length()) {
        val m = machinesArray.optJSONObject(i) ?: continue
        val projects = mutableListOf<ProjectItem>()
        val projArr = m.optJSONArray("projects") ?: JSONArray()
        for (pIndex in 0 until projArr.length()) {
          val p = projArr.optJSONObject(pIndex) ?: continue
          projects.add(
            ProjectItem(
              id = p.optString("id"),
              name = p.optString("name"),
              branch = p.optString("branch").takeIf { it.isNotEmpty() },
              kind = p.optString("kind", "project"),
              pinned = p.optBoolean("pinned", false),
            ),
          )
        }
        val models = mutableListOf<ModelItem>()
        val modelArr = m.optJSONArray("models") ?: JSONArray()
        for (mIndex in 0 until modelArr.length()) {
          val model = modelArr.optJSONObject(mIndex) ?: continue
          models.add(
            ModelItem(
              id = model.optString("id"),
              label = model.optString("label"),
              agentId = model.optString("agentId"),
              provider = model.optString("provider", "codex"),
              model = model.optString("model"),
              reasoning = model.optString("reasoning"),
              acpInstallationId = model.optString("acpInstallationId").takeIf { it.isNotEmpty() },
              instructions = model.optString("instructions", ""),
              endpoint = model.optString("endpoint", ""),
              permission = model.optString("permission", "workspace-write"),
              approvalPolicy = model.optString("approvalPolicy").takeIf { it.isNotEmpty() },
              sandboxMode = model.optString("sandboxMode").takeIf { it.isNotEmpty() },
              args = model.optJSONArray("args")
                ?.let { list -> List(list.length()) { list.optString(it) } }.orEmpty(),
            ),
          )
        }
        val quickAiModels = mutableListOf<QuickAiModelItem>()
        val qaArr = m.optJSONArray("quickAiModels") ?: JSONArray()
        for (qaIndex in 0 until qaArr.length()) {
          val qa = qaArr.optJSONObject(qaIndex) ?: continue
          quickAiModels.add(QuickAiModelItem(id = qa.optString("id"), name = qa.optString("name")))
        }
        machines.add(
          MachineItem(
            id = m.optString("id"),
            name = m.optString("name"),
            address = m.optString("address"),
            runtimeId = m.optString("runtimeId").takeIf { it.isNotEmpty() },
            alternateAddresses = m.optJSONArray("alternateAddresses")
              ?.let { list -> List(list.length()) { list.optString(it) } }.orEmpty(),
            token = m.optString("token"),
            online = m.optBoolean("online", false),
            quickAiSupported = m.optBoolean("quickAiSupported", false),
            threadStartSupported = m.optBoolean("threadStartSupported", false),
            autoProjectSupported = m.optBoolean("autoProjectSupported", false),
            scratchRepositoryId = m.optString("scratchRepositoryId", "__dovo_scratch__"),
            projects = projects,
            models = models,
            quickAiModels = quickAiModels,
            defaultModelId = m.optString("defaultModelId").takeIf { it.isNotEmpty() },
          ),
        )
      }
      RuntimeCatalog(selectedMachineId, machines)
    }.getOrDefault(RuntimeCatalog(null, emptyList()))
  }

  fun peekPendingDictation(context: Context): String? {
    val raw = readText(context, FILE_PENDING_DICTATION) ?: return null
    if (raw.isBlank()) return null
    return runCatching {
      JSONObject(raw).optString("text").trim().takeIf { it.isNotEmpty() }
    }.getOrNull()
  }

  fun clearPendingDictation(context: Context) {
    writeText(context, FILE_PENDING_DICTATION, "")
  }

  fun loadRecentEmojis(context: Context): List<String> {
    val raw = readText(context, FILE_RECENT_EMOJIS) ?: return emptyList()
    val result = mutableListOf<String>()
    runCatching {
      val array = JSONArray(raw)
      for (i in 0 until array.length()) {
        val emoji = array.optString(i).trim()
        if (emoji.isNotEmpty() && !result.contains(emoji)) result.add(emoji)
      }
    }
    return result
  }

  data class ClipboardSyncConfig(
    val enabled: Boolean,
    val autoShare: Boolean,
    val runtimeId: String,
    val runtimeName: String,
    val endpoint: String,
    val token: String,
    val vault: String,
    val keyBase64: String,
    val cursor: String?,
    val deviceLabel: String,
    val retentionDays: Int,
    val pendingRemove: List<String>,
    val lastSyncedAt: String?,
  )

  data class BundledEmojiItem(
    val emoji: String,
    val keywords: String,
    val toneTemplate: String?,
  ) {
    fun variants(): List<String> {
      val tpl = toneTemplate ?: return listOf(emoji)
      val tones = listOf("\uD83C\uDFFB", "\uD83C\uDFFC", "\uD83C\uDFFD", "\uD83C\uDFFE", "\uD83C\uDFFF")
      return listOf(emoji) + tones.map { tpl.replace("\u0001", it) }
    }
  }

  data class BundledEmojiCategory(
    val id: String,
    val iconLabel: String,
    val title: String,
    val items: List<BundledEmojiItem>,
  )

  private var cachedEmojiCatalog: List<BundledEmojiCategory>? = null

  fun loadBundledEmojiCatalog(context: Context): List<BundledEmojiCategory> {
    cachedEmojiCatalog?.let { return it }
    val resId = context.resources.getIdentifier("dovo_emojis", "raw", context.packageName)
    if (resId == 0) return emptyList()
    val categories = mutableListOf(
      BundledEmojiCategory("recent", "🕒", "Frequently Used", emptyList()),
    )
    val iconById = mapOf(
      "smileys" to "😀",
      "nature" to "🐻",
      "food" to "🍔",
      "activity" to "⚽",
      "travel" to "✈️",
      "objects" to "💡",
      "symbols" to "❤️",
      "flags" to "🏁",
    )
    runCatching {
      val raw = context.resources.openRawResource(resId).bufferedReader(Charsets.UTF_8).use { it.readText() }
      val root = JSONObject(raw)
      val arr = root.optJSONArray("c") ?: JSONArray()
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val id = obj.optString("id")
        val title = obj.optString("title")
        val rawItems = obj.optJSONArray("items") ?: JSONArray()
        val items = ArrayList<BundledEmojiItem>(rawItems.length())
        for (j in 0 until rawItems.length()) {
          val tuple = rawItems.optJSONArray(j) ?: continue
          if (tuple.length() < 2) continue
          val emoji = tuple.optString(0)
          val kws = tuple.optString(1)
          val tpl = if (tuple.length() >= 3 && !tuple.isNull(2)) tuple.optString(2).takeIf { it.isNotEmpty() } else null
          if (emoji.isNotEmpty()) {
            items.add(BundledEmojiItem(emoji, kws, tpl))
          }
        }
        categories.add(BundledEmojiCategory(id, iconById[id] ?: "😀", title, items))
      }
    }
    if (categories.size > 1) {
      cachedEmojiCatalog = categories
    }
    return categories
  }

  fun loadEmojiSkinTones(context: Context): MutableMap<String, String> {
    val raw = readText(context, FILE_EMOJI_SKIN_TONES) ?: return mutableMapOf()
    val map = mutableMapOf<String, String>()
    runCatching {
      val obj = JSONObject(raw)
      val keys = obj.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        val v = obj.optString(k)
        if (k.isNotEmpty() && v.isNotEmpty()) map[k] = v
      }
    }
    return map
  }

  fun saveEmojiSkinTone(context: Context, base: String, variant: String): MutableMap<String, String> {
    val map = loadEmojiSkinTones(context)
    if (variant == base) map.remove(base) else map[base] = variant
    val obj = JSONObject()
    for ((k, v) in map) obj.put(k, v)
    writeText(context, FILE_EMOJI_SKIN_TONES, obj.toString())
    return map
  }

  fun loadClipboardSyncConfig(context: Context): ClipboardSyncConfig? {
    val raw = readText(context, FILE_CLIPBOARD_SYNC) ?: return null
    if (raw.isBlank()) return null
    return runCatching {
      val obj = JSONObject(raw)
      val rem = mutableListOf<String>()
      val remArr = obj.optJSONArray("pendingRemove") ?: JSONArray()
      for (i in 0 until remArr.length()) {
        val id = remArr.optString(i).trim()
        if (id.isNotEmpty()) rem.add(id)
      }
      val days = obj.optInt("retentionDays", 7).let { if (it == 1 || it == 30) it else 7 }
      ClipboardSyncConfig(
        enabled = obj.optBoolean("enabled", false),
        autoShare = obj.optBoolean("autoShare", true),
        runtimeId = obj.optString("runtimeId", ""),
        runtimeName = obj.optString("runtimeName", ""),
        endpoint = obj.optString("endpoint", ""),
        token = obj.optString("token", ""),
        vault = obj.optString("vault", ""),
        keyBase64 = obj.optString("keyBase64", ""),
        cursor = obj.optString("cursor", "").takeIf { it.isNotEmpty() },
        deviceLabel = obj.optString("deviceLabel", "Android").ifBlank { "Android" },
        retentionDays = days,
        pendingRemove = rem,
        lastSyncedAt = obj.optString("lastSyncedAt", "").takeIf { it.isNotEmpty() },
      )
    }.getOrNull()
  }

  /** Applies [change] to the newest settings, because clipboard syncs can overlap. */
  @Synchronized
  fun updateClipboardSyncConfig(
    context: Context,
    change: (ClipboardSyncConfig) -> ClipboardSyncConfig,
  ): ClipboardSyncConfig? {
    val saved = loadClipboardSyncConfig(context) ?: return null
    val updated = change(saved)
    if (updated != saved) saveClipboardSyncConfig(context, updated)
    return updated
  }

  private fun saveClipboardSyncConfig(context: Context, cfg: ClipboardSyncConfig) {
    val remArr = JSONArray()
    for (id in cfg.pendingRemove) remArr.put(id)
    val obj = JSONObject()
      .put("enabled", cfg.enabled)
      .put("autoShare", cfg.autoShare)
      .put("runtimeId", cfg.runtimeId)
      .put("runtimeName", cfg.runtimeName)
      .put("endpoint", cfg.endpoint)
      .put("token", cfg.token)
      .put("vault", cfg.vault)
      .put("keyBase64", cfg.keyBase64)
      .put("deviceLabel", cfg.deviceLabel)
      .put("retentionDays", cfg.retentionDays)
      .put("pendingRemove", remArr)
    if (!cfg.cursor.isNullOrEmpty()) obj.put("cursor", cfg.cursor)
    if (!cfg.lastSyncedAt.isNullOrEmpty()) obj.put("lastSyncedAt", cfg.lastSyncedAt)
    writeText(context, FILE_CLIPBOARD_SYNC, obj.toString())
  }

  fun defaultKlipyApiKey(context: Context): String {
    return runCatching {
      val appInfo = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
      appInfo.metaData?.getString("com.dovo.studio.KLIPY_API_KEY")?.trim().orEmpty()
    }.getOrDefault("")
  }

  fun resolvedGifApiKey(context: Context, settings: KeyboardSettings): String {
    val personal = settings.gifApiKey.trim()
    if (personal.isNotEmpty()) return personal
    return if (settings.gifProvider != "giphy") defaultKlipyApiKey(context) else ""
  }

  fun recordRecentEmoji(context: Context, emoji: String): List<String> {
    val next = (listOf(emoji) + loadRecentEmojis(context).filterNot { it == emoji }).take(40)
    val array = JSONArray()
    for (item in next) array.put(item)
    writeText(context, FILE_RECENT_EMOJIS, array.toString())
    return next
  }

  fun loadUserPredictions(context: Context): DovoPredictionEngine.UserPredictionData {
    val raw = readText(context, FILE_USER_PREDICTIONS) ?: return DovoPredictionEngine.UserPredictionData.EMPTY
    if (raw.isBlank()) return DovoPredictionEngine.UserPredictionData.EMPTY
    return runCatching {
      val obj = JSONObject(raw)
      val unigrams = linkedMapOf<String, DovoPredictionEngine.WordEntry>()
      obj.optJSONObject("unigrams")?.let { uniObj ->
        val keys = uniObj.keys()
        while (keys.hasNext()) {
          val k = keys.next()
          val entry = uniObj.optJSONObject(k) ?: continue
          val count = entry.optInt("count", 0)
          val display = entry.optString("display", k)
          if (k.isNotEmpty() && count > 0) {
            unigrams[k] = DovoPredictionEngine.WordEntry(count, display.ifEmpty { k })
          }
        }
      }
      val bigrams = linkedMapOf<String, MutableMap<String, Int>>()
      obj.optJSONObject("bigrams")?.let { biObj ->
        val keys = biObj.keys()
        while (keys.hasNext()) {
          val src = keys.next()
          val targetsObj = biObj.optJSONObject(src) ?: continue
          val targets = linkedMapOf<String, Int>()
          val tKeys = targetsObj.keys()
          while (tKeys.hasNext()) {
            val t = tKeys.next()
            val c = targetsObj.optInt(t, 0)
            if (t.isNotEmpty() && c > 0) targets[t] = c
          }
          if (targets.isNotEmpty()) bigrams[src] = targets
        }
      }
      val starters = linkedMapOf<String, Int>()
      obj.optJSONObject("sentenceStarters")?.let { stObj ->
        val keys = stObj.keys()
        while (keys.hasNext()) {
          val s = keys.next()
          val c = stObj.optInt(s, 0)
          if (s.isNotEmpty() && c > 0) starters[s] = c
        }
      }
      val rejected = mutableListOf<String>()
      obj.optJSONArray("rejectedAutoCorrections")?.let { arr ->
        for (i in 0 until arr.length()) {
          val item = arr.optString(i).trim()
          if (item.isNotEmpty()) rejected.add(item)
        }
      }
      DovoPredictionEngine.UserPredictionData(
        version = obj.optInt("version", 1),
        unigrams = unigrams,
        bigrams = bigrams,
        sentenceStarters = starters,
        rejectedAutoCorrections = rejected,
      )
    }.getOrElse { DovoPredictionEngine.UserPredictionData.EMPTY }
  }

  fun saveUserPredictions(context: Context, data: DovoPredictionEngine.UserPredictionData) {
    val uniObj = JSONObject()
    for ((k, entry) in data.unigrams) {
      uniObj.put(k, JSONObject().put("count", entry.count).put("display", entry.display))
    }
    val biObj = JSONObject()
    for ((src, targets) in data.bigrams) {
      val tObj = JSONObject()
      for ((t, c) in targets) tObj.put(t, c)
      biObj.put(src, tObj)
    }
    val stObj = JSONObject()
    for ((s, c) in data.sentenceStarters) stObj.put(s, c)
    val rejArr = JSONArray()
    for (r in data.rejectedAutoCorrections) rejArr.put(r)
    val root = JSONObject()
      .put("version", data.version)
      .put("unigrams", uniObj)
      .put("bigrams", biObj)
      .put("sentenceStarters", stObj)
      .put("rejectedAutoCorrections", rejArr)
    // The keyboard is the only caller and already holds this data, so it does not need to load it again.
    replaceFile(context, FILE_USER_PREDICTIONS, root.toString())
  }
}
