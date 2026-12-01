import { expect, it } from 'vite-plus/test'
import { decode } from '../shared/schema.js'
import {
  addWorkspaceRowSpacer,
  defaultWorkspaceRowLayouts,
  moveWorkspaceRowItem,
  normalizeWorkspaceRowLayout,
  removeWorkspaceRowSpacer,
  stepWorkspaceRowItem,
  workspaceRowSupportsIconOnly,
  workspaceRowLayoutsSchema,
} from './workspace-row-layout.js'

it('round trips the thread status format alongside existing layout preferences', () => {
  const thread = defaultWorkspaceRowLayouts.thread
  for (const statusFormat of ['icon-time', 'icon-label-time'] as const) {
    const stored = JSON.parse(JSON.stringify({ thread: { ...thread, statusFormat } }))
    const saved = decode(workspaceRowLayoutsSchema, stored)
    expect(normalizeWorkspaceRowLayout('thread', saved.thread)).toEqual({ ...thread, statusFormat })
  }
  expect(decode(workspaceRowLayoutsSchema, { thread }).thread).toEqual(thread)
})

it('restores missing identity, ignores foreign fields and keeps visible order after a reload', () => {
  const layout = normalizeWorkspaceRowLayout('website', {
    lines: {
      top: ['branch', 'profile', 'profile'],
      middle: ['site'],
      bottom: [],
      hidden: ['title', 'status', 'url'],
    },
    iconOnly: ['profile', 'profile', 'title', 'branch'],
    titleLines: 2,
    height: 'uniform',
  })
  expect(layout.lines.top).toEqual(['profile', 'title', 'status'])
  expect(layout.lines.middle).toEqual(['site'])
  expect(layout.lines.hidden).toEqual(expect.arrayContaining(['url', 'thread']))
  expect(layout.iconOnly).toEqual(['profile'])
  expect(layout.titleLines).toBe(2)
  expect(layout.height).toBe('uniform')
})

it('moves, hides and restores metadata without changing another row kind or hiding status', () => {
  const defaults = defaultWorkspaceRowLayouts.terminal
  const details = moveWorkspaceRowItem(defaults, 'directory', 'top', 'title')
  expect(details.lines.top).toEqual(['icon', 'directory', 'title', 'status'])
  expect(stepWorkspaceRowItem(details, 'top', 'directory', 1).lines.top).toEqual([
    'icon',
    'title',
    'directory',
    'status',
  ])
  expect(moveWorkspaceRowItem(details, 'status', 'hidden')).toBe(details)
  expect(moveWorkspaceRowItem(details, 'directory', 'hidden').lines.hidden).toContain('directory')
  expect(defaults.lines.hidden).toContain('directory')
  expect(defaultWorkspaceRowLayouts.thread.lines.top).toEqual(['icon', 'title', 'status'])
})

it('removes added spacers and restores their available slot', () => {
  const defaults = defaultWorkspaceRowLayouts.thread
  const middle = addWorkspaceRowSpacer(defaults, 'middle')!
  const top = addWorkspaceRowSpacer(middle.layout, 'top')!
  expect(addWorkspaceRowSpacer(top.layout, 'top')).toBeUndefined()
  const removed = removeWorkspaceRowSpacer(top.layout, 'middle', middle.spacer)
  expect(addWorkspaceRowSpacer(removed, 'top')?.spacer).toBe(middle.spacer)
  expect(removeWorkspaceRowSpacer(removed, 'top', 'title')).toBe(removed)
})

it('adds Running subagents to Hidden when restoring an existing thread layout', () => {
  const previous = {
    lines: {
      top: ['title', 'status'],
      middle: ['subthreads', 'terminals'],
      bottom: ['icon', 'branch', 'computer', 'project', 'pulls', 'provider'],
      hidden: ['model', 'issues', 'time'],
    },
    iconOnly: ['computer'],
    titleLines: 2,
    height: 'uniform',
  } as const
  const layout = normalizeWorkspaceRowLayout('thread', {
    ...previous,
    lines: {
      top: [...previous.lines.top],
      middle: [...previous.lines.middle],
      bottom: [...previous.lines.bottom],
      hidden: [...previous.lines.hidden],
    },
    iconOnly: [...previous.iconOnly],
  })
  expect(layout).toEqual({
    ...previous,
    lines: { ...previous.lines, hidden: ['model', 'issues', 'time', 'subagents'] },
  })
  expect(workspaceRowSupportsIconOnly('subagents')).toBe(true)
})
