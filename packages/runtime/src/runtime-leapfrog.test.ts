import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { parseVoiceTriageCommand } from '@dovo/protocol'
import { openDatabase } from './storage/database.js'
import { WorkspaceStore } from './storage/workspace.js'
import { LeapfrogStore } from './runtime-leapfrog.js'
import type { Services } from './services.js'

vi.mock(import('node:fs/promises'), async (original) => {
  const actual = await original()
  return { ...actual, unlink: vi.fn<typeof actual.unlink>(actual.unlink) }
})
const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function createLeapfrogHarness() {
  const parentDir = mkdtempSync(join(tmpdir(), 'dovo-lf-parent-'))
  const childDir = mkdtempSync(join(tmpdir(), 'dovo-lf-child-'))
  tempDirs.push(parentDir, childDir)

  writeFileSync(
    join(parentDir, 'CheckoutButton.tsx'),
    'export const CheckoutButton = () => "Old"\n',
  )
  writeFileSync(join(childDir, 'CheckoutButton.tsx'), 'export const CheckoutButton = () => "New"\n')

  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const now = '2026-12-11T21:00:00Z'

  store.update((w) => ({
    ...w,
    repositories: [{ id: 'repo-1', name: 'demo', path: parentDir, branch: 'main' }],
    agents: [
      {
        id: 'agent-claude',
        name: 'Claude',
        provider: 'claude',
        model: 'claude-sonnet-4-6',
        permission: 'workspace-write',
        instructions: '',
        endpoint: '',
      },
      {
        id: 'agent-codex',
        name: 'Codex',
        provider: 'codex',
        model: 'gpt-6-sol',
        permission: 'workspace-write',
        instructions: '',
        endpoint: '',
      },
    ],
    tasks: [
      {
        id: 'parent-1',
        title: 'Checkout redesign',
        repositoryId: 'repo-1',
        agentId: 'agent-claude',
        sessionId: 'sess-claude-1',
        execution: 'worktree',
        status: 'review',
        draft: '',
        example: false,
        messages: [
          { id: 'm1', role: 'user', text: 'Redesign the checkout button padding', createdAt: now },
          { id: 'm2', role: 'assistant', text: 'Updated CheckoutButton layout.', createdAt: now },
        ],
        files: [
          {
            path: 'CheckoutButton.tsx',
            before: 'export const CheckoutButton = () => "Init"\n',
            after: 'export const CheckoutButton = () => "Old"\n',
            viewed: false,
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'sub-1',
        title: 'Polish CheckoutButton copy',
        repositoryId: 'repo-1',
        agentId: 'agent-codex',
        execution: 'worktree',
        status: 'running',
        groupedParent: { threadId: 'parent-1', label: 'UI copy' },
        draft: '',
        example: false,
        messages: [],
        files: [
          {
            path: 'CheckoutButton.tsx',
            before: 'export const CheckoutButton = () => "Old"\n',
            after: 'export const CheckoutButton = () => "New"\n',
            viewed: false,
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ],
  }))

  const leapfrog = new LeapfrogStore(db)
  const checkouts = {
    reviewDirectory: async (taskId: string) => (taskId === 'sub-1' ? childDir : parentDir),
  }
  const retrievalPeers = {
    list: () => [
      {
        id: 'peer-mac',
        name: 'Mac Studio',
        connection: { runtimeId: 'mac-studio', address: 'http://100.64.0.5:3456' },
      },
    ],
  }
  const sent: Array<{ taskId: string; messageId: string; text: string }> = []
  const tasks = {
    send: async (taskId: string, messageId: string, text: string) => {
      sent.push({ taskId, messageId, text })
    },
  }
  const s = { store, leapfrog, checkouts, retrievalPeers, tasks } as unknown as Services
  return { s, leapfrog, parentDir, childDir, sent }
}

describe('LeapfrogStore — all 6 competitive differentiators', () => {
  it('1. switches harness mid-thread with handoff packet and reverts cleanly', () => {
    const { s, leapfrog } = createLeapfrogHarness()
    const switched = leapfrog.switchThreadHarness(s, {
      taskId: 'parent-1',
      targetAgentId: 'agent-codex',
      reason: 'Rate limit failover',
    })
    expect(switched.record.fromAgentId).toBe('agent-claude')
    expect(switched.record.toAgentId).toBe('agent-codex')
    expect(switched.handoffPrompt).toContain('CheckoutButton.tsx')
    expect(s.store.task('parent-1').agentId).toBe('agent-codex')
    expect(s.store.task('parent-1').sessionId).toBeUndefined()

    const reverted = leapfrog.revertThreadHarnessSwitch(s, switched.record.id)
    expect(reverted.ok).toBe(true)
    expect(s.store.task('parent-1').agentId).toBe('agent-claude')
    expect(s.store.task('parent-1').sessionId).toBe('sess-claude-1')
  })

  it('2 & 3. builds Point-and-Fix visual prompts and distills threads into skills, automations, and runnable local evals', async () => {
    const { s, leapfrog } = createLeapfrogHarness()
    const visual = await leapfrog.createVisualFix(s, {
      taskId: 'parent-1',
      source: 'device',
      note: 'Button clipped on iPhone SE',
      x: 500,
      y: 820,
      accessibilityLabel: 'CheckoutButton',
    })
    expect(visual.stagedInDraft).toBe(true)
    expect(visual.candidateFiles).toContain('CheckoutButton.tsx')
    expect(s.store.task('parent-1').draft).toContain('Button clipped on iPhone SE')

    const skill = (await leapfrog.distillThread(s, {
      taskId: 'parent-1',
      target: 'skill',
      name: 'Checkout UI Polish',
    })) as { filename: string; markdown: string }
    expect(skill.filename).toBe('checkout-ui-polish/SKILL.md')
    expect(skill.markdown).toContain('CheckoutButton.tsx')

    const auto = (await leapfrog.distillThread(s, {
      taskId: 'parent-1',
      target: 'automation',
    })) as { blueprint: { steps: unknown[] } }
    expect(auto.blueprint.steps.length).toBe(2)

    const evalRes = (await leapfrog.distillThread(s, {
      taskId: 'parent-1',
      target: 'eval',
      verifyCommand: 'echo "Tests  2 passed"',
    })) as { evalCase: { id: string } }
    const ran = await leapfrog.runLocalEval(s, 'parent-1', evalRes.evalCase.id)
    expect(ran.result.ok).toBe(true)
    expect(ran.evalCase.lastRun?.ok).toBe(true)
  })

  it('4, 5 & 6. resolves compute offload rules, builds mobile triage deck + voice intent, detects collisions, and runs + rolls back merge train', async () => {
    const { s, leapfrog, parentDir } = createLeapfrogHarness()

    leapfrog.upsertComputeOffloadRule({
      repositoryId: 'repo-1',
      matchKind: 'ios-device',
      targetRuntimeId: 'mac-studio',
      targetLabel: 'Mac Studio (Xcode)',
      enabled: true,
    })
    const offload = leapfrog.resolveComputeOffload(s, {
      repositoryId: 'repo-1',
      kind: 'ios-device',
    })
    expect(offload).toMatchObject({
      offload: true,
      peerAddress: 'http://100.64.0.5:3456',
    })

    const deck = leapfrog.buildMobileTriageDeck(s)
    expect(deck.some((item) => item.taskId === 'parent-1')).toBe(true)

    const voice = parseVoiceTriageCommand(
      'approve hunk 1, ask codex to add a regression test and wait for CI',
    )
    expect(voice.action).toBe('follow-up')
    expect(voice.hunkIndexes).toEqual([0])
    expect(voice.waitForCi).toBe(true)

    const traffic = leapfrog.checkTrafficControl(s, 'parent-1')
    expect(traffic.hasCollisions).toBe(true)
    expect(traffic.collisions[0]?.severity).toBe('conflict-risk')

    const train = await leapfrog.runMergeTrain(s, {
      parentTaskId: 'parent-1',
      verifyCommand: 'echo "Tests  1 passed"',
    })
    expect(train.status).toBe('completed')
    expect(readFileSync(join(parentDir, 'CheckoutButton.tsx'), 'utf8')).toContain('"New"')

    const rolled = await leapfrog.rollbackMergeTrain(s, train.id)
    expect(rolled.ok).toBe(true)
    expect(readFileSync(join(parentDir, 'CheckoutButton.tsx'), 'utf8')).toContain('"Old"')
  })

  it('7. supports thread-native triage micro-batches, stale draft rescue, park_thought auto-start, reversible settle/snooze, and resume_recap', async () => {
    const { s, leapfrog, sent } = createLeapfrogHarness()

    // Seed an untouched draft and simulate 1 hour passing
    s.store.updateTask('parent-1', (current) => ({
      ...current,
      draft: 'Also add dark mode contrast test',
    }))
    const oneHourLater = Date.now() + 60 * 60_000

    const micro = leapfrog.buildMobileTriageDeck(s, {
      limit: 1,
      nowMs: oneHourLater,
    })
    expect(micro).toHaveLength(1)

    const full = leapfrog.buildMobileTriageDeck(s, {
      nowMs: oneHourLater,
    })
    expect(full.some((item) => item.kind === 'stale-draft' && item.taskId === 'parent-1')).toBe(
      true,
    )

    // Resume recap ("Where was I?")
    const { recaps } = leapfrog.buildResumeRecap(s, 'parent-1')
    expect(recaps).toHaveLength(1)
    expect(recaps[0]).toMatchObject({
      taskId: 'parent-1',
      hasUnsentDraft: true,
      changedFilesCount: 1,
    })

    // Auto-start agent by sending the saved draft
    const startedDraft = await leapfrog.executeTriageAction(s, {
      taskId: 'parent-1',
      triageAction: 'start_agent',
    })
    expect(startedDraft).toMatchObject({ ok: true, usedDraft: true })
    expect(s.store.task('parent-1').draft).toBe('')
    expect(sent.at(-1)?.text).toBe('Also add dark mode contrast test')

    // Reversible snooze & unsnooze
    const snoozed = await leapfrog.executeTriageAction(s, {
      taskId: 'parent-1',
      triageAction: 'snooze',
      snoozePreset: '1h',
    })
    expect(snoozed.snoozedUntil).toBeTruthy()
    expect(leapfrog.buildMobileTriageDeck(s).some((item) => item.taskId === 'parent-1')).toBe(false)
    expect(
      leapfrog
        .buildMobileTriageDeck(s, { includeSnoozed: true })
        .some((item) => item.taskId === 'parent-1'),
    ).toBe(true)

    await leapfrog.executeTriageAction(s, { taskId: 'parent-1', triageAction: 'unsnooze' })
    expect(s.store.task('parent-1').snoozedUntil).toBeUndefined()

    // Reversible settle & unsettle
    await leapfrog.executeTriageAction(s, { taskId: 'parent-1', triageAction: 'settle' })
    expect(s.store.task('parent-1').archived).toBe(true)
    await leapfrog.executeTriageAction(s, { taskId: 'parent-1', triageAction: 'unsettle' })
    expect(s.store.task('parent-1').archived).toBe(false)

    // Parking Lot: park a snoozed thought AND park with autoStart: true
    const parked = await leapfrog.parkThoughtAsThread(s, {
      note: 'Check email template dark mode tomorrow',
      snoozePreset: 'tomorrow',
    })
    expect(parked.started).toBe(false)
    expect(parked.snoozedUntil).toBeTruthy()

    const autoStarted = await leapfrog.parkThoughtAsThread(s, {
      note: 'Add keyboard shortcut for parking lot',
      repositoryId: 'repo-1',
      autoStart: true,
    })
    expect(autoStarted.started).toBe(true)
    expect(s.store.task(autoStarted.taskId)).toMatchObject(s.store.taskDefaults('repo-1'))
    expect(sent.at(-1)).toMatchObject({
      taskId: autoStarted.taskId,
      text: 'Add keyboard shortcut for parking lot',
    })
  })

  it('8. prevents orphan switch rows, deletes new files & restores binaries on merge train rollback, and blocks read-only eval writes', async () => {
    const { s, leapfrog, parentDir, childDir } = createLeapfrogHarness()

    // Nonexistent targetAgentId must throw 404 without leaving an orphan DB record
    expect(() =>
      leapfrog.switchThreadHarness(s, {
        taskId: 'parent-1',
        targetAgentId: 'does-not-exist',
      }),
    ).toThrow(/not found/)
    expect(leapfrog.listHarnessSwitches('parent-1')).toHaveLength(0)

    // Read-only distill_thread blocks eval persistence while allowing skill distillation
    await expect(
      leapfrog.runMcpTool(s, 'parent-1', { action: 'distill_thread', distillTarget: 'eval' }, true),
    ).rejects.toThrow(/READ_ONLY/)
    const roSkill = (await leapfrog.runMcpTool(
      s,
      'parent-1',
      { action: 'distill_thread', distillTarget: 'skill' },
      true,
    )) as { target: string }
    expect(roSkill.target).toBe('skill')

    // Merge train rollback removes newly created files and restores binary files intact
    const origBin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02])
    const nextBin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe])
    writeFileSync(join(parentDir, 'icon.bin'), origBin)
    writeFileSync(join(childDir, 'icon.bin'), nextBin)
    writeFileSync(join(childDir, 'brand-new.ts'), 'export const fresh = true\n', 'utf8')
    s.store.updateTask('sub-1', (current) => ({
      ...current,
      files: [
        ...current.files,
        { path: 'icon.bin', before: '', after: '', viewed: false },
        { path: 'brand-new.ts', before: '', after: 'export const fresh = true\n', viewed: false },
      ],
    }))

    const train = await leapfrog.runMergeTrain(s, { parentTaskId: 'parent-1' })
    expect(existsSync(join(parentDir, 'brand-new.ts'))).toBe(true)
    expect(readFileSync(join(parentDir, 'icon.bin')).equals(nextBin)).toBe(true)

    const rolled = await leapfrog.rollbackMergeTrain(s, train.id)
    expect(rolled.removedFiles).toContain('brand-new.ts')
    expect(existsSync(join(parentDir, 'brand-new.ts'))).toBe(false)
    expect(readFileSync(join(parentDir, 'icon.bin')).equals(origBin)).toBe(true)

    // Double rollback is rejected with 409; cross-thread rollback is rejected with 403
    await expect(leapfrog.rollbackMergeTrain(s, train.id)).rejects.toThrow(/already rolled back/)
    await expect(leapfrog.rollbackMergeTrain(s, train.id, false, 'other-task')).rejects.toThrow(
      /OUTSIDE_SCOPE/,
    )
  })

  it('9. enforces targetProvider matching, restores model overrides on revert, and handles deleted files & auto-rollback in merge trains', async () => {
    const { s, leapfrog, parentDir, childDir } = createLeapfrogHarness()

    // Explicit unknown provider must fail 404 rather than silently switching to another provider
    expect(() =>
      leapfrog.switchThreadHarness(s, {
        taskId: 'parent-1',
        targetProvider: 'gemini',
      }),
    ).toThrow(/No configured agent matches provider/)

    // Matching provider + custom targetModel sets model override and reverts cleanly
    const switched = leapfrog.switchThreadHarness(s, {
      taskId: 'parent-1',
      targetProvider: 'codex',
      targetModel: 'gpt-6-astra',
    })
    expect(switched.record.toAgentId).toBe('agent-codex')
    expect(s.store.task('parent-1').agentOverrides?.model).toBe('gpt-6-astra')

    // Cross-thread revert is blocked
    expect(() => leapfrog.revertThreadHarnessSwitch(s, switched.record.id, 'sub-1')).toThrow(
      /OUTSIDE_SCOPE/,
    )

    // Revert restores agentId and clears model override; double revert throws 409
    leapfrog.revertThreadHarnessSwitch(s, switched.record.id, 'parent-1')
    expect(s.store.task('parent-1').agentId).toBe('agent-claude')
    expect(s.store.task('parent-1').agentOverrides?.model).toBeUndefined()
    expect(() => leapfrog.revertThreadHarnessSwitch(s, switched.record.id, 'parent-1')).toThrow(
      /already reverted/,
    )

    // Merge train handles deleted files cleanly and restores them on rollback
    writeFileSync(join(parentDir, 'obsolete.ts'), 'export const old = 1\n', 'utf8')
    s.store.updateTask('sub-1', (current) => ({
      ...current,
      files: [
        ...current.files,
        { path: 'obsolete.ts', before: 'export const old = 1\n', after: '', viewed: false },
      ],
    }))
    const trainDel = await leapfrog.runMergeTrain(s, { parentTaskId: 'parent-1' })
    expect(trainDel.status).toBe('completed')
    expect(existsSync(join(parentDir, 'obsolete.ts'))).toBe(false)
    await leapfrog.rollbackMergeTrain(s, trainDel.id, false, 'parent-1')
    expect(readFileSync(join(parentDir, 'obsolete.ts'), 'utf8')).toBe('export const old = 1\n')

    // Auto-rollback restores parent checkout when verifyCommand fails
    const failedTrain = await leapfrog.runMergeTrain(s, {
      parentTaskId: 'parent-1',
      verifyCommand: 'exit 1',
    })
    expect(failedTrain.status).toBe('failed')
    expect(readFileSync(join(parentDir, 'CheckoutButton.tsx'), 'utf8')).toBe(
      'export const CheckoutButton = () => "Old"\n',
    )
    expect(existsSync(join(parentDir, 'obsolete.ts'))).toBe(true)
    expect(childDir).toBeTruthy()
  })
})

it('restores embedded harness settings and rejects superseded switches', () => {
  const { s, leapfrog } = createLeapfrogHarness()
  const taskId = 'parent-1'
  s.store.updateTask(taskId, (t) => ({
    ...t,
    agentId: '',
    harness: { ...s.store.get().agents[0]!, instructions: 'custom' },
  }))
  const first = leapfrog.switchThreadHarness(s, { taskId, targetAgentId: 'agent-codex' })
  expect(s.store.task(taskId).harness).toBeUndefined()
  const next = leapfrog.switchThreadHarness(s, { taskId, targetAgentId: 'agent-claude' })
  expect(() => leapfrog.revertThreadHarnessSwitch(s, first.record.id)).toThrow(/latest/)
  leapfrog.revertThreadHarnessSwitch(s, next.record.id)
  leapfrog.revertThreadHarnessSwitch(s, first.record.id)
  expect(s.store.task(taskId).harness?.instructions).toBe('custom')
  vi.spyOn(s.store, 'updateTaskHistory').mockImplementationOnce(() => {
    throw new Error('write failed')
  })
  expect(() => leapfrog.switchThreadHarness(s, { taskId, targetAgentId: 'agent-codex' })).toThrow(
    'write failed',
  )
  expect(leapfrog.listHarnessSwitches(taskId)).toHaveLength(2)
})

it('rejects unknown triage actions and retains the draft on send failure', async () => {
  const { s, leapfrog } = createLeapfrogHarness()
  const taskId = 'parent-1'
  s.store.updateTask(taskId, (t) => ({ ...t, draft: 'keep' }))
  const send = vi.spyOn(s.tasks, 'send').mockRejectedValueOnce(new Error('offline'))
  await expect(
    leapfrog.executeTriageAction(s, { taskId, triageAction: 'typo' as never }),
  ).rejects.toThrow(/triage/)
  expect(send).not.toHaveBeenCalled()
  await expect(
    leapfrog.executeTriageAction(s, { taskId, triageAction: 'start_agent' }),
  ).rejects.toThrow('offline')
  expect(s.store.task(taskId).draft).toBe('keep')
})

it('detects overlapping children before copying any files', async () => {
  const { s, leapfrog, parentDir } = createLeapfrogHarness()
  const path = join(parentDir, 'CheckoutButton.tsx')
  const before = readFileSync(path)
  const child = s.store.task('sub-1')
  s.store.update((w) => ({ ...w, tasks: [...w.tasks, { ...child, id: 'sub-2', messages: [] }] }))
  await expect(
    leapfrog.runMergeTrain(s, { parentTaskId: 'parent-1', subthreadIds: ['sub-1', 'sub-2'] }),
  ).rejects.toThrow(/conflict.*CheckoutButton/)
  expect(readFileSync(path)).toEqual(before)
})

it('protects post-merge edits and permits retry after unlink failure', async () => {
  const { s, leapfrog, parentDir, childDir } = createLeapfrogHarness()
  const path = join(parentDir, 'new.ts')
  writeFileSync(join(childDir, 'new.ts'), 'merged')
  s.store.updateTask('sub-1', (t) => ({
    ...t,
    files: [...t.files, { path: 'new.ts', before: '', after: 'merged', viewed: false }],
  }))
  const train = await leapfrog.runMergeTrain(s, { parentTaskId: 'parent-1' })
  writeFileSync(path, 'edited')
  await expect(leapfrog.rollbackMergeTrain(s, train.id)).rejects.toThrow(/conflict.*new.ts/)
  expect(readFileSync(path, 'utf8')).toBe('edited')
  expect(readFileSync(join(parentDir, 'CheckoutButton.tsx'), 'utf8')).toContain('New')
  writeFileSync(path, 'merged')
  const unlink = vi
    .mocked(fs.unlink)
    .mockRejectedValueOnce(Object.assign(new Error('locked'), { code: 'EPERM' }))
  try {
    await expect(leapfrog.rollbackMergeTrain(s, train.id)).rejects.toThrow('locked')
    expect(existsSync(path)).toBe(true)
  } finally {
    unlink.mockRestore()
  }
  expect((await leapfrog.rollbackMergeTrain(s, train.id)).removedFiles).toEqual(['new.ts'])
})

it('freezes ID-only built-ins and switches providers on a fresh runtime', () => {
  const { s, leapfrog } = createLeapfrogHarness()
  s.store.update((w) => ({
    ...w,
    agents: [],
    tasks: w.tasks
      .filter((task) => task.id === 'parent-1')
      .map((task) => ({ ...task, agentId: 'dovo:claude' })),
  }))
  const taskId = 'parent-1'
  expect(s.store.task(taskId).harness?.provider).toBe('claude')
  const { record } = leapfrog.switchThreadHarness(s, { taskId, targetProvider: 'codex' })
  expect(s.store.task(taskId)).toMatchObject({
    agentId: 'dovo:codex',
    harness: { provider: 'codex' },
  })
  const repeat = leapfrog.switchThreadHarness(s, {
    taskId,
    targetProvider: 'codex',
    targetModel: 'next',
  })
  expect(s.store.task(taskId)).toMatchObject({
    harness: { provider: 'codex' },
    agentOverrides: { model: 'next' },
  })
  leapfrog.revertThreadHarnessSwitch(s, repeat.record.id)
  leapfrog.revertThreadHarnessSwitch(s, record.id)
  expect(s.store.task(taskId).harness?.provider).toBe('claude')
})

it('preserves explicit launch settings without inheriting the last model override', () => {
  const { s, leapfrog } = createLeapfrogHarness()
  const taskId = 'parent-1'
  s.store.updateTask(taskId, (t) => ({ ...t, agentOverrides: { model: 'old' } }))
  const harness = {
    ...s.store.get().agents[1]!,
    instructions: 'custom',
    executablePath: '/opt/custom',
  }
  const { record } = leapfrog.switchThreadHarness(s, { taskId }, harness)
  expect(s.store.task(taskId).harness).toMatchObject({
    instructions: 'custom',
    executablePath: '/opt/custom',
  })
  expect(s.store.task(taskId).agentOverrides).toBeUndefined()
  leapfrog.revertThreadHarnessSwitch(s, record.id)
  expect(s.store.task(taskId).agentOverrides?.model).toBe('old')
})

it('uses the destination model when switching presets and restores the source override', () => {
  const { s, leapfrog } = createLeapfrogHarness()
  const taskId = 'parent-1'
  s.store.updateTask(taskId, (task) => ({
    ...task,
    agentOverrides: { model: 'source-model', permission: 'ask' },
  }))
  const { record } = leapfrog.switchThreadHarness(s, { taskId, targetProvider: 'codex' })
  expect(s.store.taskAgent(s.store.task(taskId))).toMatchObject({
    model: 'gpt-6-sol',
    permission: 'ask',
  })
  leapfrog.revertThreadHarnessSwitch(s, record.id)
  expect(s.store.task(taskId).agentOverrides).toEqual({ model: 'source-model', permission: 'ask' })
})
