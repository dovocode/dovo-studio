import Foundation
import UIKit
import WebKit

/// Captures microphone audio directly inside the iOS keyboard extension via a local
/// bundled WKWebView page + AudioWorklet (zero app switching, zero network navigation).
@MainActor
final class KeyboardMicrophone: NSObject, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
  enum Event {
    case ready
    case needTap
    case terminated
    case start(UUID)
    case recording
    case audio(samples: [Float], peak: Float)
    case stopped
    case error(String)
  }

  var onEvent: (Event) -> Void = { _ in }
  let webView: WKWebView
  var isPageReady: Bool { pageReady }

  private var pageReady = false
  private var captureSession: String?
  private var waitingForStop = false
  private var captureObservation: NSKeyValueObservation?

  override init() {
    let configuration = WKWebViewConfiguration()
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = []
    webView = WKWebView(frame: .zero, configuration: configuration)
    super.init()
    webView.configuration.userContentController.add(WeakHandler(self), name: "capture")
    webView.isUserInteractionEnabled = false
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

  func setReady(_ enabled: Bool, hasPendingDictation: Bool = false) {
    let interactive = enabled && pageReady
    webView.isUserInteractionEnabled = interactive
    waitingForStop = false
    guard interactive else {
      captureSession = nil
      command("disable()")
      return
    }
    let id = UUID().uuidString
    captureSession = id
    command("ready('\(id)', \(hasPendingDictation))")
  }

  /// Arms a fresh session and attempts programmatic capture immediately after cold wake.
  func wakeAndStart() {
    guard pageReady else { return }
    webView.isUserInteractionEnabled = true
    waitingForStop = false
    let id = UUID().uuidString
    captureSession = id
    command("ready('\(id)', false); startFromWake()")
  }

  func finishCapture() {
    command("stopCapture()")
  }

  func abort() {
    captureSession = nil
    waitingForStop = false
    webView.setMicrophoneCaptureState(.none)
    guard pageReady else { return }
    webView.evaluateJavaScript("abortCapture(); void 0") { _, _ in }
  }

  /// Fully releases the WKWebView and its out-of-process WebKit helper processes when idle or hidden.
  func teardown() {
    abort()
    pageReady = false
    captureObservation?.invalidate()
    captureObservation = nil
    webView.stopLoading()
    webView.configuration.userContentController.removeScriptMessageHandler(forName: "capture")
    webView.uiDelegate = nil
    webView.navigationDelegate = nil
    webView.removeFromSuperview()
  }

  private func command(_ js: String) {
    guard pageReady else { return }
    let session = captureSession
    webView.evaluateJavaScript("void (() => { \(js); })()") { [weak self] _, error in
      if let error, self?.captureSession == session {
        self?.pageReady = false
        self?.onEvent(.error(error.localizedDescription))
      }
    }
  }

  private func completeStopIfInactive() {
    guard waitingForStop, webView.microphoneCaptureState == .none else { return }
    waitingForStop = false
    captureSession = nil
    webView.isUserInteractionEnabled = false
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

    if kind == "ready" {
      pageReady = true
      onEvent(.ready)
      return
    }
    guard let captureSession, (body["session"] as? String) == captureSession else { return }
    switch kind {
    case "needTap":
      onEvent(.needTap)
    case "start":
      guard let session = UUID(uuidString: captureSession) else { return }
      onEvent(.start(session))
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
      guard peak.isFinite, (0...1).contains(peak) else { return }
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
    guard captureSession != nil, origin.protocol == "file", frame.isMainFrame,
      frame.request.url == Bundle.main.url(forResource: "microphone", withExtension: "html"),
      type == .microphone else { return .deny }
    return .grant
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
    if captureSession != nil {
      captureSession = nil
      waitingForStop = false
      onEvent(.error("Microphone interrupted. Try again."))
    } else {
      onEvent(.terminated)
    }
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
