import { describe, expect, it } from 'vite-plus/test'
import {
  desktopSettingsViewId,
  mobileSettingsPath,
  mobileSettingsPathsInGroup,
  settingsGroups,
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

  it('lists pages group by group so array order is display order', () => {
    const groupOrder = sharedSettingsCatalog
      .map((page) => page.group)
      .filter((group, index, groups) => group !== groups[index - 1])
    expect(groupOrder).toEqual(settingsGroups.map((group) => group.id))
  })

  it('places every mobile page under exactly one heading', () => {
    const placed = settingsGroups.flatMap((group) => mobileSettingsPathsInGroup(group.id))
    expect(new Set(placed).size).toBe(placed.length)
    expect(new Set(placed)).toEqual(
      new Set(sharedSettingsCatalog.flatMap((page) => page.mobilePath ?? [])),
    )
    // Studio Tools and Remote desktop share this route; the page belongs with the agent tools.
    expect(mobileSettingsPathsInGroup('agents')).toContain('/settings/runtime-tools')
    expect(mobileSettingsPathsInGroup('computers')).not.toContain('/settings/runtime-tools')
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
