package expo.modules.dovotinyasr

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPInputStream
import kotlin.math.min
import kotlin.math.sqrt

internal object TinyAsrNative {
  val loaded: Boolean = try {
    System.loadLibrary("dovo_tinyasr_mobile")
    System.loadLibrary("dovo_tinyasr_jni")
    true
  } catch (_: UnsatisfiedLinkError) {
    false
  }

  @JvmStatic
  external fun createSession(
    bundledDir: String,
    userDir: String,
    requestedLang: String,
    allowedLangsCsv: String,
    threads: Int,
    errOut: Array<String?>
  ): Long

  @JvmStatic
  external fun feedSession(
    handle: Long,
    samples: ShortArray,
    count: Int,
    errOut: Array<String?>
  ): String?

  @JvmStatic
  external fun finishSession(handle: Long, errOut: Array<String?>): String?

  @JvmStatic
  external fun destroySession(handle: Long)
}

class TinyAsrPackRecord : Record {
  @Field var id: String = ""
  @Field var filename: String = ""
  @Field var url: String = ""
  @Field var sha256: String = ""
  @Field var bytes: Double = 0.0
}

class TinyAsrStartOptions : Record {
  @Field var lang: String? = null
  @Field var allowedLanguages: List<String>? = null
  @Field var iosVoiceProcessingEnabled: Boolean? = null
}

class DovoTinyAsrModule : Module() {
  private val engineExecutor = Executors.newSingleThreadExecutor()
  private val downloadExecutor = Executors.newSingleThreadExecutor()
  private val lock = Any()

  @Volatile private var state: String = "inactive"
  private val canceled = AtomicBoolean(false)
  private val recording = AtomicBoolean(false)
  private var sessionHandle: Long = 0L
  private var audioRecord: AudioRecord? = null

  @Volatile private var isDownloading: Boolean = false
  @Volatile private var downloadedBytes: Long = 0L
  @Volatile private var downloadTotalBytes: Long = 0L
  private val downloadCanceled = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("DovoTinyAsr")
    Events("start", "result", "error", "audioend", "end", "volumechange", "downloadProgress")

    Function("isAvailable") { engineReady() }
    AsyncFunction("getStateAsync") { state }
    AsyncFunction("getStatusAsync") { buildStatus() }

    AsyncFunction("requestPermissionsAsync") { promise: Promise ->
      val ctx = appContext.reactContext
      val granted = ctx != null && ContextCompat.checkSelfPermission(
        ctx,
        Manifest.permission.RECORD_AUDIO
      ) == PackageManager.PERMISSION_GRANTED
      promise.resolve(mapOf("granted" to granted, "restricted" to false))
    }

    AsyncFunction("downloadPacksAsync") { packs: List<TinyAsrPackRecord>, promise: Promise ->
      downloadExecutor.execute {
        try {
          promise.resolve(downloadPacks(packs))
        } catch (cause: Throwable) {
          promise.reject("ERR_TINYASR_DOWNLOAD", cause.message ?: "Download failed.", cause)
        }
      }
    }

    Function("cancelDownload") {
      downloadCanceled.set(true)
    }

    Function("start") { options: TinyAsrStartOptions ->
      startRecognition(options)
    }

    Function("stop") { stopRecognition() }
    Function("abort") { abortRecognition() }
    OnDestroy { abortRecognition() }
  }

  private fun reactContext(): Context? = appContext.reactContext?.applicationContext

  private fun userModelsDir(ctx: Context): File {
    val dir = File(ctx.filesDir, "dovo-tinyasr")
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  private fun bundledModelsDir(ctx: Context): File? {
    val assetFiles = try {
      ctx.assets.list("tinyasr")?.toList() ?: emptyList()
    } catch (_: Throwable) {
      emptyList()
    }
    if (!assetFiles.contains("silero_vad.onnx") || !assetFiles.contains("en-es-it-pt.tzf")) {
      return null
    }
    val dir = File(ctx.filesDir, "dovo-tinyasr-bundled")
    if (!dir.exists()) dir.mkdirs()
    for (name in assetFiles) {
      val dest = File(dir, name)
      if (!dest.exists() || dest.length() == 0L) {
        val tmp = File(dir, ".$name.${UUID.randomUUID()}.tmp")
        ctx.assets.open("tinyasr/$name").use { input ->
          FileOutputStream(tmp).use { output -> input.copyTo(output) }
        }
        tmp.renameTo(dest)
      }
    }
    return dir
  }

  private fun engineReady(): Boolean {
    if (!TinyAsrNative.loaded) return false
    val ctx = reactContext() ?: return false
    val bundled = bundledModelsDir(ctx) ?: return false
    return File(bundled, "silero_vad.onnx").isFile && File(bundled, "en-es-it-pt.tzf").isFile
  }

  private fun installedPackIds(): List<String> {
    val ctx = reactContext() ?: return emptyList()
    val packs = mutableSetOf<String>()
    listOfNotNull(bundledModelsDir(ctx), userModelsDir(ctx)).forEach { dir ->
      dir.listFiles()?.forEach { file ->
        if (file.isFile && file.name.endsWith(".tzf")) {
          val stem = file.name.removeSuffix(".tzf")
          if (stem.isNotEmpty()) packs.add(stem)
        }
      }
    }
    return packs.sorted()
  }

  private fun buildStatus(): Map<String, Any> {
    val ready = engineReady()
    val packs = installedPackIds()
    return mapOf(
      "engine" to ready,
      "model" to (ready && packs.isNotEmpty()),
      "installedTinyAsrPacks" to packs,
      "downloading" to isDownloading,
      "downloaded" to downloadedBytes,
      "downloadTotalBytes" to downloadTotalBytes,
    )
  }

  private fun downloadPacks(packs: List<TinyAsrPackRecord>): Map<String, Any> {
    val ctx = reactContext() ?: throw IllegalStateException("Android context unavailable.")
    if (isDownloading) throw IllegalStateException("Language pack download already in progress.")
    val installed = installedPackIds().toSet()
    val pending = packs.filter { item ->
      item.id.isNotEmpty() && !installed.contains(item.id)
    }
    val total = pending.sumOf { maxOf(0L, it.bytes.toLong()) }
    isDownloading = true
    downloadedBytes = 0L
    downloadTotalBytes = total
    downloadCanceled.set(false)
    sendEvent("downloadProgress", buildStatus())

    try {
      val destDir = userModelsDir(ctx)
      var completedBase = 0L
      for (item in pending) {
        if (downloadCanceled.get()) throw IllegalStateException("Download cancelled.")
        val filename = item.filename.ifEmpty { throw IllegalArgumentException("Missing filename") }
        val urlString = item.url.ifEmpty { throw IllegalArgumentException("Missing url") }
        val expectedSha = item.sha256.ifEmpty { throw IllegalArgumentException("Missing sha256") }
        if (!urlString.startsWith("https://huggingface.co/TelegramMessenger/TinyASR/")) {
          throw IllegalArgumentException("Invalid TinyASR language pack URL.")
        }
        val expectedBytes = maxOf(0L, item.bytes.toLong())
        val destFile = File(destDir, filename)
        if (destFile.exists()) {
          completedBase += expectedBytes
          continue
        }

        val tmpGz = File(destDir, ".$filename.${UUID.randomUUID()}.gz.tmp")
        val tmpOut = File(destDir, ".$filename.${UUID.randomUUID()}.tmp")
        try {
          val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            connectTimeout = 30_000
            readTimeout = 120_000
            instanceFollowRedirects = true
          }
          val status = conn.responseCode
          if (status !in 200..299) {
            throw IllegalStateException("Language pack download failed (HTTP $status).")
          }
          val digest = MessageDigest.getInstance("SHA-256")
          var fileBytes = 0L
          var lastEmit = 0L
          val buf = ByteArray(64 * 1024)
          conn.inputStream.use { input ->
            FileOutputStream(tmpGz).use { output ->
              while (true) {
                if (downloadCanceled.get()) throw IllegalStateException("Download cancelled.")
                val n = input.read(buf)
                if (n <= 0) break
                output.write(buf, 0, n)
                digest.update(buf, 0, n)
                fileBytes += n
                val now = System.currentTimeMillis()
                downloadedBytes = completedBase + fileBytes
                if (now - lastEmit >= 150) {
                  lastEmit = now
                  sendEvent("downloadProgress", buildStatus())
                }
              }
            }
          }
          val hex = digest.digest().joinToString("") { "%02x".format(it) }
          if (hex != expectedSha) {
            throw IllegalStateException("Language pack integrity check failed for $filename.")
          }
          GZIPInputStream(FileInputStream(tmpGz)).use { gz ->
            FileOutputStream(tmpOut).use { out -> gz.copyTo(out) }
          }
          if (destFile.exists()) destFile.delete()
          if (!tmpOut.renameTo(destFile)) {
            throw IllegalStateException("Could not save language pack $filename.")
          }
          completedBase += maxOf(expectedBytes, fileBytes)
          downloadedBytes = completedBase
          sendEvent("downloadProgress", buildStatus())
        } finally {
          tmpGz.delete()
          tmpOut.delete()
        }
      }
      return buildStatus()
    } finally {
      isDownloading = false
      sendEvent("downloadProgress", buildStatus())
    }
  }

  private fun startRecognition(options: TinyAsrStartOptions) {
    if (!engineReady()) {
      sendEvent("error", mapOf("error" to "service-not-allowed", "message" to "TinyASR is not bundled in this build."))
      sendEvent("end", emptyMap<String, Any>())
      return
    }
    if (state != "inactive") {
      sendEvent("error", mapOf("error" to "busy", "message" to "The speech recognizer is busy."))
      return
    }
    val ctx = reactContext() ?: return
    val bundled = bundledModelsDir(ctx) ?: return
    val user = userModelsDir(ctx)
    val lang = options.lang ?: "auto"
    val allowed = options.allowedLanguages?.joinToString(",") ?: ""

    state = "starting"
    canceled.set(false)
    recording.set(true)

    engineExecutor.execute {
      val errOut = arrayOfNulls<String>(1)
      val threads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
      val handle = TinyAsrNative.createSession(bundled.absolutePath, user.absolutePath, lang, allowed, threads, errOut)
      if (handle == 0L) {
        state = "inactive"
        recording.set(false)
        sendEvent("error", mapOf("error" to "service-not-allowed", "message" to (errOut[0] ?: "Could not start TinyASR.")))
        sendEvent("end", emptyMap<String, Any>())
        return@execute
      }
      if (canceled.get()) {
        TinyAsrNative.destroySession(handle)
        state = "inactive"
        recording.set(false)
        sendEvent("end", emptyMap<String, Any>())
        return@execute
      }

      synchronized(lock) { sessionHandle = handle }
      val minBuf = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      val record = try {
        AudioRecord(
          MediaRecorder.AudioSource.VOICE_RECOGNITION,
          16000,
          AudioFormat.CHANNEL_IN_MONO,
          AudioFormat.ENCODING_PCM_16BIT,
          maxOf(minBuf, 6400 * 2)
        )
      } catch (cause: SecurityException) {
        TinyAsrNative.destroySession(handle)
        synchronized(lock) { sessionHandle = 0L }
        state = "inactive"
        recording.set(false)
        sendEvent("error", mapOf("error" to "not-allowed", "message" to "Allow microphone access for Dovo Studio in Settings."))
        sendEvent("end", emptyMap<String, Any>())
        return@execute
      }

      synchronized(lock) { audioRecord = record }
      record.startRecording()
      state = "recognizing"
      sendEvent("start", emptyMap<String, Any>())

      val chunk = ShortArray(3200)
      var lastVol = 0L
      while (recording.get() && !canceled.get()) {
        val read = record.read(chunk, 0, chunk.size)
        if (read <= 0) break
        val now = System.currentTimeMillis()
        if (now - lastVol >= 80) {
          lastVol = now
          var sumSq = 0.0
          for (i in 0 until read) {
            val v = chunk[i].toDouble() / 32768.0
            sumSq += v * v
          }
          val rms = sqrt(sumSq / read.coerceAtLeast(1))
          sendEvent("volumechange", mapOf("value" to min(10.0, rms * 35.0)))
        }
        val feedErr = arrayOfNulls<String>(1)
        val updated = TinyAsrNative.feedSession(handle, chunk, read, feedErr)
        if (updated != null && !canceled.get()) {
          sendEvent("result", mapOf("isFinal" to false, "results" to listOf(mapOf("transcript" to updated))))
        } else if (feedErr[0] != null) {
          sendEvent("error", mapOf("error" to "audio-capture", "message" to feedErr[0]!!))
          canceled.set(true)
          break
        }
      }

      try { record.stop() } catch (_: Throwable) {}
      try { record.release() } catch (_: Throwable) {}
      synchronized(lock) { audioRecord = null }

      if (!canceled.get()) {
        sendEvent("audioend", emptyMap<String, Any>())
        val finishErr = arrayOfNulls<String>(1)
        val finalText = TinyAsrNative.finishSession(handle, finishErr)
        if (finalText != null && finalText.isNotEmpty()) {
          sendEvent("result", mapOf("isFinal" to true, "results" to listOf(mapOf("transcript" to finalText))))
        } else if (finishErr[0] != null) {
          sendEvent("error", mapOf("error" to "audio-capture", "message" to finishErr[0]!!))
        }
      }
      TinyAsrNative.destroySession(handle)
      synchronized(lock) { sessionHandle = 0L }
      state = "inactive"
      sendEvent("end", emptyMap<String, Any>())
    }
  }

  private fun stopRecognition() {
    if (state == "inactive" || state == "stopping") return
    state = "stopping"
    recording.set(false)
    synchronized(lock) {
      try { audioRecord?.stop() } catch (_: Throwable) {}
    }
  }

  private fun abortRecognition() {
    val wasInactive = state == "inactive"
    canceled.set(true)
    recording.set(false)
    synchronized(lock) {
      try { audioRecord?.stop() } catch (_: Throwable) {}
    }
    if (wasInactive) return
  }
}
