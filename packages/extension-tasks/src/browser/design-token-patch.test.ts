import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { decodeResult, visualTokenPatchSchema, type BrowserElement } from '@dovo/protocol'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  designPatch,
  designPatchText,
  mergeDesignText,
  stepDesignValue,
} from './design-token-patch'
import { DesignTokenFields } from './design-token-popover'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))

const element: BrowserElement = {
  selector: 'main > button.primary',
  tag: 'button',
  text: 'Pay now',
  label: '',
  rect: { x: 0, y: 0, width: 120, height: 32 },
  computedCss: {
    padding: '8px 12px',
    gap: 'normal',
    fontWeight: '900',
    opacity: '0.3',
    color: 'rgb(0, 0, 0)',
  },
  sourceLocation: { file: 'src/pay.tsx', line: 42, framework: 'react' },
}

describe('style steps', () => {
  it('moves every side of a padding and never below zero', () => {
    expect(stepDesignValue('padding', '8px 12px', 1)).toBe('12px 16px')
    expect(stepDesignValue('padding', '2px 12px', -1)).toBe('0px 8px')
  })

  it('starts from zero when the page has no number', () => {
    expect(stepDesignValue('gap', 'normal', 1)).toBe('4px')
  })

  it('keeps weight and opacity inside their valid range', () => {
    expect(stepDesignValue('fontWeight', '900', 1)).toBe('900')
    expect(stepDesignValue('opacity', '0.3', -1)).toBe('0.2')
    expect(stepDesignValue('opacity', '1', 1)).toBe('1')
  })

  it('leaves a color alone', () => {
    expect(stepDesignValue('color', 'rgb(0, 0, 0)', 1)).toBe('rgb(0, 0, 0)')
  })
})

describe('style request', () => {
  it('asks for nothing until a value or a token changes', () => {
    expect(designPatch(element, {})).toBeNull()
    expect(designPatch(element, { padding: { value: '8px 12px', token: '' } })).toBeNull()
    expect(designPatch(element, { padding: { value: '  ', token: '' } })).toBeNull()
  })

  it('names the source line, the old value, the new value and the token', () => {
    const patch = designPatch(element, {
      padding: { value: '12px 16px', token: '--space-3' },
      color: { value: 'rgb(0, 0, 0)', token: '--ink-primary' },
    })
    expect(decodeResult(visualTokenPatchSchema, patch).success).toBe(true)
    expect(patch && designPatchText(patch)).toBe(
      [
        'Change these styles in src/pay.tsx:42:',
        '- padding: 8px 12px to 12px 16px (use the token --space-3)',
        '- color: rgb(0, 0, 0) to rgb(0, 0, 0) (use the token --ink-primary)',
      ].join('\n'),
    )
  })

  it('points at the selector when the page has no source location', () => {
    const patch = designPatch(
      { ...element, sourceLocation: undefined },
      { fontSize: { value: '15px', token: '' } },
    )
    expect(patch && designPatchText(patch)).toBe(
      'Change these styles in the source of main > button.primary:\n- fontSize: not set to 15px',
    )
  })

  it('replaces its own earlier text and keeps what the person wrote', () => {
    const first = mergeDesignText('Make it calmer.', '', 'padding $& one')
    expect(first).toBe('Make it calmer.\n\npadding $& one')
    expect(mergeDesignText(first, 'padding $& one', 'padding $& two')).toBe(
      'Make it calmer.\n\npadding $& two',
    )
    expect(mergeDesignText('Rewritten', 'padding $& one', 'padding two')).toBe(
      'Rewritten\n\npadding two',
    )
  })
})

it('shows the edited value in the sample and names each control', () => {
  const html = renderToStaticMarkup(
    createElement(DesignTokenFields, {
      element,
      edits: { padding: { value: '20px', token: '' } },
      onChange: () => {},
    }),
  )
  expect(html).toContain('padding:20px')
  expect(html).toContain('aria-label="Increase Padding"')
  expect(html).toContain('aria-label="Token for Text color"')
  expect(html).not.toContain('aria-label="Increase Text color"')
})
