import { describe, expect, it } from 'vite-plus/test'
import { bundledRipgrepBinary, findRipgrepBinary } from './ripgrep.js'

describe('bundled ripgrep resolution', () => {
  it('resolves packaged server archive, desktop resources, and stale env fallback', () => {
    const serverRg = '/opt/dovo-server/libexec/ripgrep/rg'
    expect(
      bundledRipgrepBinary({
        envBinary: '',
        execPath: '/opt/dovo-server/libexec/node',
        entrypoint: '/opt/dovo-server/libexec/server/dist/server-cli.js',
        platform: 'linux',
        arch: 'x64',
        exists: (path) => path === serverRg,
      }),
    ).toBe(serverRg)

    const desktopRg = '/Applications/Dovo Studio.app/Contents/Resources/ripgrep/rg'
    expect(
      bundledRipgrepBinary({
        // Stale env path (e.g. moved .app bundle) falls back to the active packaged binary.
        envBinary: '/Old/Dovo Studio.app/Contents/Resources/ripgrep/rg',
        execPath: '/Applications/Dovo Studio.app/Contents/Resources/runtime/bin/node',
        entrypoint: '/Applications/Dovo Studio.app/Contents/Resources/runtime/dist/index.js',
        platform: 'darwin',
        arch: 'arm64',
        exists: (path) => path === desktopRg,
      }),
    ).toBe(desktopRg)

    const windowsRg = 'C:\\Program Files\\Dovo Studio\\resources\\ripgrep\\rg.exe'
    expect(
      bundledRipgrepBinary({
        envBinary: windowsRg,
        platform: 'win32',
        arch: 'x64',
        exists: (path) => path === windowsRg,
      }),
    ).toBe(windowsRg)
  })

  it('prefers the bundled binary over PATH when present', () => {
    const bundled = '/opt/dovo-server/libexec/ripgrep/rg'
    const resolved = findRipgrepBinary(undefined, {
      envBinary: bundled,
      platform: 'linux',
      arch: 'x64',
      exists: (path) => path === bundled,
    })
    expect(resolved).toEqual({ binary: bundled, bundled: true })
  })
})
