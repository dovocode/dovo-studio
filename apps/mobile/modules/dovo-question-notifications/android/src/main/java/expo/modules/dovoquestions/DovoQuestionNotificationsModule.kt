package expo.modules.dovoquestions

import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.google.firebase.messaging.RemoteMessage
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URI
import java.io.File
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.concurrent.thread

class DovoQuestionNotificationsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DovoQuestionNotifications")
    AsyncFunction("configure") { json: String ->
      QuestionVault.write(requireNotNull(appContext.reactContext), "connections", JSONObject(json))
    }
    AsyncFunction("getDraft") { runtimeId: String, id: String ->
      QuestionVault.draft(requireNotNull(appContext.reactContext), runtimeId, id)?.let {
        buildMap {
          put("fieldId", it.getString("fieldId"))
          put("value", it.getString("value"))
          (it.opt("revision") as? String)?.let { revision -> put("revision", revision) }
        }
      }
    }
    AsyncFunction("clearDraft") { runtimeId: String, id: String ->
      // An older app bundle can only clear a draft written before revisions existed.
      QuestionVault.saveDraft(requireNotNull(appContext.reactContext), runtimeId, id, null)
    }
    AsyncFunction("clearDraftIfRevision") { runtimeId: String, id: String, revision: String ->
      QuestionVault.saveDraft(requireNotNull(appContext.reactContext), runtimeId, id, null, revision)
    }
  }
}

// AndroidKeyStore protects pairing tokens and unconfirmed answers. No credentials in push data.
private object QuestionVault {
  private const val alias = "dovo.question-notifications"
  private fun key(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(alias, null) as? SecretKey)?.let { return it }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
    }.generateKey()
  }
  @Synchronized fun read(context: Context, name: String): JSONObject {
    val file = File(context.noBackupFilesDir, "dovo-question-$name")
    if (!file.exists() && !File(file.path + ".bak").exists()) return JSONObject()
    val data = AtomicFile(file).openRead().use { it.readBytes() }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data.copyOfRange(0, 12)))
    return JSONObject(String(cipher.doFinal(data.copyOfRange(12, data.size)), Charsets.UTF_8))
  }
  @Synchronized fun write(context: Context, name: String, value: JSONObject) {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val encrypted = cipher.iv + cipher.doFinal(value.toString().toByteArray(Charsets.UTF_8))
    val file = AtomicFile(File(context.noBackupFilesDir, "dovo-question-$name"))
    val stream = file.startWrite()
    try { stream.write(encrypted); file.finishWrite(stream) }
    catch (error: Exception) { file.failWrite(stream); throw error }
  }
  @Synchronized fun draft(context: Context, runtimeId: String, id: String): JSONObject? =
    read(context, "drafts").optJSONObject("$runtimeId\u0000$id")?.takeIf { it.optLong("expires") > System.currentTimeMillis() }

  @Synchronized fun saveDraft(context: Context, runtimeId: String, id: String, value: JSONObject?, matchingRevision: String? = null) {
    val drafts = read(context, "drafts")
    drafts.keys().asSequence().toList().forEach { if (drafts.getJSONObject(it).optLong("expires") <= System.currentTimeMillis()) drafts.remove(it) }
    val key = "$runtimeId\u0000$id"
    if (value == null) {
      val saved = drafts.optJSONObject(key) ?: return
      if ((saved.opt("revision") as? String) != matchingRevision) return
      drafts.remove(key)
    } else {
      if (!drafts.has(key) && drafts.length() >= 20) drafts.keys().asSequence().minByOrNull { drafts.getJSONObject(it).optLong("expires") }?.let { drafts.remove(it) }
      drafts.put(key, value)
    }
    write(context, "drafts", drafts)
  }
}

// FCM notification payloads bypass application code in the background. Actionable questions
// use high-priority data messages so this service can attach real controls, even after a cold start.
class QuestionMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = JSONObject(remoteMessage.data)
    val kind = data.optString("kind")
    val inputType = data.optString("inputType")
    val finished = kind in listOf("done", "finished", "failed", "checks-passed", "checks-failed")
    // In the foreground the app's JavaScript rules hide a push for a visible card or a computer
    // whose notifications are off.
    if (isAppInForeground() && (finished || kind == "input" && inputType == "approval")) {
      super.onMessageReceived(remoteMessage)
    } else if (kind == "input" && inputType == "question" && data.has("question")) {
      try {
        if (QuestionVault.read(this, "connections").has(data.getString("runtimeId"))) QuestionNotification.show(this, data)
      } catch (_: Exception) {
        QuestionNotification.show(this, data, "Open Dovo to answer this question.")
      }
    } else if (kind == "input" && inputType == "approval") {
      try {
        if (QuestionVault.read(this, "connections").has(data.getString("runtimeId"))) QuestionNotification.showApproval(this, data)
      } catch (_: Exception) {
        QuestionNotification.showApproval(this, data, "Open Dovo to review this approval.")
      }
    } else if (finished) {
      QuestionNotification.showFinished(this, data)
    } else super.onMessageReceived(remoteMessage)
  }

  private fun isAppInForeground() =
    ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
}

private object QuestionNotification {
  private const val channelNeedsYou = "dovo-needs-you"
  private const val channelFinished = "dovo-finished"

  private fun ensureChannels(context: Context): NotificationManager {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(channelNeedsYou, "Needs you", NotificationManager.IMPORTANCE_HIGH))
    manager.createNotificationChannel(NotificationChannel(channelFinished, "Finished", NotificationManager.IMPORTANCE_DEFAULT))
    return manager
  }

  private fun smallIconRes(context: Context): Int {
    val named = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    if (named != 0) return named
    val appIcon = context.applicationInfo.icon
    return if (appIcon != 0) appIcon else android.R.drawable.stat_notify_chat
  }

  fun showFinished(context: Context, data: JSONObject) {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    val manager = ensureChannels(context)
    val runtimeId = data.optString("runtimeId")
    val taskId = data.optString("taskId")
    val uri = Uri.Builder().scheme("dovo").authority("thread").appendPath(runtimeId).appendPath(taskId).build()
    val launch = requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName)).apply {
      action = Intent.ACTION_VIEW; this.data = uri; addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val builder = NotificationCompat.Builder(context, channelFinished)
      .setSmallIcon(smallIconRes(context))
      .setContentTitle(data.optString("title", "Dovo · Finished"))
      .setContentText(data.optString("message", "Thread finished."))
      .setContentIntent(open).setAutoCancel(true)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
    manager.notify(data.optString("notificationId", "done:$runtimeId:$taskId"), 0, builder.build())
  }

  fun showApproval(context: Context, data: JSONObject, failure: String? = null) {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    val manager = ensureChannels(context)
    val runtimeId = data.optString("runtimeId")
    val id = data.optString("inputId", data.optString("requestId"))
    val tag = data.optString("notificationId", "approval:$runtimeId:$id")
    val uri = Uri.Builder().scheme("dovo").authority("thread").appendPath(runtimeId).appendPath(data.optString("taskId")).build()
    val launch = requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName)).apply {
      action = Intent.ACTION_VIEW; this.data = uri; addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val body = failure ?: data.optString("message", "Approval required.")
    val builder = NotificationCompat.Builder(context, channelNeedsYou)
      .setSmallIcon(smallIconRes(context))
      .setContentTitle(data.optString("title", "Dovo · Approval needed"))
      .setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
    if (failure == null) {
      builder.addAction(action(context, data, "dovo-approve-once", "Allow once", false))
      builder.addAction(action(context, data, "dovo-approve-session", "Allow for this thread", false))
      builder.addAction(action(context, data, "dovo-approve-deny", "Deny", false))
    }
    manager.notify(tag, 0, builder.build())
  }

  fun show(context: Context, data: JSONObject, failure: String? = null, sending: Boolean = false) {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    val manager = ensureChannels(context)
    val runtimeId = data.optString("runtimeId")
    val id = data.optString("inputId")
    val tag = data.optString("notificationId", "$runtimeId:$id")
    val uri = Uri.Builder().scheme("dovo").authority("thread").appendPath(runtimeId).appendPath(data.optString("taskId")).appendQueryParameter("questionId", id).build()
    val launch = requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName)).apply {
      action = Intent.ACTION_VIEW; this.data = uri; addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val open = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val body = failure ?: if (sending) "Sending answer…" else data.optString("message")
    val builder = NotificationCompat.Builder(context, channelNeedsYou)
      .setSmallIcon(smallIconRes(context))
      .setContentTitle(if (failure != null) "Dovo · Answer needs attention" else data.optString("title", "Dovo question"))
      .setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
    if (failure != null || sending) builder.setSilent(true)
    if (failure == null && !sending) {
      val question = JSONObject(data.getString("question"))
      if (question.getString("mode") == "text") {
        builder.addAction(action(context, data, "dovo-reply", "Reply", true))
      } else {
        val choices = question.getJSONArray("choices")
        for (i in 0 until minOf(choices.length(), 3)) builder.addAction(action(context, data, "dovo-choice-$i", choices.getJSONObject(i).getString("label"), false))
      }
    }
    manager.notify(tag, 0, builder.build())
  }
  private fun action(context: Context, data: JSONObject, action: String, title: String, reply: Boolean): NotificationCompat.Action {
    val intent = Intent(context, QuestionAnswerReceiver::class.java).apply {
      this.action = action
      this.data = Uri.Builder().scheme("dovo-answer").authority("question").appendPath(data.getString("runtimeId")).appendPath(data.getString("inputId")).appendPath(action).build()
      putExtra("notification", data.toString())
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (reply) PendingIntent.FLAG_MUTABLE else PendingIntent.FLAG_IMMUTABLE
    val pending = PendingIntent.getBroadcast(context, 0, intent, flags)
    val builder = NotificationCompat.Action.Builder(0, title, pending)
    if (reply) builder.addRemoteInput(RemoteInput.Builder("answer").setLabel("Your answer").build())
    if (Build.VERSION.SDK_INT >= 31) builder.setAuthenticationRequired(true)
    return builder.build()
  }
}

class QuestionAnswerReceiver : BroadcastReceiver() {
  companion object { private val pending = ConcurrentHashMap.newKeySet<String>() }
  override fun onReceive(context: Context, intent: Intent) {
    val data = try { JSONObject(intent.getStringExtra("notification") ?: return) } catch (_: Exception) { return }
    val act = intent.action
    if (act == "dovo-approve-once" || act == "dovo-approve-session" || act == "dovo-approve-deny") {
      val runtimeId = data.optString("runtimeId")
      val requestId = data.optString("inputId", data.optString("requestId"))
      if (runtimeId.isBlank() || requestId.isBlank()) return
      val key = "approval:$runtimeId\u0000$requestId"
      if (!pending.add(key)) return
      val allow = act != "dovo-approve-deny"
      val decision = when (act) {
        "dovo-approve-deny" -> "deny"
        "dovo-approve-session" -> "session"
        else -> "approve"
      }
      val result = goAsync()
      thread(name = "dovo-approval-respond") {
        try {
          check(!context.getSystemService(KeyguardManager::class.java).isDeviceLocked) { "Unlock Dovo to approve" }
          val config = QuestionVault.read(context, "connections").getJSONObject(runtimeId)
          val base = URI(config.getString("address"))
          check(base.scheme in listOf("http", "https") && base.host != null && base.userInfo == null)
          val connection = base.resolve("/api/approvals").toURL().openConnection() as HttpURLConnection
          try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 4000
            connection.readTimeout = 6000
            connection.requestMethod = "POST"
            connection.setRequestProperty("Authorization", "Bearer " + config.getString("token"))
            connection.setRequestProperty("Content-Type", "application/json")
            connection.doOutput = true
            val payload = JSONObject().put("id", requestId).put("allow", allow).put("decision", decision)
            connection.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            if (connection.responseCode in 200..299) {
              val tag = data.optString("notificationId", "approval:$runtimeId:$requestId")
              context.getSystemService(NotificationManager::class.java).cancel(tag, 0)
            } else {
              QuestionNotification.showApproval(context, data, "Approval not confirmed. Open Dovo to review.")
            }
          } finally { connection.disconnect() }
        } catch (_: Exception) {
          QuestionNotification.showApproval(context, data, "Approval not sent. Open Dovo to check your connection.")
        } finally { pending.remove(key); result.finish() }
      }
      return
    }
    val question = try { JSONObject(data.getString("question")) } catch (_: Exception) { return }
    val value = if (intent.action == "dovo-reply" && question.optString("mode") == "text") {
      RemoteInput.getResultsFromIntent(intent)?.getCharSequence("answer")?.toString()
    } else if (question.optString("mode") == "choice") {
      val index = intent.action?.removePrefix("dovo-choice-")?.toIntOrNull()
      index?.takeIf { it >= 0 }?.let { question.optJSONArray("choices")?.optJSONObject(it)?.optString("value") }
    } else null
    if (value.isNullOrBlank() || value.length > 10000) {
      QuestionNotification.show(context, data, "Enter an answer in Dovo."); return
    }
    val runtimeId = data.optString("runtimeId")
    val id = data.optString("inputId")
    val key = "$runtimeId\u0000$id"
    if (!pending.add(key)) return
    val result = goAsync()
    thread(name = "dovo-question-answer") {
      try {
        val fieldId = question.getString("fieldId")
        val revision = UUID.randomUUID().toString()
        QuestionVault.saveDraft(context, runtimeId, id, JSONObject().put("fieldId", fieldId).put("value", value).put("revision", revision).put("expires", System.currentTimeMillis() + 86_400_000))
        check(!context.getSystemService(KeyguardManager::class.java).isDeviceLocked) { "Unlock Dovo to answer" }
        val config = QuestionVault.read(context, "connections").getJSONObject(runtimeId)
        val base = URI(config.getString("address"))
        check(base.scheme in listOf("http", "https") && base.host != null && base.userInfo == null)
        QuestionNotification.show(context, data, sending = true)
        val connection = base.resolve("/api/notifications/answer").toURL().openConnection() as HttpURLConnection
        try {
          connection.instanceFollowRedirects = false
          connection.connectTimeout = 4000
          connection.readTimeout = 6000
          connection.requestMethod = "POST"
          connection.setRequestProperty("Authorization", "Bearer " + config.getString("token"))
          connection.setRequestProperty("Content-Type", "application/json")
          connection.doOutput = true
          val input = JSONObject().put("taskId", data.getString("taskId")).put("id", id).put("fieldId", fieldId).put("value", value)
          connection.outputStream.use { it.write(input.toString().toByteArray(Charsets.UTF_8)) }
          val response = if (connection.responseCode == 200) connection.inputStream.bufferedReader().use { reader ->
            val buffer = CharArray(4096)
            var count = 0
            while (count < buffer.size) {
              val read = reader.read(buffer, count, buffer.size - count)
              if (read < 0) break
              count += read
            }
            if (count > 0) String(buffer, 0, count) else "{}"
          } else "{}"
          if (connection.responseCode == 200 && JSONObject(response).optBoolean("ok")) {
            QuestionVault.saveDraft(context, runtimeId, id, null, revision)
            context.getSystemService(NotificationManager::class.java).cancel(data.optString("notificationId", "$runtimeId:$id"), 0)
          } else {
            QuestionNotification.show(context, data, if (connection.responseCode == 409) "Question changed or already answered. Open Dovo to check." else "Answer not confirmed. Open Dovo to review and send again.")
          }
        } finally { connection.disconnect() }
      } catch (_: Exception) {
        QuestionNotification.show(context, data, "Answer not confirmed. Open Dovo to check your connection and review your answer.")
      } finally { pending.remove(key); result.finish() }
    }
  }
}
