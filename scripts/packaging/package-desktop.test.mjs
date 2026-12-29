import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { createDesktopBuilderConfig } from './package-desktop.mjs'

const require = createRequire(import.meta.url)
const electronBuilderRequire = createRequire(require.resolve('electron-builder/package.json'))
const { validateConfiguration } = electronBuilderRequire(
  'app-builder-lib/out/util/config/config.js',
)

const noopLogger = { isEnabled: false, add() {} }

const variants = [
  {
    version: '0.0.9',
    nightly: false,
    productName: 'Dovo Studio',
    appId: 'com.dovo.studio',
    artifactPrefix: 'Dovo-Studio',
  },
  {
    version: '0.0.9-nightly.1442',
    nightly: true,
    productName: 'Dovo Studio (Nightly)',
    appId: 'com.dovo.studio.nightly',
    artifactPrefix: 'Dovo-Studio-Nightly',
  },
]

const targets = [
  { platform: 'linux', arch: 'x64', cross: false },
  { platform: 'linux', arch: 'arm64', cross: false },
  { platform: 'darwin', arch: 'arm64', cross: false },
  { platform: 'win32', arch: 'x64', cross: false },
  { platform: 'win32', arch: 'arm64', cross: true },
]

await test('desktop electron-builder config matches the installed schema across platforms and variants', async () => {
  for (const variant of variants) {
    for (const target of targets) {
      const config = createDesktopBuilderConfig({
        root: '/fixture/repo',
        target,
        variant,
        electron: { version: '40.0.0', archive: '/fixture/electron' },
        application: '/fixture/application',
        dictationBundle: '/fixture/dictation',
        cuaBundle: '/fixture/cua',
        lockedUseBundle: target.platform === 'darwin' ? '/fixture/locked-use' : undefined,
        ripgrepBundle: '/fixture/ripgrep',
        macSigningIdentity:
          target.platform === 'darwin' ? 'Developer ID Application: Dovocode (TEAMID)' : undefined,
        env:
          target.platform === 'darwin'
            ? {
                APPLE_API_KEY: '/fixture/AuthKey.p8',
                DOVO_MAC_PROVISIONING_PROFILE: '/fixture/profile.provisionprofile',
              }
            : {},
        beforePack: () => {},
        afterPack: async () => {},
        afterSign: async () => {},
      })

      await validateConfiguration(config, noopLogger)
      assert.equal(config.linux.desktop.entry.StartupNotify, 'true')
      assert.ok(config.extraResources.some((item) => item.to === 'icon.png'))
      assert.deepEqual(
        config.protocols[0].schemes,
        target.platform === 'linux' ? ['dovo-studio', 'dovo'] : ['dovo-studio'],
      )
      assert.equal(config.deb.compression, 'gz')
      assert.equal(config.rpm.compression, 'gzip')
      if (target.platform === 'darwin') {
        assert.ok(config.mac.binaries.includes('Contents/Resources/cua/cua-driver'))
        assert.ok(!config.mac.binaries.includes('Contents/Resources/cua/cua-cursor-theme'))
        assert.ok(
          config.mac.binaries.includes('Contents/Resources/locked-use/dovo-locked-use-broker'),
        )
        assert.ok(
          config.mac.binaries.includes('Contents/Resources/locked-use/dovo-locked-use-guard'),
        )
        assert.ok(
          config.mac.binaries.includes(
            'Contents/Resources/locked-use/DovoLockedUse.bundle/Contents/MacOS/DovoLockedUse',
          ),
        )
      }
    }
  }
})
