import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { sharedSettingsCatalog } from '@dovo/protocol'
import { appSettingsExtension } from './app-extension'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))

function readRepoFile(relativePath: string) {
  return readFileSync(`${repoRoot}${relativePath}`, 'utf8')
}

const extensionSources = [
  readRepoFile('packages/studio-shell/src/app-extension.ts'),
  readRepoFile('packages/extension-agents/src/index.ts'),
  readRepoFile('packages/extension-runtime/src/index.ts'),
  readRepoFile('packages/extension-runtime/src/settings-views.ts'),
  readRepoFile('packages/extension-scm/src/index.ts'),
  readRepoFile('packages/extension-tasks/src/index.ts'),
].join('\n')

describe('cross-platform settings catalog parity', () => {
  it('registers every extension settings page under its catalog group', () => {
    const registered = extensionSources
      .split(/^\s*id: /m)
      .slice(1)
      .flatMap((view) => {
        const id = /^'([^']+)'/.exec(view)?.[1]
        const group = /settingsSection: '([^']+)'/.exec(view)?.[1]
        return id && group ? [[id, group]] : []
      })
    const catalogued = sharedSettingsCatalog.flatMap((page) =>
      page.desktopViewId ? [[page.desktopViewId, page.group]] : [],
    )
    expect(Object.fromEntries(registered)).toEqual(Object.fromEntries(catalogued))
  })

  it('registers every appSettingsExtension settings page in sharedSettingsCatalog with matching group', () => {
    const appSettingsViews = appSettingsExtension.views.filter(
      (view) => view.navigationGroup === 'settings',
    )
    for (const view of appSettingsViews) {
      const entry = sharedSettingsCatalog.find((page) => page.desktopViewId === view.id)
      expect(
        entry,
        `Missing sharedSettingsCatalog entry for Desktop view "${view.id}"`,
      ).toBeDefined()
      expect(
        view.settingsSection ? entry?.group : undefined,
        `Group mismatch for Desktop view "${view.id}"`,
      ).toBe(view.settingsSection)
    }
  })

  it('wires every desktopViewId in sharedSettingsCatalog to a shipped extension view', () => {
    for (const page of sharedSettingsCatalog) {
      if (!page.desktopViewId) continue
      expect(
        extensionSources.includes(`'${page.desktopViewId}'`) ||
          extensionSources.includes(`"${page.desktopViewId}"`),
        `Catalog desktopViewId "${page.desktopViewId}" (${page.semanticId}) not found in extension registrations`,
      ).toBe(true)
    }
  })

  it('wires every mobilePath in sharedSettingsCatalog into mobile SettingsScreen and search data', () => {
    const mobileSettingsSource = readRepoFile('apps/mobile/src/screens/settings.tsx')
    const mobileSearchSource = readRepoFile('apps/mobile/src/screens/settings-search-data.ts')
    const uniqueMobilePaths = new Set(
      sharedSettingsCatalog.map((page) => page.mobilePath).filter((p): p is string => Boolean(p)),
    )

    for (const route of uniqueMobilePaths) {
      expect(
        mobileSettingsSource.includes(`'${route}'`) || mobileSettingsSource.includes(`"${route}"`),
        `Catalog mobilePath "${route}" not referenced in apps/mobile/src/screens/settings.tsx`,
      ).toBe(true)
      expect(
        mobileSearchSource.includes(`'${route}'`) || mobileSearchSource.includes(`"${route}"`),
        `Catalog mobilePath "${route}" missing searchable entries in apps/mobile/src/screens/settings-search-data.ts`,
      ).toBe(true)
    }
  })
})
