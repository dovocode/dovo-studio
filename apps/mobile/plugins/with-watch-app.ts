import {
  IOSConfig,
  withDangerousMod,
  withXcodeProject,
  type ConfigPlugin,
  type XcodeProject,
} from 'expo/config-plugins'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const WATCH_BRIDGE_FILENAME = 'DovoWatchBridge.swift'
export const WATCH_TARGET_NAME = 'DovoWatch'
export const WATCH_WIDGET_TARGET_NAME = 'DovoWatchWidget'
export const WATCH_ASSETS_CATALOG = 'Assets.xcassets'
const WATCH_SOURCE_FILES = ['DovoWatchApp.swift', 'WatchStartThreadView.swift'] as const
const WATCH_ALL_FILES = ['Info.plist', 'DovoWatch.entitlements', ...WATCH_SOURCE_FILES] as const
const WATCH_GROUP_FILES = [...WATCH_ALL_FILES, WATCH_ASSETS_CATALOG] as const

type PbxProject = {
  hash: XcodeProject['hash']
  pbxXCBuildConfigurationSection: XcodeProject['pbxXCBuildConfigurationSection']
  addTarget(
    name: string,
    type: string,
    subfolder?: string,
    bundleId?: string,
  ): {
    uuid: string
    pbxNativeTarget: { buildConfigurationList: string; productReference?: string }
  }
  addPbxGroup(files: string[], name: string, path: string): { uuid: string; pbxGroup: unknown }
  addToPbxGroup(file: string, groupKey: string): void
  getFirstProject(): { firstProject: { mainGroup: string } }
  addBuildPhase(
    filePathsArray: string[],
    buildPhaseType: string,
    comment: string,
    target?: string,
    folderType?: string,
    subfolderPath?: string,
  ): { uuid: string }
  addTargetDependency(target: string, dependencyTargets: string[]): void
  pbxNativeTargetSection(): Record<
    string,
    | {
        name?: string
        productType?: string
        buildConfigurationList?: string
        productReference?: string
      }
    | string
  >
}

function separateExtensionPlists(project: XcodeProject) {
  const references = project.pbxFileReferenceSection()
  const seen = new Set<string>()
  for (const key of Object.keys(project.hash.project.objects.PBXGroup)) {
    if (key.endsWith('_comment')) continue
    const group = project.getPBXGroupByKey(key)
    if (!group) continue
    for (const child of group.children) {
      const reference = references[child.value]
      if (typeof reference !== 'object' || !reference) continue
      if (reference.path !== 'Info.plist' && reference.path !== '"Info.plist"') continue
      if (reference.sourceTree !== '"<group>"') continue
      if (seen.has(child.value)) {
        const uuid = project.generateUuid()
        references[uuid] = { ...reference }
        references[`${uuid}_comment`] = references[`${child.value}_comment`] ?? 'Info.plist'
        child.value = uuid
      }
      seen.add(child.value)
    }
  }
}

export function findWatchTargetKey(project: XcodeProject, name: string): string | undefined {
  const pbx = project as PbxProject
  const quoted = `"${name}"`
  for (const [key, entry] of Object.entries(pbx.pbxNativeTargetSection())) {
    if (key.endsWith('_comment') || typeof entry !== 'object' || !entry) continue
    const targetName = (entry as { name?: unknown }).name
    if (targetName === name || targetName === quoted) return key
  }
  return undefined
}

export function registerIosWatchBridgeSource(
  project: XcodeProject,
  projectName: string,
): XcodeProject {
  const filepath = `${projectName}/${WATCH_BRIDGE_FILENAME}`
  if (project.hasFile(filepath)) return project
  return IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
    filepath,
    groupName: projectName,
    project,
  })
}

export function configureWatchXcodeTarget(
  project: XcodeProject,
  options: {
    readonly projectName: string
    readonly bundleIdentifier: string
    readonly version: string
    readonly buildNumber: string
    readonly appleTeamId?: string
    readonly provisioningProfile?: string
  },
): boolean {
  const pbx = project as PbxProject
  const existing = findWatchTargetKey(project, WATCH_TARGET_NAME)
  const watchBundleId = `${options.bundleIdentifier}.watchkitapp`

  let targetUuid = existing
  if (!targetUuid) {
    const target = pbx.addTarget(WATCH_TARGET_NAME, 'application', WATCH_TARGET_NAME, watchBundleId)
    targetUuid = target.uuid

    const group = pbx.addPbxGroup([...WATCH_GROUP_FILES], WATCH_TARGET_NAME, WATCH_TARGET_NAME)
    const mainGroupKey = pbx.getFirstProject().firstProject.mainGroup
    pbx.addToPbxGroup(group.uuid, mainGroupKey)

    pbx.addBuildPhase(
      WATCH_SOURCE_FILES.map((file) => `${WATCH_TARGET_NAME}/${file}`),
      'PBXSourcesBuildPhase',
      'Sources',
      targetUuid,
    )
    pbx.addBuildPhase(
      [`${WATCH_TARGET_NAME}/${WATCH_ASSETS_CATALOG}`],
      'PBXResourcesBuildPhase',
      'Resources',
      targetUuid,
    )
    pbx.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', targetUuid)

    // Embed DovoWatch.app inside DovoStudio.app/Watch and add dependency on main iOS target.
    const mainTargetUuid = findWatchTargetKey(project, options.projectName)
    if (mainTargetUuid) {
      pbx.addTargetDependency(mainTargetUuid, [targetUuid])
      const copyPhase = pbx.addBuildPhase(
        [`${WATCH_TARGET_NAME}.app`],
        'PBXCopyFilesBuildPhase',
        'Embed Watch Content',
        mainTargetUuid,
        'products_directory',
        '"$(CONTENTS_FOLDER_PATH)/Watch"',
      )
      const copyPhases = project.hash.project.objects.PBXCopyFilesBuildPhase ?? {}
      const entry = copyPhases[copyPhase.uuid]
      if (entry && typeof entry === 'object') {
        entry.dstSubfolderSpec = 16
        entry.dstPath = '"$(CONTENTS_FOLDER_PATH)/Watch"'
      }
    }
  }

  separateExtensionPlists(project)

  const nativeTargets = pbx.pbxNativeTargetSection()
  const targetEntry = targetUuid ? nativeTargets[targetUuid] : undefined
  const configListUuid =
    targetEntry && typeof targetEntry === 'object' ? targetEntry.buildConfigurationList : undefined

  const configLists = project.hash.project.objects.XCConfigurationList ?? {}
  const buildConfigs = project.pbxXCBuildConfigurationSection()
  const targetConfigIds = new Set<string>()
  if (configListUuid && configLists[configListUuid]?.buildConfigurations) {
    for (const ref of configLists[configListUuid].buildConfigurations) {
      targetConfigIds.add(ref.value)
    }
  }

  const manualProfile = options.provisioningProfile?.trim()
  for (const [key, entry] of Object.entries(buildConfigs)) {
    if (key.endsWith('_comment')) continue
    if (typeof entry !== 'object' || !entry || !('buildSettings' in entry)) continue
    const settings = entry.buildSettings as Record<string, unknown> | undefined
    if (typeof settings !== 'object' || !settings) continue
    const isTargetConfig =
      targetConfigIds.has(key) ||
      settings.PRODUCT_BUNDLE_IDENTIFIER === `"${watchBundleId}"` ||
      settings.PRODUCT_BUNDLE_IDENTIFIER === watchBundleId
    if (!isTargetConfig) continue

    Object.assign(settings, {
      PRODUCT_NAME: `"${WATCH_TARGET_NAME}"`,
      PRODUCT_MODULE_NAME: '"DovoWatchApp"',
      PRODUCT_BUNDLE_IDENTIFIER: `"${watchBundleId}"`,
      INFOPLIST_FILE: `"${WATCH_TARGET_NAME}/Info.plist"`,
      CODE_SIGN_ENTITLEMENTS: `"${WATCH_TARGET_NAME}/DovoWatch.entitlements"`,
      ASSETCATALOG_COMPILER_APPICON_NAME: '"AppIcon"',
      ASSETCATALOG_COMPILER_INCLUDE_ALL_APPICON_ASSETS: 'NO',
      CODE_SIGN_STYLE: manualProfile ? '"Manual"' : '"Automatic"',
      ...(manualProfile
        ? {
            PROVISIONING_PROFILE_SPECIFIER: `"${manualProfile}"`,
            CODE_SIGN_IDENTITY: '"Apple Development"',
          }
        : {}),
      GENERATE_INFOPLIST_FILE: 'NO',
      SKIP_INSTALL: 'YES',
      SDKROOT: 'watchos',
      SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
      WATCHOS_DEPLOYMENT_TARGET: '10.0',
      SWIFT_VERSION: '5.9',
      TARGETED_DEVICE_FAMILY: '4',
      MARKETING_VERSION: `"${options.version}"`,
      CURRENT_PROJECT_VERSION: `"${options.buildNumber}"`,
      LD_RUNPATH_SEARCH_PATHS: '"$(inherited) @executable_path/Frameworks"',
      ...(options.appleTeamId ? { DEVELOPMENT_TEAM: options.appleTeamId } : {}),
    })
  }

  return !existing
}

export function isWatchCompanionEnabled(): boolean {
  return (
    process.env.DOVO_WATCH_ENABLED === '1' ||
    Boolean(process.env.DOVO_WATCH_PROVISIONING_PROFILE?.trim())
  )
}

export function isWatchComplicationEnabled(): boolean {
  return (
    isWatchCompanionEnabled() &&
    (process.env.DOVO_WATCH_WIDGET_ENABLED === '1' ||
      Boolean(process.env.DOVO_WATCH_WIDGET_PROVISIONING_PROFILE?.trim()))
  )
}

export function configureWatchWidgetXcodeTarget(
  project: XcodeProject,
  options: {
    readonly bundleIdentifier: string
    readonly version: string
    readonly buildNumber: string
    readonly appleTeamId?: string
    readonly provisioningProfile?: string
  },
): boolean {
  const pbx = project as PbxProject
  const existing = findWatchTargetKey(project, WATCH_WIDGET_TARGET_NAME)
  const widgetBundleId = `${options.bundleIdentifier}.watchkitapp.widget`
  let targetUuid = existing
  if (!targetUuid) {
    const target = pbx.addTarget(
      WATCH_WIDGET_TARGET_NAME,
      'app_extension',
      WATCH_WIDGET_TARGET_NAME,
      widgetBundleId,
    )
    targetUuid = target.uuid
    const group = pbx.addPbxGroup(
      ['Info.plist', 'DovoWatchWidget.entitlements', 'DovoWatchComplication.swift'],
      WATCH_WIDGET_TARGET_NAME,
      WATCH_WIDGET_TARGET_NAME,
    )
    pbx.addToPbxGroup(group.uuid, pbx.getFirstProject().firstProject.mainGroup)
    pbx.addBuildPhase(
      ['DovoWatchComplication.swift'],
      'PBXSourcesBuildPhase',
      'Sources',
      targetUuid,
    )
    const watchTargetKey = findWatchTargetKey(project, WATCH_TARGET_NAME)
    if (watchTargetKey) {
      pbx.addTargetDependency(watchTargetKey, [targetUuid])
    }
  }
  const manualProfile = options.provisioningProfile?.trim() || ''
  const configs = pbx.pbxXCBuildConfigurationSection()
  const nativeTarget = pbx.pbxNativeTargetSection()[targetUuid]
  const listKey =
    typeof nativeTarget === 'object' ? nativeTarget?.buildConfigurationList : undefined
  const configList = listKey
    ? project.hash.project.objects.XCConfigurationList?.[listKey]
    : undefined
  const buildConfigs: Array<{ value: string }> = configList?.buildConfigurations ?? []
  for (const ref of buildConfigs) {
    const entry = configs[ref.value]
    if (!entry || typeof entry !== 'object' || !('buildSettings' in entry)) continue
    Object.assign(entry.buildSettings, {
      SDKROOT: 'watchos',
      SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
      TARGETED_DEVICE_FAMILY: '"4"',
      WATCHOS_DEPLOYMENT_TARGET: '10.0',
      SWIFT_VERSION: '5.9',
      PRODUCT_NAME: `"${WATCH_WIDGET_TARGET_NAME}"`,
      PRODUCT_BUNDLE_IDENTIFIER: `"${widgetBundleId}"`,
      INFOPLIST_FILE: `"${WATCH_WIDGET_TARGET_NAME}/Info.plist"`,
      CODE_SIGN_ENTITLEMENTS: `"${WATCH_WIDGET_TARGET_NAME}/DovoWatchWidget.entitlements"`,
      CODE_SIGN_STYLE: manualProfile ? '"Manual"' : '"Automatic"',
      ...(manualProfile
        ? {
            PROVISIONING_PROFILE_SPECIFIER: `"${manualProfile}"`,
            CODE_SIGN_IDENTITY: '"Apple Development"',
          }
        : {}),
      GENERATE_INFOPLIST_FILE: 'NO',
      SKIP_INSTALL: 'YES',
      APPLICATION_EXTENSION_API_ONLY: 'YES',
      MARKETING_VERSION: `"${options.version}"`,
      CURRENT_PROJECT_VERSION: `"${options.buildNumber}"`,
      ...(options.appleTeamId ? { DEVELOPMENT_TEAM: options.appleTeamId } : {}),
    })
  }
  return !existing
}

/**
 * Wires Apple Watch thread-starting support:
 * 1. Always registers `DovoWatchBridge.swift` in the main iOS target (headless Watch App Intent
 *    `StartThreadFromWatchIntent` + `WatchConnectivity` bridge — zero extra provisioning needed).
 * 2. When `DOVO_WATCH_ENABLED=1` or `DOVO_WATCH_PROVISIONING_PROFILE` is set, also adds and embeds
 *    the native watchOS companion app target (`DovoWatch.app`).
 */
const withWatchApp: ConfigPlugin = (config) => {
  const includeWatchTarget = isWatchCompanionEnabled()
  const includeWatchWidget = isWatchComplicationEnabled()

  config = withDangerousMod(config, [
    'ios',
    (mod) => {
      const projectName = mod.modRequest.projectName ?? 'DovoStudio'
      const bridgeSource = join(
        mod.modRequest.projectRoot,
        'plugins/watch/ios',
        WATCH_BRIDGE_FILENAME,
      )
      const bridgeDestDir = join(mod.modRequest.platformProjectRoot, projectName)
      mkdirSync(bridgeDestDir, { recursive: true })
      copyFileSync(bridgeSource, join(bridgeDestDir, WATCH_BRIDGE_FILENAME))

      if (includeWatchTarget) {
        const watchSourceDir = join(mod.modRequest.projectRoot, 'plugins/watch/watchos')
        const watchDestDir = join(mod.modRequest.platformProjectRoot, WATCH_TARGET_NAME)
        mkdirSync(watchDestDir, { recursive: true })
        for (const file of WATCH_ALL_FILES) {
          copyFileSync(join(watchSourceDir, file), join(watchDestDir, file))
        }
        const assetsDir = join(watchDestDir, WATCH_ASSETS_CATALOG)
        const appIconDir = join(assetsDir, 'AppIcon.appiconset')
        mkdirSync(appIconDir, { recursive: true })
        writeFileSync(
          join(assetsDir, 'Contents.json'),
          `${JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2)}\n`,
        )
        writeFileSync(
          join(appIconDir, 'Contents.json'),
          `${JSON.stringify(
            {
              images: [
                {
                  filename: 'AppIcon.png',
                  idiom: 'universal',
                  platform: 'watchos',
                  size: '1024x1024',
                },
              ],
              info: { author: 'xcode', version: 1 },
            },
            null,
            2,
          )}\n`,
        )
        copyFileSync(
          join(mod.modRequest.projectRoot, 'assets/icon.png'),
          join(appIconDir, 'AppIcon.png'),
        )
        if (includeWatchWidget) {
          const widgetDestDir = join(mod.modRequest.platformProjectRoot, WATCH_WIDGET_TARGET_NAME)
          mkdirSync(widgetDestDir, { recursive: true })
          copyFileSync(
            join(watchSourceDir, 'DovoWatchComplication.swift'),
            join(widgetDestDir, 'DovoWatchComplication.swift'),
          )
          copyFileSync(
            join(watchSourceDir, 'DovoWatch.entitlements'),
            join(widgetDestDir, 'DovoWatchWidget.entitlements'),
          )
          writeFileSync(
            join(widgetDestDir, 'Info.plist'),
            `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key>
  <string>Dovo Attention</string>
  <key>CFBundleExecutable</key>
  <string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key>
  <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key>
  <string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key>
  <string>$(MARKETING_VERSION)</string>
  <key>CFBundleVersion</key>
  <string>$(CURRENT_PROJECT_VERSION)</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.widgetkit-extension</string>
  </dict>
</dict>
</plist>
`,
          )
        }
      }
      return mod
    },
  ])

  config = withXcodeProject(config, (mod) => {
    const projectName = mod.modRequest.projectName ?? 'DovoStudio'
    mod.modResults = registerIosWatchBridgeSource(mod.modResults, projectName)
    if (includeWatchTarget) {
      configureWatchXcodeTarget(mod.modResults, {
        projectName,
        bundleIdentifier: mod.ios?.bundleIdentifier ?? 'com.dovo.studio',
        version: mod.version ?? '0.0.1',
        buildNumber: mod.ios?.buildNumber ?? '1',
        appleTeamId: mod.ios?.appleTeamId,
        provisioningProfile: process.env.DOVO_WATCH_PROVISIONING_PROFILE,
      })
      if (includeWatchWidget) {
        configureWatchWidgetXcodeTarget(mod.modResults, {
          bundleIdentifier: mod.ios?.bundleIdentifier ?? 'com.dovo.studio',
          version: mod.version ?? '0.0.1',
          buildNumber: mod.ios?.buildNumber ?? '1',
          appleTeamId: mod.ios?.appleTeamId,
          provisioningProfile: process.env.DOVO_WATCH_WIDGET_PROVISIONING_PROFILE,
        })
      }
    }
    return mod
  })

  return config
}

export default withWatchApp
