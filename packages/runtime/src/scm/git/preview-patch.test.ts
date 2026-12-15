import { applyPatch } from 'diff'
import { expect, it, vi } from 'vite-plus/test'
import { previewPatch } from './preview-patch.js'

it('generates a patch without blocking the runtime event loop', async () => {
  let ticks = 0
  const timer = setInterval(() => ticks++, 5)
  try {
    const patch = await previewPatch('file.txt', 'before\n', 'after\n')
    expect(patch).toContain('-before')
    expect(patch).toContain('+after')
    expect(ticks).toBeGreaterThan(0)
  } finally {
    clearInterval(timer)
  }
})

it('bounds concurrent work and keeps complete text as a fallback', async () => {
  const before = Array.from({ length: 10000 }, (_, index) => `before ${index}\n`).join('')
  const after = Array.from({ length: 10000 }, (_, index) => `after ${index}\n`).join('')
  const first = previewPatch('a', before, after)
  const second = previewPatch('b', before, after)
  expect(await previewPatch('c', before, after)).toBeUndefined()
  await Promise.all([first, second])
})

it('runs when the parent was launched with module input mode', async () => {
  process.execArgv.push('--input-type=module')
  try {
    expect(await previewPatch('file.txt', 'old\n', 'new\n')).toContain('+new')
  } finally {
    process.execArgv.pop()
  }
})

it('resolves queued jobs with undefined when worker creation fails', async () => {
  vi.resetModules()
  const fresh = await import('./preview-patch.js')
  process.execArgv.push('--definitely-invalid-dovo-worker-flag')
  try {
    expect(await fresh.previewPatch('file.txt', 'old\n', 'new\n')).toBeUndefined()
  } finally {
    process.execArgv.pop()
  }
})

it('preserves exact hunk line numbers and applyability after trimming large unchanged edges', async () => {
  const lines = Array.from({ length: 400 }, (_, i) => `export const entry_${i} = ${i};`)
  const before = `${lines.join('\n')}\n`
  const middleEdited = [...lines]
  middleEdited[200] = 'export const entry_200 = 999;'
  middleEdited.splice(201, 0, 'export const addedLine = true;')
  const afterMiddle = `${middleEdited.join('\n')}\n`
  const patchMiddle = await previewPatch('src/big.ts', before, afterMiddle)
  expect(patchMiddle).toContain('@@ -197,9 +197,10 @@')
  expect(applyPatch(before, patchMiddle!)).toBe(afterMiddle)

  // Missing trailing newline on the changed side must not lose the no-newline marker.
  const withoutTrailingNewline = before.slice(0, -1)
  const patchNewline = await previewPatch('src/big.ts', before, withoutTrailingNewline)
  expect(patchNewline).toContain('\\ No newline at end of file')
  expect(applyPatch(before, patchNewline!)).toBe(withoutTrailingNewline)
})
