import { describe, expect, it } from 'vite-plus/test'
import type { LauncherEntry } from '@dovo/protocol'
import { buildThreadInlineOptions, threadEntryContext } from './launcher-thread-options'

const baseThread: LauncherEntry = {
  id: '["rt-1","task-1"]',
  title: 'Bean parser',
  detail: 'cod · bean · Queue paused',
  category: 'Thread',
  runtimeId: 'rt-1',
  taskId: 'task-1',
  status: 'Paused',
  reason: 'Queue paused',
  tone: 'attention',
  projectName: 'bean',
  branch: 'dovo/parser',
  computerName: 'cod',
  changedFiles: 12,
}

describe('buildThreadInlineOptions', () => {
  it('returns empty list for non-thread entries', () => {
    expect(
      buildThreadInlineOptions(
        {
          id: 'automation:1',
          title: 'Nightly build',
          detail: 'cod · Latest run failed',
          category: 'Automation',
          runtimeId: 'rt-1',
          tone: 'danger',
        },
        { hasProfile: true, canPopOut: true },
      ),
    ).toEqual([])
  })

  it('offers Resume queue for a paused thread', () => {
    const options = buildThreadInlineOptions(
      { ...baseThread, queuePaused: true, queueCount: 2 },
      { hasProfile: true, canPopOut: true },
    )
    expect(options.map((o) => o.id)).toEqual(['resume-queue', 'inspect', 'pop-out', 'ask-ai'])
  })

  it('offers Allow once and Deny for a thread waiting on approval', () => {
    const options = buildThreadInlineOptions(
      {
        ...baseThread,
        status: 'Needs input',
        reason: 'Waiting for you',
        approvalId: 'appr-1',
        approvalTitle: 'Run pnpm test',
        approvalCanApprove: true,
      },
      { hasProfile: true, canPopOut: true },
    )
    expect(options.map((o) => o.id)).toEqual(['approve', 'deny', 'inspect', 'pop-out', 'ask-ai'])
    expect(options[0]?.confirm).toBe(true)
    expect(options[1]?.confirm).toBe(true)
  })

  it('offers Stop turn and Pause queue for a running thread with queued work', () => {
    const options = buildThreadInlineOptions(
      {
        ...baseThread,
        status: 'Working',
        reason: 'Running',
        tone: 'active',
        canStop: true,
        runId: 'run-9',
        queueCount: 1,
      },
      { hasProfile: true, canPopOut: true },
    )
    expect(options.map((o) => o.id)).toEqual([
      'pause-queue',
      'stop',
      'inspect',
      'pop-out',
      'ask-ai',
    ])
  })

  it('offers Delegate for failed threads and hides live runtime mutations when offline', () => {
    const failed = buildThreadInlineOptions(
      { ...baseThread, status: 'Failed', reason: 'PR #580 · Checks failed', tone: 'danger' },
      { hasProfile: true, canPopOut: true },
    )
    expect(failed.map((o) => o.id)).toEqual(['inspect', 'pop-out', 'ask-ai', 'delegate'])

    const offline = buildThreadInlineOptions(
      { ...baseThread, offline: true, queuePaused: true, canStop: true, runId: 'run-1' },
      { hasProfile: true, canPopOut: true },
    )
    expect(offline.map((o) => o.id)).toEqual(['inspect', 'pop-out', 'ask-ai'])
  })

  it('formats thread context summary cleanly for Ask AI', () => {
    const text = threadEntryContext(baseThread, 'cod')
    expect(text).toContain('Thread: Bean parser')
    expect(text).toContain('Project: bean')
    expect(text).toContain('Branch: dovo/parser')
    expect(text).toContain('Changed files: 12')
  })
})
