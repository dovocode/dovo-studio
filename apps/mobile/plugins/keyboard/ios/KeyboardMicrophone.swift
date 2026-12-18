import Foundation
import UIKit
import WebKit

/// Captures microphone audio directly inside the iOS keyboard extension via a local
/// bundled WKWebView page + AudioWorklet (zero app switching, zero network navigation).
@MainActor
final class KeyboardMicrophone: NSObject, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
  enum Event {
    case ready
    case start
    case recording
    case audio(samples: [Float], peak: Float)
    case stopped
    case error(String)
  }

  var onEvent: (Event) -> Void = { _ in }
  let webView: WKWebView

  private var pageReady = false
  private var cancelling = false
  private var captureSession: String?
  private var waitingForStop = false
  private var captureObservation: NSKeyValueObservation?
  private var pendingDarkTheme = true
  private var pendingReadyEnabled = false

  override init() {
    let configuration = WKWebViewConfiguration()
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = []
    webView = WKWebView(frame: .zero, configuration: configuration)
    super.init()
    configuration.userContentController.add(WeakHandler(self), name: "capture")
    webView.uiDelegate = self
    webView.navigationDelegate = self
    webView.isOpaque = false
    webView.backgroundColor = .clear
    webView.scrollView.backgroundColor = .clear
    webView.scrollView.isScrollEnabled = false
    webView.scrollView.bounces = false
    webView.translatesAutoresizingMaskIntoConstraints = false

    captureObservation = webView.observe(\.microphoneCaptureState, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in
        self?.completeStopIfInactive()
      }
    }

    if let url = Bundle.main.url(forResource: "microphone", withExtension: "html") {
      webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }
  }

  deinit {
    captureObservation?.invalidate()
  }

  func setTheme(dark: Bool) {
    pendingDarkTheme = dark
    command("setTheme(\(dark ? "true" : "false"))")
  }

  func setReady(_ enabled: Bool) {
    pendingReadyEnabled = enabled
    command(enabled ? "ready()" : "disable()")
  }

  func startCapture(session: UUID) {
    cancelling = false
    waitingForStop = false
    captureSession = session.uuidString
    command("startCapture('\(session.uuidString)')")
  }

  func finishCapture() {
    cancelling = false
    command("stopCapture()")
  }

  func abort() {
    cancelling = true
    waitingForStop = false
    webView.setMicrophoneCaptureState(.none)
    guard pageReady else { return }
    webView.evaluateJavaScript("abortCapture(); void 0") { _, _ in }
  }

  private func command(_ js: String) {
    guard pageReady else { return }
    webView.evaluateJavaScript("void (() => { \(js); })()") { [weak self] _, error in
      if let error {
        self?.onEvent(.error(error.localizedDescription))
      }
    }
  }

  private func completeStopIfInactive() {
    guard waitingForStop, webView.microphoneCaptureState == .none else { return }
    waitingForStop = false
    onEvent(.stopped)
  }

  // MARK: - WKScriptMessageHandler

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    guard
      message.frameInfo.isMainFrame,
      message.frameInfo.request.url == Bundle.main.url(forResource: "microphone", withExtension: "html"),
      let body = message.body as? [String: Any],
      let kind = body["kind"] as? String
    else { return }

    if kind != "ready" && kind != "start" {
      guard (body["session"] as? String) == captureSession else { return }
    }
    if cancelling && (kind == "error" || kind == "recording" || kind == "audio") {
      return
    }

    switch kind {
    case "ready":
      pageReady = true
      command("setTheme(\(pendingDarkTheme ? "true" : "false"))")
      command(pendingReadyEnabled ? "ready()" : "disable()")
      onEvent(.ready)
    case "start":
      onEvent(.start)
    case "recording":
      onEvent(.recording)
    case "audio":
      guard let numbers = body["samples"] as? [NSNumber], numbers.count <= 4096 else { return }
      let samples = numbers.map(\.floatValue)
      guard samples.allSatisfy({ $0.isFinite && abs($0) <= 1.0 }) else {
        onEvent(.error("Invalid microphone audio samples."))
        return
      }
      let peak = (body["peak"] as? NSNumber)?.floatValue ?? 0
      onEvent(.audio(samples: samples, peak: peak))
    case "stopped":
      waitingForStop = true
      let stoppedSession = captureSession
      webView.setMicrophoneCaptureState(.none) { [weak self] in
        guard let self, self.captureSession == stoppedSession else { return }
        self.completeStopIfInactive()
      }
      completeStopIfInactive()
    case "error":
      let detail = (body["detail"] as? String) ?? "Microphone capture failed."
      onEvent(.error(detail))
    default:
      break
    }
  }

  // MARK: - WKUIDelegate / WKNavigationDelegate

  func webView(
    _ webView: WKWebView,
    decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
    initiatedBy frame: WKFrameInfo,
    type: WKMediaCaptureType
  ) async -> WKPermissionDecision {
    (origin.protocol == "file" && frame.isMainFrame && type == .microphone) ? .grant : .deny
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor action: WKNavigationAction
  ) async -> WKNavigationActionPolicy {
    action.request.url == Bundle.main.url(forResource: "microphone", withExtension: "html")
      ? .allow
      : .cancel
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    onEvent(.error(error.localizedDescription))
  }

  func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    onEvent(.error(error.localizedDescription))
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    pageReady = false
    onEvent(.error("Microphone interrupted. Reopen the keyboard to try again."))
  }

  private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var owner: KeyboardMicrophone?
    init(_ owner: KeyboardMicrophone) { self.owner = owner }
    func userContentController(
      _ controller: WKUserContentController,
      didReceive message: WKScriptMessage
    ) {
      owner?.userContentController(controller, didReceive: message)
    }
  }
}
