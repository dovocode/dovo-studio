import { expect, it } from 'vite-plus/test'
import {
  diffBrowserProfilesToShared,
  emptySharedBrowserProfiles,
  mergeSharedBrowserProfiles,
  pendingSharedBrowserProfiles,
  projectSharedBrowserProfiles,
  sharedBrowserProfilesIssue,
} from './shared-browser-profiles.js'

it('merges profile definitions deterministically, resolves conflicting linkDomains, and rejects private profiles or default deletion', () => {
  expect(
    sharedBrowserProfilesIssue({
      entries: [
        {
          id: 'private-00000000-0000-4000-8000-000000000001',
          profile: { id: 'private-00000000-0000-4000-8000-000000000001', name: 'Private' },
          updatedAt: 1,
          changeId: 'p',
        },
      ],
    }),
  ).toMatch(/Private browser profiles/i)

  expect(
    sharedBrowserProfilesIssue({
      entries: [{ id: 'default', profile: null, updatedAt: 1, changeId: 'd' }],
    }),
  ).toMatch(/Default browser profile/i)

  const left = {
    entries: [
      {
        id: 'milence',
        profile: {
          id: 'milence',
          name: 'Milence',
          emoji: '💼',
          linkDomains: ['portal.azure.com', 'shared.example'],
        },
        updatedAt: 100,
        changeId: 'a',
      },
    ],
  }
  const right = {
    entries: [
      {
        id: 'personal',
        profile: {
          id: 'personal',
          name: 'Personal',
          linkDomains: ['shared.example', 'github.com'],
        },
        updatedAt: 200,
        changeId: 'b',
      },
    ],
  }

  const merged = mergeSharedBrowserProfiles(left, right)
  expect(merged).toEqual(mergeSharedBrowserProfiles(right, left))
  const milence = merged.entries.find((e) => e.id === 'milence')?.profile
  const personal = merged.entries.find((e) => e.id === 'personal')?.profile
  // Newer revision ('personal', updatedAt=200) keeps 'shared.example'; older drops the duplicate.
  expect(personal?.linkDomains).toEqual(['shared.example', 'github.com'])
  expect(milence?.linkDomains).toEqual(['portal.azure.com'])
})

it('captures creations/edits/deletions, projects onto another machine, and respects tombstones on stale restart', () => {
  let seq = 0
  const nextId = () => `chg-${++seq}`
  const base = [{ id: 'default', name: 'Default' }]
  const withWork = [...base, { id: 'milence', name: 'Milence', emoji: '💼', language: 'nl-NL' }]

  // Machine A starts with Milence already configured locally.
  const firstA = diffBrowserProfilesToShared({
    before: null,
    after: withWork,
    shared: emptySharedBrowserProfiles(),
    now: 100,
    createChangeId: nextId,
  })
  expect(firstA.changed).toBe(true)
  // Bare unmodified Default is omitted so it never clobbers customized defaults elsewhere.
  expect(firstA.shared.entries.map((e) => e.id)).toEqual(['milence'])

  // Machine B starts with only Default (and Device on Mobile) and receives Milence automatically.
  const projectedB = projectSharedBrowserProfiles(
    [
      { id: 'default', name: 'Default' },
      { id: 'device', name: 'Device' },
    ],
    firstA.shared,
  )
  expect(projectedB).toEqual([
    { id: 'default', name: 'Default' },
    { id: 'device', name: 'Device' },
    { id: 'milence', name: 'Milence', emoji: '💼', language: 'nl-NL' },
  ])

  // Machine B explicitly removes Milence -> records a null deletion tombstone.
  const deletedOnB = diffBrowserProfilesToShared({
    before: projectedB,
    after: [
      { id: 'default', name: 'Default' },
      { id: 'device', name: 'Device' },
    ],
    shared: firstA.shared,
    now: 150,
    createChangeId: nextId,
  })
  expect(deletedOnB.changed).toBe(true)
  expect(deletedOnB.shared.entries.find((e) => e.id === 'milence')?.profile).toBeNull()

  // Stale Machine A restarts with `before: null` still holding Milence locally -> does NOT resurrect it!
  const staleRestartA = diffBrowserProfilesToShared({
    before: null,
    after: withWork,
    shared: deletedOnB.shared,
    now: 200,
    createChangeId: nextId,
  })
  expect(staleRestartA.changed).toBe(false)
  expect(projectSharedBrowserProfiles(withWork, staleRestartA.shared)).toEqual([
    { id: 'default', name: 'Default' },
  ])
})

it('converges when one computer stripped a link domain without a new revision', () => {
  const work = (updatedAt: number, linkDomains?: string[]) => ({
    id: 'work',
    profile: { id: 'work', name: 'Work', ...(linkDomains ? { linkDomains } : {}) },
    updatedAt,
    changeId: `work-${updatedAt}`,
  })
  const home = (updatedAt: number, linkDomains?: string[]) => ({
    id: 'home',
    profile: { id: 'home', name: 'Home', ...(linkDomains ? { linkDomains } : {}) },
    updatedAt,
    changeId: `home-${updatedAt}`,
  })
  // B gave the domain to Home and then removed it, while A was offline with the first copy.
  const a = { entries: [work(1, ['example.com'])] }
  const b = mergeSharedBrowserProfiles(
    mergeSharedBrowserProfiles(a, { entries: [home(2, ['example.com'])] }),
    { entries: [home(3)] },
  )
  expect(b.entries.find(({ id }) => id === 'work')?.profile?.linkDomains).toBeUndefined()
  const onA = mergeSharedBrowserProfiles(a, b)
  const onB = mergeSharedBrowserProfiles(b, onA)
  expect(onB).toEqual(onA)
  expect(onA.entries.find(({ id }) => id === 'work')?.profile?.linkDomains).toEqual(['example.com'])
  expect(pendingSharedBrowserProfiles(onA, onB)).toBeUndefined()
})

it('selects only profiles and removals which the other computer does not have', () => {
  const entry = (id: string, updatedAt: number, removed = false) => ({
    id,
    profile: removed ? null : { id, name: id },
    updatedAt,
    changeId: `${id}-${updatedAt}`,
  })
  const local = { entries: [entry('a', 1), entry('b', 5, true), entry('c', 2), entry('d', 1)] }
  const remote = { entries: [entry('a', 1), entry('b', 2), entry('c', 9)] }
  expect(pendingSharedBrowserProfiles(local, remote)?.entries.map(({ id }) => id)).toEqual([
    'b',
    'd',
  ])
})
