import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { XcodeProject } from 'expo/config-plugins'
import { describe, expect, it } from 'vite-plus/test'
import {
  WATCH_BRIDGE_FILENAME,
  WATCH_TARGET_NAME,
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
})
