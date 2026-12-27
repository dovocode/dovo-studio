import {
  AndroidConfig,
  IOSConfig,
  withAndroidManifest,
  withDangerousMod,
  withStringsXml,
  withXcodeProject,
  type ConfigPlugin,
  type XcodeProject,
} from 'expo/config-plugins'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const IOS_APP_SHORTCUTS_FILENAME = 'DovoAppShortcuts.swift'
export const ANDROID_SHORTCUTS_METADATA_NAME = 'android.app.shortcuts'
export const ANDROID_SHORTCUTS_RESOURCE = '@xml/shortcuts'
/** DovoShareInbox publishes thread shortcuts with this category. */
export const ANDROID_SHARE_TARGET_CATEGORY = 'com.dovo.studio.category.SHARE_TARGET'

export const ANDROID_SHORTCUT_STRINGS = [
  { name: 'dovo_shortcut_quick_ai_short', value: 'Quick AI' },
  { name: 'dovo_shortcut_quick_ai_long', value: 'Ask Dovo Quick AI' },
  { name: 'dovo_shortcut_search_short', value: 'Search' },
  { name: 'dovo_shortcut_search_long', value: 'Search Dovo' },
  { name: 'dovo_shortcut_launch_short', value: 'Start a task' },
  { name: 'dovo_shortcut_launch_long', value: 'Start a task in Dovo' },
  { name: 'dovo_shortcut_disabled', value: 'Shortcut unavailable' },
] as const

export const ANDROID_SHORTCUT_DRAWABLES: Readonly<Record<string, string>> = {
  dovo_shortcut_quick_ai: `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
  android:width="24dp"
  android:height="24dp"
  android:viewportWidth="24"
  android:viewportHeight="24">
  <path
    android:fillColor="#18181B"
    android:pathData="M12,12m-12,0a12,12 0,1 1,24 0a12,12 0,1 1,-24 0" />
  <path
    android:fillColor="#F5F5F5"
    android:pathData="M12,5.5L13.55,9.45L17.5,11L13.55,12.55L12,16.5L10.45,12.55L6.5,11L10.45,9.45Z" />
  <path
    android:fillColor="#A3A3A3"
    android:pathData="M17.2,14.2L17.9,15.8L19.5,16.5L17.9,17.2L17.2,18.8L16.5,17.2L14.9,16.5L16.5,15.8Z" />
</vector>
`,
  dovo_shortcut_search: `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
  android:width="24dp"
  android:height="24dp"
  android:viewportWidth="24"
  android:viewportHeight="24">
  <path
    android:fillColor="#18181B"
    android:pathData="M12,12m-12,0a12,12 0,1 1,24 0a12,12 0,1 1,-24 0" />
  <path
    android:fillColor="#00000000"
    android:strokeColor="#F5F5F5"
    android:strokeWidth="2"
    android:strokeLineCap="round"
    android:strokeLineJoin="round"
    android:pathData="M11,11m-4.5,0a4.5,4.5 0,1 1,9 0a4.5,4.5 0,1 1,-9 0" />
  <path
    android:fillColor="#00000000"
    android:strokeColor="#F5F5F5"
    android:strokeWidth="2"
    android:strokeLineCap="round"
    android:pathData="M14.3,14.3L18,18" />
</vector>
`,
  dovo_shortcut_launch: `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
  android:width="24dp"
  android:height="24dp"
  android:viewportWidth="24"
  android:viewportHeight="24">
  <path
    android:fillColor="#18181B"
    android:pathData="M12,12m-12,0a12,12 0,1 1,24 0a12,12 0,1 1,-24 0" />
  <path
    android:fillColor="#00000000"
    android:strokeColor="#F5F5F5"
    android:strokeWidth="2"
    android:strokeLineCap="round"
    android:pathData="M12,7.5V16.5M7.5,12H16.5" />
</vector>
`,
}

export function buildAndroidShortcutsXml(androidPackage: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$/.test(androidPackage)) {
    throw new Error(`Invalid Android package name for app shortcuts: ${androidPackage}`)
  }
  const targetClass = `${androidPackage}.MainActivity`
  const items = [
    {
      id: 'dovo_quick_ai',
      icon: '@drawable/dovo_shortcut_quick_ai',
      shortLabel: '@string/dovo_shortcut_quick_ai_short',
      longLabel: '@string/dovo_shortcut_quick_ai_long',
      data: 'dovo://quick-ai',
    },
    {
      id: 'dovo_search',
      icon: '@drawable/dovo_shortcut_search',
      shortLabel: '@string/dovo_shortcut_search_short',
      longLabel: '@string/dovo_shortcut_search_long',
      data: 'dovo://search',
    },
    {
      id: 'dovo_launch',
      icon: '@drawable/dovo_shortcut_launch',
      shortLabel: '@string/dovo_shortcut_launch_short',
      longLabel: '@string/dovo_shortcut_launch_long',
      data: 'dovo://launch',
    },
  ]

  const entries = items
    .map(
      (item) => `  <shortcut
    android:shortcutId="${item.id}"
    android:enabled="true"
    android:icon="${item.icon}"
    android:shortcutShortLabel="${item.shortLabel}"
    android:shortcutLongLabel="${item.longLabel}"
    android:shortcutDisabledMessage="@string/dovo_shortcut_disabled">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${androidPackage}"
      android:targetClass="${targetClass}"
      android:data="${item.data}" />
  </shortcut>`,
    )
    .join('\n')

  return `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
${entries}
  <share-target android:targetClass="${targetClass}">
    <data android:mimeType="*/*" />
    <category android:name="${ANDROID_SHARE_TARGET_CATEGORY}" />
  </share-target>
</shortcuts>
`
}

export type ManifestActivityWithMetaData = AndroidConfig.Manifest.ManifestActivity & {
  'meta-data'?: AndroidConfig.Manifest.ManifestMetaData[]
}

export function attachAndroidShortcutsManifest(
  manifest: AndroidConfig.Manifest.AndroidManifest,
): AndroidConfig.Manifest.AndroidManifest {
  const activity: ManifestActivityWithMetaData =
    AndroidConfig.Manifest.getMainActivityOrThrow(manifest)
  const existing = (activity['meta-data'] ?? []).filter(
    (entry) => entry.$['android:name'] !== ANDROID_SHORTCUTS_METADATA_NAME,
  )
  activity['meta-data'] = [
    ...existing,
    {
      $: {
        'android:name': ANDROID_SHORTCUTS_METADATA_NAME,
        'android:resource': ANDROID_SHORTCUTS_RESOURCE,
      },
    },
  ]
  return manifest
}

export function registerIosAppShortcutsSource(
  project: XcodeProject,
  projectName: string,
): XcodeProject {
  const filepath = `${projectName}/${IOS_APP_SHORTCUTS_FILENAME}`
  if (project.hasFile(filepath)) return project
  return IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
    filepath,
    groupName: projectName,
    project,
  })
}

/**
 * Configures native iOS App Shortcuts (AppIntents/Siri) and Android static App Shortcuts
 * (`res/xml/shortcuts.xml`) for Dovo Quick AI, launcher Search, and Start a task. Android reads one
 * shortcuts file per app, so this plugin also declares the share target for thread shortcuts.
 */
const withAppShortcuts: ConfigPlugin = (config) => {
  config = withDangerousMod(config, [
    'ios',
    (mod) => {
      const projectName = mod.modRequest.projectName ?? 'DovoStudio'
      const destination = join(
        mod.modRequest.platformProjectRoot,
        projectName,
        IOS_APP_SHORTCUTS_FILENAME,
      )
      const source = join(__dirname, IOS_APP_SHORTCUTS_FILENAME)
      writeFileSync(destination, readFileSync(source, 'utf8'))
      return mod
    },
  ])

  config = withXcodeProject(config, (mod) => {
    const projectName = mod.modRequest.projectName ?? 'DovoStudio'
    mod.modResults = registerIosAppShortcutsSource(mod.modResults, projectName)
    return mod
  })

  config = withStringsXml(config, (mod) => {
    mod.modResults = AndroidConfig.Strings.setStringItem(
      ANDROID_SHORTCUT_STRINGS.map((entry) => ({
        $: { name: entry.name },
        _: entry.value,
      })),
      mod.modResults,
    )
    return mod
  })

  config = withDangerousMod(config, [
    'android',
    (mod) => {
      const androidPackage = mod.android?.package ?? 'com.dovo.studio'
      const resRoot = join(mod.modRequest.platformProjectRoot, 'app/src/main/res')
      const xmlDir = join(resRoot, 'xml')
      const drawableDir = join(resRoot, 'drawable')
      mkdirSync(xmlDir, { recursive: true })
      mkdirSync(drawableDir, { recursive: true })
      writeFileSync(join(xmlDir, 'shortcuts.xml'), buildAndroidShortcutsXml(androidPackage))
      for (const [name, content] of Object.entries(ANDROID_SHORTCUT_DRAWABLES)) {
        writeFileSync(join(drawableDir, `${name}.xml`), content)
      }
      return mod
    },
  ])

  config = withAndroidManifest(config, (mod) => {
    mod.modResults = attachAndroidShortcutsManifest(mod.modResults)
    return mod
  })

  return config
}

export default withAppShortcuts
