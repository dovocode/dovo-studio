import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vite-plus/test'
import { decode } from '../shared/schema.js'
import type { ManagedSkill, McpServer, ResourceSettings } from '../shared/resources.js'
import {
  applyBotResources,
  botResourceItems,
  botResourcesSchema,
  emptyBotResources,
  nextBotDraftRevision,
  toggleBotResourceEnabled,
  type BotResources,
} from './bots.js'

const makeMcp = (name: string, enabled: boolean): McpServer => ({
  name,
  enabled,
  transport: 'stdio',
  command: 'node',
  args: [name],
  url: '',
  env: {},
  headerEnv: {},
  bearerTokenEnv: '',
})

const makeSkill = (name: string, enabled: boolean): ManagedSkill => ({
  name,
  enabled,
  description: `Skill ${name}`,
  content: `Instructions for ${name}`,
})

type ToggleCase = {
  kind: 'toggle'
  inherited: 'absent' | 'disabled' | 'enabled'
  own: 'none' | 'disabled' | 'enabled'
  disabledForBot: boolean
  target: boolean
  nextOwn: 'none' | 'disabled' | 'enabled'
  nextDisabledForBot: boolean
  effectiveEnabled: boolean
}

type DraftRevisionCase = {
  kind: 'draft-revision'
  draftRev: number
  baseRev: number
  nextRev: number
  baselineUnchanged: boolean
  resultRev: number
}

const casesPath = fileURLToPath(
  new URL('../../../../verification/bot-resources-cases.jsonl', import.meta.url),
)

it('matches every Lean-verified case in verification/bot-resources-cases.jsonl', () => {
  const lines = readFileSync(casesPath, 'utf8')
    .trim()
    .split('\n')
    .map((line: string) => JSON.parse(line) as ToggleCase | DraftRevisionCase)
  const toggleCases = lines.filter((entry): entry is ToggleCase => entry.kind === 'toggle')
  const revisionCases = lines.filter(
    (entry): entry is DraftRevisionCase => entry.kind === 'draft-revision',
  )
  expect(toggleCases.length).toBeGreaterThanOrEqual(32)
  expect(revisionCases.length).toBeGreaterThanOrEqual(8)

  for (const entry of toggleCases) {
    for (const resourceKind of ['mcp', 'skill'] as const) {
      const inherited: ResourceSettings = {
        mcpServers:
          resourceKind === 'mcp' && entry.inherited !== 'absent'
            ? [makeMcp('target', entry.inherited === 'enabled')]
            : [],
        skills:
          resourceKind === 'skill' && entry.inherited !== 'absent'
            ? [makeSkill('target', entry.inherited === 'enabled')]
            : [],
      }
      const own: BotResources = {
        mcpServers:
          resourceKind === 'mcp' && entry.own !== 'none'
            ? [makeMcp('target', entry.own === 'enabled')]
            : [],
        skills:
          resourceKind === 'skill' && entry.own !== 'none'
            ? [makeSkill('target', entry.own === 'enabled')]
            : [],
        disabledMcpServers: resourceKind === 'mcp' && entry.disabledForBot ? ['target'] : [],
        disabledSkills: resourceKind === 'skill' && entry.disabledForBot ? ['target'] : [],
      }
      const next = decode(
        botResourcesSchema,
        toggleBotResourceEnabled(inherited, own, resourceKind, 'target', entry.target),
      )
      const ownItem =
        resourceKind === 'mcp'
          ? next.mcpServers.find((item) => item.name === 'target')
          : next.skills.find((item) => item.name === 'target')
      const nextOwnState = !ownItem ? 'none' : ownItem.enabled ? 'enabled' : 'disabled'
      const nextDisabled =
        resourceKind === 'mcp'
          ? next.disabledMcpServers.includes('target')
          : next.disabledSkills.includes('target')
      const effective = applyBotResources(inherited, { resources: next })
      const effectiveItem =
        resourceKind === 'mcp'
          ? effective.mcpServers.find((item) => item.name === 'target')
          : effective.skills.find((item) => item.name === 'target')

      expect(nextOwnState).toBe(entry.nextOwn)
      expect(nextDisabled).toBe(entry.nextDisabledForBot)
      expect(effectiveItem?.enabled).toBe(entry.effectiveEnabled)
    }
  }

  for (const entry of revisionCases) {
    expect(
      nextBotDraftRevision({
        draftRevision: `rev-${entry.draftRev}`,
        baseRevision: `rev-${entry.baseRev}`,
        nextRevision: `rev-${entry.nextRev}`,
        baselineUnchanged: entry.baselineUnchanged,
      }),
    ).toBe(`rev-${entry.resultRev}`)
  }
})

/** Deterministic PRNG for reproducible property-based tests. */
function makeRng(seed: number) {
  let state = seed >>> 0
  return {
    next(): number {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 0x100000000
    },
    bool(): boolean {
      return this.next() >= 0.5
    },
    int(maxExclusive: number): number {
      return Math.floor(this.next() * maxExclusive)
    },
  }
}

it('property: toggleBotResourceEnabled is target-attaining, isolated, idempotent, and reversible across random resource layers', () => {
  const rng = makeRng(0x5eed2026)
  const names = ['alpha', 'beta', 'gamma', 'delta', 'google-workspace']

  for (let trial = 0; trial < 200; trial++) {
    const kind = rng.bool() ? 'mcp' : 'skill'
    const inherited: ResourceSettings = { mcpServers: [], skills: [] }
    let own: BotResources = emptyBotResources()

    for (const name of names) {
      const hasInherited = rng.bool()
      const hasOwn = rng.bool()
      if (hasInherited) {
        if (kind === 'mcp') inherited.mcpServers.push(makeMcp(name, rng.bool()))
        else inherited.skills.push(makeSkill(name, rng.bool()))
      }
      if (hasOwn) {
        if (kind === 'mcp') own.mcpServers.push(makeMcp(name, rng.bool()))
        else own.skills.push(makeSkill(name, rng.bool()))
      }
      if (rng.bool()) {
        if (kind === 'mcp') own.disabledMcpServers.push(name)
        else own.disabledSkills.push(name)
      }
    }

    const inheritedSnapshot = JSON.stringify(inherited)
    const effectiveBefore = applyBotResources(inherited, { resources: own })
    const available = kind === 'mcp' ? effectiveBefore.mcpServers : effectiveBefore.skills
    if (!available.length) continue

    const picked = available[rng.int(available.length)]!
    const target = rng.bool()

    const toggled = decode(
      botResourcesSchema,
      toggleBotResourceEnabled(inherited, own, kind, picked.name, target),
    )
    // Shared inherited layer is never mutated.
    expect(JSON.stringify(inherited)).toBe(inheritedSnapshot)

    // Target attains requested enabled state; all other entries stay unchanged.
    const effectiveAfter = applyBotResources(inherited, { resources: toggled })
    const afterList = kind === 'mcp' ? effectiveAfter.mcpServers : effectiveAfter.skills
    for (const item of afterList) {
      const prev = available.find((entry) => entry.name === item.name)!
      expect(item.enabled).toBe(item.name === picked.name ? target : prev.enabled)
    }

    // botResourceItems agrees with applyBotResources on enabled state for every row.
    const rows = botResourceItems(inherited, { resources: toggled }).filter(
      (row) => row.kind === kind,
    )
    for (const row of rows) {
      const eff = afterList.find((entry) => entry.name === row.name)
      expect(row.enabled).toBe(eff?.enabled)
    }

    // Idempotence: toggling to the same target again yields identical resources.
    const toggledTwice = toggleBotResourceEnabled(inherited, toggled, kind, picked.name, target)
    expect(toggledTwice).toEqual(toggled)

    // Reversibility: toggling to !target and back to target restores target effective state.
    const flipped = toggleBotResourceEnabled(inherited, toggled, kind, picked.name, !target)
    const restored = toggleBotResourceEnabled(inherited, flipped, kind, picked.name, target)
    const effectiveRestored = applyBotResources(inherited, { resources: restored })
    const restoredItem = (
      kind === 'mcp' ? effectiveRestored.mcpServers : effectiveRestored.skills
    ).find((entry) => entry.name === picked.name)
    expect(restoredItem?.enabled).toBe(target)

    own = restored
  }
})

it('property: concurrent Bot settings drafts and immediate toggles preserve revision safety across random traces', () => {
  const rng = makeRng(0xc0de1234)
  let alignedDraftStaled = false
  let staleDraftAdvanced = false
  let staleDraftOverwroteExternal = false

  for (let trace = 0; trace < 200; trace++) {
    let hostRev = 1
    let hostRole = 'Initial role'
    let draftOpen = false
    let draftRev = 1
    let draftOriginalRole = hostRole
    let externalSinceDraft = false

    for (let step = 0; step < 25; step++) {
      const action = rng.int(5)
      if (action === 0 && !draftOpen) {
        draftOpen = true
        draftRev = hostRev
        draftOriginalRole = hostRole
        externalSinceDraft = false
      } else if (action === 1) {
        hostRev += 1
        hostRole = `External-${hostRev}`
        if (draftOpen) externalSinceDraft = true
      } else if (action === 2) {
        const baseRevision = `rev-${hostRev}`
        hostRev += 1
        const nextRevision = `rev-${hostRev}`
        if (draftOpen) {
          const wasAligned = draftRev === hostRev - 1 && hostRole === draftOriginalRole
          const computed = nextBotDraftRevision({
            draftRevision: `rev-${draftRev}`,
            baseRevision,
            nextRevision,
            baselineUnchanged: hostRole === draftOriginalRole,
          })
          draftRev = Number(computed.replace('rev-', ''))
          if (wasAligned && draftRev !== hostRev) alignedDraftStaled = true
          if (externalSinceDraft && draftRev === hostRev) staleDraftAdvanced = true
        }
      } else if (action === 3 && draftOpen) {
        if (draftRev === hostRev) {
          if (externalSinceDraft) staleDraftOverwroteExternal = true
          hostRev += 1
          hostRole = `Saved-${hostRev}`
          draftOpen = false
          draftRev = hostRev
          externalSinceDraft = false
        }
      } else if (action === 4 && draftOpen) {
        draftOpen = false
        draftRev = hostRev
        externalSinceDraft = false
      }
    }
  }

  expect(alignedDraftStaled).toBe(false)
  expect(staleDraftAdvanced).toBe(false)
  expect(staleDraftOverwroteExternal).toBe(false)
})
