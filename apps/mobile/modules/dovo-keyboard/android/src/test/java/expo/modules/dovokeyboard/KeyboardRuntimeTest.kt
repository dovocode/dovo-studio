package expo.modules.dovokeyboard

import java.io.Closeable
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class KeyboardRuntimeTest {
  private class Received(val path: String, val authorization: String?, val body: String)

  /** A fake computer. It drops the connection after a request when [answers] is false. */
  private class Computer(
    private val runtimeId: String,
    private val answers: Boolean = true,
    private val redirect: String? = null,
  ) : Closeable {
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val address = "http://127.0.0.1:${server.localPort}"
    val requests = CopyOnWriteArrayList<Received>()
    val writes get() = requests.filter { it.path != "/health" }

    init {
      thread(isDaemon = true) {
        while (!server.isClosed) {
          runCatching { server.accept().use(::serve) }
        }
      }
    }

    private fun serve(socket: java.net.Socket) {
      val input = socket.getInputStream().buffered()
      fun line(): String {
        val bytes = java.io.ByteArrayOutputStream()
        while (true) {
          val next = input.read()
          if (next < 0 || next == '\n'.code) break
          if (next != '\r'.code) bytes.write(next)
        }
        return bytes.toString("UTF-8")
      }
      val path = line().split(" ").getOrNull(1) ?: return
      val headers = generateSequence { line().takeIf { it.isNotEmpty() } }
        .associate { it.substringBefore(":").lowercase() to it.substringAfter(":").trim() }
      val body = ByteArray(headers["content-length"]?.toInt() ?: 0)
      var read = 0
      while (read < body.size) read += input.read(body, read, body.size - read).coerceAtLeast(0)
      requests.add(Received(path, headers["authorization"], String(body)))
      val health = path == "/health"
      if (!health && !answers) return
      val status = if (!health && redirect != null) "307 Moved\r\nLocation: $redirect$path" else "200 OK"
      val answer =
        if (health) """{"service":"dovo-runtime","runtimeId":"$runtimeId"}""" else """{"answer":"42"}"""
      socket.getOutputStream().write(
        "HTTP/1.1 $status\r\nContent-Length: ${answer.length}\r\nConnection: close\r\n\r\n$answer"
          .toByteArray(),
      )
    }

    override fun close() = server.close()
  }

  private val peer = "http://${"a".repeat(64)}.p2p.invalid"
  private val down = "http://127.0.0.1:1"

  private fun machine(
    address: String,
    alternates: List<String> = emptyList(),
    runtimeId: String? = "mac",
    quickAiSupported: Boolean = true,
  ): DovoKeyboardStore.MachineItem {
    val fields = JSONObject().put("id", "profile").put("name", "Mac").put("address", address)
      .put("token", "device-token").put("threadStartSupported", true)
      .put("quickAiSupported", quickAiSupported)
      .put("quickAiModels", JSONArray().put(JSONObject().put("id", "quick").put("name", "Quick")))
      .put("alternateAddresses", JSONArray(alternates)).put("runtimeId", runtimeId)
    val catalog = JSONObject().put("machines", JSONArray().put(fields))
    return DovoKeyboardStore.parseCatalog(catalog.toString()).machines.single()
  }

  private fun input(attachment: KeyboardAttachmentPayload? = null, prompt: String = "Fix it") =
    KeyboardThreadAttempt.Input(
      machineId = "profile",
      scratchRepositoryId = "scratch",
      threadStartSupported = true,
      project = DovoKeyboardStore.ProjectItem("repo", "Repo", null, "project", false),
      model = DovoKeyboardStore.ModelItem(
        "m", "M", "agent", "codex", "gpt", "high", null, "", "", "workspace-write", null, null,
      ),
      prompt = prompt,
      attachment = attachment,
    )

  private fun attempt() = KeyboardThreadAttempt(input(), "2026-01-01T00:00:00.000Z")

  @Test
  fun aVerifiedAlternateIsUsedWhenTheLanIsDown() = Computer("mac").use { vpn ->
    val attempt = attempt()
    val client = KeyboardRuntimeClient(machine(down, listOf(vpn.address)))
    assertEquals(attempt.taskId, client.startQuickThread(attempt))
    assertEquals(listOf("/health", "/api/tasks/message"), vpn.requests.map { it.path })
    assertNull(vpn.requests[0].authorization)
    assertEquals("Bearer device-token", vpn.requests[1].authorization)
  }

  @Test
  fun anotherComputerNeverReceivesTheToken() = Computer("other").use { other ->
    assertThrows(KeyboardRouteException.Unreachable::class.java) {
      KeyboardRuntimeClient(machine(other.address, listOf(other.address))).startQuickThread(attempt())
    }
    Computer("mac").use { mac ->
      val client = KeyboardRuntimeClient(machine(other.address, listOf(mac.address)))
      assertEquals("42", client.runQuickAi("Why?", null))
    }
    assertTrue(other.requests.isNotEmpty())
    assertTrue(other.requests.all { it.path == "/health" && it.authorization == null })
  }

  @Test
  fun anUncertainWriteStaysOnItsRoute() = Computer("mac", answers = false).use { lan ->
    Computer("mac").use { vpn ->
      val client = KeyboardRuntimeClient(machine(lan.address, listOf(vpn.address)))
      assertThrows(java.io.IOException::class.java) { client.startQuickThread(attempt()) }
      assertTrue(lan.writes.isNotEmpty())
      assertTrue(vpn.writes.isEmpty())
    }
  }

  @Test
  fun aRedirectIsNotFollowed() = Computer("other").use { other ->
    Computer("mac", redirect = other.address).use { mac ->
      assertThrows(IllegalStateException::class.java) {
        KeyboardRuntimeClient(machine(mac.address)).startQuickThread(attempt())
      }
    }
    assertTrue(other.requests.isEmpty())
  }

  @Test
  fun aDovoConnectComputerNeedsAnAllowedLocalAddress() {
    for (address in listOf(peer, "dovo-peer://room", "")) {
      assertFalse(machine(address).route.isDirect)
      assertThrows(KeyboardRouteException.ConnectOnly::class.java) {
        machine(address).route.resolve { error("Nothing may be sent to $it") }
      }
    }
    val optedIn = machine(peer, listOf("http://192.168.1.20:51464")).route
    assertEquals("http://192.168.1.20:51464", optedIn.resolve { "mac" })
  }

  @Test
  fun anOlderCatalogKeepsItsSavedAddress() {
    val older = """{"machines":[{"id":"m","name":"Mac","address":"http://my_mac:51464/","token":"t"}]}"""
    val route = DovoKeyboardStore.parseCatalog(older).machines.single().route
    assertEquals("http://my_mac:51464", route.resolve { error("An older catalog sends no probe") })
    val unverifiable = machine(peer, listOf("http://192.168.1.20:51464"), runtimeId = null).route
    assertFalse(unverifiable.isDirect)
  }

  @Test
  fun aRetryRepeatsEveryIdentifierAndTheCreationTime() {
    val clip = KeyboardAttachmentPayload("clip.txt", "aGk=", "Clip")
    val first = KeyboardThreadAttempt.continuing(null, input(clip), "2026-01-01T00:00:00.000Z")
    val retry = KeyboardThreadAttempt.continuing(first, input(clip), "2026-01-01T00:05:00.000Z")
    fun sent(attempt: KeyboardThreadAttempt) =
      attempt.requests().map { "${it.method} ${it.path} ${it.body}" }
    assertEquals(sent(first), sent(retry))
    assertEquals(
      listOf("/api/workspace", "/api/attachments/upload", "/api/tasks/message"),
      retry.requests().map { it.path },
    )
    val (create, upload, message) = retry.requests().map { it.body }
    assertEquals("2026-01-01T00:00:00.000Z", create.getJSONObject("create").getString("createdAt"))
    assertEquals(first.attachmentId, upload.getString("id"))
    assertEquals(first.attachmentId, message.getJSONArray("attachmentIds").getString(0))
    assertEquals(first.messageId, message.getString("messageId"))
  }

  @Test
  fun aChangedRequestIsANewAttempt() {
    val first = KeyboardThreadAttempt(input(KeyboardAttachmentPayload("clip.txt", "aGk=", "Clip")), "then")
    val replaced = input(KeyboardAttachmentPayload("clip.txt", "eW8=", "Clip"))
    for (changed in listOf(replaced, input(prompt = "Something else"))) {
      val next = KeyboardThreadAttempt.continuing(first, changed, "now")
      assertNotEquals(first.taskId, next.taskId)
      assertEquals("now", next.createdAt)
    }
  }

  @Test
  fun aComputerWithoutQuickAiGetsNoRequest() = Computer("mac").use { mac ->
    val client = KeyboardRuntimeClient(machine(mac.address, quickAiSupported = false))
    val error = assertThrows(IllegalStateException::class.java) { client.runQuickAi("Why?", null) }
    assertEquals(
      "Mac does not support Quick AI yet. Update Dovo Studio on that computer.",
      error.message,
    )
    assertTrue(mac.requests.isEmpty())
  }

  @Test
  fun aCustomAgentKeepsItsArguments() {
    val catalog = """{"machines":[{"id":"m","models":[{"id":"a","args":["--profile","work"]},{"id":"b"}]}]}"""
    val models = DovoKeyboardStore.parseCatalog(catalog).machines.single().models
    fun harness(model: DovoKeyboardStore.ModelItem) =
      KeyboardThreadAttempt(input().copy(model = model), "now").requests().single().body
        .getJSONObject("createTask").getJSONObject("harness")
    assertEquals("""["--profile","work"]""", harness(models[0]).getJSONArray("args").toString())
    assertFalse(harness(models[1]).has("args"))
  }

  @Test
  fun aStalledImageDownloadEndsAtItsTimeout() {
    ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { silent ->
      val started = System.nanoTime()
      val url = "http://127.0.0.1:${silent.localPort}/thumb.gif"
      assertNull(downloadImageBytes(url, timeoutMs = 200))
      assertTrue(System.nanoTime() - started < 3_000_000_000)
    }
  }

  @Test
  fun aHandoffKeepsTheDraft() {
    assertEquals(
      "dovo://task?title=1%20%2B%201%20%26%20%C3%A9&text=1%20%2B%201%20%26%20%C3%A9",
      KeyboardHandoff.thread(" 1 + 1 & é "),
    )
    assertNull(KeyboardHandoff.thread(" "))
    assertNull(KeyboardHandoff.thread("a".repeat(12001)))
    assertEquals(
      "dovo://quick-ai?question=Why%3F&runtimeId=mac",
      KeyboardHandoff.quickAi("Why?", null, "mac"),
    )
  }
}
