import { expect, it, vi } from 'vite-plus/test'
import { grade, live, loadEvaluators } from './run.mjs'
const evaluators = loadEvaluators()

it('grades the offline fixtures and flags a reversed ranking by name', () => {
  expect(grade(evaluators).filter((row) => !row.pass)).toEqual([])
  const regression = { ...evaluators, paths: (...args) => evaluators.paths(...args).toReversed() }
  expect(
    grade(regression)
      .filter((row) => !row.pass)
      .map((row) => row.id),
  ).toEqual(['files/name-before-directory'])
})

it('requires explicit live configuration and grades model responses without executing tools', async () => {
  const request = vi.fn()
  await expect(live(evaluators, {}, request)).rejects.toThrow('DOVO_EVAL_URL')
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce(
    Response.json({ choices: [{ message: { content: 'Recover offline drafts' } }] }),
  )
  request.mockResolvedValueOnce(
    Response.json({ choices: [{ message: { content: '{"action":"unknown"}' } }] }),
  )
  const rows = await live(
    evaluators,
    { DOVO_EVAL_URL: 'http://localhost:9000', DOVO_EVAL_MODEL: 'fixture' },
    request,
  )
  expect(rows.map((row) => row.pass)).toEqual([true, false])
})
