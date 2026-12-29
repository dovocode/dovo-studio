import { describe, expect, it } from 'vite-plus/test'
import { formatModelOptionDetails, hasCollidingModelNames } from './composer-model-picker'

describe('ComposerModelPicker long model names and accessibility (#32)', () => {
  it('detects two long model names differing only in the last word', () => {
    const colliding = [
      'Claude Opus 4.6 Extended Thinking Preview',
      'Claude Opus 4.6 Extended Thinking Stable',
    ]
    expect(hasCollidingModelNames(colliding)).toBe(true)
    expect(hasCollidingModelNames(['Sonnet 4.5', 'Opus 4.6', 'Gemini 2.5 Pro'])).toBe(false)
  })

  it('combines provider, default status, selected effort, and fast mode in accessible details', () => {
    expect(
      formatModelOptionDetails({
        provider: 'Claude',
        isDefault: true,
        selected: true,
        effort: 'xhigh',
        fast: true,
      }),
    ).toBe('Claude, Default, Effort: xhigh, Fast')

    // Unselected options still report provider without claiming selected effort
    expect(
      formatModelOptionDetails({
        provider: 'Claude',
        isDefault: false,
        selected: false,
        effort: 'xhigh',
        fast: true,
      }),
    ).toBe('Claude')
  })
})
