import { expect, it, vi } from 'vite-plus/test'
import type { ModelMention } from '@dovo/protocol'
import { choiceReference, effortWords, modelChoices, withStickyReasoning } from './model-effort'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })

const levels = ['low', 'medium', 'high', 'xhigh', 'max'].map((id) => ({ id, name: id }))
const opus: ModelMention = {
  reference: 'model:harness%3Aclaude/opus-4',
  name: 'Opus 4',
  provider: 'Claude',
  model: 'opus-4',
  defaultReasoning: 'medium',
  reasoningLevels: levels,
}
const opusPlan: ModelMention = {
  ...opus,
  reference: 'model:harness%3Aclaude/opus-plan',
  name: 'Opus Plan',
  model: 'opus-plan',
}
const choices = (query: string, sticky = {}, reasoningSupported = true) =>
  modelChoices([opus, opusPlan], [], { query, sticky, reasoningSupported })

it('lists every matching model with its levels and leaves the effort to the provider', () => {
  const found = choices('opus')
  expect(found.map((choice) => choice.reference)).toEqual([opus.reference, opusPlan.reference])
  expect(found[0]).toMatchObject({ levels, defaultReasoning: 'medium', reasoning: undefined })
  expect(choiceReference(found[0]!)).toBe(opus.reference)
})

it('keeps one entry per model when the query names a level after a space', () => {
  const found = choices('opus xhigh')
  expect(found).toHaveLength(2)
  expect(found.map((choice) => choiceReference(choice))).toEqual([
    `${opus.reference}?reasoning=xhigh`,
    `${opusPlan.reference}?reasoning=xhigh`,
  ])
})

it('does not pick a level while the typed letters still match several', () => {
  expect(choices('opus m').map((choice) => choice.reasoning)).toEqual([undefined, undefined])
})

it('remembers a level per model, and a typed level wins over it', () => {
  const sticky = withStickyReasoning({}, `${opus.reference}?reasoning=low`, 'high')
  expect(choices('opus', sticky).map((choice) => choice.reasoning)).toEqual(['high', undefined])
  expect(choices('opus xhigh', sticky)[0]?.reasoning).toBe('xhigh')
})

it('forgets the level when the person chooses the provider default again', () => {
  const sticky = withStickyReasoning({ other: 'low' }, opus.reference, 'high')
  expect(withStickyReasoning(sticky, opus.reference, undefined)).toEqual({ other: 'low' })
})

it('ignores a remembered level that the model no longer offers', () => {
  expect(choices('opus', { [opus.reference]: 'ultra' })[0]?.reasoning).toBeUndefined()
})

it('inserts the plain model on a runtime without reasoning overrides', () => {
  const [found] = choices('opus', { [opus.reference]: 'high' }, false)
  expect(found).toMatchObject({ levels: [], name: 'Claude Code + Opus 4' })
  expect(choiceReference(found!)).toBe(opus.reference)
})

it('names the speed of a level and keeps the description from the provider', () => {
  expect(effortWords({ id: 'low', name: 'Low' })).toEqual({
    label: 'Low',
    speed: 'Fast',
    description: 'Fast',
  })
  expect(effortWords({ id: 'max', name: 'Max', description: 'Uses the full budget' })).toEqual({
    label: 'Max',
    speed: 'Max',
    description: 'Uses the full budget',
  })
})
