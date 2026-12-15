import { expect, it } from 'vite-plus/test'
import { createFilePreview } from './file-preview'

it('computes complete compact diffs off-thread only when requested', async () => {
  const contents = { old: Buffer.from('old\n'), next: Buffer.from('new\n') }
  const metadata = {
    before: { hash: 'old', size: contents.old.length, mode: '100644' },
    after: { hash: 'next', size: contents.next.length, mode: '100644' },
  }
  const read = async (hash: string) => (hash === 'old' ? contents.old : contents.next)
  const preview = await createFilePreview('file.txt', metadata, read, false, true)
  expect(preview.patch).toContain('-old')
  expect(preview.patch).toContain('+new')
  expect((await createFilePreview('file.txt', metadata, read)).patch).toBeUndefined()
})

it('does not read oversized images and reports the saved size instead', async () => {
  let reads = 0
  const result = await createFilePreview(
    'large.png',
    { after: { hash: 'saved', size: 20 * 1024 * 1024, mode: '100644' } },
    async () => {
      reads++
      return Buffer.alloc(0)
    },
  )
  expect(reads).toBe(0)
  expect(result.after).toMatchObject({ kind: 'binary', size: 20 * 1024 * 1024 })
  expect(result.after?.notice).toContain('saved in full')
})
it('keeps UTF-8 prefix previews readable without inventing replacement characters', async () => {
  const text = Buffer.from('hello 🌍')
  const result = await createFilePreview(
    'text.txt',
    { before: { hash: 'old', size: text.length, mode: '100644' } },
    async () => text.subarray(0, text.length - 1),
  )
  expect(result.before).toMatchObject({ kind: 'text', text: 'hello ', truncated: true })
  expect(result.after).toBeUndefined()
})
it('classifies invalid UTF-8 as binary and exposes thumbnail decoder failures', async () => {
  const metadata = { after: { hash: 'saved', size: 2, mode: '100644' } }
  expect(
    await createFilePreview('binary.dat', metadata, async () => Buffer.from([0xff, 0xff])),
  ).toMatchObject({ after: { kind: 'binary' } })
  const result = await createFilePreview('broken.png', metadata, async () => Buffer.from([1, 2]))
  expect(result.after?.notice).toContain('Thumbnail unavailable')
})

it('decodes GBK and GB18030 in a diff without emitting a partial character at the preview limit', async () => {
  const before = Buffer.from('d6d0cec4', 'hex')
  const after = Buffer.from('d6d0cec49439fc36', 'hex')
  const metadata = {
    before: { hash: 'old', size: before.length, mode: '100644' },
    after: { hash: 'new', size: after.length, mode: '100644' },
  }
  const read = async (hash: string) => (hash === 'old' ? before : after)
  const full = await createFilePreview('source.txt', metadata, read, true, true)
  expect(full.before).toMatchObject({ kind: 'text', text: '中文' })
  expect(full.after).toMatchObject({ kind: 'text', text: '中文😀' })
  expect(full.patch).toContain('+中文😀')
  const prefix = await createFilePreview('source.txt', metadata, async (hash) =>
    hash === 'old' ? before : after.subarray(0, 7),
  )
  expect(prefix.after).toMatchObject({ kind: 'text', text: '中文', truncated: true })
})

it('loads complete larger text only on request and rejects an incomplete full read', async () => {
  const text = Buffer.from('source line\n'.repeat(20000) + 'change past the compact prefix\n')
  const metadata = { after: { hash: 'saved', size: text.length, mode: '100644' } }
  const read = async (_hash: string, limit: number) => text.subarray(0, limit)
  expect((await createFilePreview('large.ts', metadata, read)).after).toMatchObject({
    truncated: true,
  })
  const full = await createFilePreview('large.ts', metadata, read, true, true)
  expect(full.after).toMatchObject({ truncated: false, text: text.toString() })
  expect(full.patch).toContain('+change past the compact prefix')
  await expect(
    createFilePreview('large.ts', metadata, async () => text.subarray(0, 100), true),
  ).rejects.toThrow('changed while loading')
})

it('enforces the expanded diff byte budget before reading oversized contents', async () => {
  let reads = 0
  await expect(
    createFilePreview(
      'huge.ts',
      {
        after: { hash: 'saved', size: 8 * 1024 * 1024 + 1, mode: '100644' },
      },
      async () => {
        reads++
        return Buffer.alloc(0)
      },
      true,
    ),
  ).rejects.toMatchObject({ status: 413 })
  expect(reads).toBe(0)
  const bytes = Buffer.alloc(8 * 1024 * 1024, 'x')
  expect(
    (
      await createFilePreview(
        'boundary.txt',
        {
          after: { hash: 'saved', size: bytes.length, mode: '100644' },
        },
        async () => bytes,
        true,
      )
    ).after?.truncated,
  ).toBe(false)
})

it('serves compact patch-only diffs up to 2 MB without sending large raw text bodies', async () => {
  const base = Array.from({ length: 2500 }, (_, i) => `export const value_${i} = ${i}\n`).join('')
  const next = base.replace('export const value_1200 = 1200', 'export const value_1200 = 9999')
  const beforeBytes = Buffer.from(base)
  const afterBytes = Buffer.from(next)
  expect(beforeBytes.length).toBeGreaterThan(64 * 1024)
  expect(afterBytes.length).toBeLessThan(2 * 1024 * 1024)
  const metadata = {
    before: { hash: 'old', size: beforeBytes.length, mode: '100644' },
    after: { hash: 'next', size: afterBytes.length, mode: '100644' },
  }
  const read = async (hash: string, limit: number) =>
    (hash === 'old' ? beforeBytes : afterBytes).subarray(0, limit)
  const patchOnly = await createFilePreview('large.ts', metadata, read, false, false, {
    patchOnly: true,
  })
  expect(patchOnly.before).toEqual({ kind: 'text', size: beforeBytes.length, truncated: false })
  expect(patchOnly.after).toEqual({ kind: 'text', size: afterBytes.length, truncated: false })
  expect(patchOnly.before?.text).toBeUndefined()
  expect(patchOnly.after?.text).toBeUndefined()
  expect(patchOnly.patch).toContain('-export const value_1200 = 1200')
  expect(patchOnly.patch).toContain('+export const value_1200 = 9999')
  expect(patchOnly.patch!.length).toBeLessThan(2048)

  // Files larger than 2 MB per side fall back cleanly to the compact 64 KB prefix instead of throwing 413.
  const huge = Buffer.alloc(2 * 1024 * 1024 + 1024, 'a')
  const overLimit = await createFilePreview(
    'over.ts',
    { after: { hash: 'huge', size: huge.length, mode: '100644' } },
    async (_hash, limit) => huge.subarray(0, limit),
    false,
    false,
    { patchOnly: true },
  )
  expect(overLimit.after).toMatchObject({ kind: 'text', size: huge.length, truncated: true })
  expect(overLimit.after?.text?.length).toBe(64 * 1024)
  expect(overLimit.patch).toBeUndefined()
})

it('uses native blob patches when available and normalizes path headers', async () => {
  const before = Buffer.from('a\n'.repeat(40000))
  const after = Buffer.from('a\n'.repeat(39999) + 'b\n')
  let calledWith: [string, string] | undefined
  const result = await createFilePreview(
    'src/app.ts',
    {
      before: { hash: '1111111', size: before.length, mode: '100644' },
      after: { hash: '2222222', size: after.length, mode: '100644' },
    },
    async (hash, limit) => (hash === '1111111' ? before : after).subarray(0, limit),
    false,
    false,
    {
      patchOnly: true,
      nativePatch: async (h1, h2) => {
        calledWith = [h1, h2]
        return `diff --git a/${h1} b/${h2}\n--- a/${h1}\n+++ b/${h2}\n@@ -39999,2 +39999,2 @@\n a\n-a\n+b\n`
      },
    },
  )
  expect(calledWith).toEqual(['1111111', '2222222'])
  expect(result.patch).toBe(
    '--- a/src/app.ts\n+++ b/src/app.ts\n@@ -39999,2 +39999,2 @@\n a\n-a\n+b\n',
  )
  expect(result.before?.text).toBeUndefined()
  expect(result.after?.text).toBeUndefined()
})

it('uses nativeWorkingPatch for working UTF-8 diffs and falls back cleanly when unavailable', async () => {
  const before = Buffer.from('a\n'.repeat(40000))
  const after = Buffer.from('a\n'.repeat(39999) + 'b\n')
  const metadata = {
    before: { hash: '1111111', size: before.length, mode: '100644' },
    after: { hash: 'working', size: after.length, mode: '100644' },
  }
  const read = async (hash: string, limit: number) =>
    (hash === '1111111' ? before : after).subarray(0, limit)
  let called = 0
  const native = await createFilePreview('src/work.ts', metadata, read, false, false, {
    patchOnly: true,
    nativeWorkingPatch: async () => {
      called++
      return 'diff --git a/src/work.ts b/src/work.ts\n--- a/src/work.ts\n+++ b/src/work.ts\n@@ -39999,2 +39999,2 @@\n a\n-a\n+b\n'
    },
  })
  expect(called).toBe(1)
  expect(native.patch).toBe(
    '--- a/src/work.ts\n+++ b/src/work.ts\n@@ -39999,2 +39999,2 @@\n a\n-a\n+b\n',
  )
  const fallback = await createFilePreview('src/work.ts', metadata, read, false, false, {
    patchOnly: true,
    nativeWorkingPatch: async () => undefined,
  })
  expect(fallback.patch).toContain('-a\n+b\n')
})
