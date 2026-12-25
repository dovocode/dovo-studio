import ExpoModulesCore
import Foundation

public class DovoPowerModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("DovoPower")
    Events("onLowPowerModeChange")
    Function("isLowPowerMode") { ProcessInfo.processInfo.isLowPowerModeEnabled }
    OnStartObserving {
      self.stopObserving()
      self.observer = NotificationCenter.default.addObserver(
        forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onLowPowerModeChange", [
          "enabled": ProcessInfo.processInfo.isLowPowerModeEnabled,
        ])
      }
    }
    OnStopObserving { self.stopObserving() }
    OnDestroy { self.stopObserving() }
  }

  private func stopObserving() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
  }
}
