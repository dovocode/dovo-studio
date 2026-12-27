package expo.modules.dovokeyboard

import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

internal class KeyboardRequest(
  val method: String,
  val path: String,
  val body: JSONObject,
  val timeoutMs: Int,
)

/**
 * One Quick Thread submission. A retry after a lost response must repeat the same IDs, creation
 * time and settings, because the runtime compares the whole draft before it accepts a replay.
 */
internal data class KeyboardThreadAttempt(
  val input: Input,
  val createdAt: String,
  val taskId: String = newId(),
  val messageId: String = newId(),
  val attachmentId: String = newId(),
) {
  data class Input(
    val machineId: String,
    val scratchRepositoryId: String,
    val threadStartSupported: Boolean,
    val project: DovoKeyboardStore.ProjectItem,
    val model: DovoKeyboardStore.ModelItem,
    val prompt: String,
    val attachment: KeyboardAttachmentPayload?,
  )

  /** Every request of the submission in order. The same attempt always gives the same requests. */
  fun requests(): List<KeyboardRequest> {
    val attachment = input.attachment
    val title = input.prompt.ifEmpty { "New thread" }.take(80)
    val message = JSONObject()
      .put("id", taskId)
      .put("messageId", messageId)
      .put("text", input.prompt)
      .put("attachmentIds", JSONArray(listOfNotNull(attachment?.let { attachmentId })))
      .put("turnSettings", turnSettings())
      .put("initialTitle", JSONObject().put("before", "New thread").put("after", title))
    val send = KeyboardRequest("POST", "/api/tasks/message", message, 30000)
    if (input.threadStartSupported && attachment == null) {
      message.put("createTask", taskDraft(title))
      return listOf(send)
    }
    val create = JSONObject()
      .put("collection", "tasks")
      .put("id", taskId)
      .put("create", taskDraft(title))
      .put("changes", JSONObject())
    val upload = attachment?.let {
      JSONObject()
        .put("taskId", taskId)
        .put("id", attachmentId)
        .put("name", it.name)
        .put("data", it.base64Data)
    }
    return listOfNotNull(
      KeyboardRequest("PATCH", "/api/workspace", create, 25000),
      upload?.let { KeyboardRequest("POST", "/api/attachments/upload", it, 40000) },
      send,
    )
  }

  private fun taskDraft(title: String): JSONObject {
    val model = input.model
    val project = input.project
    val harness = JSONObject()
      .put("provider", model.provider)
      .put("model", model.model)
      .put("reasoning", model.reasoning)
      .put("instructions", model.instructions)
      .put("permission", model.permission)
      .put("endpoint", model.endpoint)
      .putText("acpInstallationId", model.acpInstallationId)
      .putText("approvalPolicy", model.approvalPolicy)
      .putText("sandboxMode", model.sandboxMode)
    if (model.args.isNotEmpty()) harness.put("args", JSONArray(model.args))
    val task = JSONObject()
      .put("id", taskId)
      .put("repositoryId", if (project.kind == "project") project.id else input.scratchRepositoryId)
      .put("title", title)
      .put("agentId", model.agentId)
      .put("harness", harness)
      .put("execution", "main")
      .put("status", "draft")
      .put("createdAt", createdAt)
      .put("messages", JSONArray())
      .put("files", JSONArray())
      .put("draft", "")
      .put("example", false)
    return if (project.kind == "auto") task.put("autoProject", true) else task
  }

  private fun turnSettings() = JSONObject()
    .put("provider", input.model.provider)
    .put("model", input.model.model)
    .put("reasoning", input.model.reasoning)
    .putText("acpInstallationId", input.model.acpInstallationId)

  companion object {
    /** Returns the previous attempt while the user submits the same request again. */
    fun continuing(previous: KeyboardThreadAttempt?, input: Input, createdAt: String) =
      previous?.takeIf { it.input == input } ?: KeyboardThreadAttempt(input, createdAt)

    private fun newId() = UUID.randomUUID().toString()
  }
}

private fun JSONObject.putText(name: String, value: String?): JSONObject =
  if (value.isNullOrEmpty()) this else put(name, value)
