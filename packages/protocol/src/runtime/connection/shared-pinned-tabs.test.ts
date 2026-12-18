import { expect, it } from 'vite-plus/test'
import {
  activeSharedPinnedTabs,
  emptySharedPinnedTabs,
  mergeSharedPinnedTabs,
  sharedPinnedTabsIssue,
} from './shared-pinned-tabs.js'

it('merges pinned and unpinned entries deterministically using last-write-wins', () => {
  const first = {
    entries: [
      {
        url: 'https://github.com/dovocode/dovo-studio',
        pinned: true,
        profileName: 'Work',
        updatedAt: 100,
        changeId: 'a',
      },
      {
        url: 'https://linear.app',
        pinned: true,
        updatedAt: 50,
        changeId: 'b',
      },
    ],
  }
  const second = {
    entries: [
      {
        url: 'https://github.com/dovocode/dovo-studio',
        pinned: false,
        updatedAt: 200,
        changeId: 'c',
      },
      {
        url: 'https://vercel.com/',
        pinned: true,
        updatedAt: 150,
        changeId: 'd',
      },
    ],
  }

  const merged = mergeSharedPinnedTabs(first, second)
  expect(merged).toEqual(mergeSharedPinnedTabs(second, first))
  expect(activeSharedPinnedTabs(merged).map((entry) => entry.url)).toEqual([
    'https://linear.app/',
    'https://vercel.com/',
  ])
  expect(
    merged.entries.find((entry) => entry.url === 'https://github.com/dovocode/dovo-studio')?.pinned,
  ).toBe(false)
})

it('rejects non-http(s) and credential-bearing URLs and caps active and removed counts', () => {
  expect(
    sharedPinnedTabsIssue({
      entries: [{ url: 'javascript:alert(1)', pinned: true, updatedAt: 1, changeId: 'x' }],
    }),
  ).toMatch(/valid http or https/i)
  expect(
    sharedPinnedTabsIssue({
      entries: [
        { url: 'https://user:secret@example.com/', pinned: true, updatedAt: 1, changeId: 'x' },
      ],
    }),
  ).toMatch(/without embedded credentials/i)

  const many = {
    entries: [
      ...Array.from({ length: 120 }, (_, i) => ({
        url: `https://active-${i}.example/`,
        pinned: true,
        updatedAt: i + 1,
        changeId: `a-${i}`,
      })),
      ...Array.from({ length: 240 }, (_, i) => ({
        url: `https://removed-${i}.example/`,
        pinned: false,
        updatedAt: i + 1,
        changeId: `r-${i}`,
      })),
    ],
  }
  const merged = mergeSharedPinnedTabs(emptySharedPinnedTabs(), many)
  expect(activeSharedPinnedTabs(merged)).toHaveLength(100)
  expect(merged.entries.filter((entry) => !entry.pinned)).toHaveLength(200)
  expect(merged.entries.some((entry) => entry.url === 'https://active-119.example/')).toBe(true)
  expect(merged.entries.some((entry) => entry.url === 'https://active-0.example/')).toBe(false)
})

it('deduplicates trailing-slash equivalent URLs using last-write-wins', () => {
  const withoutSlash = {
    entries: [
      {
        url: 'https://github.com/dovocode/dovo-studio',
        pinned: true,
        profileName: 'Work',
        updatedAt: 100,
        changeId: 'a',
      },
    ],
  }
  const withSlash = {
    entries: [
      {
        url: 'https://github.com/dovocode/dovo-studio/',
        pinned: false,
        updatedAt: 200,
        changeId: 'b',
      },
    ],
  }
  const merged = mergeSharedPinnedTabs(withoutSlash, withSlash)
  expect(merged.entries).toHaveLength(1)
  expect(merged.entries[0]?.pinned).toBe(false)
  expect(activeSharedPinnedTabs(merged)).toEqual([])
})
