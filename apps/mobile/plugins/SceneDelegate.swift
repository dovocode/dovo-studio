internal import Expo

class SceneDelegate: ExpoAppSceneDelegate {
  private static let shortcutURLs: [String: String] = [
    "dovo.launch": "dovo://launch",
    "dovo.quick-ai": "dovo://quick-ai",
    "dovo.search": "dovo://search",
  ]

  override func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    // Quick Actions emits its cold-start event before JS subscribes. Seed Expo Linking's
    // synchronous initial URL before Expo starts React Native so Dovo opens the target flow.
    if options.urlContexts.isEmpty,
      options.userActivities.isEmpty,
      let shortcutType = options.shortcutItem?.type,
      let rawURL = Self.shortcutURLs[shortcutType],
      let appDelegate = UIApplication.shared.delegate as? AppDelegate,
      let url = URL(string: rawURL) {
      _ = appDelegate.application(UIApplication.shared, open: url, options: [:])
    }
    super.scene(scene, willConnectTo: session, options: options)
  }
}
