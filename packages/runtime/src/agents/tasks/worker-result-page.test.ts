import { expect, it } from 'vite-plus/test'
import { workerResultPage } from './worker-result-page.js'

const reply = (letter: string) => letter.repeat(30_000)

it('pages one reply under one revision', () => {
  const first = workerResultPage(reply('A'))
  expect(first).toMatchObject({ resultTruncated: true, nextOffset: 20_000 })
  const second = workerResultPage(reply('A'), {
    offset: first.nextOffset,
    resultRevision: first.resultRevision,
  })
  expect(second).toMatchObject({ resultTruncated: false, resultRevision: first.resultRevision })
  expect(`${first.result}${second.result}`).toBe(reply('A'))
})

it('restarts instead of joining a newer reply of the same length', () => {
  const first = workerResultPage(reply('A'))
  const next = { offset: first.nextOffset, resultRevision: first.resultRevision }
  const changed = workerResultPage(reply('B'), next)
  expect(changed).toMatchObject({ result: undefined, resultChanged: true, nextOffset: 0 })
  expect(workerResultPage(reply('B'), { offset: 0 }).resultRevision).toBe(changed.resultRevision)
  expect(workerResultPage(undefined, next)).toMatchObject({
    result: undefined,
    resultChanged: true,
  })
})
