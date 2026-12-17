import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { pullSectionSharedCacheKey } from '../pulls/detail/use-pull-detail'
import { pullSourceTargetsChanged } from '../pulls/list/use-pulls'
import { workSourceTargetsChanged, type WorkSourceTargetIdentity } from './use-work-sources'

type LeanCase = {
  input: {
    c1Auth: boolean
    c2Joined: boolean
    c2Auth: boolean
    capturedEpoch: number
    currentEpoch: number
    autoLoad: boolean
    sameScope: boolean
    sameConnected: boolean
    prevId: number | null
    nextId: number | null
    guardId: number | null
    prevDest: number | null
    nextDest: number | null
  }
  sharedAllowed: boolean
  cacheAccepts: boolean
  canonicalKeyMatches: boolean
  restartRequired: boolean
}

const makeTarget = (input: {
  scope: string
  connected: boolean
  readerIdentity?: string
  destination?: string
  readCache: object
}): WorkSourceTargetIdentity => ({
  key: 'repo-1',
  scope: input.scope,
  readCache: input.readCache,
  destination: input.destination,
  reader: {
    key: 'reader-1',
    scope: input.scope,
    connected: input.connected,
    readCache: input.readCache,
    readerIdentity: input.readerIdentity,
  },
})

describe('SourceReadings formal verification', () => {
  it('matches every Lean golden case in verification/source-readings-cases.jsonl', () => {
    const file = resolve(
      import.meta.dirname,
      '../../../../verification/source-readings-cases.jsonl',
    )
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanCase)

    expect(cases.length).toBeGreaterThan(0)
    const sharedCache = {}

    for (const c of cases) {
      const readGuard = {
        ...(c.input.guardId !== null ? { expectedReaderIdentity: `id-${c.input.guardId}` } : {}),
        expectedDestination: 'dest-10',
      }
      const preKey = pullSectionSharedCacheKey(
        'pulls:overview:1',
        'scope-a',
        c.input.prevId !== null ? `id-${c.input.prevId}` : undefined,
        undefined,
        readGuard,
      )
      const postKey = pullSectionSharedCacheKey(
        'pulls:overview:1',
        'scope-a',
        c.input.nextId !== null ? `id-${c.input.nextId}` : undefined,
        'dest-10',
        readGuard,
      )
      expect(preKey === postKey).toBe(c.canonicalKeyMatches)

      const previous = [
        makeTarget({
          scope: 'scope-a',
          connected: true,
          readerIdentity: c.input.prevId !== null ? `id-${c.input.prevId}` : undefined,
          destination: c.input.prevDest !== null ? `dest-${c.input.prevDest}` : undefined,
          readCache: sharedCache,
        }),
      ]
      const next = [
        makeTarget({
          scope: c.input.sameScope ? 'scope-a' : 'scope-b',
          connected: c.input.sameConnected,
          readerIdentity: c.input.nextId !== null ? `id-${c.input.nextId}` : undefined,
          destination: c.input.nextDest !== null ? `dest-${c.input.nextDest}` : undefined,
          readCache: sharedCache,
        }),
      ]
      expect(workSourceTargetsChanged(previous, next)).toBe(c.restartRequired)
    }
  })

  it('never restarts work sources across repeated snapshot ticks with identical owner and target identity', () => {
    const sharedCache = {}
    let current = [
      makeTarget({
        scope: 'runtime-a',
        connected: true,
        readerIdentity: undefined,
        destination: undefined,
        readCache: sharedCache,
      }),
    ]
    let restarts = 0

    // Initial discovery resolves readerIdentity + destination -> must NOT restart.
    const discovered = [
      makeTarget({
        scope: 'runtime-a',
        connected: true,
        readerIdentity: 'acct-1',
        destination: 'github.com/dovocode/dovo-studio',
        readCache: sharedCache,
      }),
    ]
    if (workSourceTargetsChanged(current, discovered)) restarts++
    expect(pullSourceTargetsChanged(current, discovered)).toBe(false)
    current = discovered

    // 5 subsequent snapshot ticks allocate fresh objects with the same identity -> 0 restarts.
    for (let tick = 0; tick < 5; tick++) {
      const next = [
        makeTarget({
          scope: 'runtime-a',
          connected: true,
          readerIdentity: 'acct-1',
          destination: 'github.com/dovocode/dovo-studio',
          readCache: sharedCache,
        }),
      ]
      if (workSourceTargetsChanged(current, next)) restarts++
      expect(pullSourceTargetsChanged(current, next)).toBe(false)
      current = next
    }
    expect(restarts).toBe(0)
    // An actual account switch after verification MUST restart.
    expect(
      pullSourceTargetsChanged(current, [
        makeTarget({
          scope: 'runtime-a',
          connected: true,
          readerIdentity: 'acct-2',
          destination: 'github.com/dovocode/dovo-studio',
          readCache: sharedCache,
        }),
      ]),
    ).toBe(true)
  })
})
