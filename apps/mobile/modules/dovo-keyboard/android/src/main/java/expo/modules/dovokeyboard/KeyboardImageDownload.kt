package expo.modules.dovokeyboard

import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Returns null when the image is missing, above 12 MB, or slower than [timeoutMs] per read. */
internal fun downloadImageBytes(url: String, timeoutMs: Int): ByteArray? = runCatching {
  val maxBytes = 12 * 1024 * 1024
  val conn = (URL(url).openConnection() as HttpURLConnection).apply {
    requestMethod = "GET"
    connectTimeout = timeoutMs
    readTimeout = timeoutMs
  }
  try {
    if (conn.responseCode !in 200..299) return@runCatching null
    val buf = ByteArrayOutputStream()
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
