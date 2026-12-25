import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import type { XcodeProject } from 'expo/config-plugins'
import { describe, expect, it } from 'vite-plus/test'
import {
  KEYBOARD_TARGET_NAME,
  configureKeyboardXcodeTarget,
  findNativeTargetKey,
} from './with-keyboard-extension'

const require = createRequire(import.meta.url)
const xcode: { project(path: string): XcodeProject } = createRequire(
  require.resolve('expo/config-plugins'),
)('xcode')

function withMinimalProject<T>(fn: (project: XcodeProject) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-keyboard-ext-'))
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
/* End PBXBuildFile section */
/* Begin PBXCopyFilesBuildPhase section */
/* End PBXCopyFilesBuildPhase section */
/* Begin PBXFileReference section */
    13B07F961A680F5B00A75B9A /* DovoStudio.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = DovoStudio.app; sourceTree = BUILT_PRODUCTS_DIR; };
/* End PBXFileReference section */
/* Begin PBXFrameworksBuildPhase section */
/* End PBXFrameworksBuildPhase section */
/* Begin PBXGroup section */
    83CBB9F61A601CBA00E9B192 = {
      isa = PBXGroup;
      children = (
        83CBBA001A601CBA00E9B192 /* Products */,
      );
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

describe('with-keyboard-extension', () => {
  it('adds the DovoKeyboard app extension target with signing and entitlements and stays idempotent', () => {
    withMinimalProject((project) => {
      const created = configureKeyboardXcodeTarget(project, {
        bundleIdentifier: 'com.dovo.studio',
        version: '0.0.9',
        buildNumber: '2026121807',
        appleTeamId: 'VDXV4YX2UK',
      })
      expect(created).toBe(true)
      expect(findNativeTargetKey(project, KEYBOARD_TARGET_NAME)).toBeTruthy()

      const configs = Object.values(project.pbxXCBuildConfigurationSection()).filter(
        (entry): entry is { buildSettings: Record<string, unknown> } => {
          if (typeof entry !== 'object' || entry === null || !('buildSettings' in entry))
            return false
          const settings = (entry as { buildSettings?: unknown }).buildSettings
          return (
            typeof settings === 'object' &&
            settings !== null &&
            (settings as Record<string, unknown>).PRODUCT_BUNDLE_IDENTIFIER ===
              '"com.dovo.studio.keyboard"'
          )
        },
      )
      expect(configs.length).toBeGreaterThanOrEqual(2)
      for (const cfg of configs) {
        expect(cfg.buildSettings.INFOPLIST_FILE).toBe('"DovoKeyboard/Info.plist"')
        expect(cfg.buildSettings.CODE_SIGN_ENTITLEMENTS).toBe(
          '"DovoKeyboard/DovoKeyboard.entitlements"',
        )
        expect(cfg.buildSettings.DEVELOPMENT_TEAM).toBe('VDXV4YX2UK')
        expect(cfg.buildSettings.CURRENT_PROJECT_VERSION).toBe('"2026121807"')
        expect(cfg.buildSettings.APPLICATION_EXTENSION_API_ONLY).toBe('YES')
      }

      // Ensure output serializes cleanly as a valid pbxproj with all Swift sources & WebKit mic resources.
      const serialized = project.writeSync()
      expect(serialized).toContain('DovoKeyboard.appex')
      expect(serialized).toContain('KeyboardViewController.swift')
      expect(serialized).toContain('KeyboardPredictionEngine.swift')
      expect(serialized).toContain('KeyboardRuntimeRoute.swift')
      expect(serialized).toContain('KeyboardDictationRecording.swift')
      expect(serialized).toContain('KeyboardRuntimeClient.swift')
      expect(serialized).toContain('KeyboardSharedStore.swift')
      expect(serialized).toContain('KeyboardMicrophone.swift')
      expect(serialized).toContain('KeyboardTranscriber.swift')
      expect(serialized).toContain('microphone.html')
      expect(serialized).toContain('microphone-worklet.js')
      expect(serialized).toContain('dovo-emojis.json')

      // Re-running must stay idempotent and update buildNumber without duplicating targets.
      const createdAgain = configureKeyboardXcodeTarget(project, {
        bundleIdentifier: 'com.dovo.studio',
        version: '0.0.9',
        buildNumber: '2026121808',
        appleTeamId: 'VDXV4YX2UK',
      })
      expect(createdAgain).toBe(false)
    })
  })
})
