import CoreSpotlight
internal import Expo

class SceneDelegate: ExpoAppSceneDelegate {
  private static let shortcutURLs: [String: String] = [
    "dovo.launch": "dovo://launch",
    "dovo.quick-ai": "dovo://quick-ai",
    "dovo.search": "dovo://search",
  ]

  /// Convert a Spotlight thread search hit into a `dovo://thread` URL (#49).
  private static func spotlightURL(from userActivity: NSUserActivity) -> URL? {
    guard userActivity.activityType == CSSearchableItemActionType,
      let uid = userActivity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
      uid.hasPrefix("dovo-thread:")
    else { return nil }
    let rest = String(uid.dropFirst("dovo-thread:".count))
    let parts = rest.split(separator: ":", maxSplits: 1).map(String.init)
    var components = URLComponents()
    components.scheme = "dovo"
    components.host = "thread"
    if parts.count == 2 {
      components.queryItems = [
        URLQueryItem(name: "runtimeId", value: parts[0]),
        URLQueryItem(name: "threadId", value: parts[1]),
      ]
    } else if !rest.isEmpty {
      components.queryItems = [URLQueryItem(name: "threadId", value: rest)]
    } else {
      return nil
    }
    return components.url
  }

  override func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    // Handle Spotlight cold-launch continuation before Expo starts React Native (#49).
    if options.urlContexts.isEmpty,
      let activity = options.userActivities.first(where: { $0.activityType == CSSearchableItemActionType }),
      let url = Self.spotlightURL(from: activity),
      let appDelegate = UIApplication.shared.delegate as? AppDelegate {
      _ = appDelegate.application(UIApplication.shared, open: url, options: [:])
    } else if options.urlContexts.isEmpty,
      options.userActivities.isEmpty,
      let shortcutType = options.shortcutItem?.type,
      let rawURL = Self.shortcutURLs[shortcutType],
      let appDelegate = UIApplication.shared.delegate as? AppDelegate,
      let url = URL(string: rawURL) {
      // Quick Actions emits its cold-start event before JS subscribes. Seed Expo Linking's
      // synchronous initial URL before Expo starts React Native so Dovo opens the target flow.
      _ = appDelegate.application(UIApplication.shared, open: url, options: [:])
    }
    super.scene(scene, willConnectTo: session, options: options)
  }

  override func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    if let url = Self.spotlightURL(from: userActivity),
      let appDelegate = UIApplication.shared.delegate as? AppDelegate {
      _ = appDelegate.application(UIApplication.shared, open: url, options: [:])
      return
    }
    super.scene(scene, continue: userActivity)
  }
}
