import {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withInfoPlist,
  withXcodeProject,
  type ConfigPlugin,
  type XcodeProject,
} from 'expo/config-plugins'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// node-xcode reuses relative file paths across groups. Each extension needs its own plist.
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

export const KEYBOARD_TARGET_NAME = 'DovoKeyboard'
export const KEYBOARD_APP_GROUP = 'group.com.dovo.studio'
const KEYBOARD_SOURCE_FILES = [
  'KeyboardPredictionEngine.swift',
  'KeyboardRuntimeRoute.swift',
  'KeyboardDictationRecording.swift',
  'KeyboardRuntimeClient.swift',
  'KeyboardSharedStore.swift',
  'KeyboardMicrophone.swift',
  'KeyboardTranscriber.swift',
  'KeyboardViewController.swift',
] as const
const KEYBOARD_RESOURCE_FILES = [
  'microphone.html',
  'microphone-worklet.js',
  'dovo-emojis.json',
] as const
const KEYBOARD_ALL_FILES = [
  'Info.plist',
  'DovoKeyboard.entitlements',
  ...KEYBOARD_SOURCE_FILES,
  ...KEYBOARD_RESOURCE_FILES,
] as const

type PbxProject = {
  hash: XcodeProject['hash']
  pbxXCBuildConfigurationSection: XcodeProject['pbxXCBuildConfigurationSection']
  addTarget(
    name: string,
    type: string,
    subfolder?: string,
    bundleId?: string,
  ): { uuid: string; pbxNativeTarget: { buildConfigurationList: string } }
  pbxTargetByName(name: string): { uuid?: string } | null
  findTargetKey(name: string): string | undefined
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
  pbxNativeTargetSection(): Record<
    string,
    | {
        name?: string
        productType?: string
        buildConfigurationList?: string
      }
    | string
  >
}

export function findNativeTargetKey(project: XcodeProject, name: string): string | undefined {
  const pbx = project as PbxProject
  const quoted = `"${name}"`
  for (const [key, entry] of Object.entries(pbx.pbxNativeTargetSection())) {
    if (key.endsWith('_comment') || typeof entry !== 'object' || !entry) continue
    const targetName = (entry as { name?: unknown }).name
    if (targetName === name || targetName === quoted) return key
  }
  return undefined
}

export function configureKeyboardXcodeTarget(
  project: XcodeProject,
  options: {
    readonly bundleIdentifier: string
    readonly version: string
    readonly buildNumber: string
    readonly appleTeamId?: string
  },
): boolean {
  const pbx = project as PbxProject
  const existing = findNativeTargetKey(project, KEYBOARD_TARGET_NAME)
  const keyboardBundleId = `${options.bundleIdentifier}.keyboard`

  let targetUuid = existing
  if (!targetUuid) {
    const target = pbx.addTarget(
      KEYBOARD_TARGET_NAME,
      'app_extension',
      KEYBOARD_TARGET_NAME,
      keyboardBundleId,
    )
    targetUuid = target.uuid

    const group = pbx.addPbxGroup(
      [...KEYBOARD_ALL_FILES],
      KEYBOARD_TARGET_NAME,
      KEYBOARD_TARGET_NAME,
    )
    const mainGroupKey = pbx.getFirstProject().firstProject.mainGroup
    pbx.addToPbxGroup(group.uuid, mainGroupKey)

    pbx.addBuildPhase(
      KEYBOARD_SOURCE_FILES.map((file) => `${KEYBOARD_TARGET_NAME}/${file}`),
      'PBXSourcesBuildPhase',
      'Sources',
      targetUuid,
    )
    pbx.addBuildPhase(
      KEYBOARD_RESOURCE_FILES.map((file) => `${KEYBOARD_TARGET_NAME}/${file}`),
      'PBXResourcesBuildPhase',
      'Resources',
      targetUuid,
    )
    pbx.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', targetUuid)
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

  for (const [key, entry] of Object.entries(buildConfigs)) {
    if (key.endsWith('_comment')) continue
    if (typeof entry !== 'object' || !entry || !('buildSettings' in entry)) continue
    const settings = entry.buildSettings as Record<string, unknown> | undefined
    if (typeof settings !== 'object' || !settings) continue
    const isTargetConfig =
      targetConfigIds.has(key) ||
      settings.PRODUCT_BUNDLE_IDENTIFIER === `"${keyboardBundleId}"` ||
      settings.PRODUCT_BUNDLE_IDENTIFIER === keyboardBundleId
    if (!isTargetConfig) continue

    const manualProfile = process.env.DOVO_KEYBOARD_PROVISIONING_PROFILE?.trim()
    Object.assign(settings, {
      PRODUCT_NAME: `"${KEYBOARD_TARGET_NAME}"`,
      // Distinct Swift module name so DovoKeyboard.appex never shadows the DovoKeyboard CocoaPod module.
      PRODUCT_MODULE_NAME: '"DovoKeyboardExtension"',
      PRODUCT_BUNDLE_IDENTIFIER: `"${keyboardBundleId}"`,
      INFOPLIST_FILE: `"${KEYBOARD_TARGET_NAME}/Info.plist"`,
      CODE_SIGN_ENTITLEMENTS: `"${KEYBOARD_TARGET_NAME}/DovoKeyboard.entitlements"`,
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
      IPHONEOS_DEPLOYMENT_TARGET: '16.4',
      SWIFT_VERSION: '5.9',
      TARGETED_DEVICE_FAMILY: '"1,2"',
      MARKETING_VERSION: `"${options.version}"`,
      CURRENT_PROJECT_VERSION: `"${options.buildNumber}"`,
      LD_RUNPATH_SEARCH_PATHS:
        '"$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"',
      ...(options.appleTeamId ? { DEVELOPMENT_TEAM: options.appleTeamId } : {}),
    })
  }

  return !existing
}

const withKeyboardExtension: ConfigPlugin = (config) => {
  const klipyApiKey = process.env.DOVO_KLIPY_API_KEY?.trim() || ''

  config = withInfoPlist(config, (mod) => {
    mod.modResults.DovoKeyboardAppGroupId = KEYBOARD_APP_GROUP
    if (klipyApiKey) {
      mod.modResults.DovoKlipyApiKey = klipyApiKey
    }
    return mod
  })

  if (klipyApiKey) {
    config = withAndroidManifest(config, (mod) => {
      const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults)
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(
        app,
        'com.dovo.studio.KLIPY_API_KEY',
        klipyApiKey,
      )
      return mod
    })
  }

  config = withXcodeProject(config, (mod) => {
    configureKeyboardXcodeTarget(mod.modResults, {
      bundleIdentifier: mod.ios?.bundleIdentifier ?? 'com.dovo.studio',
      version: mod.version ?? '0.0.1',
      buildNumber: mod.ios?.buildNumber ?? '1',
      appleTeamId: mod.ios?.appleTeamId,
    })
    return mod
  })

  return withDangerousMod(config, [
    'ios',
    (mod) => {
      const sourceDir = join(mod.modRequest.projectRoot, 'plugins/keyboard/ios')
      const targetDir = join(mod.modRequest.platformProjectRoot, KEYBOARD_TARGET_NAME)
      mkdirSync(targetDir, { recursive: true })
      for (const file of KEYBOARD_ALL_FILES) {
        copyFileSync(join(sourceDir, file), join(targetDir, file))
      }
      if (klipyApiKey) {
        const plistPath = join(targetDir, 'Info.plist')
        const raw = readFileSync(plistPath, 'utf8')
        const escaped = klipyApiKey
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
        const updated = raw.includes('<key>DovoKlipyApiKey</key>')
          ? raw.replace(
              /<key>DovoKlipyApiKey<\/key>\s*<string>[^<]*<\/string>/,
              `<key>DovoKlipyApiKey</key>\n\t<string>${escaped}</string>`,
            )
          : raw.replace(
              /<\/dict>\s*<\/plist>/,
              `\t<key>DovoKlipyApiKey</key>\n\t<string>${escaped}</string>\n</dict>\n</plist>`,
            )
        writeFileSync(plistPath, updated, 'utf8')
      }
      return mod
    },
  ])
}

export default withKeyboardExtension
