import { expect, it, vi } from 'vite-plus/test'
import type { LiveTaskProps } from '@dovo/protocol'
import type { LiveActivityLayout } from 'expo-widgets'

const registry = vi.hoisted(
  () =>
    new Map<
      string,
      (
        props: LiveTaskProps,
        env?: { isStale?: boolean; isLuminanceReduced?: boolean },
      ) => LiveActivityLayout
    >(),
)
vi.mock('expo-widgets', () => ({
  createLiveActivity: (name: string, render: Parameters<typeof registry.set>[1]) =>
    registry.set(name, render),
}))
vi.mock('@expo/ui/swift-ui', () => ({
  HStack: 'HStack',
  Image: 'Image',
  Label: 'Label',
  Link: 'Link',
  Spacer: 'Spacer',
  Text: 'Text',
  VStack: 'VStack',
}))
vi.mock('@expo/ui/swift-ui/modifiers', () => ({
  activityBackgroundTint: () => 'activityBackgroundTint',
  background: () => 'background',
  cornerRadius: vi.fn<() => void>(),
  font: vi.fn<() => void>(),
  foregroundStyle: (color: string) => color,
  frame: vi.fn<() => void>(),
  lineLimit: vi.fn<() => void>(),
  monospacedDigit: () => 'monospacedDigit',
  padding: vi.fn<() => void>(),
}))
import './task-activity'

const render = registry.get('DovoTask')!
const task: LiveTaskProps = {
  title: 'Build',
  status: 'Working',
  startedAt: 123,
  project: 'Studio',
  device: 'Mac',
  runtimeId: 'r 1',
  taskId: 'a/b',
  runId: 'x&y',
  activeThreads: 3,
  queued: 2,
  activity: 'Testing',
}
const view = (region: unknown) => JSON.stringify(region)

it('keeps elapsed time and status separate from the expanded body', () => {
  const layout = render(task)
  for (const region of [
    layout.banner,
    layout.bannerSmall,
    layout.compactTrailing,
    layout.expandedTrailing,
  ]) {
    expect(view(region)).toContain('"dateStyle":"timer"')
    expect(view(region)).toContain('monospacedDigit')
  }
  expect(view(layout.bannerSmall)).toContain('Testing')
  expect(view(layout.expandedLeading)).toContain('Working')
  expect(view(layout.expandedCenter)).toContain('Studio')
  expect(view(layout.expandedBottom)).not.toContain('Working')
  expect(view(layout.expandedBottom)).not.toContain('activityBackgroundTint')
  for (const region of [layout.banner, layout.expandedBottom]) {
    expect(view(region)).toContain('2 queued')
    expect(view(region)).toContain(
      'dovo://live-action/stop?runtimeId=r%201&taskId=a%2Fb&targetId=a%2Fb&runId=x%26y',
    )
  }
})

it.each([
  ['Working', 'terminal.fill', '#76bee9'],
  ['Needs input', 'hand.raised.fill', '#e2b254'],
  ['Done', 'checkmark.circle.fill', '#71d29d'],
  ['Failed', 'exclamationmark.triangle.fill', '#ff98a5'],
] as const)('shows %s on the Watch and Island', (status, symbol, color) => {
  const layout = render({ ...task, status })
  for (const region of [
    layout.bannerSmall,
    layout.compactLeading,
    layout.minimal,
    layout.expandedLeading,
  ]) {
    expect(view(region)).toContain(symbol)
    expect(view(region)).toContain(color)
  }
  expect(view(layout).includes('live-action/stop')).toBe(status === 'Working')
})

it('keeps approval targets intact in both banners and the Island', () => {
  const input = { ...task, status: 'Needs input' } as const
  const questionLayout = render(input)
  expect(view(questionLayout)).not.toContain('live-action/')
  expect(view(questionLayout.banner)).toContain('dovo://task?runtimeId=r%201&taskId=a%2Fb')
  expect(view(questionLayout.banner)).toContain('"Answer"')
  const layout = render({ ...input, approvalId: 'q?' })
  for (const region of [layout.banner, layout.bannerSmall, layout.expandedBottom]) {
    for (const action of ['allow', 'deny'])
      expect(view(region)).toContain(
        `dovo://live-action/${action}?runtimeId=r%201&taskId=a%2Fb&targetId=q%3F`,
      )
  }
  expect(view(layout.bannerSmall)).toContain('"Allow"')
  expect(view(layout.banner)).toContain('Allow once')
  expect(view(layout.compactTrailing)).toContain('Input')
})

it('removes fills when dimmed and suppresses stale or unavailable timers', () => {
  const layout = render(task, { isStale: true, isLuminanceReduced: true })
  expect(view(layout)).not.toContain('"background"')
  expect(view(layout)).not.toContain('dateStyle')
  for (const region of [layout.banner, layout.bannerSmall]) {
    expect(view(region)).toContain('Stale')
    expect(view(region)).toContain('activityBackgroundTint')
  }
  expect(view(render({ ...task, startedAt: 0 }))).not.toContain('dateStyle')
})
