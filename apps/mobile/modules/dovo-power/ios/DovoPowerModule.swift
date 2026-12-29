import ExpoModulesCore
import Foundation
import UIKit

public class DovoPowerModule: Module {
  private var powerObserver: NSObjectProtocol?
  private var thermalObserver: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("DovoPower")
    Events("onLowPowerModeChange", "onThermalStateChange")
    Function("isLowPowerMode") { ProcessInfo.processInfo.isLowPowerModeEnabled }
    Function("getThermalState") { self.thermalStateName() }
    AsyncFunction("getBattery") { () -> [String: Any] in
      let device = UIDevice.current
      let wasMonitoring = device.isBatteryMonitoringEnabled
      device.isBatteryMonitoringEnabled = true
      defer { device.isBatteryMonitoringEnabled = wasMonitoring }
      return [
        "level": Double(device.batteryLevel),
        "charging": device.batteryState == .charging || device.batteryState == .full,
      ]
    }.runOnQueue(.main)
    OnStartObserving {
      self.stopObserving()
      self.powerObserver = NotificationCenter.default.addObserver(
        forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onLowPowerModeChange", [
          "enabled": ProcessInfo.processInfo.isLowPowerModeEnabled,
        ])
      }
      self.thermalObserver = NotificationCenter.default.addObserver(
        forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main
      ) { [weak self] _ in
        guard let self else { return }
        self.sendEvent("onThermalStateChange", [
          "state": self.thermalStateName(),
        ])
      }
    }
    OnStopObserving { self.stopObserving() }
    OnDestroy { self.stopObserving() }
  }

  private func thermalStateName() -> String {
    switch ProcessInfo.processInfo.thermalState {
    case .nominal:
      return "nominal"
    case .fair:
      return "fair"
    case .serious:
      return "serious"
    case .critical:
      return "critical"
    @unknown default:
      return "nominal"
    }
  }

  private func stopObserving() {
    if let powerObserver { NotificationCenter.default.removeObserver(powerObserver) }
    powerObserver = nil
    if let thermalObserver { NotificationCenter.default.removeObserver(thermalObserver) }
    thermalObserver = nil
  }
}
