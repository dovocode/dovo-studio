import { Schema } from 'effect'
import { maxValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const workspaceRowKinds = ['thread', 'website', 'terminal'] as const
export type WorkspaceRowKind = (typeof workspaceRowKinds)[number]
export const workspaceRowKindLabels = {
  thread: 'Threads',
  website: 'Website tabs',
  terminal: 'Terminals',
} as const
export const workspaceRowLines = ['top', 'middle', 'bottom', 'hidden'] as const
export type WorkspaceRowLine = (typeof workspaceRowLines)[number]
export const workspaceRowLineLabels = {
  top: 'Top',
  middle: 'Middle',
  bottom: 'Bottom',
  hidden: 'Hidden',
} as const

export const workspaceRowFields = {
  title: { label: 'Title', example: 'Review the new onboarding flow' },
  icon: { label: 'Item icon', example: '' },
  status: { label: 'Status', example: 'Working' },
  project: { label: 'Project', example: 'Studio' },
  branch: { label: 'Branch or checkout', example: 'feature/onboarding', iconOnly: true },
  computer: { label: 'Computer', example: 'Studio Mac', iconOnly: true },
  provider: { label: 'Provider', example: 'Codex', iconOnly: true },
  model: { label: 'Model', example: 'GPT-6', iconOnly: false },
  terminals: { label: 'Running terminals', example: '2', iconOnly: true },
  subagents: { label: 'Running subagents', example: '1', iconOnly: true },
  subthreads: { label: 'Subthreads', example: '3', iconOnly: true },
  pulls: { label: 'Pull requests', example: '#284', iconOnly: true },
  issues: { label: 'Linked issues', example: '2', iconOnly: true },
  time: { label: 'Updated', example: '4 min ago', iconOnly: true },
  site: { label: 'Site', example: 'docs.example.com', iconOnly: true },
  url: { label: 'Full URL', example: 'https://docs.example.com/start', iconOnly: true },
  profile: { label: 'Browser profile', example: 'Work', iconOnly: true },
  thread: { label: 'Linked thread', example: 'Review the onboarding flow', iconOnly: true },
  directory: { label: 'Working directory', example: '/projects/studio', iconOnly: true },
  activity: { label: 'Activity details', example: 'Tests are running', iconOnly: true },
  children: { label: 'Related terminals', example: '1 needs input', iconOnly: true },
} as const satisfies Record<string, { label: string; example: string; iconOnly?: boolean }>
export type WorkspaceRowField = keyof typeof workspaceRowFields
const spacers = ['spacer-1', 'spacer-2', 'spacer-3'] as const
export type WorkspaceRowItem = WorkspaceRowField | (typeof spacers)[number]
export function isWorkspaceRowSpacer(item: WorkspaceRowItem): item is (typeof spacers)[number] {
  return item === 'spacer-1' || item === 'spacer-2' || item === 'spacer-3'
}

const rowItem = maxValue(Schema.String, 40)
export const workspaceRowStatusFormats = ['icon-time', 'icon-label-time'] as const
export type WorkspaceRowStatusFormat = (typeof workspaceRowStatusFormats)[number]
export const workspaceRowStatusFormatLabels = {
  'icon-time': 'Icon + time',
  'icon-label-time': 'Icon + label + time',
} as const
const rowLayoutSchema = mutableStruct({
  lines: mutableStruct({
    top: maxValue(mutableArray(rowItem), 32),
    middle: maxValue(mutableArray(rowItem), 32),
    bottom: maxValue(mutableArray(rowItem), 32),
    hidden: maxValue(mutableArray(rowItem), 32),
  }),
  iconOnly: maxValue(mutableArray(rowItem), 32),
  statusFormat: Schema.optional(Schema.Literals(workspaceRowStatusFormats)),
  titleLines: Schema.Literals([1, 2]),
  height: Schema.Literals(['fit', 'uniform']),
})
export const workspaceRowLayoutsSchema = mutableStruct({
  thread: Schema.optional(rowLayoutSchema),
  website: Schema.optional(rowLayoutSchema),
  terminal: Schema.optional(rowLayoutSchema),
})
export type WorkspaceRowLayouts = typeof workspaceRowLayoutsSchema.Type
export type WorkspaceRowLayout = Omit<typeof rowLayoutSchema.Type, 'lines' | 'iconOnly'> & {
  lines: Record<WorkspaceRowLine, WorkspaceRowItem[]>
  iconOnly: WorkspaceRowField[]
}

export const defaultWorkspaceRowLayouts: Record<WorkspaceRowKind, WorkspaceRowLayout> = {
  thread: {
    lines: {
      top: ['icon', 'title', 'status'],
      middle: [],
      bottom: [
        'project',
        'branch',
        'spacer-1',
        'pulls',
        'subthreads',
        'terminals',
        'provider',
        'computer',
      ],
      hidden: ['model', 'issues', 'time', 'subagents'],
    },
    iconOnly: ['provider', 'computer'],
    titleLines: 1,
    height: 'fit',
  },
  website: {
    lines: {
      top: ['icon', 'title', 'status'],
      middle: [],
      bottom: ['site', 'project', 'profile', 'spacer-1', 'computer'],
      hidden: ['url', 'thread'],
    },
    iconOnly: ['computer'],
    titleLines: 1,
    height: 'fit',
  },
  terminal: {
    lines: {
      top: ['icon', 'title', 'status'],
      middle: [],
      bottom: ['project', 'branch', 'spacer-1', 'computer'],
      hidden: ['directory', 'activity', 'children'],
    },
    iconOnly: ['computer'],
    titleLines: 1,
    height: 'fit',
  },
}

export function workspaceRowSupportsIconOnly(field: WorkspaceRowField) {
  const item = workspaceRowFields[field]
  return 'iconOnly' in item && item.iconOnly
}

export function canPlaceWorkspaceRowItem(item: WorkspaceRowItem, line: WorkspaceRowLine) {
  return line !== 'hidden' || (item !== 'title' && item !== 'status' && !isWorkspaceRowSpacer(item))
}

export function normalizeWorkspaceRowLayout(
  kind: WorkspaceRowKind,
  saved: WorkspaceRowLayouts[WorkspaceRowKind],
): WorkspaceRowLayout {
  const defaults = defaultWorkspaceRowLayouts[kind]
  if (!saved) return defaults
  const allowed = new Set<string>(Object.values(defaults.lines).flat().concat(spacers))
  const remaining = new Set(allowed)
  const lines: WorkspaceRowLayout['lines'] = { top: [], middle: [], bottom: [], hidden: [] }
  for (const line of workspaceRowLines) {
    for (const item of saved.lines[line]) {
      if (!remaining.has(item)) continue
      if (!canPlaceWorkspaceRowItem(item as WorkspaceRowItem, line)) continue
      remaining.delete(item)
      lines[line].push(item as WorkspaceRowItem)
    }
  }
  // New fields arrive in Hidden. Keep identity and attention visible in old or partial settings.
  for (const item of remaining) {
    if (isWorkspaceRowSpacer(item as WorkspaceRowItem)) continue
    lines[item === 'title' || item === 'status' ? 'top' : 'hidden'].push(item as WorkspaceRowField)
  }
  return {
    ...saved,
    lines,
    iconOnly: [...new Set(saved.iconOnly)].filter(
      (item): item is WorkspaceRowField =>
        allowed.has(item) &&
        Object.hasOwn(workspaceRowFields, item) &&
        workspaceRowSupportsIconOnly(item as WorkspaceRowField),
    ),
  }
}

export function moveWorkspaceRowItem(
  layout: WorkspaceRowLayout,
  item: WorkspaceRowItem,
  line: WorkspaceRowLine,
  before?: WorkspaceRowItem,
): WorkspaceRowLayout {
  if (item === before || !canPlaceWorkspaceRowItem(item, line)) return layout
  if (!Object.values(layout.lines).some((items) => items.includes(item))) return layout
  const lines = { ...layout.lines }
  for (const row of workspaceRowLines) lines[row] = lines[row].filter((field) => field !== item)
  const index = before ? lines[line].indexOf(before) : -1
  lines[line] =
    index < 0
      ? [...lines[line], item]
      : [...lines[line].slice(0, index), item, ...lines[line].slice(index)]
  return { ...layout, lines }
}

export function stepWorkspaceRowItem(
  layout: WorkspaceRowLayout,
  line: WorkspaceRowLine,
  item: WorkspaceRowItem,
  offset: -1 | 1,
) {
  const items = layout.lines[line]
  const index = items.indexOf(item)
  const next = index + offset
  if (index < 0 || next < 0 || next >= items.length) return layout
  return moveWorkspaceRowItem(layout, item, line, items[offset === -1 ? next : next + 1])
}

export function addWorkspaceRowSpacer(
  layout: WorkspaceRowLayout,
  line: Exclude<WorkspaceRowLine, 'hidden'>,
) {
  const spacer = spacers.find(
    (item) => !Object.values(layout.lines).some((items) => items.includes(item)),
  )
  return spacer
    ? {
        layout: { ...layout, lines: { ...layout.lines, [line]: [...layout.lines[line], spacer] } },
        spacer,
      }
    : undefined
}

export function removeWorkspaceRowSpacer(
  layout: WorkspaceRowLayout,
  line: WorkspaceRowLine,
  item: WorkspaceRowItem,
): WorkspaceRowLayout {
  return isWorkspaceRowSpacer(item)
    ? {
        ...layout,
        lines: { ...layout.lines, [line]: layout.lines[line].filter((field) => field !== item) },
      }
    : layout
}
