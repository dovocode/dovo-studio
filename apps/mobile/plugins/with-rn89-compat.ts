import { withAppDelegate, withMainActivity, type ConfigPlugin } from 'expo/config-plugins'

const legacySourceURLOverride =
  /\r?\n([ \t]*)override func sourceURL\(for bridge: RCTBridge\) -> URL\? \{\r?\n[^{}]*\r?\n\1\}\r?\n/

const legacyFabricImport =
  /^[ \t]*import com\.facebook\.react\.defaults\.DefaultNewArchitectureEntryPoint\.fabricEnabled[ \t]*\r?\n/m

const legacyFabricDelegateArg =
  /(DefaultReactActivityDelegate\(\r?\n[ \t]*this,\r?\n[ \t]*mainComponentName),\r?\n[ \t]*fabricEnabled(?=\r?\n[ \t]*\))/

/**
 * React Native 0.89 removed `sourceURLForBridge:` from `RCTBridgeDelegate`, so Expo 58's
 * generated `override func sourceURL(for bridge: RCTBridge)` fails Swift compilation.
 */
export function stripLegacySourceURLOverride(contents: string): string {
  if (!contents.includes('override func sourceURL(for bridge: RCTBridge)')) return contents
  const updated = contents.replace(legacySourceURLOverride, '\n')
  if (updated === contents || updated.includes('override func sourceURL(for bridge: RCTBridge)')) {
    throw new Error('Expo AppDelegate sourceURL override changed: review with-rn89-compat.ts')
  }
  return updated
}

/**
 * React Native 0.89 removed `DefaultNewArchitectureEntryPoint.fabricEnabled` and made
 * `DefaultReactActivityDelegate(activity, mainComponentName)` the primary constructor.
 */
export function stripLegacyFabricEnabled(contents: string): string {
  const hasImport = contents.includes('DefaultNewArchitectureEntryPoint.fabricEnabled')
  const hasArg = legacyFabricDelegateArg.test(contents)
  if (!hasImport && !hasArg) return contents
  if (!hasImport || !hasArg) {
    throw new Error('Expo MainActivity fabricEnabled usage changed: review with-rn89-compat.ts')
  }
  const withoutImport = contents.replace(legacyFabricImport, '')
  const updated = withoutImport.replace(legacyFabricDelegateArg, '$1')
  if (
    updated === contents ||
    updated.includes('DefaultNewArchitectureEntryPoint.fabricEnabled') ||
    /^[ \t]*fabricEnabled[ \t]*$/m.test(updated)
  ) {
    throw new Error('Expo MainActivity fabricEnabled usage changed: review with-rn89-compat.ts')
  }
  return updated
}

const withRn89Compat: ConfigPlugin = (config) => {
  config = withAppDelegate(config, (mod) => {
    mod.modResults.contents = stripLegacySourceURLOverride(mod.modResults.contents)
    return mod
  })
  config = withMainActivity(config, (mod) => {
    mod.modResults.contents = stripLegacyFabricEnabled(mod.modResults.contents)
    return mod
  })
  return config
}

export default withRn89Compat
