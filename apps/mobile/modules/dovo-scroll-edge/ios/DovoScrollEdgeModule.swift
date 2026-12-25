import ExpoModulesCore
import UIKit

public class DovoScrollEdgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DovoScrollEdge")
    View(DovoScrollEdgeView.self) {
      Prop("bottom") { (view: DovoScrollEdgeView, bottom: Bool) in view.hidesBottom = bottom }
    }
  }
}

/// Hides the scroll edge effect of the scroll view mounted directly inside it.
class DovoScrollEdgeView: ExpoView {
  var hidesBottom = false {
    didSet { hideEffects() }
  }

  override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    hideEffects()
  }

  // react-native-screens writes its own effect while the screen joins the navigation stack.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    hideEffects()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    hideEffects()
  }

  // React Native can reuse the scroll view on another screen.
  override func willRemoveSubview(_ subview: UIView) {
    if let scrollView = Self.scrollView(in: subview) {
      Self.setEffects(of: scrollView, topHidden: false, bottomHidden: false)
    }
    super.willRemoveSubview(subview)
  }

  private func hideEffects() {
    for subview in subviews {
      if let scrollView = Self.scrollView(in: subview) {
        Self.setEffects(of: scrollView, topHidden: true, bottomHidden: hidesBottom)
      }
    }
  }

  private static func scrollView(in view: UIView) -> UIScrollView? {
    view as? UIScrollView ?? view.subviews.lazy.compactMap { $0 as? UIScrollView }.first
  }

  private static func setEffects(of scrollView: UIScrollView, topHidden: Bool, bottomHidden: Bool) {
    #if compiler(>=6.2)
    if #available(iOS 26.0, *) {
      let top = scrollView.topEdgeEffect
      let bottom = scrollView.bottomEdgeEffect
      if top.isHidden != topHidden { top.isHidden = topHidden }
      if bottom.isHidden != bottomHidden { bottom.isHidden = bottomHidden }
    }
    #endif
  }
}
