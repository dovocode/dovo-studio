import { describe, expect, it } from 'vite-plus/test'
import {
  desktopSettingsViewId,
  mobileSettingsPath,
  sharedSettingsCatalog,
} from './settings-catalog'

describe('sharedSettingsCatalog', () => {
  it('assigns unique semantic IDs and unique desktop view IDs', () => {
    const semanticIds = sharedSettingsCatalog.map((entry) => entry.semanticId)
    expect(new Set(semanticIds).size).toBe(semanticIds.length)
    const desktopIds = sharedSettingsCatalog
      .map((entry) => entry.desktopViewId)
      .filter((id): id is string => Boolean(id))
    expect(new Set(desktopIds).size).toBe(desktopIds.length)
  })

  it('disambiguates the historical desktop/mobile task-behavior route collision', () => {
    expect(desktopSettingsViewId('threads.running')).toBe('running-tasks')
    expect(mobileSettingsPath('threads.running')).toBe('/settings/task-behavior')
    expect(desktopSettingsViewId('threads.lifecycle')).toBe('task-behavior')
    expect(mobileSettingsPath('threads.lifecycle')).toBe('/settings/task-lifecycle')
  })

  it('maps Speech & dictation and Launcher to canonical desktop destinations', () => {
    expect(desktopSettingsViewId('app.speech')).toBe('speech-settings')
    expect(mobileSettingsPath('app.speech')).toBe('/settings/speech')
    expect(desktopSettingsViewId('app.launcher')).toBe('launcher-settings')
  })
})
