import { describe, expect, it, vi } from 'vite-plus/test'
import { extractTemplateVariables, substituteTemplateVariables } from '@dovo/protocol'
import { interfaceText, loadInterfaceCatalog } from '@dovo/studio-core/interface-language'

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
  },
}))
vi.mock('expo-document-picker', () => ({
  getDocumentAsync: vi.fn(async () => ({ canceled: true })),
}))
vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { cache: '/tmp' },
}))
vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => true),
  shareAsync: vi.fn(async () => undefined),
}))

import { createCompanionCopy } from './shell/companion-copy'
import {
  hasUnacknowledgedSecrets,
  redactDetectedSecrets,
} from './tasks/composer/pasted-secret-guard'
import { buildMarkdownExportFilename } from './tasks/detail/markdown-export-share'
import {
  exportMobilePreferencesJson,
  parseMobilePreferencesImport,
} from './runtime/preferences/preferences-transfer'
import { defaultMobilePreferences } from './runtime/preferences/app-preferences'
import {
  ANDROID_WEBVIEW_PLAY_STORE_URL,
  resolveLocalBrowserProfileCapability,
} from './browser/browser-profiles-support'

describe('Wave G mobile parity & safety (#144-#149)', () => {
  it('translates companionCopy strings through @dovo/studio-core catalogs (#144)', async () => {
    await loadInterfaceCatalog('nl-NL')
    await loadInterfaceCatalog('de-DE')
    const nlCopy = createCompanionCopy((text, values) => interfaceText(text, 'nl-NL', values))
    const deCopy = createCompanionCopy((text, values) => interfaceText(text, 'de-DE', values))

    expect(nlCopy.quickAi).toBe('Snelle AI')
    expect(nlCopy.newChat).toBe('Nieuwe chat')
    expect(nlCopy.waitingForModel('Claude')).toBe('Wachten op Claude…')
    expect(nlCopy.computersOnline(0, 0)).toBe('Geen computers')
    expect(deCopy.quickAi).toBe('Schnell-KI')
    expect(deCopy.quickAiIntro('Mac Studio')).toContain('Mac Studio')
  })

  it('blocks unacknowledged pasted secrets, supports redaction, and allows reversible override (#145)', () => {
    const fakeKey = 'OPENAI_API_KEY=sk-proj-1234567890abcdefghij1234567890'
    const draft = `Please check this config:\n${fakeKey}`

    const initial = hasUnacknowledgedSecrets(draft, null)
    expect(initial.blocked).toBe(true)
    expect(initial.secrets.length).toBe(1)
    expect(initial.fingerprint.length).toBeGreaterThan(0)

    const allowed = hasUnacknowledgedSecrets(draft, initial.fingerprint)
    expect(allowed.blocked).toBe(false)

    const redacted = redactDetectedSecrets(draft, initial.secrets)
    expect(redacted).not.toContain('sk-proj-1234567890abcdefghij1234567890')
    expect(redacted).toContain('<REDACTED:OPENAI_API_KEY>')
    expect(hasUnacknowledgedSecrets(redacted, null).blocked).toBe(false)
  })

  it('builds clean slugified filenames for Markdown thread exports (#146)', () => {
    expect(buildMarkdownExportFilename('Fix API Auth / OAuth2!', '2026-12-31T10:15:30.000Z')).toBe(
      'fix-api-auth-oauth2-2026-12-31-10-15-30.md',
    )
    expect(buildMarkdownExportFilename('   ', '2026-12-31T10:15:30.000Z')).toBe(
      'dovo-thread-2026-12-31-10-15-30.md',
    )
  })

  it('parses and substitutes shared queue template variables (#147)', () => {
    const steps = [
      'Check branch {{branch}} in {{ project }}',
      'Inspect {{file}} and re-check {{branch}} for {{custom_note}}',
    ]
    expect(extractTemplateVariables(steps)).toEqual(['branch', 'project', 'file', 'custom_note'])
    expect(
      substituteTemplateVariables(steps, {
        branch: 'feat/wave-g',
        project: 'dovo-studio',
        file: 'src/index.ts',
        custom_note: '',
      }),
    ).toEqual([
      'Check branch feat/wave-g in dovo-studio',
      'Inspect src/index.ts and re-check feat/wave-g for {{custom_note}}',
    ])
  })

  it('exports and imports mobile preferences JSON safely while skipping unknown or invalid keys (#148)', () => {
    const exported = exportMobilePreferencesJson(
      { ...defaultMobilePreferences, theme: 'light', hapticsEnabled: false, carMode: true },
      '2026-12-31T12:00:00.000Z',
    )
    const parsed = JSON.parse(exported) as {
      schemaVersion: number
      exportedAt: string
      preferences: Record<string, unknown>
    }
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.exportedAt).toBe('2026-12-31T12:00:00.000Z')
    expect(parsed.preferences.theme).toBe('light')

    const imported = parseMobilePreferencesImport(
      JSON.stringify({
        schemaVersion: 1,
        preferences: {
          theme: 'light',
          hapticsEnabled: false,
          uiTextSize: 999,
          desktopOnlySetting: true,
        },
      }),
    )
    expect(imported.appliedKeys).toEqual(['theme', 'hapticsEnabled'])
    expect(imported.skippedKeys).toEqual(['uiTextSize', 'desktopOnlySetting'])
    expect(imported.patch).toEqual({ theme: 'light', hapticsEnabled: false })

    expect(() => parseMobilePreferencesImport('{not json')).toThrow(/parse JSON/i)
    expect(() => parseMobilePreferencesImport(JSON.stringify({ unknownOnly: 1 }))).toThrow(
      /No recognized mobile settings/i,
    )
  })

  it('exposes Android Play Store WebView upgrade guidance only on Android fallback (#149)', () => {
    const androidFallback = resolveLocalBrowserProfileCapability({
      status: {
        enabled: false,
        browsingAvailable: false,
        engine: 'android-webview',
        privateProfilesAvailable: false,
        browsingUnavailableReason: 'Android WebView multi-profile is unavailable.',
        websiteTabCaptureAvailable: false,
        websiteTabCaptureUnavailableReason: 'unsupported',
        systemVersion: 'Android 13',
        maxTabs: 0,
        profiles: [],
        tabs: [],
      },
      platform: 'android',
      hasNativeModule: true,
      hasNativeView: true,
    })
    expect(androidFallback.upgradeWebViewUrl).toBe(ANDROID_WEBVIEW_PLAY_STORE_URL)
    expect(androidFallback.upgradeWebViewGuidance).toContain('Google Play')

    const iosFallback = resolveLocalBrowserProfileCapability({
      status: null,
      platform: 'ios',
      hasNativeModule: false,
      hasNativeView: false,
    })
    expect(iosFallback.upgradeWebViewUrl).toBeNull()
    expect(iosFallback.upgradeWebViewGuidance).toBeNull()

    const androidNative = resolveLocalBrowserProfileCapability({
      status: {
        enabled: true,
        browsingAvailable: true,
        engine: 'android-webview',
        privateProfilesAvailable: false,
        browsingUnavailableReason: null,
        websiteTabCaptureAvailable: false,
        websiteTabCaptureUnavailableReason: 'unsupported',
        systemVersion: 'Android 15',
        maxTabs: 100,
        profiles: [],
        tabs: [],
      },
      platform: 'android',
      hasNativeModule: true,
      hasNativeView: true,
    })
    expect(androidNative.upgradeWebViewUrl).toBeNull()
    expect(androidNative.supportsSeparateProfiles).toBe(true)
  })
})
