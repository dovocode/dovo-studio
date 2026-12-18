package expo.modules.dovokeyboard

import android.content.Context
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
  const val FILE_SNIPPETS = "snippets.json"
  const val FILE_CONFIG = "config.json"
  const val FILE_CATALOG = "catalog.json"
  const val FILE_PENDING_DICTATION = "pending-dictation.json"
  const val FILE_RECENT_EMOJIS = "recent-emojis.json"

  private const val MAX_CLIPBOARD_ITEMS = 50
  private const val MAX_CLIPBOARD_CHARS = 8000

  private val allowedFiles = setOf(
    FILE_CLIPBOARD,
    FILE_SNIPPETS,
    FILE_CONFIG,
    FILE_CATALOG,
    FILE_PENDING_DICTATION,
    FILE_RECENT_EMOJIS,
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
    require(isAllowed(name)) { "Unsupported keyboard storage file: $name" }
    val dir = rootDir(context)
    val tmp = File(dir, "$name.tmp")
    val target = File(dir, name)
    tmp.writeText(content, Charsets.UTF_8)
    if (!tmp.renameTo(target)) {
      target.writeText(content, Charsets.UTF_8)
      tmp.delete()
    }
    return true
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
  )

  data class QuickAiModelItem(
    val id: String,
    val name: String,
  )

  data class MachineItem(
    val id: String,
    val name: String,
    val address: String,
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
  )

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

  fun recordClipboard(context: Context, rawText: String, source: String = "local", sourceLabel: String? = null): List<ClipboardItem> {
    val text = rawText.trim().take(MAX_CLIPBOARD_CHARS)
    val current = loadClipboard(context)
    if (text.isEmpty()) return current
    val now = nowIso()
    val existingIndex = current.indexOfFirst { it.text == text }
    if (existingIndex >= 0) {
      val prev = current[existingIndex]
      current[existingIndex] = prev.copy(
        source = source,
        sourceLabel = sourceLabel ?: prev.sourceLabel,
        updatedAt = now,
      )
    } else {
      current.add(
        0,
        ClipboardItem(
          id = UUID.randomUUID().toString(),
          text = text,
          source = source,
          sourceLabel = sourceLabel,
          pinned = false,
          createdAt = now,
          updatedAt = now,
        ),
      )
    }
    val trimmed = trimClipboard(current)
    saveClipboard(context, trimmed)
    return trimmed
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

  fun recordRecentEmoji(context: Context, emoji: String): List<String> {
    val next = (listOf(emoji) + loadRecentEmojis(context).filterNot { it == emoji }).take(32)
    val array = JSONArray()
    for (item in next) array.put(item)
    writeText(context, FILE_RECENT_EMOJIS, array.toString())
    return next
  }
}
