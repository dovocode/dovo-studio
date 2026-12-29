import type { SovereignApp } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { summarizeSovereignAppState } from './sovereign-app-summary'

describe('sovereign-app-summary', () => {
  it('computes reversible SovereignApp rollback summaries and permission counts', () => {
    const app: SovereignApp = {
      id: 'app-1',
      slug: 'release-tracker',
      name: 'Release Tracker',
      description: 'Local SQLite tracker for project releases',
      activeVersion: 3,
      previousVersion: 2,
      status: 'running',
      pinnedDesktop: true,
      pinnedMobile: false,
      databaseFile: 'release-tracker.sqlite',
      uiEntryKind: 'a2ui',
      uiSource: '{"kind":"Checklist"}',
      migrations: [
        { version: 1, name: 'init', upSql: 'CREATE TABLE a(id INT);', downSql: 'DROP TABLE a;' },
        { version: 2, name: 'add_due', upSql: 'ALTER TABLE a ADD due TEXT;', downSql: '' },
        { version: 3, name: 'add_notes', upSql: 'ALTER TABLE a ADD notes TEXT;', downSql: '' },
      ],
      permissions: [
        { kind: 'sqlite', scope: 'release-tracker.sqlite', granted: true },
        { kind: 'local_http', scope: '127.0.0.1:4100', granted: false },
      ],
      versions: [
        {
          version: 1,
          bundleHash: 'h1',
          summary: 'v1',
          smokeTestPassed: true,
          createdAt: '2026-12-27T10:00:00.000Z',
        },
        {
          version: 2,
          bundleHash: 'h2',
          summary: 'v2',
          smokeTestPassed: true,
          createdAt: '2026-12-28T10:00:00.000Z',
        },
        {
          version: 3,
          bundleHash: 'h3',
          summary: 'v3',
          smokeTestPassed: true,
          createdAt: '2026-12-29T10:00:00.000Z',
        },
      ],
      createdAt: '2026-12-27T10:00:00.000Z',
      updatedAt: '2026-12-29T10:00:00.000Z',
    }

    expect(summarizeSovereignAppState(app)).toEqual({
      canRollback: true,
      rollbackTargetVersion: 2,
      downMigrationCount: 1,
      grantedPermissionCount: 1,
    })

    const noPrev = summarizeSovereignAppState({ ...app, previousVersion: undefined })
    expect(noPrev.canRollback).toBe(false)
  })
})
