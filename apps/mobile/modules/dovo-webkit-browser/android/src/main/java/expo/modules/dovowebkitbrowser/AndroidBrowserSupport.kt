package expo.modules.dovowebkitbrowser

import java.io.File
import java.net.URI
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

class BrowserError(
  val code: String,
  override val message: String,
) : Exception(message) {
  companion object {
    fun invalid(message: String) = BrowserError("ERR_INVALID_ARGUMENT", message)
    fun notFound(message: String) = BrowserError("ERR_NOT_FOUND", message)
    fun tabExists(message: String) = BrowserError("ERR_TAB_EXISTS", message)
    fun limit(message: String) = BrowserError("ERR_LIMIT", message)
    fun profile(message: String) = BrowserError("ERR_PROFILE", message)
    fun timeout(message: String) = BrowserError("ERR_TIMEOUT", message)
    val disabled = BrowserError("ERR_DISABLED", "The native browser is turned off.")
    val unsupported = BrowserError(
      "ERR_UNSUPPORTED",
      "This Android WebView does not support separate browser profiles.",
    )
    val privateUnsupported = BrowserError(
      "ERR_UNSUPPORTED",
      "Private temporary profiles are not supported by Android WebView.",
    )
  }
}

object BrowserLimits {
  const val maxTabs = 100
  const val maxProfiles = 16
  const val maxUrlLength = 8192
  const val selectionLimit = 32_000
  const val selectionTimeoutMs = 3_000L
  const val maxCustomizationScripts = 64
  const val maxCustomizationScriptChars = 800_000
  const val defaultWebViewProfileName = "Default"
  const val desktopUserAgent =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
  const val tabCaptureUnavailableReason =
    "Android WebView has no public API for sharing an arbitrary browser tab and its audio."
  const val multiProfileUnavailableReason =
    "This Android WebView does not support separate persistent profiles. Update Android System WebView to enable separate local profiles."
}

object BrowserInput {
  private val idPattern = Regex("^[A-Za-z0-9_-]{1,64}$")
  private val privateProfilePattern = Regex(
    "^private-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
    RegexOption.IGNORE_CASE,
  )

  fun id(value: String, field: String): String {
    if (!idPattern.matches(value)) {
      throw BrowserError.invalid("$field must be 1-64 letters, digits, '-' or '_'.")
    }
    return value
  }

  fun isPrivateProfileId(id: String): Boolean = privateProfilePattern.matches(id)

  /**
   * Validates URLs JS may load into a tab: http, https, or about:blank.
   * HTTP stays supported for LAN and VPN runtimes and is never upgraded.
   */
  fun pageUrl(value: String): String {
    if (value.isEmpty() || value.length > BrowserLimits.maxUrlLength) {
      throw BrowserError.invalid("Enter a valid http, https or about:blank URL.")
    }
    if (value.equals("about:blank", ignoreCase = true)) {
      return "about:blank"
    }
    val uri = try {
      URI(value)
    } catch (_: Exception) {
      throw BrowserError.invalid("Enter a valid http, https or about:blank URL.")
    }
    val scheme = uri.scheme?.lowercase()
    if (scheme != "http" && scheme != "https") {
      throw BrowserError.invalid("Only http, https and about:blank URLs can be opened.")
    }
    val host = uri.rawAuthority?.let { authority ->
      if (authority.contains('@')) {
        throw BrowserError.invalid("Only http, https and about:blank URLs can be opened.")
      }
      uri.host ?: authority.substringBefore(':')
    }
    if (host.isNullOrEmpty() || uri.rawUserInfo != null) {
      throw BrowserError.invalid("Only http, https and about:blank URLs can be opened.")
    }
    return value
  }

  fun isAllowedNavigationScheme(url: String, isMainFrame: Boolean): NavigationPolicy {
    val scheme = url.substringBefore(':', "").lowercase()
    return when (scheme) {
      "http", "https", "about", "blob" -> NavigationPolicy.ALLOW
      "data" -> if (isMainFrame) NavigationPolicy.BLOCK_SILENT else NavigationPolicy.ALLOW
      else -> if (isMainFrame) NavigationPolicy.BLOCK_EXTERNAL else NavigationPolicy.BLOCK_SILENT
    }
  }
}

enum class NavigationPolicy {
  ALLOW,
  BLOCK_SILENT,
  BLOCK_EXTERNAL,
}

/** Clamps to `limit` UTF-16 code units without leaving a lone high surrogate. */
fun clampSelection(text: String, limit: Int = BrowserLimits.selectionLimit): Pair<String, Boolean> {
  if (text.length <= limit) return text to false
  var end = limit
  if (end > 0 && Character.isHighSurrogate(text[end - 1])) {
    end -= 1
  }
  return text.substring(0, end) to true
}

data class ProfileRecord(
  val profileId: String,
  val dataStoreIdentifier: String,
  val webViewProfileName: String,
) {
  val isDefaultWebViewProfile: Boolean
    get() = webViewProfileName == BrowserLimits.defaultWebViewProfileName

  fun toSummaryMap(): Map<String, Any> = mapOf(
    "profileId" to profileId,
    "dataStoreIdentifier" to dataStoreIdentifier,
  )

  companion object {
    fun create(profileId: String, uuid: String = UUID.randomUUID().toString().lowercase()): ProfileRecord {
      val validated = BrowserInput.id(profileId, "profileId")
      val webViewName = if (validated == "device") {
        BrowserLimits.defaultWebViewProfileName
      } else {
        "dovo-$uuid"
      }
      return ProfileRecord(
        profileId = validated,
        dataStoreIdentifier = uuid,
        webViewProfileName = webViewName,
      )
    }
  }
}

/**
 * Atomic JSON catalogue mapping Dovo profile IDs to stable AndroidX WebKit profile names.
 * Rejects corruption, invalid IDs, duplicate identities, and catalogue overflow.
 */
class BrowserProfileCatalogue(private val root: File) {
  private val file: File
    get() = File(root, "profiles.json")

  fun load(): MutableMap<String, ProfileRecord> {
    if (!file.exists()) return LinkedHashMap()
    val raw = file.readText(Charsets.UTF_8)
    val array = try {
      JSONArray(raw)
    } catch (_: Exception) {
      throw BrowserError.invalid("Saved profile catalogue is corrupt.")
    }
    if (array.length() > BrowserLimits.maxProfiles) {
      throw BrowserError.invalid("Saved profile catalogue exceeds the profile limit.")
    }
    val result = LinkedHashMap<String, ProfileRecord>()
    val seenIdentifiers = HashSet<String>()
    val seenWebViewNames = HashSet<String>()
    for (index in 0 until array.length()) {
      val item = array.optJSONObject(index)
        ?: throw BrowserError.invalid("Saved profile catalogue is corrupt.")
      val profileId = BrowserInput.id(item.optString("profileId", ""), "saved profileId")
      val identifier = item.optString("dataStoreIdentifier", "")
      val webViewProfileName = item.optString("webViewProfileName", "")
      if (identifier.isEmpty() || webViewProfileName.isEmpty()) {
        throw BrowserError.invalid("Saved profile catalogue is corrupt.")
      }
      if (
        result.containsKey(profileId) ||
        !seenIdentifiers.add(identifier) ||
        !seenWebViewNames.add(webViewProfileName)
      ) {
        throw BrowserError.invalid("Saved profile catalogue contains duplicate identities.")
      }
      result[profileId] = ProfileRecord(
        profileId = profileId,
        dataStoreIdentifier = identifier,
        webViewProfileName = webViewProfileName,
      )
    }
    return result
  }

  fun save(profiles: Map<String, ProfileRecord>) {
    if (profiles.size > BrowserLimits.maxProfiles) {
      throw BrowserError.invalid("Up to ${BrowserLimits.maxProfiles} browser profiles are supported.")
    }
    if (!root.exists() && !root.mkdirs()) {
      throw BrowserError.profile("Could not create browser profile storage directory.")
    }
    val array = JSONArray()
    profiles.values.sortedBy { it.profileId }.forEach { record ->
      array.put(
        JSONObject()
          .put("profileId", record.profileId)
          .put("dataStoreIdentifier", record.dataStoreIdentifier)
          .put("webViewProfileName", record.webViewProfileName),
      )
    }
    val temp = File(root, "profiles.json.tmp.${UUID.randomUUID()}")
    temp.writeText(array.toString(), Charsets.UTF_8)
    if (!temp.renameTo(file)) {
      file.writeText(array.toString(), Charsets.UTF_8)
      temp.delete()
    }
  }
}
