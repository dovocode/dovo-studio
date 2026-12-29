import { describe, expect, it } from 'vite-plus/test'
import { handleComposerSubmitEvent, resolveComposerSubmitProps } from './composer-submit'

describe('Android TalkBack braille composer submit (#53)', () => {
  it('inserts exactly one newline and retains focus when multiline preference is enabled', () => {
    const props = resolveComposerSubmitProps('newline')
    expect(props).toEqual({
      submitBehavior: 'newline',
      blurOnSubmit: false,
      returnKeyType: 'default',
    })

    const outcome = handleComposerSubmitEvent({
      preference: 'newline',
      text: 'First line',
      selection: { start: 10, end: 10 },
      canSend: true,
    })
    expect(outcome).toEqual({
      kind: 'newline',
      text: 'First line\n',
      selection: { start: 11, end: 11 },
      retainFocus: true,
    })
  })

  it('sends once and retains focus when send-on-submit preference is enabled', () => {
    const props = resolveComposerSubmitProps('send')
    expect(props).toEqual({
      submitBehavior: 'submit',
      blurOnSubmit: false,
      returnKeyType: 'send',
    })

    const outcome = handleComposerSubmitEvent({
      preference: 'send',
      text: 'Run tests',
      selection: { start: 9, end: 9 },
      canSend: true,
    })
    expect(outcome).toEqual({
      kind: 'send',
      retainFocus: true,
    })

    // Empty or non-sendable composer still retains focus cleanly.
    expect(
      handleComposerSubmitEvent({
        preference: 'send',
        text: '',
        canSend: false,
      }),
    ).toEqual({ kind: 'noop', retainFocus: true })
  })
})
