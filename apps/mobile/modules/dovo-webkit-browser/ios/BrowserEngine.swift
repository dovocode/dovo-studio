import UIKit
import WebKit

private func isPrivateBrowserProfile(_ id: String) -> Bool {
  id.range(of: "^private-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", options: [.regularExpression, .caseInsensitive]) != nil
}

/// One named browser profile: a persistent WKWebsiteDataStore keyed by a stable UUID.
@available(iOS 17.0, *)
@MainActor
final class BrowserProfileRuntime {
  let record: ProfileRecord
  let dataStore: WKWebsiteDataStore
  var activeTabId: String?
  var websiteScripts: [String] = []

  init(record: ProfileRecord) {
    self.record = record
    dataStore = isPrivateBrowserProfile(record.profileId) ? WKWebsiteDataStore.nonPersistent() : WKWebsiteDataStore(forIdentifier: record.dataStoreIdentifier)
  }

  var id: String { record.profileId }

  func makeConfiguration() -> WKWebViewConfiguration {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = dataStore
    configuration.allowsInlineMediaPlayback = true
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    for source in websiteScripts {
      configuration.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
    }
    return configuration
  }

  var summary: [String: Any] { ["profileId": id, "dataStoreIdentifier": record.dataStoreIdentifier.uuidString] }
}

@available(iOS 17.0, *)
@MainActor
final class BrowserEngine {
  func activeMediaTabIds() async -> [String] {
    var active: [String] = []
    for tab in tabs {
      let view = tab.webView
      if view.cameraCaptureState != .none || view.microphoneCaptureState != .none {
        active.append(tab.id)
        continue
      }
      let playing: Bool = await withCheckedContinuation { continuation in
        view.requestMediaPlaybackState { state in continuation.resume(returning: state == .playing) }
      }
      if playing { active.append(tab.id) }
    }
    return active
  }
  static let shared = BrowserEngine()

  var storage = BrowserStorage()
  var emitter: ((String, [String: Any]) -> Void)?
  private(set) var enabled = false
  private(set) var profiles: [String: BrowserProfileRuntime] = [:]
  private(set) var tabs: [BrowserTab] = []
  private var cancelDialog: (() -> Void)?
  private var hostViews = NSHashTable<BrowserHostView>.weakObjects()

  func emit(_ name: String, _ body: [String: Any]) {
    guard enabled else { return }
    emitter?(name, body)
  }

  func requireEnabled() throws {
    guard enabled else { throw BrowserError.disabled }
  }

  // MARK: Gate

  func setEnabled(_ value: Bool) async {
    guard value != enabled else { return }
    if value {
      enabled = true
      return
    }
    enabled = false
    cancelDialog?()
    for tab in tabs { removeTab(tab, reason: nil) }
    tabs = []
    profiles = [:]
    refreshHostViews()
  }

  func status() throws -> [String: Any] {
    [
      "enabled": enabled,
      "browsingAvailable": true,
      "systemVersion": UIDevice.current.systemVersion,
      "maxTabs": BrowserLimits.maxTabs,
      "profiles": try storage.loadProfiles().values.sorted { $0.profileId < $1.profileId }.map { ["profileId": $0.profileId, "dataStoreIdentifier": $0.dataStoreIdentifier.uuidString] },
      "websiteTabCaptureAvailable": false,
      "websiteTabCaptureUnavailableReason": "iOS WebKit has no public API for sharing an arbitrary browser tab and its audio.",
      "tabs": tabs.map(\.state),
    ]
  }

  // MARK: Profiles

  func setWebsiteCustomizationScripts(_ profileId: String, scripts: [String]) async throws {
    guard scripts.count <= 64, scripts.allSatisfy({ $0.utf16.count <= 800_000 }) else {
      throw BrowserError.invalid("Website customizations are too large.")
    }
    let profile = try await ensureProfile(profileId)
    guard profile.websiteScripts != scripts else { return }
    profile.websiteScripts = scripts
    for tab in tabs where tab.profileId == profileId {
      let controller = tab.webView.configuration.userContentController
      controller.removeAllUserScripts()
      for source in scripts {
        controller.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: .defaultClient))
      }
    }
  }

  func ensureProfile(_ rawId: String) async throws -> BrowserProfileRuntime {
    try requireEnabled()
    let profileId = try BrowserInput.id(rawId, "profileId")
    if let profile = profiles[profileId] {
      try requireEnabled()
      guard profiles[profileId] === profile else { throw BrowserError.disabled }
      return profile
    }
    if isPrivateBrowserProfile(profileId) {
      guard profiles.count < BrowserLimits.maxProfiles + BrowserLimits.maxTabs else { throw BrowserError.invalid("Too many browser profiles.") }
      let profile = BrowserProfileRuntime(record: ProfileRecord(profileId: profileId, dataStoreIdentifier: UUID()))
      profiles[profileId] = profile
      return profile
    }
    var records = try storage.loadProfiles()
    let record: ProfileRecord
    if let existing = records[profileId] {
      record = existing
    } else {
      guard records.count < BrowserLimits.maxProfiles else { throw BrowserError.invalid("Up to \(BrowserLimits.maxProfiles) browser profiles are supported.") }
      record = ProfileRecord(profileId: profileId, dataStoreIdentifier: UUID())
      records[profileId] = record
      try storage.saveProfiles(records)
    }
    let profile = BrowserProfileRuntime(record: record)
    profiles[profileId] = profile
    try requireEnabled()
    guard profiles[profileId] === profile else { throw BrowserError.disabled }
    return profile
  }

  func removeProfile(_ rawId: String) async throws {
    try requireEnabled()
    let profileId = try BrowserInput.id(rawId, "profileId")
    var records = try storage.loadProfiles()
    let profile = try await ensureProfile(profileId)
    for tab in tabs where tab.profileId == profileId { removeTab(tab, reason: "profileRemoved") }
    profiles[profileId] = nil
    records[profileId] = nil
    try storage.saveProfiles(records)
    do {
      try await WKWebsiteDataStore.remove(forIdentifier: profile.record.dataStoreIdentifier)
    } catch {
      // WebKit refuses while a released web view still holds the store; clear its data instead.
      await profile.dataStore.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
    }
  }

  // MARK: Tabs

  func tab(_ rawId: String) throws -> BrowserTab {
    try requireEnabled()
    let tabId = try BrowserInput.id(rawId, "tabId")
    guard let tab = tabs.first(where: { $0.id == tabId }) else { throw BrowserError.notFound("No open browser tab \(tabId).") }
    return tab
  }

  func openTab(tabId rawTabId: String, profileId: String, url rawUrl: String?, desktopSite: Bool = false) async throws -> BrowserTab {
    try requireEnabled()
    let tabId = try BrowserInput.id(rawTabId, "tabId")
    let url = try rawUrl.map(BrowserInput.pageURL)
    let profile = try await ensureProfile(profileId)
    // Idempotent for the same profile: return the existing tab without an event or navigation.
    if let existing = tabs.first(where: { $0.id == tabId }) {
      guard existing.profileId == profile.id else {
        throw BrowserError(code: "ERR_TAB_EXISTS", message: "Browser tab \(tabId) is open in profile \(existing.profileId). Close it first.")
      }
      return existing
    }
    guard tabs.count < BrowserLimits.maxTabs else { throw BrowserError(code: "ERR_LIMIT", message: "Up to \(BrowserLimits.maxTabs) browser tabs can be open.") }
    let tab = register(BrowserTab(id: tabId, profileId: profile.id, openerTabId: nil, configuration: profile.makeConfiguration(), engine: self), reason: "api")
    tab.setDesktopSite(desktopSite, reloadPage: false)
    if let url { tab.load(url) }
    return tab
  }

  /// Opens a tab for target=_blank/window.open using WebKit's configuration for the opener.
  func openChildTab(opener: BrowserTab, configuration: WKWebViewConfiguration, reason: String) -> BrowserTab? {
    guard enabled, tabs.contains(where: { $0 === opener }), tabs.count < BrowserLimits.maxTabs, profiles[opener.profileId] != nil else { return nil }
    let tab = BrowserTab(id: Self.generatedId(), profileId: opener.profileId, openerTabId: opener.id, configuration: configuration, engine: self)
    return register(tab, reason: reason)
  }

  private func register(_ tab: BrowserTab, reason: String) -> BrowserTab {
    tabs.append(tab)
    let profile = profiles[tab.profileId]
    if profile?.activeTabId == nil { profile?.activeTabId = tab.id }
    refreshHostViews()
    emit("onTabCreated", tab.state.merging(["reason": reason]) { current, _ in current })
    return tab
  }

  func activateTab(_ tabId: String) throws {
    let activeTab = try tab(tabId)
    guard let profile = profiles[activeTab.profileId] else { return }
    profile.activeTabId = activeTab.id
    activeTab.webView.setAllMediaPlaybackSuspended(false, completionHandler: nil)
    for other in tabs where other !== activeTab {
      let webView = other.webView
      if webView.cameraCaptureState != .none || webView.microphoneCaptureState != .none { continue }
      webView.requestMediaPlaybackState { state in
        if state != .playing {
          webView.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        }
      }
    }
  }

  /// Idempotent: closing a tab that is not open resolves without an event.
  func closeTab(_ rawTabId: String) throws {
    try requireEnabled()
    let tabId = try BrowserInput.id(rawTabId, "tabId")
    guard let tab = tabs.first(where: { $0.id == tabId }) else { return }
    removeTab(tab, reason: "api")
  }

  /// Closes from window.close(); ignores a newer tab that reused the id.
  func closeTabFromPage(_ tabId: String, instanceId: String, reason: String) {
    guard let tab = tabs.first(where: { $0.id == tabId && $0.instanceId == instanceId }) else { return }
    removeTab(tab, reason: reason)
  }

  /// `reason` nil closes silently (module being disabled).
  private func removeTab(_ tab: BrowserTab, reason: String?) {
    guard let index = tabs.firstIndex(where: { $0 === tab }) else { return }
    tabs.remove(at: index)
    let profile = profiles[tab.profileId]
    if profile?.activeTabId == tab.id { profile?.activeTabId = tabs.last { $0.profileId == tab.profileId }?.id }
    tab.close()
    if isPrivateBrowserProfile(tab.profileId), !tabs.contains(where: { $0.profileId == tab.profileId }) {
      profiles.removeValue(forKey: tab.profileId)
    }
    refreshHostViews()
    if let reason { emit("onTabClosed", ["tabId": tab.id, "instanceId": tab.instanceId, "profileId": tab.profileId, "reason": reason]) }
  }

  func tabDidUpdate(_ tab: BrowserTab) {
    guard tabs.contains(where: { $0 === tab }) else { return }
    emit("onTabUpdated", tab.state)
  }

  func tabDidScroll(_ tab: BrowserTab, payload: [String: Any]) {
    guard tabs.contains(where: { $0 === tab }) else { return }
    emit("onTabScrolled", payload)
  }

  func selection(_ tabId: String) async throws -> [String: Any] {
    let tab = try tab(tabId)
    let (text, truncated) = try await withCheckedThrowingContinuation { continuation in
      tab.selection { continuation.resume(with: $0) }
    }
    return ["text": text, "truncated": truncated]
  }

  static func generatedId() -> String {
    "tab-" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
  }

  // MARK: Hosting

  func attach(_ view: BrowserHostView) {
    hostViews.add(view)
    view.refresh()
  }

  func refreshHostViews() {
    for view in hostViews.allObjects { view.refresh() }
  }

  func hostedTab(_ tabId: String?) -> BrowserTab? {
    guard enabled, let tabId else { return nil }
    return tabs.first { $0.id == tabId }
  }

  func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let window = scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? scenes.first?.windows.first
    var controller = window?.rootViewController
    while let presented = controller?.presentedViewController, !presented.isBeingDismissed { controller = presented }
    return controller
  }

  func presentDialog(title: String, message: String, cancellable: Bool, completion: @escaping (Bool) -> Void) {
    presentPrompt(title: title, message: message, defaultText: nil, textInput: false, cancellable: cancellable) { completion($0 != nil) }
  }

  func presentPrompt(title: String, message: String, defaultText: String?, textInput: Bool = true, cancellable: Bool = true, completion: @escaping (String?) -> Void) {
    guard enabled, cancelDialog == nil, let presenter = topViewController(), !(presenter is UIAlertController) else { return completion(nil) }
    let alert = UIAlertController(title: String(title.prefix(200)), message: String(message.prefix(2000)), preferredStyle: .alert)
    if textInput { alert.addTextField { $0.text = defaultText } }
    var finished = false
    let finish: (String?) -> Void = { [weak self, weak alert] value in
      guard !finished else { return }
      finished = true
      self?.cancelDialog = nil
      alert?.dismiss(animated: false)
      completion(value)
    }
    cancelDialog = { finish(nil) }
    if cancellable { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in finish(nil) }) }
    alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in finish(textInput ? (alert?.textFields?.first?.text ?? "") : "") })
    presenter.present(alert, animated: true)
  }

}

/// Plain UIKit host that shows the web view of one tab. The Expo view embeds this.
@MainActor
final class BrowserHostView: UIView {
  private let topBlurView = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterialDark))
  private let topMaskLayer = CAGradientLayer()
  private let bottomBlurView = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterialDark))
  private let bottomMaskLayer = CAGradientLayer()
  private weak var observedWebView: WKWebView?
  private var themeObservations: [NSKeyValueObservation] = []
  private var chromeStyle: UIBlurEffect.Style?
  private var chromeLightweight: Bool?
  private var chromeDark: Bool?
  private var systemObservers: [NSObjectProtocol] = []

  var tabId: String? {
    didSet { if tabId != oldValue { refresh() } }
  }

  var bottomInset: CGFloat = 0 {
    didSet {
      if bottomInset != oldValue {
        applyInsets()
        layoutChrome()
      }
    }
  }

  var darkChrome: Bool = true {
    didSet { if darkChrome != oldValue { updateChromeAppearance() } }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    clipsToBounds = true
    topBlurView.isUserInteractionEnabled = false
    topMaskLayer.colors = [
      UIColor.black.cgColor,
      UIColor.black.cgColor,
      UIColor.clear.cgColor,
    ]
    topMaskLayer.locations = [0, 0.72, 1]
    topBlurView.layer.mask = topMaskLayer
    addSubview(topBlurView)

    bottomBlurView.isUserInteractionEnabled = false
    bottomMaskLayer.colors = [
      UIColor.clear.cgColor,
      UIColor.black.withAlphaComponent(0.78).cgColor,
      UIColor.black.cgColor,
    ]
    bottomMaskLayer.locations = [0, 0.36, 1]
    bottomBlurView.layer.mask = bottomMaskLayer
    bottomBlurView.isHidden = true
    addSubview(bottomBlurView)

    updateChromeAppearance()
    let center = NotificationCenter.default
    let notifications: [Notification.Name] = [
      .NSProcessInfoPowerStateDidChange,
      ProcessInfo.thermalStateDidChangeNotification,
      UIAccessibility.reduceTransparencyStatusDidChangeNotification,
    ]
    systemObservers = notifications.map { name in
      center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.updateChromeAppearance() }
      }
    }
    if #available(iOS 17.0, *) { BrowserEngine.shared.attach(self) }
  }

  deinit {
    for observer in systemObservers {
      NotificationCenter.default.removeObserver(observer)
    }
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  private func attachedWebView() -> WKWebView? {
    subviews.first { $0 is WKWebView } as? WKWebView
  }

  private func observePageAppearance(for webView: WKWebView?) {
    guard observedWebView !== webView else { return }
    themeObservations.forEach { $0.invalidate() }
    themeObservations = []
    observedWebView = webView
    guard let webView else { return }
    themeObservations = [
      webView.observe(\.themeColor, options: [.new]) { [weak self] _, _ in
        MainActor.assumeIsolated { self?.updateChromeAppearance() }
      },
      webView.observe(\.underPageBackgroundColor, options: [.new]) { [weak self] _, _ in
        MainActor.assumeIsolated { self?.updateChromeAppearance() }
      },
    ]
  }

  private func luminance(of color: UIColor?) -> CGFloat? {
    guard let color else { return nil }
    let resolved = color.resolvedColor(with: traitCollection)
    var red: CGFloat = 0
    var green: CGFloat = 0
    var blue: CGFloat = 0
    var alpha: CGFloat = 0
    if resolved.getRed(&red, green: &green, blue: &blue, alpha: &alpha) {
      guard alpha > 0.1 else { return nil }
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }
    var white: CGFloat = 0
    if resolved.getWhite(&white, alpha: &alpha) {
      guard alpha > 0.1 else { return nil }
      return white
    }
    return nil
  }

  private func effectiveDarkChrome() -> Bool {
    if let webView = attachedWebView() {
      if let value = luminance(of: webView.themeColor) {
        return value < 0.5
      }
      if let value = luminance(of: webView.underPageBackgroundColor) {
        return value < 0.5
      }
    }
    return darkChrome
  }

  private func shouldUseLightweightChrome() -> Bool {
    let info = ProcessInfo.processInfo
    return info.isLowPowerModeEnabled
      || info.thermalState == .serious
      || info.thermalState == .critical
      || UIAccessibility.isReduceTransparencyEnabled
  }

  private func updateChromeAppearance() {
    let dark = effectiveDarkChrome()
    let lightweight = shouldUseLightweightChrome()
    if lightweight {
      if chromeLightweight != true || chromeDark != dark {
        chromeLightweight = true
        chromeDark = dark
        chromeStyle = nil
        topBlurView.effect = nil
        bottomBlurView.effect = nil
        let fill = dark
          ? UIColor(white: 0.08, alpha: 0.92)
          : UIColor(white: 0.96, alpha: 0.92)
        topBlurView.backgroundColor = fill
        bottomBlurView.backgroundColor = fill
      }
    } else {
      let style: UIBlurEffect.Style = dark
        ? .systemThinMaterialDark
        : .systemThinMaterialLight
      if chromeLightweight != false || chromeStyle != style {
        chromeLightweight = false
        chromeDark = dark
        chromeStyle = style
        topBlurView.backgroundColor = .clear
        bottomBlurView.backgroundColor = .clear
        let effect = UIBlurEffect(style: style)
        topBlurView.effect = effect
        bottomBlurView.effect = effect
      }
    }
    layoutChrome()
  }

  private func layoutChrome() {
    let topInset = safeAreaInsets.top
    if topInset > 0 {
      topBlurView.isHidden = false
      let frame = CGRect(x: 0, y: 0, width: bounds.width, height: topInset + 12)
      if topBlurView.frame != frame {
        topBlurView.frame = frame
      }
      if topMaskLayer.frame != topBlurView.bounds {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        topMaskLayer.frame = topBlurView.bounds
        CATransaction.commit()
      }
      bringSubviewToFront(topBlurView)
    } else {
      topBlurView.isHidden = true
    }

    let bottomChromeHeight = bottomInset > 0 ? safeAreaInsets.bottom + bottomInset + 14 : 0
    if bottomChromeHeight > 0 && bounds.height > 0 {
      bottomBlurView.isHidden = false
      let clampedHeight = min(bounds.height, bottomChromeHeight)
      let frame = CGRect(
        x: 0,
        y: bounds.height - clampedHeight,
        width: bounds.width,
        height: clampedHeight
      )
      if bottomBlurView.frame != frame {
        bottomBlurView.frame = frame
      }
      if bottomMaskLayer.frame != bottomBlurView.bounds {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        bottomMaskLayer.frame = bottomBlurView.bounds
        CATransaction.commit()
      }
      bringSubviewToFront(bottomBlurView)
    } else {
      bottomBlurView.isHidden = true
    }
  }

  private func applyInsets() {
    let viewportInsets = UIEdgeInsets(
      top: max(0, safeAreaInsets.top),
      left: max(0, safeAreaInsets.left),
      bottom: max(0, safeAreaInsets.bottom + bottomInset),
      right: max(0, safeAreaInsets.right)
    )
    for subview in subviews {
      guard let webView = subview as? WKWebView else { continue }
      if webView.scrollView.contentInset.bottom != bottomInset {
        webView.scrollView.contentInset.bottom = bottomInset
      }
      if webView.scrollView.verticalScrollIndicatorInsets.bottom != bottomInset {
        webView.scrollView.verticalScrollIndicatorInsets.bottom = bottomInset
      }
      if webView.scrollView.horizontalScrollIndicatorInsets.bottom != bottomInset {
        webView.scrollView.horizontalScrollIndicatorInsets.bottom = bottomInset
      }
      if webView.minimumViewportInset != viewportInsets || webView.maximumViewportInset != viewportInsets {
        webView.setMinimumViewportInset(viewportInsets, maximumViewportInset: viewportInsets)
      }
    }
  }

  func refresh() {
    guard #available(iOS 17.0, *) else { return }
    let tab = BrowserEngine.shared.hostedTab(tabId)
    let webView = tab?.webView
    for subview in subviews where subview !== webView && subview is WKWebView { subview.removeFromSuperview() }
    observePageAppearance(for: webView)
    guard let tab, let webView else {
      updateChromeAppearance()
      return
    }
    if webView.superview !== self {
      webView.removeFromSuperview()
      insertSubview(webView, belowSubview: topBlurView)
    }
    webView.frame = bounds
    applyInsets()
    updateChromeAppearance()
    tab.didMoveToHost()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      observePageAppearance(for: nil)
      return
    }
    refresh()
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    applyInsets()
    layoutChrome()
  }

  override var isHidden: Bool {
    didSet { if !isHidden { refresh() } }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    for subview in subviews where subview is WKWebView { subview.frame = bounds }
    applyInsets()
    layoutChrome()
    if #available(iOS 17.0, *) { BrowserEngine.shared.hostedTab(tabId)?.didMoveToHost() }
  }
}
