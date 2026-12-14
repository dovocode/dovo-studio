import { it, expect } from 'vite-plus/test'
import { mobileLinks, mobileReplica } from './browser-bookmark-replica'
import type { BrowserTab } from './browser-state'
const page = { title: 'Home', url: 'https://home.test/' }
const work = {
  ...page,
  kind: 'local',
  id: 'local',
  profileId: 'device',
  visitedAt: 1,
} satisfies BrowserTab
const other = { ...work, id: 'other', profileId: 'other' }
const remote = {
  ...work,
  kind: 'remote',
  id: 'computer',
  runtimeId: 'computer',
} satisfies BrowserTab
const tabs = [work, other, remote]
it('applies only the requested local profile, keeps identity and does not import tab metadata', () => {
  expect(mobileLinks(tabs, 'device')).toEqual([page])
  const next = mobileReplica(
    tabs,
    'device',
    [page],
    [
      { ...page, folder: 'Work' },
      { url: 'http://lan.test', title: 'New' },
    ],
    () => 'add',
  )
  expect(next).toEqual([
    { ...work, folder: 'Work' },
    other,
    remote,
    {
      kind: 'local',
      profileId: 'device',
      url: 'http://lan.test/',
      title: 'New',
      id: 'add',
      visitedAt: 0,
    },
  ])
  expect(mobileReplica(tabs, 'device', [page], [], () => 'unused')).toEqual([other, remote])
})
it('refuses late replies, unsafe links, private targets and over-limit imports without truncation', () => {
  expect(() => mobileReplica(tabs, 'device', [], [], () => '')).toThrow(/changed/)
  expect(() =>
    mobileReplica(tabs, 'device', [page], [{ ...page, url: 'file:///test' }], () => ''),
  ).toThrow(/invalid/)
  expect(() =>
    mobileReplica(tabs, 'private-00000000-0000-4000-8000-000000000001', [], [], () => ''),
  ).toThrow(/Private/)
  expect(() =>
    mobileReplica(
      tabs,
      'device',
      [page],
      Array.from({ length: 99 }, (_, i) => ({ ...page, url: 'https://test/' + i })),
      () => '',
    ),
  ).toThrow(/100 bookmark/)
  expect(tabs).toEqual([work, other, remote])
})
