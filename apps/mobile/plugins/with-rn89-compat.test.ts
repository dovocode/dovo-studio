import { describe, expect, it } from 'vite-plus/test'
import { stripLegacyFabricEnabled, stripLegacySourceURLOverride } from './with-rn89-compat'

const expo58AppDelegate = `internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {
  var window: UIWindow?
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
  // Extension point for config-plugins

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    // needed to return the correct URL for expo-dev-client.
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    return RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
`

const expo58MainActivity = `package com.dovo.studio

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

import expo.modules.ReactActivityDelegateWrapper

class MainActivity : ReactActivity() {
  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate {
    return ReactActivityDelegateWrapper(
          this,
          BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
          object : DefaultReactActivityDelegate(
              this,
              mainComponentName,
              fabricEnabled
          ){})
  }
}
`

describe('withRn89Compat', () => {
  it('strips Expo 58 legacy sourceURL(for bridge:) override while keeping bundleURL()', () => {
    const updated = stripLegacySourceURLOverride(expo58AppDelegate)
    expect(updated).not.toContain('sourceURL(for bridge:')
    expect(updated).toContain('override func bundleURL() -> URL?')
    expect(updated).toContain('Bundle.main.url(forResource: "main", withExtension: "jsbundle")')
    expect(stripLegacySourceURLOverride(updated)).toBe(updated)
  })

  it('throws when the generated sourceURL override format changes unexpectedly', () => {
    const unexpected =
      'class X {\n  override func sourceURL(for bridge: RCTBridge) -> URL? { nil }\n}\n'
    expect(() => stripLegacySourceURLOverride(unexpected)).toThrow(
      /Expo AppDelegate sourceURL override changed/,
    )
  })

  it('strips Expo 58 legacy fabricEnabled import and delegate argument while keeping MainActivity valid', () => {
    const updated = stripLegacyFabricEnabled(expo58MainActivity)
    expect(updated).not.toContain('DefaultNewArchitectureEntryPoint.fabricEnabled')
    expect(updated).toContain(
      'object : DefaultReactActivityDelegate(\n              this,\n              mainComponentName\n          ){})',
    )
    expect(stripLegacyFabricEnabled(updated)).toBe(updated)
  })

  it('throws when MainActivity fabricEnabled format changes unexpectedly', () => {
    const unexpected =
      'import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled\nval x = fabricEnabled\n'
    expect(() => stripLegacyFabricEnabled(unexpected)).toThrow(
      /Expo MainActivity fabricEnabled usage changed/,
    )
  })
})
