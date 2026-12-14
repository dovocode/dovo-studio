import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { BrowserBridge, BrowserCommand } from '@dovo/protocol'

vi.mock('@dovo/studio-ui', () => ({
  Button: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
    createElement('button', props, children),
  Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? createElement('div', { 'data-dialog': 'open' }, children) : null,
  DialogContent: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) =>
    createElement('div', { role: 'dialog', ...props }, children),
  DialogTitle: ({ children }: { children?: ReactNode }) => createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: ReactNode }) => createElement('p', null, children),
  Input: (props: Record<string, unknown>) => createElement('input', props),
}))

import {
  BrowserPayment,
  browserPaymentOrigin,
  buildPaymentFillFields,
  safePaymentErrorMessage,
  submitOneShotPaymentFill,
} from '../../../packages/extension-tasks/src/browser/browser-payment.js'

const TEST_URL = 'https://shop.example.test/checkout'
const TEST_CARD_NAME = 'Alex Example'
const TEST_CARD_NUMBER = '4000 0000 0000 0002'
const TEST_CARD_EXP = '12/30'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('BrowserPayment dialog rendering', () => {
  it('renders only the 5 non-CVV fields with masked card input, autoComplete=off, exact HTTPS origin, and no CVV input', () => {
    const browser: BrowserBridge = vi.fn<BrowserBridge>(async () => undefined)
    const html = renderToStaticMarkup(
      createElement(BrowserPayment, {
        browser,
        tabKey: 'tab-1',
        url: TEST_URL,
        profileId: 'default',
        revision: 3,
        open: true,
        onClose: () => {},
      }),
    )

    expect(html).toContain('Fill payment details')
    expect(html).toContain('https://shop.example.test')
    expect(html).toContain('Name on card')
    expect(html).toContain('Card number')
    expect(html).toContain('Expiration (MM/YY)')
    expect(html).toContain('Expiration month')
    expect(html).toContain('Expiration year')
    expect(html).toContain('Security code (CVV/CVC) is intentionally excluded')
    expect(html).toContain('Fill visible fields once')
    expect(html).not.toContain('cc-csc')

    const inputs = html.match(/<input\b[^>]*>/g) ?? []
    expect(inputs).toHaveLength(5)
    for (const input of inputs) {
      expect(input).toContain('autoComplete="off"')
      expect(input).toContain('spellCheck="false"')
    }
    expect(inputs[1]).toContain('type="password"')
    expect(html).toContain('disabled=""')
  })

  it('blocks non-HTTPS URLs (including localhost HTTP) in the dialog without crashing', () => {
    const browser: BrowserBridge = vi.fn<BrowserBridge>(async () => undefined)
    const html = renderToStaticMarkup(
      createElement(BrowserPayment, {
        browser,
        tabKey: 'tab-1',
        url: 'http://localhost:3000/checkout',
        profileId: 'default',
        revision: 1,
        open: true,
        onClose: () => {},
      }),
    )

    expect(html).toContain('Payment autofill is only available on HTTPS pages')
    expect(html).not.toContain('http://localhost:3000')
    const inputs = html.match(/<input\b[^>]*>/g) ?? []
    expect(inputs).toHaveLength(5)
    for (const input of inputs) {
      expect(input).toContain('disabled=""')
    }
  })

  it('renders nothing when closed', () => {
    const browser: BrowserBridge = vi.fn<BrowserBridge>(async () => undefined)
    const html = renderToStaticMarkup(
      createElement(BrowserPayment, {
        browser,
        tabKey: 'tab-1',
        url: TEST_URL,
        profileId: 'default',
        revision: 3,
        open: false,
        onClose: () => {},
      }),
    )
    expect(html).toBe('')
  })
})

describe('submitOneShotPaymentFill & helpers', () => {
  it('enforces exact HTTPS origin and builds ordered non-empty fields without CVV', () => {
    expect(browserPaymentOrigin(TEST_URL)).toBe('https://shop.example.test')
    expect(browserPaymentOrigin('http://localhost:3000/checkout')).toBeUndefined()
    expect(browserPaymentOrigin('https://user:pass@shop.example.test/checkout')).toBeUndefined()

    expect(
      buildPaymentFillFields({
        'cc-exp': ` ${TEST_CARD_EXP} `,
        'cc-name': ` ${TEST_CARD_NAME} `,
        'cc-number': '   ',
      }),
    ).toEqual([
      { field: 'cc-name', value: TEST_CARD_NAME },
      { field: 'cc-exp', value: TEST_CARD_EXP },
    ])
  })

  it('sends typed fill-payment action via BrowserBridge, signals one-shot clear, and never logs', async () => {
    const consoleLog = vi.spyOn(console, 'log')
    const consoleWarn = vi.spyOn(console, 'warn')
    const consoleError = vi.spyOn(console, 'error')
    const calls: BrowserCommand[] = []
    const browser: BrowserBridge = async (command) => {
      calls.push(command)
      return {
        url: TEST_URL,
        back: false,
        forward: false,
        filledFields: 3,
      }
    }

    const outcome = await submitOneShotPaymentFill({
      browser,
      tabKey: 'tab-pay',
      url: TEST_URL,
      profileId: 'default',
      revision: 7,
      values: {
        'cc-name': ` ${TEST_CARD_NAME} `,
        'cc-number': ` ${TEST_CARD_NUMBER} `,
        'cc-exp': TEST_CARD_EXP,
      },
    })

    expect(calls).toEqual([
      {
        action: 'fill-payment',
        key: 'tab-pay',
        url: TEST_URL,
        profileId: 'default',
        revision: 7,
        fields: [
          { field: 'cc-name', value: TEST_CARD_NAME },
          { field: 'cc-number', value: TEST_CARD_NUMBER },
          { field: 'cc-exp', value: TEST_CARD_EXP },
        ],
      },
    ])
    expect(outcome.filledFields).toBe(3)
    expect(outcome.shouldClear).toBe(true)
    expect(outcome.message).toContain('Filled 3 visible fields on https://shop.example.test')
    expect(outcome.message).not.toContain(TEST_CARD_NUMBER)
    expect(outcome.message).not.toContain(TEST_CARD_NAME)
    expect(consoleLog).not.toHaveBeenCalled()
    expect(consoleWarn).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('refuses to call BrowserBridge on non-HTTPS URLs or empty inputs', async () => {
    const browser = vi.fn<BrowserBridge>(async () => ({
      url: 'http://localhost:3000/checkout',
      back: false,
      forward: false,
      filledFields: 1,
    }))

    const blockedHttp = await submitOneShotPaymentFill({
      browser,
      tabKey: 'tab-pay',
      url: 'http://localhost:3000/checkout',
      profileId: 'default',
      revision: 1,
      values: { 'cc-number': TEST_CARD_NUMBER },
    })
    expect(browser).not.toHaveBeenCalled()
    expect(blockedHttp.shouldClear).toBe(true)
    expect(blockedHttp.message).toMatch(/HTTPS/i)

    const emptyFields = await submitOneShotPaymentFill({
      browser,
      tabKey: 'tab-pay',
      url: TEST_URL,
      profileId: 'default',
      revision: 1,
      values: { 'cc-number': '   ' },
    })
    expect(browser).not.toHaveBeenCalled()
    expect(emptyFields.shouldClear).toBe(false)
  })

  it('redacts any error message that echoes an entered payment value and clears state', async () => {
    const browser: BrowserBridge = async () => {
      throw new Error(`Unexpected failure for 4000000000000002`)
    }

    const outcome = await submitOneShotPaymentFill({
      browser,
      tabKey: 'tab-pay',
      url: TEST_URL,
      profileId: 'default',
      revision: 2,
      values: { 'cc-number': TEST_CARD_NUMBER },
    })

    expect(outcome.shouldClear).toBe(true)
    expect(outcome.message).toMatch(/Could not fill payment details/i)
    expect(outcome.message).not.toContain('4000000000000002')
    expect(safePaymentErrorMessage(new Error(`Leak ${TEST_CARD_NAME}`), [TEST_CARD_NAME])).toMatch(
      /Could not fill payment details/i,
    )
    expect(
      safePaymentErrorMessage(new Error('The page changed before filling.'), [TEST_CARD_NUMBER]),
    ).toBe('The page changed before filling.')
  })

  it('never uses persistent browser storage, logging, or form submission in browser-payment.tsx', () => {
    const source = readFileSync(
      fileURLToPath(
        new URL(
          '../../../packages/extension-tasks/src/browser/browser-payment.tsx',
          import.meta.url,
        ),
      ),
      'utf8',
    )
    expect(source).not.toMatch(/\bconsole\./)
    expect(source).not.toMatch(/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/)
    expect(source).not.toMatch(/\.submit\s*\(|requestSubmit\s*\(/)
    expect(source).not.toMatch(/cc-csc/)
  })
})
