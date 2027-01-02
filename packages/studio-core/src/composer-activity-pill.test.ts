import { describe, expect, it } from 'vite-plus/test'
import {
  buildComposerPillModel,
  composerPillInputs,
  formatComposerPillElapsed,
  resolveComposerPillOpen,
} from './composer-activity-pill'

describe('composer-activity-pill', () => {
  it('returns an empty model when nothing is active', () => {
    const model = buildComposerPillModel({})
    expect(model.face).toBeNull()
    expect(model.entries).toEqual([])
    expect(model.expandable).toBe(false)
    expect(resolveComposerPillOpen(model, null)).toBe(false)
  })

  it('orders blocking requests ahead of status, checklist, queue, and goal', () => {
    const model = buildComposerPillModel({
      goal: { id: 'g1', status: 'active', rounds: 2 },
      queue: { id: 't1', count: 2, pausedCount: 0 },
      checklist: { id: 't1', completed: 2, total: 5 },
      status: { id: 'r1', label: 'Working' },
      plan: { id: 't1', stepCount: 4 },
      approval: { id: 'a1', count: 1 },
      question: { id: 'q1', count: 1 },
    })

    expect(model.entries.map((entry) => entry.kind)).toEqual([
      'question',
      'approval',
      'plan',
      'status',
      'checklist',
      'queue',
      'goal',
    ])
    expect(model.face?.kind).toBe('question')
    expect(model.face?.autoExpand).toBe(true)
    expect(model.face?.closesOnOutsidePress).toBe(false)
    expect(model.wide).toBe(true)
    expect(model.suffix?.kind).toBe('checklist')
    expect(resolveComposerPillOpen(model, null)).toBe(true)
  })

  it('promotes a targeted approval ahead of a non-targeted question', () => {
    const model = buildComposerPillModel({
      question: { id: 'q1', count: 1, targeted: false },
      approval: { id: 'a9', count: 1, targeted: true },
    })

    expect(model.face?.kind).toBe('approval')
    expect(model.face?.id).toBe('approval:a9')
    expect(resolveComposerPillOpen(model, null)).toBe(true)
  })

  it('keeps user collapse state for the same request and auto-opens on a new request', () => {
    const q1 = buildComposerPillModel({ question: { id: 'q1', count: 1 } })
    expect(resolveComposerPillOpen(q1, { key: 'question:q1', open: false })).toBe(false)

    const q2 = buildComposerPillModel({ question: { id: 'q2', count: 1 } })
    expect(resolveComposerPillOpen(q2, { key: 'question:q1', open: false })).toBe(true)
  })

  it('keeps running status collapsed by default and expandable when checklist or queue waits behind it', () => {
    const runningAlone = buildComposerPillModel({
      status: { id: 'run-1', label: 'Working' },
    })
    expect(runningAlone.face?.kind).toBe('status')
    expect(runningAlone.expandable).toBe(false)
    expect(resolveComposerPillOpen(runningAlone, null)).toBe(false)

    const runningWithChecklist = buildComposerPillModel({
      status: { id: 'run-1', label: 'Working' },
      checklist: { id: 't1', completed: 3, total: 5 },
      queue: { id: 't1', count: 1 },
    })
    expect(runningWithChecklist.face?.kind).toBe('status')
    expect(runningWithChecklist.suffix?.kind).toBe('checklist')
    expect(runningWithChecklist.suffix?.badge).toBe('3/5')
    expect(runningWithChecklist.expandable).toBe(true)
    expect(runningWithChecklist.face?.closesOnOutsidePress).toBe(true)
    expect(resolveComposerPillOpen(runningWithChecklist, null)).toBe(false)
    expect(resolveComposerPillOpen(runningWithChecklist, { key: 'status:run-1', open: true })).toBe(
      true,
    )
  })

  it('formats elapsed durations cleanly', () => {
    expect(formatComposerPillElapsed(0)).toBe('0s')
    expect(formatComposerPillElapsed(42_900)).toBe('42s')
    expect(formatComposerPillElapsed(60_000)).toBe('1m')
    expect(formatComposerPillElapsed(125_000)).toBe('2m 5s')
    expect(formatComposerPillElapsed(3_720_000)).toBe('1h 2m')
  })

  it('keeps only the Director’s own requests and leaves crew requests to the deck', () => {
    const captain = { enabled: true, revision: 'r', updatedAt: '2026-12-01T10:00:00.000Z' }
    const tasks = [
      { id: 'd' },
      {
        id: 'worker',
        delegation: { parentTaskId: 'd', parentRunId: 'r', key: 'k', permission: 'ask' as const },
      },
    ]
    const inputs = [{ taskId: 'd' }, { taskId: 'worker' }]
    expect(composerPillInputs({ id: 'd', captain }, tasks, inputs)).toEqual([{ taskId: 'd' }])
    expect(composerPillInputs({ id: 'd' }, tasks, inputs)).toEqual(inputs)

    const crew = { id: 'd', running: 1, needsInput: 2, total: 3 }
    expect(buildComposerPillModel({ director: true, crew }).face).toMatchObject({
      badge: '1/3',
      tone: 'accent',
      autoExpand: false,
    })
    expect(buildComposerPillModel({ crew }).face).toMatchObject({ badge: '2', autoExpand: true })
  })
})
