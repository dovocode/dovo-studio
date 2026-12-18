import { expect, it, vi } from 'vite-plus/test'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  discoverApplications,
  nativeFileIconSize,
  pasteToActiveApplication,
} from './palette-apps.js'
vi.mock('electron', () => ({ shell: {}, app: {} }))
it('discovers Mac bundles, nested Windows shortcuts and visible Linux applications only', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dovo-apps-'))
  try {
    const nested = join(folder, 'Utilities')
    await mkdir(nested)
    await mkdir(join(nested, 'Test.app'))
    await writeFile(join(nested, 'Start.lnk'), '')
    await writeFile(join(nested, 'Other.exe'), '')
    await writeFile(
      join(folder, 'browser.desktop'),
      '[Desktop Entry]\nType=Application\nName=Web\n[Desktop Action Other]\nName=Other',
    )
    await writeFile(
      join(folder, 'hidden.desktop'),
      '[Desktop Entry]\nType=Application\nNoDisplay=true\nName=Hidden',
    )
    await writeFile(join(folder, 'link.desktop'), '[Desktop Entry]\nType=Link\nName=Link')
    const macIconMatcher = expect.stringMatching(/^data:image\/png;base64,/)
    expect(await discoverApplications('darwin', [folder])).toEqual([
      {
        id: join(nested, 'Test.app'),
        name: 'Test',
        ...(process.platform === 'darwin' ? { icon: macIconMatcher } : {}),
      },
    ])
    expect(await discoverApplications('win32', [folder])).toEqual([
      { id: join(nested, 'Start.lnk'), name: 'Start' },
    ])
    expect(await discoverApplications('linux', [folder])).toEqual([
      { id: join(folder, 'browser.desktop'), name: 'Web' },
    ])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('uses macOS Info.plist display names, localized InfoPlist.strings and multilingual aliases', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dovo-mac-apps-'))
  try {
    // 1. System Settings.app with Dutch InfoPlist.strings (UTF-16LE)
    const settingsApp = join(folder, 'System Settings.app')
    await mkdir(join(settingsApp, 'Contents', 'Resources', 'nl.lproj'), { recursive: true })
    await writeFile(
      join(settingsApp, 'Contents', 'Info.plist'),
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleDisplayName</key><string>System Settings</string></dict></plist>',
    )
    const utf16 = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('"CFBundleDisplayName" = "Systeeminstellingen";\n', 'utf16le'),
    ])
    await writeFile(
      join(settingsApp, 'Contents', 'Resources', 'nl.lproj', 'InfoPlist.strings'),
      utf16,
    )

    // 2. Custom bundle whose filename differs from CFBundleDisplayName
    const customApp = join(folder, 'Code.app')
    await mkdir(join(customApp, 'Contents'), { recursive: true })
    await writeFile(
      join(customApp, 'Contents', 'Info.plist'),
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleDisplayName</key><string>Visual Studio Code</string></dict></plist>',
    )

    // 3. Apple Silicon iOS app wrapped in WrappedBundle (no Contents/Info.plist)
    const iosWrappedApp = join(folder, 'iOSCompanion.app')
    await mkdir(join(iosWrappedApp, 'WrappedBundle', 'nl.lproj'), { recursive: true })
    await writeFile(
      join(iosWrappedApp, 'WrappedBundle', 'Info.plist'),
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleDisplayName</key><string>Pocket Notes</string></dict></plist>',
    )
    await writeFile(
      join(iosWrappedApp, 'WrappedBundle', 'nl.lproj', 'InfoPlist.strings'),
      '"CFBundleDisplayName" = "Zaknotities";\n',
    )

    const discovered = await discoverApplications('darwin', [folder], 'nl-NL')
    const settings = discovered.find((app) => app.id === settingsApp)
    const vscode = discovered.find((app) => app.id === customApp)
    const iosWrapped = discovered.find((app) => app.id === iosWrappedApp)

    expect(settings?.name).toBe('Systeeminstellingen')
    expect(settings?.aliases).toEqual(
      expect.arrayContaining(['System Settings', 'Systemeinstellungen', 'Settings']),
    )
    expect(vscode?.name).toBe('Visual Studio Code')
    expect(vscode?.aliases).toEqual(expect.arrayContaining(['Code', 'VS Code']))
    expect(iosWrapped?.name).toBe('Zaknotities')
    expect(iosWrapped?.aliases).toEqual(expect.arrayContaining(['iOSCompanion', 'Pocket Notes']))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('resolves Linux .desktop localized names, keywords aliases, and icon data URLs', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'dovo-linux-apps-'))
  try {
    const iconPath = join(folder, 'calc.svg')
    await writeFile(iconPath, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"/>')
    await writeFile(
      join(folder, 'calc.desktop'),
      [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Calculator',
        'Name[nl]=Rekenmachine',
        'GenericName=Scientific Calculator',
        'Keywords=math;arithmetic;',
        `Icon=${iconPath}`,
      ].join('\n'),
    )
    const discovered = await discoverApplications('linux', [folder], 'nl-NL')
    expect(discovered).toHaveLength(1)
    expect(discovered[0]?.name).toBe('Rekenmachine')
    expect(discovered[0]?.aliases).toEqual(
      expect.arrayContaining(['Calculator', 'Scientific Calculator', 'math', 'arithmetic']),
    )
    expect(discovered[0]?.icon).toMatch(/^data:image\/svg\+xml;base64,/)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('avoids Electron getFileIcon size "large" on macOS where IconLoader::ReadIcon traps', () => {
  expect(nativeFileIconSize('darwin')).toBe('normal')
  expect(nativeFileIconSize('win32')).toBe('large')
})

it('pastes directly into a focused Dovo Studio window via webContents.paste without deactivating the app', async () => {
  const restore = vi.fn<() => void>()
  const show = vi.fn<() => void>()
  const focus = vi.fn<() => void>()
  const wcFocus = vi.fn<() => void>()
  const paste = vi.fn<() => void>()
  const deactivateApp = vi.fn<() => void>()
  let focused = false
  focus.mockImplementation(() => {
    focused = true
  })
  const result = await pasteToActiveApplication({
    dovoWindow: {
      isDestroyed: () => false,
      isMinimized: () => true,
      isFocused: () => focused,
      restore,
      show,
      focus,
      webContents: { isDestroyed: () => false, focus: wcFocus, paste },
    },
    deactivateApp,
  })
  expect(result).toEqual({ status: 'pasted', reason: 'verified-dovo', targetApp: 'Dovo Studio' })
  expect(restore).toHaveBeenCalledOnce()
  expect(show).toHaveBeenCalledOnce()
  expect(focus).toHaveBeenCalledOnce()
  expect(wcFocus).toHaveBeenCalledOnce()
  expect(paste).toHaveBeenCalledOnce()
  expect(deactivateApp).not.toHaveBeenCalled()
})

it('refuses blind paste and returns copied-only when no verified target exists and best-effort is off', async () => {
  const result = await pasteToActiveApplication({
    allowBestEffortFallback: false,
  })
  expect(result).toEqual({ status: 'copied-only', reason: 'target-missing' })
})
