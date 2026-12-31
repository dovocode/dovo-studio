import { expect, it, vi } from 'vite-plus/test'
import { HttpError } from '../errors.js'
import { browserBatchNeedsWrite, runBrowserBatch } from './agent-browser-batch.js'

it('identifies read-only vs write browser batches accurately', () => {
  expect(
    browserBatchNeedsWrite(
      [{ action: 'snapshot' }, { action: 'elements' }, { action: 'logs' }],
      false,
    ),
  ).toBe(false)
  expect(browserBatchNeedsWrite([{ action: 'close' }], true)).toBe(false)
  expect(browserBatchNeedsWrite([{ action: 'close' }], false)).toBe(true)
  expect(
    browserBatchNeedsWrite([{ action: 'snapshot' }, { action: 'click', selector: 'button' }], true),
  ).toBe(true)
  expect(
    browserBatchNeedsWrite([{ action: 'upload', selector: '#file', paths: ['a.txt'] }], true),
  ).toBe(true)
  expect(browserBatchNeedsWrite([{ action: 'dialog', accept: true }], true)).toBe(true)
  expect(browserBatchNeedsWrite([{ action: 'type', text: 'abc' }], true)).toBe(true)
  expect(browserBatchNeedsWrite([{ action: 'viewport', width: 800, height: 600 }], true)).toBe(true)
})

it('runs sequential browser steps, re-authorizes each step, and preserves partial progress on error', async () => {
  const authorize = vi.fn<() => void>()
  const seen: string[] = []
  const okResult = await runBrowserBatch(
    [
      { action: 'fill', selector: '#name', text: 'Dominic' },
      { action: 'click', selector: 'button' },
      { action: 'snapshot' },
    ],
    async (step) => {
      seen.push(step.action)
      if (step.action === 'snapshot')
        return { ok: true, url: 'https://example.test/done', snapshot: '- heading "Done"' }
      return { ok: true, url: 'https://example.test/form' }
    },
    authorize,
  )
  expect(authorize).toHaveBeenCalledTimes(3)
  expect(seen).toEqual(['fill', 'click', 'snapshot'])
  expect(okResult).toMatchObject({
    ok: true,
    url: 'https://example.test/done',
    snapshot: '- heading "Done"',
    batch: {
      completed: true,
      completedSteps: 3,
      totalSteps: 3,
    },
  })

  // Interaction error stops the batch and returns prior observation + failing step index
  const partial = await runBrowserBatch(
    [
      { action: 'fill', selector: '#name', text: 'Dominic' },
      { action: 'click', selector: '#missing' },
      { action: 'snapshot' },
    ],
    async (step) => {
      if (step.action === 'click') throw new HttpError(400, 'Expected one element; found 0.')
      return { ok: true, url: 'https://example.test/form', title: 'Form' }
    },
    () => {},
  )
  expect(partial).toMatchObject({
    ok: true,
    url: 'https://example.test/form',
    title: 'Form',
    batch: {
      completed: false,
      completedSteps: 1,
      totalSteps: 3,
      failedStep: 1,
      error: 'Expected one element; found 0.',
    },
  })

  // Auth/permission failures rethrow immediately rather than being wrapped in a partial batch result
  await expect(
    runBrowserBatch(
      [{ action: 'snapshot' }],
      async () => {
        throw new HttpError(403, 'Denied')
      },
      () => {},
    ),
  ).rejects.toThrow('Denied')
})
