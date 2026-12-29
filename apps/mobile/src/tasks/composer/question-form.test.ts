import { describe, expect, it } from 'vite-plus/test'
import type { AgentQuestion } from '@dovo/protocol'
import { computeQuestionFormHeights, countAnsweredQuestions } from './question-layout'

describe('QuestionForm layout and progress (#11)', () => {
  it('bounds prompt height below body height on 390x844 and 1280x720 with large text and keyboard', () => {
    const viewports = [
      { windowHeight: 844, keyboardHeight: 0, fontScale: 1 },
      { windowHeight: 844, keyboardHeight: 310, fontScale: 1.5 },
      { windowHeight: 720, keyboardHeight: 0, fontScale: 1 },
      { windowHeight: 720, keyboardHeight: 240, fontScale: 1.6 },
    ]
    for (const vp of viewports) {
      const heights = computeQuestionFormHeights(vp)
      // Long 20-line prompt scrolls independently instead of filling the form
      expect(heights.promptMaxHeight).toBeLessThanOrEqual(136)
      expect(heights.promptMaxHeight).toBeGreaterThanOrEqual(64)
      // At least 96 px remains inside body below prompt for the first choice
      expect(heights.bodyMaxHeight - heights.promptMaxHeight).toBeGreaterThanOrEqual(96)
      // Options area is independently bounded and scrollable at large text sizes
      expect(heights.optionsMaxHeight).toBeGreaterThanOrEqual(112)
      expect(heights.optionsMaxHeight).toBeLessThanOrEqual(260)
    }
  })

  it('tracks answered question progress across options, custom text, references, and attachments', () => {
    const questions = [
      {
        id: 'q1',
        header: 'Env',
        question: 'Pick target',
        required: true,
        options: [],
        custom: true,
      },
      {
        id: 'q2',
        header: 'Mode',
        question: 'Pick mode',
        required: true,
        options: [],
        custom: true,
      },
      {
        id: 'q3',
        header: 'Secret',
        question: 'Token',
        required: true,
        options: [],
        custom: true,
        secret: true,
      },
    ] as unknown as AgentQuestion[]

    expect(
      countAnsweredQuestions(
        questions,
        {
          q1: { selected: [], text: '' },
          q2: { selected: [], text: '' },
          q3: { selected: [], text: '' },
        },
        {},
        {},
      ),
    ).toBe(0)

    expect(
      countAnsweredQuestions(
        questions,
        {
          q1: { selected: ['prod'], text: '' },
          q2: { selected: [], text: 'custom' },
          q3: { selected: [], text: '' },
        },
        {},
        { q3: { provider: 'onepassword', reference: 'op://vault/item/field' } as never },
      ),
    ).toBe(3)
  })
})
