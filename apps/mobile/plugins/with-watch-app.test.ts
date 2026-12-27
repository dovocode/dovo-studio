import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { XcodeProject } from 'expo/config-plugins'
import { describe, expect, it } from 'vite-plus/test'
import {
  WATCH_BRIDGE_FILENAME,
  WATCH_SHARED_SOURCES,
  WATCH_TARGET_NAME,
  WATCH_WIDGET_TARGET_NAME,
  configureWatchWidgetXcodeTarget,
  configureWatchXcodeTarget,
  findWatchTargetKey,
  registerIosWatchBridgeSource,
} from './with-watch-app'

const pluginsDir = fileURLToPath(new URL('./', import.meta.url))
const require = createRequire(import.meta.url)
const xcode: { project(path: string): XcodeProject } = createRequire(
  require.resolve('expo/config-plugins'),
)('xcode')

function withMinimalProject<T>(fn: (project: XcodeProject) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-watch-app-'))
  try {
    const file = join(dir, 'project.pbxproj')
    writeFileSync(
      file,
      `// !$*UTF8*$!
{
  archiveVersion = 1;
  classes = {};
  objectVersion = 56;
  objects = {
/* Begin PBXBuildFile section */
    B22222222222222222222222 = {isa = PBXBuildFile; fileRef = A11111111111111111111111;};
/* End PBXBuildFile section */
/* Begin PBXCopyFilesBuildPhase section */
/* End PBXCopyFilesBuildPhase section */
/* Begin PBXFileReference section */
    13B07F961A680F5B00A75B9A /* DovoStudio.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = DovoStudio.app; sourceTree = BUILT_PRODUCTS_DIR; };
    A11111111111111111111111 = {isa = PBXFileReference; path = DovoStudio/AppDelegate.swift; sourceTree = "<group>";};
/* End PBXFileReference section */
/* Begin PBXFrameworksBuildPhase section */
/* End PBXFrameworksBuildPhase section */
/* Begin PBXGroup section */
    83CBB9F61A601CBA00E9B192 = {
      isa = PBXGroup;
      children = (
        C33333333333333333333333 /* DovoStudio */,
        83CBBA001A601CBA00E9B192 /* Products */,
      );
      sourceTree = "<group>";
    };
    C33333333333333333333333 /* DovoStudio */ = {
      isa = PBXGroup;
      children = (
        A11111111111111111111111 /* AppDelegate.swift */,
      );
      name = DovoStudio;
      sourceTree = "<group>";
    };
    83CBBA001A601CBA00E9B192 /* Products */ = {
      isa = PBXGroup;
      children = (
        13B07F961A680F5B00A75B9A /* DovoStudio.app */,
      );
      name = Products;
      sourceTree = "<group>";
    };
/* End PBXGroup section */
/* Begin PBXNativeTarget section */
    13B07F861A680F5B00A75B9A /* DovoStudio */ = {
      isa = PBXNativeTarget;
      buildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "DovoStudio" */;
      buildPhases = (
        13B07F871A680F5B00A75B9A /* Sources */,
      );
      buildRules = (
      );
      dependencies = (
      );
      name = DovoStudio;
      productName = DovoStudio;
      productReference = 13B07F961A680F5B00A75B9A /* DovoStudio.app */;
      productType = "com.apple.product-type.application";
    };
/* End PBXNativeTarget section */
/* Begin PBXProject section */
    83CBB9F71A601CBA00E9B192 /* Project object */ = {
      isa = PBXProject;
      attributes = {
        LastUpgradeCheck = 1500;
      };
      buildConfigurationList = 83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "DovoStudio" */;
      compatibilityVersion = "Xcode 12.0";
      mainGroup = 83CBB9F61A601CBA00E9B192;
      productRefGroup = 83CBBA001A601CBA00E9B192 /* Products */;
      projectDirPath = "";
      projectRoot = "";
      targets = (
        13B07F861A680F5B00A75B9A /* DovoStudio */,
      );
    };
/* End PBXProject section */
/* Begin PBXResourcesBuildPhase section */
/* End PBXResourcesBuildPhase section */
/* Begin PBXSourcesBuildPhase section */
    13B07F871A680F5B00A75B9A /* Sources */ = {
      isa = PBXSourcesBuildPhase;
      buildActionMask = 2147483647;
      files = (
        B22222222222222222222222 /* AppDelegate.swift in Sources */,
      );
      runOnlyForDeploymentPostprocessing = 0;
    };
/* End PBXSourcesBuildPhase section */
/* Begin PBXTargetDependency section */
/* End PBXTargetDependency section */
/* Begin PBXContainerItemProxy section */
/* End PBXContainerItemProxy section */
/* Begin XCBuildConfiguration section */
    13B07F941A680F5B00A75B9A /* Debug */ = {
      isa = XCBuildConfiguration;
      buildSettings = {
        PRODUCT_BUNDLE_IDENTIFIER = "com.dovo.studio";
        INFOPLIST_FILE = "DovoStudio/Info.plist";
      };
      name = Debug;
    };
    13B07F951A680F5B00A75B9A /* Release */ = {
      isa = XCBuildConfiguration;
      buildSettings = {
        PRODUCT_BUNDLE_IDENTIFIER = "com.dovo.studio";
        INFOPLIST_FILE = "DovoStudio/Info.plist";
      };
      name = Release;
    };
    83CBBA201A601CBA00E9B192 /* Debug */ = {
      isa = XCBuildConfiguration;
      buildSettings = {
      };
      name = Debug;
    };
/* End XCBuildConfiguration section */
/* Begin XCConfigurationList section */
    13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "DovoStudio" */ = {
      isa = XCConfigurationList;
      buildConfigurations = (
        13B07F941A680F5B00A75B9A /* Debug */,
        13B07F951A680F5B00A75B9A /* Release */,
      );
      defaultConfigurationIsVisible = 0;
      defaultConfigurationName = Release;
    };
    83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "DovoStudio" */ = {
      isa = XCConfigurationList;
      buildConfigurations = (
        83CBBA201A601CBA00E9B192 /* Debug */,
      );
      defaultConfigurationIsVisible = 0;
      defaultConfigurationName = Debug;
    };
/* End XCConfigurationList section */
  };
  rootObject = 83CBB9F71A601CBA00E9B192 /* Project object */;
}
`,
    )
    const project = xcode.project(file)
    project.parseSync()
    return fn(project)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const watchOptions = {
  projectName: 'DovoStudio',
  bundleIdentifier: 'com.dovo.studio',
  version: '0.0.9',
  buildNumber: '2026121810',
  appleTeamId: 'VDXV4YX2UK',
}

type Reference = { value: string }
type Target = { buildPhases: Reference[]; dependencies: Reference[]; productReference: string }

function objectsOf(project: XcodeProject) {
  return project.hash.project.objects
}

function targetNamed(project: XcodeProject, name: string): Target {
  return objectsOf(project).PBXNativeTarget[findWatchTargetKey(project, name)!]
}

/** Copy phases of a target that embed the Watch widget product. */
function widgetEmbedPhases(project: XcodeProject, targetName: string) {
  const objects = objectsOf(project)
  const product = targetNamed(project, WATCH_WIDGET_TARGET_NAME).productReference
  return targetNamed(project, targetName)
    .buildPhases.map(({ value }) => objects.PBXCopyFilesBuildPhase[value])
    .filter((phase) =>
      phase?.files.some((file: Reference) => objects.PBXBuildFile[file.value].fileRef === product),
    )
}

function widgetDependencies(project: XcodeProject, targetName: string) {
  const widgetKey = findWatchTargetKey(project, WATCH_WIDGET_TARGET_NAME)
  return targetNamed(project, targetName).dependencies.filter(
    ({ value }) => objectsOf(project).PBXTargetDependency[value].target === widgetKey,
  )
}

function readWatchSource(name: string) {
  return readFileSync(join(pluginsDir, 'watch/watchos', name), 'utf8')
}

/** Source paths that a target compiles. */
function compiledSources(project: XcodeProject, targetName: string) {
  const objects = objectsOf(project)
  return targetNamed(project, targetName)
    .buildPhases.flatMap(({ value }) => objects.PBXSourcesBuildPhase[value]?.files ?? [])
    .map((file: Reference) => {
      const { fileRef } = objects.PBXBuildFile[file.value]
      return String(objects.PBXFileReference[fileRef].path).replaceAll('"', '')
    })
}

/** Property names and types of a Swift struct, for contracts that two targets each declare. */
function swiftProperties(source: string, struct: string) {
  const body = source.split(`struct ${struct}: Codable`)[1]?.split('\n}')[0] ?? ''
  return [...body.matchAll(/^ {2}(?:let|var) (\w+: [\w?]+)/gm)].map((match) => match[1])
}

describe('with-watch-app', () => {
  it('registers DovoWatchBridge.swift in the main iOS target idempotently', () => {
    withMinimalProject((project) => {
      registerIosWatchBridgeSource(project, 'DovoStudio')
      const once = project.writeSync()
      expect(once).toContain(`DovoStudio/${WATCH_BRIDGE_FILENAME}`)
      expect(once).toContain(`${WATCH_BRIDGE_FILENAME} in Sources`)

      registerIosWatchBridgeSource(project, 'DovoStudio')
      expect(project.writeSync()).toBe(once)
    })
  })

  it('adds and embeds the native DovoWatch watchOS companion target idempotently', () => {
    withMinimalProject((project) => {
      const created = configureWatchXcodeTarget(project, {
        projectName: 'DovoStudio',
        bundleIdentifier: 'com.dovo.studio',
        version: '0.0.9',
        buildNumber: '2026121810',
        appleTeamId: 'VDXV4YX2UK',
        provisioningProfile: 'Dovo Watch Dev',
      })
      expect(created).toBe(true)
      expect(findWatchTargetKey(project, WATCH_TARGET_NAME)).toBeTruthy()

      const serialized = project.writeSync()
      expect(serialized).toContain('DovoWatch.app')
      expect(serialized).toContain('DovoWatchApp.swift')
      expect(serialized).toContain('WatchStartThreadView.swift')
      expect(serialized).toContain('Assets.xcassets in Resources')
      expect(serialized).toContain('ASSETCATALOG_COMPILER_APPICON_NAME = "AppIcon"')
      expect(serialized).toContain('SDKROOT = watchos')
      expect(serialized).toContain('PROVISIONING_PROFILE_SPECIFIER = "Dovo Watch Dev"')
      expect(serialized).toContain('$(CONTENTS_FOLDER_PATH)/Watch')

      const createdAgain = configureWatchXcodeTarget(project, {
        projectName: 'DovoStudio',
        bundleIdentifier: 'com.dovo.studio',
        version: '0.0.9',
        buildNumber: '2026121811',
        appleTeamId: 'VDXV4YX2UK',
        provisioningProfile: 'Dovo Watch Dev',
      })
      expect(createdAgain).toBe(false)
    })
  })

  it('compiles the shared request code once in the iPhone app and once in the Watch app', () => {
    withMinimalProject((project) => {
      const configure = () => {
        registerIosWatchBridgeSource(project, 'DovoStudio')
        configureWatchXcodeTarget(project, watchOptions)
      }
      configure()
      for (const { file, source } of WATCH_SHARED_SOURCES) {
        expect(existsSync(join(pluginsDir, '..', source))).toBe(true)
        for (const target of ['DovoStudio', WATCH_TARGET_NAME]) {
          expect(
            compiledSources(project, target).filter((path) => path === `${target}/${file}`),
          ).toHaveLength(1)
        }
      }
      const once = project.writeSync()
      configure()
      expect(project.writeSync()).toBe(once)
    })
  })

  it('adds the shared request code to a Watch target from an earlier version', () => {
    withMinimalProject((project) => {
      configureWatchXcodeTarget(project, watchOptions)
      const objects = objectsOf(project)
      const shared = WATCH_SHARED_SOURCES.map(({ file }) => `${WATCH_TARGET_NAME}/${file}`)
      for (const path of shared)
        project.removeSourceFile(path, {
          target: findWatchTargetKey(project, WATCH_TARGET_NAME),
        })
      for (const [key, reference] of Object.entries<{ path?: string }>(objects.PBXFileReference)) {
        if (shared.includes(String(reference.path).replaceAll('"', '')))
          delete objects.PBXFileReference[key]
      }
      expect(compiledSources(project, WATCH_TARGET_NAME)).not.toContain(shared[0])

      expect(configureWatchXcodeTarget(project, watchOptions)).toBe(false)
      const sources = compiledSources(project, WATCH_TARGET_NAME)
      for (const path of shared) {
        expect(sources.filter((source) => source === path)).toHaveLength(1)
      }
    })
  })

  it('ships headless Watch AppIntent and WatchConnectivity sources', () => {
    const bridge = readFileSync(join(pluginsDir, 'watch/ios/DovoWatchBridge.swift'), 'utf8')
    expect(bridge).toContain('struct StartThreadFromWatchIntent: AppIntent')
    expect(bridge).toContain('static var openAppWhenRun: Bool = false')
    expect(bridge).toContain('struct DovoWatchProjectEntity: AppEntity')
    expect(bridge).toContain('class DovoWatchSessionBridge')

    const watchApp = readFileSync(join(pluginsDir, 'watch/watchos/DovoWatchApp.swift'), 'utf8')
    expect(watchApp).toContain('struct DovoWatchApp: App')
    expect(watchApp).toContain('struct StartThreadOnWatchIntent: AppIntent')
    expect(watchApp).toContain('WCSession.default')

    const watchView = readFileSync(
      join(pluginsDir, 'watch/watchos/WatchStartThreadView.swift'),
      'utf8',
    )
    expect(watchView).toContain('TextFieldLink')
    expect(watchView).toContain('No Project')
  })

  it('embeds the widget in the Watch app and not in the iPhone app', () => {
    withMinimalProject((project) => {
      configureWatchXcodeTarget(project, watchOptions)
      expect(configureWatchWidgetXcodeTarget(project, watchOptions)).toBe(true)

      const embeds = widgetEmbedPhases(project, WATCH_TARGET_NAME)
      expect(embeds).toHaveLength(1)
      // 13 is the PlugIns folder.
      expect(embeds[0]).toMatchObject({ name: '"Embed App Extensions"', dstSubfolderSpec: 13 })
      expect(widgetEmbedPhases(project, 'DovoStudio')).toEqual([])
      expect(widgetDependencies(project, WATCH_TARGET_NAME)).toHaveLength(1)
      expect(widgetDependencies(project, 'DovoStudio')).toEqual([])

      const serialized = project.writeSync()
      expect(serialized).toContain('DovoWatchWidget.appex in Embed App Extensions')
      expect(serialized).toContain('$(CONTENTS_FOLDER_PATH)/Watch')
      expect(serialized).not.toContain('/* Copy Files */ =')
    })
  })

  it('repairs a project that embeds the widget in the iPhone app', () => {
    withMinimalProject((project) => {
      const pbx = project as unknown as {
        addTarget(name: string, type: string, folder: string, bundleId: string): unknown
      }
      configureWatchXcodeTarget(project, watchOptions)
      pbx.addTarget(
        WATCH_WIDGET_TARGET_NAME,
        'app_extension',
        WATCH_WIDGET_TARGET_NAME,
        'com.dovo.studio.watchkitapp.widget',
      )
      expect(widgetEmbedPhases(project, 'DovoStudio')).toHaveLength(1)

      expect(configureWatchWidgetXcodeTarget(project, watchOptions)).toBe(false)
      expect(widgetEmbedPhases(project, 'DovoStudio')).toEqual([])
      expect(widgetEmbedPhases(project, WATCH_TARGET_NAME)).toHaveLength(1)
      expect(widgetDependencies(project, WATCH_TARGET_NAME)).toHaveLength(1)
    })
  })

  it('keeps other iPhone extensions embedded in the iPhone app', () => {
    withMinimalProject((project) => {
      const pbx = project as unknown as {
        addTarget(name: string, type: string): { pbxNativeTarget: Target }
      }
      const share = pbx.addTarget('ShareExtension', 'app_extension').pbxNativeTarget
      configureWatchXcodeTarget(project, watchOptions)
      configureWatchWidgetXcodeTarget(project, watchOptions)

      const objects = objectsOf(project)
      const embedded = targetNamed(project, 'DovoStudio')
        .buildPhases.flatMap(({ value }) => objects.PBXCopyFilesBuildPhase[value]?.files ?? [])
        .map((file: Reference) => objects.PBXBuildFile[file.value].fileRef)
      expect(embedded).toContain(share.productReference)
      expect(widgetEmbedPhases(project, 'DovoStudio')).toEqual([])
    })
  })

  it('configures the widget for watchOS and leaves the project unchanged on a second run', () => {
    withMinimalProject((project) => {
      const options = { ...watchOptions, provisioningProfile: 'Dovo Watch Widget Dev' }
      configureWatchXcodeTarget(project, watchOptions)
      configureWatchWidgetXcodeTarget(project, options)

      const objects = objectsOf(project)
      const list =
        objects.XCConfigurationList[
          (
            targetNamed(project, WATCH_WIDGET_TARGET_NAME) as Target & {
              buildConfigurationList: string
            }
          ).buildConfigurationList
        ]
      expect(list.buildConfigurations).toHaveLength(2)
      for (const { value } of list.buildConfigurations) {
        expect(objects.XCBuildConfiguration[value].buildSettings).toMatchObject({
          SDKROOT: 'watchos',
          SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
          WATCHOS_DEPLOYMENT_TARGET: '10.0',
          SWIFT_VERSION: '5.9',
          TARGETED_DEVICE_FAMILY: '"4"',
          PRODUCT_BUNDLE_IDENTIFIER: '"com.dovo.studio.watchkitapp.widget"',
          PROVISIONING_PROFILE_SPECIFIER: '"Dovo Watch Widget Dev"',
          APPLICATION_EXTENSION_API_ONLY: 'YES',
        })
      }

      const once = project.writeSync()
      configureWatchXcodeTarget(project, watchOptions)
      expect(configureWatchWidgetXcodeTarget(project, options)).toBe(false)
      expect(project.writeSync()).toBe(once)
    })
  })

  it('ships the attention and quick start widgets in one bundle', () => {
    const widget = readWatchSource('DovoWatchComplication.swift')
    expect(widget.match(/@main/g)).toHaveLength(1)
    expect(widget).toMatch(/@main\s+struct DovoWatchWidgetBundle: WidgetBundle/)
    // Installed complications are stored by kind, so these strings must not change.
    expect(widget).toContain('let kind: String = "DovoWatchComplication"')
    expect(widget).toContain('let kind: String = "DovoWatchQuickStart"')
    expect(widget.match(/\.containerBackground\(\.fill\.tertiary, for: \.widget\)/g)).toHaveLength(
      2,
    )
    expect(widget).toContain('dovo-watch://attention')
    expect(widget).toContain('dovo-watch://start')

    const plugin = readFileSync(join(pluginsDir, 'with-watch-app.ts'), 'utf8')
    expect(plugin).toMatch(/<key>CFBundleDisplayName<\/key>\s*<string>Dovo Studio<\/string>/)
  })

  it('shares one snapshot contract between the Watch app and its widgets', () => {
    const app = readWatchSource('DovoWatchApp.swift')
    const widget = readWatchSource('DovoWatchComplication.swift')
    const written = swiftProperties(app, 'DovoWatchWidgetSnapshot')
    expect(written).toEqual([
      'waitingCount: Int',
      'runningCount: Int',
      'onlineMachines: Int',
      'totalMachines: Int',
      'selectedMachineName: String?',
      'topAttentionTitle: String?',
      'topAttentionThread: String?',
      'topAttentionMachine: String?',
      'topAttentionKind: String?',
      'topRunningTitle: String?',
      'topRunningProject: String?',
      'topRunningMachine: String?',
      'updatedAt: String',
    ])
    expect(swiftProperties(widget, 'DovoWatchWidgetSnapshot')).toEqual(written)
    for (const source of [app, widget]) {
      expect(source).toContain('"dovo.watch.widgetSnapshot"')
      expect(source).toContain('"dovo.watch.waitingCount"')
      expect(source).toContain('"dovo.watch.complicationSummary"')
      expect(source).toContain('"group.com.dovo.studio"')
    }
    expect(app).toContain('.onOpenURL')
  })
})
