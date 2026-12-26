import { expect, it } from 'vite-plus/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setupBotRuntime } from '../testing/bots.js'
import { commitWorkspaceMigration, scanWorkspaceMigration } from './importers.js'

function workspace(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-migration-'))
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}
const bot = (name: string, schedule = '0 9 * * 1') =>
  JSON.stringify({
    name,
    role: `${name} role`,
    responsibilities: `${name} duties.`,
    routines: [{ name: `${name} sweep`, schedule, objective: `Run ${name}` }],
  })

it.each<{ label: string; files: Record<string, string> }>([
  { label: 'no configuration', files: {} },
  { label: 'the same configuration', files: { 'orca.yaml': 'scripts:\n  setup: pnpm install\n' } },
])('imports two repositories with $label as separate projects', async ({ files }) => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const dirs = [workspace(files), workspace(files)] as const
  try {
    const first = await commitWorkspaceMigration(s, { directoryPath: dirs[0] })
    const second = await commitWorkspaceMigration(s, { directoryPath: dirs[1] })
    expect(first.alreadyImported).toBe(false)
    expect(second.alreadyImported).toBe(false)
    expect(second.repositoryId).not.toBe(first.repositoryId)
    const again = await commitWorkspaceMigration(s, { directoryPath: dirs[1] })
    expect(again).toMatchObject({ alreadyImported: true, repositoryId: second.repositoryId })
  } finally {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  }
})

it('accepts a receipt written by an earlier version', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const dir = workspace({ 'bots/ops/bot.json': bot('Ops') })
  try {
    const first = await commitWorkspaceMigration(s, { directoryPath: dir })
    const { sourceFingerprint } = first.plan
    s.db.prepare("DELETE FROM documents WHERE id LIKE 'workspace-migration:%'").run()
    s.db
      .prepare('INSERT INTO documents (id, value) VALUES (?, ?)')
      .run(
        `workspace-migration:${sourceFingerprint}`,
        JSON.stringify({ repositoryId: first.repositoryId, botId: first.botId }),
      )
    const again = await commitWorkspaceMigration(s, { directoryPath: dir })
    expect(again).toMatchObject({ alreadyImported: true, botId: first.botId })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('saves nothing when a Bot has an invalid schedule, then imports once after the correction', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const dir = workspace({
    'bots/good/bot.json': bot('Good'),
    'bots/bad/bot.json': bot('Bad', 'every now and then'),
  })
  try {
    const before = s.store.get()
    const failed = await f.request('/api/migration/commit', { directoryPath: dir })
    expect(failed.status).toBe(400)
    expect(await failed.text()).toContain('Bad sweep')
    expect(s.store.get().tasks).toEqual(before.tasks)
    expect(s.store.get().repositories).toEqual(before.repositories)

    writeFileSync(join(dir, 'bots/bad/bot.json'), bot('Bad'))
    const fixed = await commitWorkspaceMigration(s, { directoryPath: dir })
    expect(fixed.pausedRoutinesCreated).toBe(2)
    expect(s.store.get().tasks.filter((task) => task.bot)).toHaveLength(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('rolls back the project and Bots when a later write fails', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const dir = workspace({ 'bots/a/bot.json': bot('A'), 'bots/b/bot.json': bot('B') })
  try {
    const before = s.store.get()
    const upsert = s.botWakeups.upsert.bind(s.botWakeups)
    let calls = 0
    s.botWakeups.upsert = (...args) => {
      if (++calls === 2) throw new Error('disk full')
      return upsert(...args)
    }
    await expect(commitWorkspaceMigration(s, { directoryPath: dir })).rejects.toThrow('disk full')
    expect(s.store.get().tasks).toEqual(before.tasks)
    expect(s.store.get().repositories).toEqual(before.repositories)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('imports each Bot folder as its own Bot and recreates only a missing one', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const dir = workspace({
    'bots/ops/bot.json': bot('Ops', '15 7 * * 1'),
    'bots/ops/AGENTS.md': 'Ops rules.',
    'bots/ops/skills/deploy/SKILL.md': '# Deploy',
    'bots/ops/skills/rollback/SKILL.md': '# Rollback',
    'bots/triage/bot.json': bot('Triage', '30 8 * * 2'),
    'bots/triage/skills/label.md': '# Label',
    'bots/triage/.env': 'KEY=secret',
    'bots/shared-skills/common.md': '# Common',
  })
  try {
    const plan = scanWorkspaceMigration(dir)
    expect(plan.pausedRoutinesCount).toBe(2)
    expect(plan.staysBehind.map((item) => item.path)).toEqual(
      expect.arrayContaining(['bots/triage/.env', 'bots/shared-skills/common.md']),
    )
    const committed = await commitWorkspaceMigration(s, { directoryPath: dir })
    expect(committed.botIds).toHaveLength(2)
    const [ops, triage] = committed.botIds.map((id) => s.store.taskSummary(id))
    expect(ops).toMatchObject({ title: 'Ops', bot: { role: 'Ops role' } })
    expect(ops!.bot!.responsibilities).toContain('Ops rules.')
    expect(ops!.bot!.responsibilities).not.toContain('Triage')
    expect(ops!.bot!.resources?.skills.map((skill) => skill.name).sort()).toEqual([
      'deploy',
      'rollback',
    ])
    expect(ops!.bot!.wakeups).toMatchObject([
      { label: 'Ops sweep', schedule: '15 7 * * 1', prompt: 'Run Ops', enabled: false },
    ])
    expect(triage).toMatchObject({ title: 'Triage', bot: { responsibilities: 'Triage duties.' } })
    expect(triage!.bot!.resources?.skills.map((skill) => skill.name)).toEqual(['label'])
    expect(triage!.bot!.wakeups).toMatchObject([{ label: 'Triage sweep', schedule: '30 8 * * 2' }])

    s.store.update((ws) => ({ ...ws, tasks: ws.tasks.filter((task) => task.id !== triage!.id) }))
    const again = await commitWorkspaceMigration(s, { directoryPath: dir })
    expect(again.alreadyImported).toBe(false)
    expect(again.botIds[0]).toBe(ops!.id)
    expect(s.store.get().tasks.filter((task) => task.bot)).toHaveLength(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
