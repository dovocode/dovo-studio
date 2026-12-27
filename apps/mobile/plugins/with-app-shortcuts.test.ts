import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AndroidConfig, XcodeProject } from 'expo/config-plugins'
import { approvalDecisionSchema, decode } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { redirectSystemPath } from '../src/app/+native-intent'
import {
  ANDROID_SHARE_TARGET_CATEGORY,
  ANDROID_SHORTCUTS_METADATA_NAME,
  ANDROID_SHORTCUTS_RESOURCE,
  ANDROID_SHORTCUT_DRAWABLES,
  ANDROID_SHORTCUT_STRINGS,
  IOS_APP_SHORTCUTS_FILENAME,
  attachAndroidShortcutsManifest,
  buildAndroidShortcutsXml,
  registerIosAppShortcutsSource,
  type ManifestActivityWithMetaData,
} from './with-app-shortcuts'

const pluginsDir = fileURLToPath(new URL('./', import.meta.url))
const mobileRoot = fileURLToPath(new URL('../', import.meta.url))

describe('iOS App Shortcuts and SceneDelegate', () => {
  it('registers DovoAppShortcuts.swift in the main app target idempotently', () => {
    const require = createRequire(import.meta.url)
    const xcode: { project(path: string): XcodeProject } = createRequire(
      require.resolve('expo/config-plugins'),
    )('xcode')
    const directory = mkdtempSync(join(tmpdir(), 'dovo-app-shortcuts-ios-'))
    try {
      const pbxprojPath = join(directory, 'project.pbxproj')
      writeFileSync(
        pbxprojPath,
        `// !$*UTF8*$!
{
  archiveVersion = 1;
  objectVersion = 56;
  objects = {
    /* Begin PBXBuildFile section */
    B22222222222222222222222 = {isa = PBXBuildFile; fileRef = A11111111111111111111111;};
    /* End PBXBuildFile section */
    /* Begin PBXFileReference section */
    A11111111111111111111111 = {isa = PBXFileReference; path = DovoStudio/AppDelegate.swift; sourceTree = "<group>";};
    /* End PBXFileReference section */
    /* Begin PBXGroup section */
    C33333333333333333333333 /* DovoStudio */ = {isa = PBXGroup; children = (A11111111111111111111111 /* AppDelegate.swift */,); name = DovoStudio; sourceTree = "<group>";};
    D44444444444444444444444 = {isa = PBXGroup; children = (C33333333333333333333333 /* DovoStudio */,); sourceTree = "<group>";};
    /* End PBXGroup section */
    /* Begin PBXNativeTarget section */
    F66666666666666666666666 /* DovoStudio */ = {isa = PBXNativeTarget; buildPhases = (E55555555555555555555555 /* Sources */,); name = DovoStudio; productType = "com.apple.product-type.application";};
    /* End PBXNativeTarget section */
    /* Begin PBXProject section */
    A77777777777777777777777 /* Project object */ = {isa = PBXProject; mainGroup = D44444444444444444444444; targets = (F66666666666666666666666 /* DovoStudio */,);};
    /* End PBXProject section */
    /* Begin PBXSourcesBuildPhase section */
    E55555555555555555555555 /* Sources */ = {isa = PBXSourcesBuildPhase; files = (B22222222222222222222222 /* AppDelegate.swift in Sources */,);};
    /* End PBXSourcesBuildPhase section */
  };
  rootObject = A77777777777777777777777 /* Project object */;
}
`,
      )
      const project = xcode.project(pbxprojPath)
      project.parseSync()
      registerIosAppShortcutsSource(project, 'DovoStudio')
      const once = project.writeSync()
      expect(once).toContain(`DovoStudio/${IOS_APP_SHORTCUTS_FILENAME}`)
      expect(once).toContain(`${IOS_APP_SHORTCUTS_FILENAME} in Sources`)

      writeFileSync(pbxprojPath, once)
      project.parseSync()
      registerIosAppShortcutsSource(project, 'DovoStudio')
      expect(project.writeSync()).toBe(once)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('defines valid Siri AppShortcutsProvider phrases and deep-link intents without auto-sending', () => {
    const swift = readFileSync(join(pluginsDir, IOS_APP_SHORTCUTS_FILENAME), 'utf8')
    expect(swift).toContain('import AppIntents')
    expect(swift).toContain('struct OpenDovoQuickAIIntent: AppIntent')
    expect(swift).toContain('struct OpenDovoSearchIntent: AppIntent')
    expect(swift).toContain('struct SendMessageToThreadIntent: AppIntent')
    expect(swift).toContain('struct StartThreadIntent: AppIntent')
    expect(swift).toContain('struct RunAutomationIntent: AppIntent')
    expect(swift).toContain('struct OpenThreadIntent: AppIntent')
    expect(swift).toContain('struct OpenRecentThreadIntent: AppIntent')
    expect(swift).toContain('struct DovoThreadEntity: AppEntity')
    expect(swift).toContain('struct CheckAgentsIntent: AppIntent')
    expect(swift).toContain('struct DovoAppShortcuts: AppShortcutsProvider')
    expect(swift).toContain('static var openAppWhenRun: Bool = true')
    expect(swift).toContain('components.scheme = "dovo"')
    expect(swift).toContain('components.host = "quick-ai"')
    expect(swift).toContain('components.host = "search"')
    // URLSearchParams treats a raw plus sign as a space, including in C++ and code snippets.
    expect(swift).toContain('replacingOccurrences(of: "+", with: "%2B")')
    // Intents must open the app for review and never issue direct network requests.
    expect(swift).not.toContain('URLSession')
    expect(swift).not.toContain('/api/desktop/quick-ai')

    // Every Apple AppShortcut phrase must include \(.applicationName).
    const phraseBlocks = [...swift.matchAll(/phrases:\s*\[([\s\S]*?)\]/g)]
    expect(phraseBlocks).toHaveLength(7)
    expect(swift).toContain('struct CheckAgentsHeadlessIntent')
    expect(swift).toContain('enum DovoSpotlightIndexer')
    expect(swift).toContain('struct DovoLiveActivityActionIntent: LiveActivityIntent')
    for (const block of phraseBlocks) {
      const phrases = [...block[1]!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!)
      expect(phrases.length).toBeGreaterThanOrEqual(2)
      for (const phrase of phrases) {
        expect(phrase).toContain('\\(.applicationName)')
      }
    }
  })

  it('opens the automation on the computer that owns it', () => {
    const swift = readFileSync(join(pluginsDir, IOS_APP_SHORTCUTS_FILENAME), 'utf8')
    expect(swift).toContain('components.percentEncodedPath = "/automations/\\(runtime)/\\(flow)"')
    expect(swift).toContain('automationURL(flowId: automationId, runtimeId: owner?.id)')
    const link = 'dovo://settings/automations/runtime-1/flow-1'
    expect(redirectSystemPath({ path: link, initial: true })).toBe(link)
    expect(
      existsSync(
        join(mobileRoot, 'src/app/(more)/settings/automations/[runtimeId]/[automationId].tsx'),
      ),
    ).toBe(true)
  })

  it('maps cold-start iOS Home Screen quick actions to their deep links in SceneDelegate', () => {
    const sceneDelegate = readFileSync(join(pluginsDir, 'SceneDelegate.swift'), 'utf8')
    expect(sceneDelegate).toContain('"dovo.launch": "dovo://launch"')
    expect(sceneDelegate).toContain('"dovo.quick-ai": "dovo://quick-ai"')
    expect(sceneDelegate).toContain('"dovo.search": "dovo://search"')
  })
})

describe('Android static app shortcuts', () => {
  it('generates valid shortcuts.xml using existing deep links and matching resources', () => {
    const xml = buildAndroidShortcutsXml('com.dovo.studio')
    expect(xml).toContain('android:shortcutId="dovo_quick_ai"')
    expect(xml).toContain('android:data="dovo://quick-ai"')
    expect(xml).toContain('android:shortcutId="dovo_search"')
    expect(xml).toContain('android:data="dovo://search"')
    expect(xml).toContain('android:shortcutId="dovo_launch"')
    expect(xml).toContain('android:data="dovo://launch"')
    expect(xml).toContain('android:targetPackage="com.dovo.studio"')
    expect(xml).toContain('android:targetClass="com.dovo.studio.MainActivity"')
    expect(xml).not.toContain('${applicationId}')

    const stringNames = new Set<string>(ANDROID_SHORTCUT_STRINGS.map((entry) => entry.name))
    for (const match of xml.matchAll(/@string\/([a-z0-9_]+)/g)) {
      expect(stringNames.has(match[1]!)).toBe(true)
    }
    const drawableNames = new Set(Object.keys(ANDROID_SHORTCUT_DRAWABLES))
    for (const match of xml.matchAll(/@drawable\/([a-z0-9_]+)/g)) {
      expect(drawableNames.has(match[1]!)).toBe(true)
    }
    expect(() => buildAndroidShortcutsXml('invalid-package')).toThrow(
      'Invalid Android package name for app shortcuts',
    )
  })

  it('declares the share target that the published thread shortcuts use', () => {
    const xml = buildAndroidShortcutsXml('com.dovo.studio')
    expect(xml).toContain('<share-target android:targetClass="com.dovo.studio.MainActivity">')
    expect(xml).toContain(`<category android:name="${ANDROID_SHARE_TARGET_CATEGORY}" />`)
    const shareInbox = readFileSync(
      join(
        mobileRoot,
        'modules/dovo-share-inbox/android/src/main/java/expo/modules/dovoshareinbox/DovoShareInboxModule.kt',
      ),
      'utf8',
    )
    expect(shareInbox).toContain(`val shareCategories = setOf("${ANDROID_SHARE_TARGET_CATEGORY}")`)
    // A second writer would replace the file, and the last one would win.
    expect(readFileSync(join(pluginsDir, 'with-share-extension.ts'), 'utf8')).not.toContain(
      'shortcuts.xml',
    )
  })

  it('attaches android.app.shortcuts meta-data to MainActivity idempotently', () => {
    const activity: ManifestActivityWithMetaData = {
      $: { 'android:name': '.MainActivity' },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
          category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
        },
      ],
      'meta-data': [
        {
          $: { 'android:name': 'existing.meta', 'android:value': 'keep' },
        },
      ],
    }
    const manifest: AndroidConfig.Manifest.AndroidManifest = {
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
        queries: [],
        application: [
          {
            $: { 'android:name': '.MainApplication' },
            activity: [activity],
          },
        ],
      },
    }

    attachAndroidShortcutsManifest(manifest)
    attachAndroidShortcutsManifest(manifest)

    const mainActivity = manifest.manifest.application![0]!
      .activity![0] as ManifestActivityWithMetaData
    expect(mainActivity['meta-data']).toEqual([
      { $: { 'android:name': 'existing.meta', 'android:value': 'keep' } },
      {
        $: {
          'android:name': ANDROID_SHORTCUTS_METADATA_NAME,
          'android:resource': ANDROID_SHORTCUTS_RESOURCE,
        },
      },
    ])
  })
})

describe('mobile Expo config wiring', () => {
  it('declares static iOS quick actions, launcher widget, and app-shortcuts plugin', () => {
    const appJson = JSON.parse(readFileSync(join(mobileRoot, 'app.json'), 'utf8')) as {
      expo: { plugins: Array<string | [string, Record<string, unknown>]> }
    }
    const quickActions = appJson.expo.plugins.find(
      (entry): entry is [string, { iosActions: Array<{ id: string }> }] =>
        Array.isArray(entry) && entry[0] === 'expo-quick-actions',
    )
    expect(quickActions?.[1].iosActions.map((item) => item.id)).toEqual([
      'dovo.quick-ai',
      'dovo.search',
      'dovo.launch',
    ])

    const widgets = appJson.expo.plugins.find(
      (
        entry,
      ): entry is [
        string,
        { widgets: Array<{ name: string; ios?: { supportedFamilies: string[] } }> },
      ] => Array.isArray(entry) && entry[0] === 'expo-widgets',
    )
    expect(widgets?.[1].widgets.map((widget) => widget.name)).toEqual(['DovoTasks', 'DovoLauncher'])
    expect(widgets?.[1].widgets[0]?.ios?.supportedFamilies).toEqual([
      'systemSmall',
      'systemMedium',
      'systemLarge',
      'accessoryCircular',
      'accessoryInline',
      'accessoryRectangular',
    ])
    expect(widgets?.[1].widgets[1]?.ios?.supportedFamilies).toEqual([
      'systemSmall',
      'systemMedium',
      'accessoryCircular',
      'accessoryRectangular',
    ])

    const sceneSwift = readFileSync(join(mobileRoot, 'plugins/SceneDelegate.swift'), 'utf8')
    expect(sceneSwift).toContain('CSSearchableItemActionType')

    const iosNotif = readFileSync(
      join(
        mobileRoot,
        'modules/dovo-question-notifications/ios/DovoQuestionNotificationsModule.swift',
      ),
      'utf8',
    )
    expect(iosNotif).toContain('"/api/approvals"')
    expect(iosNotif).not.toContain('"/api/approvals/respond"')

    const androidNotif = readFileSync(
      join(
        mobileRoot,
        'modules/dovo-question-notifications/android/src/main/java/expo/modules/dovoquestions/DovoQuestionNotificationsModule.kt',
      ),
      'utf8',
    )
    expect(androidNotif).toContain('"/api/approvals"')
    expect(androidNotif).not.toContain('"/api/approvals/respond"')

    const watchSwift = readFileSync(
      join(mobileRoot, 'plugins/watch/watchos/DovoWatchApp.swift'),
      'utf8',
    )
    expect(watchSwift).toContain('let fieldId = item.fieldId ?? "0"')
    const watchRequests = readFileSync(
      join(mobileRoot, 'plugins/watch/shared/WatchRuntimeRequests.swift'),
      'utf8',
    )
    const decisions = watchRequests.match(/"decision": allow \? "(\w+)" : "(\w+)"/)?.slice(1)
    expect(decisions).toEqual(['approve', 'deny'])
    for (const decision of decisions!) {
      expect(decode(approvalDecisionSchema, decision)).toBe(decision)
    }
    // The iPhone bridge and the Watch app must send the same decision.
    const watchBridge = readFileSync(
      join(mobileRoot, 'plugins/watch/ios/DovoWatchBridge.swift'),
      'utf8',
    )
    for (const source of [watchSwift, watchBridge]) {
      expect(source).toContain('.approval(requestId:')
      expect(source).not.toContain('/api/approvals')
    }

    const watchComplication = readFileSync(
      join(mobileRoot, 'plugins/watch/watchos/DovoWatchComplication.swift'),
      'utf8',
    )
    expect(watchComplication).toContain('struct DovoWatchComplicationWidget: Widget')

    const androidWidget = readFileSync(
      join(
        mobileRoot,
        'modules/dovo-keyboard/android/src/main/java/expo/modules/dovokeyboard/DovoTasksWidgetProvider.kt',
      ),
      'utf8',
    )
    expect(androidWidget).toContain('class DovoTasksWidgetProvider : AppWidgetProvider()')

    const appConfig = readFileSync(join(mobileRoot, 'app.config.ts'), 'utf8')
    expect(appConfig).toContain('./plugins/with-app-shortcuts.ts')

    // Verify expo-quick-actions and expo-widgets plugins validate our app.json entries cleanly.
    const require = createRequire(import.meta.url)
    const withQuickActions = require('expo-quick-actions/app.plugin.js') as (
      config: Record<string, unknown>,
      props: Record<string, unknown>,
    ) => Record<string, unknown>
    expect(() =>
      withQuickActions({ name: 'Dovo Studio', slug: 'dovo-studio' }, quickActions![1]),
    ).not.toThrow()

    const withWidgetsModule = require('expo-widgets/app.plugin.js') as {
      default: (
        config: Record<string, unknown>,
        props: Record<string, unknown>,
      ) => Record<string, unknown>
    }
    expect(() =>
      withWidgetsModule.default(
        {
          name: 'Dovo Studio',
          slug: 'dovo-studio',
          ios: { bundleIdentifier: 'com.dovo.studio', deploymentTarget: '16.4' },
          _internal: { projectRoot: mobileRoot },
        },
        widgets![1],
      ),
    ).not.toThrow()
  })
})
