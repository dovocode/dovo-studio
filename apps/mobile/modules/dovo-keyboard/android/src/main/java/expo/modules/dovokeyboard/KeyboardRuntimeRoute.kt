package expo.modules.dovokeyboard

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import org.json.JSONObject

internal sealed class KeyboardRouteException(message: String) : IOException(message) {
  class ConnectOnly :
    KeyboardRouteException("This computer uses Dovo Connect. Continue in Dovo Studio.")

  class Unreachable :
    KeyboardRouteException(
      "Cannot reach this computer. Check your LAN or VPN, or continue in Dovo Studio.",
    )
}

/**
 * Chooses the address of a paired computer before anything is sent. The keyboard has no Dovo
 * Connect tunnel, so only HTTP and HTTPS addresses on a LAN or VPN are usable.
 */
internal class KeyboardRuntimeRoute(
  address: String,
  alternateAddresses: List<String>,
  private val runtimeId: String?,
) {
  private val savedAddress = directAddress(address)
  private val alternates =
    alternateAddresses.take(16).mapNotNull(::directAddress).distinct().filter { it != savedAddress }

  /** An alternate address is usable only when the computer's identity can be checked. */
  val isDirect = savedAddress != null || (runtimeId != null && alternates.isNotEmpty())

  /**
   * The probe reports the identity a computer publishes, without receiving a device token.
   * Resolve once per action: a request that may have arrived is never repeated on another route.
   */
  fun resolve(probe: (String) -> String? = ::publishedRuntimeId): String {
    if (!isDirect) throw KeyboardRouteException.ConnectOnly()
    // A catalog from an older app has no identity to compare, so only its saved address is used.
    if (runtimeId == null) return savedAddress ?: throw KeyboardRouteException.ConnectOnly()
    val candidates = listOfNotNull(savedAddress) + alternates
    val executor = Executors.newFixedThreadPool(candidates.size)
    try {
      val probes = ExecutorCompletionService<String?>(executor)
      for (candidate in candidates) {
        probes.submit {
          if (savedAddress != null && candidate != savedAddress) Thread.sleep(ALTERNATE_HEAD_START_MS)
          candidate.takeIf { runCatching { probe(it) }.getOrNull() == runtimeId }
        }
      }
      repeat(candidates.size) {
        probes.take().get()?.let { return it }
      }
      throw KeyboardRouteException.Unreachable()
    } finally {
      executor.shutdownNow()
    }
  }

  companion object {
    private const val ALTERNATE_HEAD_START_MS = 250L
    private const val PROBE_TIMEOUT_MS = 3000

    fun directAddress(value: String): String? {
      val address = value.trim().trimEnd('/')
      val url = runCatching { URL(address) }.getOrNull() ?: return null
      val host = url.host.orEmpty().lowercase()
      val direct = url.protocol == "http" || url.protocol == "https"
      return address.takeIf {
        direct && host.isNotEmpty() && !host.endsWith(".p2p.invalid") && url.userInfo == null
      }
    }

    fun publishedRuntimeId(base: String): String? {
      val connection = (URL("$base/health").openConnection() as HttpURLConnection).apply {
        connectTimeout = PROBE_TIMEOUT_MS
        readTimeout = PROBE_TIMEOUT_MS
        instanceFollowRedirects = false
        useCaches = false
      }
      try {
        if (connection.responseCode != 200) return null
        val health = JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
        return health.optString("runtimeId")
          .takeIf { it.isNotEmpty() && health.optString("service") == "dovo-runtime" }
      } finally {
        connection.disconnect()
      }
    }
  }
}
