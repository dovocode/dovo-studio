import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SovereignApp } from '@dovo/protocol'
import { describe, expect, it, vi } from 'vite-plus/test'
import { tasksExtension } from '../index'
import { a2uiSummary, cellText, rowColumns, tableQuery } from './sovereign-app-model'
import { LiveData, RowsTable, SovereignAppList, SovereignAppVersions } from './sovereign-app-view'

const uiText = (text: string, values?: Record<string, unknown>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key]))

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))
vi.mock('@dovo/studio-core/use-fleet', () => ({
  useFleetClient: () => ({ connected: true }),
  useFleetRead: () => ({}),
}))

const at = '2026-12-29T10:00:00.000Z'
const version = (number: number, smokeTestPassed = true) => ({
  version: number,
  bundleHash: `hash-${number}`,
  summary: `Release ${number}`,
  smokeTestPassed,
  createdAt: at,
})
const app: SovereignApp = {
  id: 'app-1',
  slug: 'releases',
  name: 'Release board',
  description: 'Tracks releases.',
  activeVersion: 2,
  previousVersion: 1,
  status: 'running',
  pinnedDesktop: true,
  pinnedMobile: false,
  databaseFile: 'app-1.sqlite',
  uiEntryKind: 'a2ui',
  uiSource: '{}',
  migrations: [],
  permissions: [],
  versions: [version(1), version(2, false)],
  createdAt: at,
  updatedAt: at,
}

it('registers the runner as a hidden view, so it adds no top-level tab', () => {
  const view = tasksExtension.views.find(({ id }) => id === 'sovereign-app-runner')
  expect(view).toMatchObject({ navigationGroup: 'hidden', icon: 'artifacts' })
})

describe('app data', () => {
  it('shows every column that any row has, and keeps empty and nested values readable', () => {
    const rows = [
      { id: 1, name: null },
      { id: 2, tags: ['a'] },
    ]
    expect(rowColumns(rows)).toEqual(['id', 'name', 'tags'])
    expect(rows.map((row) => cellText(row.name))).toEqual(['', ''])
    expect(cellText(['a'])).toBe('["a"]')
    const html = renderToStaticMarkup(createElement(RowsTable, { rows }))
    expect(html.match(/<th\b/g)).toHaveLength(3)
    expect(html).not.toContain('null')
  })

  it('quotes the table name in the suggested query', () => {
    expect(tableQuery('releases')).toBe('SELECT * FROM "releases" LIMIT 25')
    expect(tableQuery('odd"name')).toBe('SELECT * FROM "odd""name" LIMIT 25')
    expect(tableQuery(undefined)).toBe('')
  })

  it('summarizes both a single surface and a list of messages', () => {
    expect(a2uiSummary({ surface: 'table', rows: [1, 2], theme: { dark: true } }, uiText)).toEqual([
      { label: 'surface', value: 'table' },
      { label: 'rows', value: '2 items' },
      { label: 'theme', value: '1 fields' },
    ])
    expect(a2uiSummary([{ version: '1.0', createSurface: {} }], uiText)).toEqual([
      { label: 'Messages', value: '1' },
      { label: '1', value: 'createSurface' },
    ])
    expect(a2uiSummary(undefined, uiText)).toEqual([])
  })

  it('offers table tabs, the first rows and a read-only query', () => {
    const html = renderToStaticMarkup(
      createElement(LiveData, {
        data: {
          app,
          tables: ['releases', 'odd name'],
          previewRows: { releases: [{ id: 7, title: 'Nightly' }] },
          a2uiSurface: { surface: 'table' },
        },
      }),
    )
    expect(html.match(/role="tab"/g)).toHaveLength(2)
    expect(html).toContain('Nightly')
    expect(html).toContain('SELECT * FROM &quot;releases&quot; LIMIT 25')
    expect(html).toContain('Run SELECT')
  })
})

it('lists the newest version first, marks the active one and reports a failed smoke test', () => {
  const html = renderToStaticMarkup(createElement(SovereignAppVersions, { app }))
  expect(html.indexOf('Release 2')).toBeLessThan(html.indexOf('Release 1'))
  expect(html.match(/Active/g)).toHaveLength(1)
  expect(html.match(/Smoke test failed/g)).toHaveLength(1)
})

it('explains how to get an app when none exist', () => {
  const render = (apps: SovereignApp[]) =>
    renderToStaticMarkup(createElement(SovereignAppList, { apps, onOpen: () => {} }))
  expect(render([])).toContain('No apps on this computer')
  expect(render([app])).toContain('Release board')
})
