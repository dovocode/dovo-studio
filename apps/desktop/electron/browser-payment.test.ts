import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { browserCommandSchema, decode } from '@dovo/protocol'
import {
  BROWSER_PAYMENT_ISOLATED_WORLD_ID,
  browserPaymentOrigin,
  executeBrowserPaymentFill,
  fillBrowserPayment,
  sanitizePaymentFields,
  type BrowserPaymentFieldEntry,
  type BrowserPaymentFillCommand,
  type BrowserPaymentTargetEntry,
} from './browser-payment.js'

const TEST_URL = 'https://checkout.example.test/pay?session=1'
const TEST_CARD_NAME = 'Alex Example'
const TEST_CARD_NUMBER = '4000 0000 0000 0002'
const TEST_CARD_EXP = '12/30'

type FakeRect = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

type FakeStyle = {
  display: string
  visibility: string
  opacity: string
  pointerEvents: string
}

type FakeInputOptions = {
  autocomplete?: string | null
  type?: string
  value?: string
  readOnly?: boolean
  disabled?: boolean
  matchesDisabled?: boolean
  hiddenAncestor?: boolean
  formAutocomplete?: string
  isConnected?: boolean
  visible?: boolean
  style?: Partial<FakeStyle>
  rect?: Partial<FakeRect>
  obscured?: boolean
  onInput?: () => void
  onSubmit?: () => void
}

type FakeInput = {
  autocomplete: string
  type: string
  value: string
  readOnly: boolean
  disabled: boolean
  isConnected: boolean
  form: {
    autocomplete: string
    getAttribute: (name: string) => string | null
    submit: ReturnType<typeof vi.fn>
    requestSubmit: ReturnType<typeof vi.fn>
  }
  events: string[]
  getAttribute: (name: string) => string | null
  matches: (selector: string) => boolean
  closest: (selector: string) => object | null
  checkVisibility: (options?: object) => boolean
  getBoundingClientRect: () => FakeRect
  dispatchEvent: (event: Event) => boolean
  _style: FakeStyle
  _obscured: boolean
}

function makeFakeInput(options: FakeInputOptions = {}): FakeInput {
  const autocomplete = options.autocomplete === undefined ? 'cc-number' : options.autocomplete
  const submit = vi.fn<() => void>(() => options.onSubmit?.())
  const requestSubmit = vi.fn<() => void>(() => options.onSubmit?.())
  const rect: FakeRect = {
    left: 20,
    top: 20,
    right: 220,
    bottom: 52,
    width: 200,
    height: 32,
    ...options.rect,
  }
  const style: FakeStyle = {
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    pointerEvents: 'auto',
    ...options.style,
  }
  const input: FakeInput = {
    autocomplete: autocomplete ?? '',
    type: options.type ?? 'text',
    value: options.value ?? '',
    readOnly: options.readOnly ?? false,
    disabled: options.disabled ?? false,
    isConnected: options.isConnected ?? true,
    form: {
      autocomplete: options.formAutocomplete ?? 'on',
      getAttribute: (name) =>
        name === 'autocomplete' && options.formAutocomplete !== undefined
          ? options.formAutocomplete
          : null,
      submit,
      requestSubmit,
    },
    events: [],
    getAttribute: (name) => (name === 'autocomplete' ? autocomplete : null),
    matches: (selector) =>
      selector === ':disabled' && Boolean(options.disabled || options.matchesDisabled),
    closest: (selector) =>
      selector.includes('hidden') && options.hiddenAncestor ? { hidden: true } : null,
    checkVisibility: () => options.visible ?? true,
    getBoundingClientRect: () => rect,
    dispatchEvent: (event) => {
      input.events.push(event.type)
      if (event.type === 'input') options.onInput?.()
      return true
    },
    _style: style,
    _obscured: options.obscured ?? false,
  }
  return input
}

function makePageContext({
  href = TEST_URL,
  isTop = true,
  isSecureContext = true,
  inputs = [] as FakeInput[],
}: {
  href?: string
  isTop?: boolean
  isSecureContext?: boolean
  inputs?: FakeInput[]
}) {
  const parsed = new URL(href)
  const locationObj = {
    href: parsed.href,
    origin: parsed.origin,
    protocol: parsed.protocol,
  }
  const topWindow = {}
  const currentWindow = isTop ? topWindow : {}
  const decoy = { overlay: true }

  const context = {
    window: Object.assign(currentWindow, { top: topWindow }),
    isSecureContext,
    location: locationObj,
    innerWidth: 1024,
    innerHeight: 768,
    URL,
    Event,
    getComputedStyle: (el: FakeInput) => el._style,
    document: {
      querySelectorAll: (selector: string) =>
        selector === 'input[autocomplete]'
          ? inputs.filter((item) => item.getAttribute('autocomplete') !== null)
          : [],
      elementFromPoint: (x: number, y: number) => {
        for (const item of inputs) {
          const rect = item.getBoundingClientRect()
          if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
            return item._obscured ? decoy : item
          }
        }
        return null
      },
    },
  }

  return { context, locationObj }
}

function runSerializedFill(
  context: ReturnType<typeof makePageContext>['context'],
  url: string,
  fields: readonly BrowserPaymentFieldEntry[],
): number {
  const code =
    '(' +
    fillBrowserPayment.toString() +
    ')(' +
    JSON.stringify(url) +
    ',' +
    JSON.stringify(fields) +
    ')'
  return runInNewContext(code, context) as number
}

function makeTargetEntry(
  overrides: Partial<BrowserPaymentTargetEntry> & {
    url?: string
    destroyed?: boolean
    loading?: boolean
    execute?: BrowserPaymentTargetEntry['contents']['executeJavaScriptInIsolatedWorld']
  } = {},
): BrowserPaymentTargetEntry {
  const url = overrides.url ?? TEST_URL
  const destroyed = overrides.destroyed ?? false
  const loading = overrides.loading ?? false
  const execute =
    overrides.execute ??
    vi.fn<BrowserPaymentTargetEntry['contents']['executeJavaScriptInIsolatedWorld']>(async () => 2)
  return {
    workspace: overrides.workspace ?? true,
    foreground: overrides.foreground ?? true,
    sleeping: overrides.sleeping ?? false,
    profileId: overrides.profileId ?? 'default',
    documentRevision: overrides.documentRevision ?? 4,
    contents: overrides.contents ?? {
      isDestroyed: () => destroyed,
      isLoadingMainFrame: () => loading,
      getURL: () => url,
      executeJavaScriptInIsolatedWorld: execute,
      navigationHistory: {
        canGoBack: () => true,
        canGoForward: () => false,
      },
    },
  }
}

function makeCommand(
  overrides: Partial<BrowserPaymentFillCommand> = {},
): BrowserPaymentFillCommand {
  return {
    action: 'fill-payment',
    key: 'tab-pay',
    profileId: 'default',
    url: TEST_URL,
    revision: 4,
    fields: [
      { field: 'cc-name', value: TEST_CARD_NAME },
      { field: 'cc-number', value: TEST_CARD_NUMBER },
      { field: 'cc-exp', value: TEST_CARD_EXP },
    ],
    ...overrides,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('browserPaymentOrigin', () => {
  it('accepts exact HTTPS origins and rejects HTTP, localhost HTTP, credentials, and non-HTTPS schemes', () => {
    expect(browserPaymentOrigin('https://checkout.example.test/pay?a=1')).toBe(
      'https://checkout.example.test',
    )
    expect(browserPaymentOrigin('https://checkout.example.test:8443/pay')).toBe(
      'https://checkout.example.test:8443',
    )
    expect(browserPaymentOrigin('http://checkout.example.test/pay')).toBeUndefined()
    expect(browserPaymentOrigin('http://localhost:3000/pay')).toBeUndefined()
    expect(browserPaymentOrigin('http://127.0.0.1:8080/pay')).toBeUndefined()
    expect(browserPaymentOrigin('http://[::1]:8080/pay')).toBeUndefined()
    expect(browserPaymentOrigin('https://user:pass@checkout.example.test/pay')).toBeUndefined()
    expect(browserPaymentOrigin('https://user@checkout.example.test/pay')).toBeUndefined()
    expect(browserPaymentOrigin('file:///tmp/pay.html')).toBeUndefined()
    expect(browserPaymentOrigin('data:text/html,<input autocomplete=cc-number>')).toBeUndefined()
    expect(browserPaymentOrigin('about:blank')).toBeUndefined()
    expect(browserPaymentOrigin('not-a-url')).toBeUndefined()
  })
})

describe('sanitizePaymentFields', () => {
  it('accepts the 5 supported fields and trims values', () => {
    expect(
      sanitizePaymentFields([
        { field: 'cc-name', value: `  ${TEST_CARD_NAME}  ` },
        { field: 'cc-number', value: ` ${TEST_CARD_NUMBER} ` },
        { field: 'cc-exp', value: ` ${TEST_CARD_EXP} ` },
        { field: 'cc-exp-month', value: ' 12 ' },
        { field: 'cc-exp-year', value: ' 2030 ' },
      ]),
    ).toEqual([
      { field: 'cc-name', value: TEST_CARD_NAME },
      { field: 'cc-number', value: TEST_CARD_NUMBER },
      { field: 'cc-exp', value: TEST_CARD_EXP },
      { field: 'cc-exp-month', value: '12' },
      { field: 'cc-exp-year', value: '2030' },
    ])
  })

  it('rejects CVV, unknown fields, duplicates, empty lists, control chars, and never echoes values', () => {
    expect(() => sanitizePaymentFields([])).toThrow(/at least one/i)
    expect(() => sanitizePaymentFields([{ field: 'cc-csc', value: '999' }])).toThrow(/CVV/i)
    let cvvError: unknown
    try {
      sanitizePaymentFields([{ field: 'cc-csc', value: '9876' }])
    } catch (error) {
      cvvError = error
    }
    expect(String(cvvError)).not.toContain('9876')
    expect(() =>
      sanitizePaymentFields([
        { field: 'cc-number', value: TEST_CARD_NUMBER },
        { field: 'cc-number', value: TEST_CARD_NUMBER },
      ]),
    ).toThrow(/duplicate/i)
    let controlError: unknown
    try {
      sanitizePaymentFields([{ field: 'cc-number', value: `${TEST_CARD_NUMBER}\n` }])
    } catch (error) {
      controlError = error
    }
    expect(String(controlError)).not.toContain(TEST_CARD_NUMBER)
    expect(() => sanitizePaymentFields([{ field: 'cc-name', value: '   ' }])).toThrow(/invalid/i)
    expect(() => sanitizePaymentFields([{ field: 'cc-name', value: 'a'.repeat(201) }])).toThrow(
      /invalid/i,
    )
  })
})

describe('fillBrowserPayment (serialized isolated-world function)', () => {
  it('fills only visible, empty, explicit payment inputs once per field and never fills CVV or submits', () => {
    const consoleLog = vi.spyOn(console, 'log')
    const consoleWarn = vi.spyOn(console, 'warn')
    const consoleError = vi.spyOn(console, 'error')

    const nameInput = makeFakeInput({
      autocomplete: 'cc-name',
      rect: { left: 10, top: 10, right: 210, bottom: 40 },
    })
    const billingCardInput = makeFakeInput({
      autocomplete: 'billing cc-number',
      type: 'tel',
      rect: { left: 10, top: 50, right: 210, bottom: 80 },
    })
    const duplicateCardDecoy = makeFakeInput({
      autocomplete: 'cc-number',
      rect: { left: 10, top: 90, right: 210, bottom: 120 },
    })
    const sectionExpInput = makeFakeInput({
      autocomplete: 'section-checkout billing cc-exp',
      rect: { left: 10, top: 130, right: 210, bottom: 160 },
    })
    const monthInput = makeFakeInput({
      autocomplete: 'cc-exp-month',
      type: 'number',
      rect: { left: 10, top: 170, right: 90, bottom: 200 },
    })
    const yearInput = makeFakeInput({
      autocomplete: 'cc-exp-year',
      type: 'number',
      rect: { left: 100, top: 170, right: 210, bottom: 200 },
    })
    const cvvInput = makeFakeInput({
      autocomplete: 'cc-csc',
      rect: { left: 10, top: 210, right: 110, bottom: 240 },
    })
    const implicitNoAutocomplete = makeFakeInput({
      autocomplete: null,
      rect: { left: 10, top: 250, right: 210, bottom: 280 },
    })

    const { context } = makePageContext({
      inputs: [
        nameInput,
        billingCardInput,
        duplicateCardDecoy,
        sectionExpInput,
        monthInput,
        yearInput,
        cvvInput,
        implicitNoAutocomplete,
      ],
    })

    const count = runSerializedFill(context, TEST_URL, [
      { field: 'cc-name', value: TEST_CARD_NAME },
      { field: 'cc-number', value: TEST_CARD_NUMBER },
      { field: 'cc-exp', value: TEST_CARD_EXP },
      { field: 'cc-exp-month', value: '12' },
      { field: 'cc-exp-year', value: '2030' },
    ])

    expect(count).toBe(5)
    expect(nameInput.value).toBe(TEST_CARD_NAME)
    expect(billingCardInput.value).toBe(TEST_CARD_NUMBER)
    expect(duplicateCardDecoy.value).toBe('')
    expect(sectionExpInput.value).toBe(TEST_CARD_EXP)
    expect(monthInput.value).toBe('12')
    expect(yearInput.value).toBe('2030')
    expect(cvvInput.value).toBe('')
    expect(implicitNoAutocomplete.value).toBe('')

    expect(billingCardInput.events).toEqual(['input', 'change'])
    expect(billingCardInput.form.submit).not.toHaveBeenCalled()
    expect(billingCardInput.form.requestSubmit).not.toHaveBeenCalled()
    expect(consoleLog).not.toHaveBeenCalled()
    expect(consoleWarn).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('skips hidden, obscured, offscreen, tiny, low-opacity, password, prefilled, disabled, readonly, and form-off inputs', () => {
    const blocked = [
      makeFakeInput({ autocomplete: 'cc-number', type: 'password' }),
      makeFakeInput({ autocomplete: 'cc-number', value: 'existing' }),
      makeFakeInput({ autocomplete: 'cc-number', readOnly: true }),
      makeFakeInput({ autocomplete: 'cc-number', disabled: true }),
      makeFakeInput({ autocomplete: 'cc-number', matchesDisabled: true }),
      makeFakeInput({ autocomplete: 'cc-number', hiddenAncestor: true }),
      makeFakeInput({ autocomplete: 'cc-number', formAutocomplete: 'off' }),
      makeFakeInput({ autocomplete: 'cc-number', isConnected: false }),
      makeFakeInput({ autocomplete: 'cc-number', visible: false }),
      makeFakeInput({ autocomplete: 'cc-number', style: { display: 'none' } }),
      makeFakeInput({ autocomplete: 'cc-number', style: { visibility: 'hidden' } }),
      makeFakeInput({ autocomplete: 'cc-number', style: { opacity: '0.01' } }),
      makeFakeInput({ autocomplete: 'cc-number', style: { pointerEvents: 'none' } }),
      makeFakeInput({
        autocomplete: 'cc-number',
        rect: { left: 10, top: 10, right: 14, bottom: 14, width: 4, height: 4 },
      }),
      makeFakeInput({
        autocomplete: 'cc-number',
        rect: { left: 1500, top: 10, right: 1700, bottom: 40, width: 200, height: 30 },
      }),
      makeFakeInput({ autocomplete: 'cc-number', obscured: true }),
      makeFakeInput({ autocomplete: 'invalid-prefix cc-number' }),
      makeFakeInput({ autocomplete: 'cc-number cc-csc' }),
    ]

    const { context } = makePageContext({ inputs: blocked })

    const count = runSerializedFill(context, TEST_URL, [
      { field: 'cc-number', value: TEST_CARD_NUMBER },
    ])
    expect(count).toBe(0)
    expect(blocked.map((item) => item.value)).toEqual(
      blocked.map((item, index) => (index === 1 ? 'existing' : '')),
    )
  })

  it('aborts with -1 on non-top frame, insecure context, HTTP/localhost URL, URL mismatch, or mid-fill navigation', () => {
    const input = makeFakeInput({ autocomplete: 'cc-number' })

    const nonTop = makePageContext({ isTop: false, inputs: [input] })
    expect(
      runSerializedFill(nonTop.context, TEST_URL, [
        { field: 'cc-number', value: TEST_CARD_NUMBER },
      ]),
    ).toBe(-1)
    expect(input.value).toBe('')

    const insecure = makePageContext({ isSecureContext: false, inputs: [input] })
    expect(
      runSerializedFill(insecure.context, TEST_URL, [
        { field: 'cc-number', value: TEST_CARD_NUMBER },
      ]),
    ).toBe(-1)

    const localhostHttp = makePageContext({ href: 'http://localhost:3000/pay', inputs: [input] })
    expect(
      runSerializedFill(localhostHttp.context, 'http://localhost:3000/pay', [
        { field: 'cc-number', value: TEST_CARD_NUMBER },
      ]),
    ).toBe(-1)

    const wrongOrigin = makePageContext({
      href: 'https://other.example.test/pay',
      inputs: [input],
    })
    expect(
      runSerializedFill(wrongOrigin.context, TEST_URL, [
        { field: 'cc-number', value: TEST_CARD_NUMBER },
      ]),
    ).toBe(-1)

    let env!: ReturnType<typeof makePageContext>
    const first = makeFakeInput({
      autocomplete: 'cc-name',
      rect: { left: 10, top: 10, right: 200, bottom: 40 },
      onInput: () => {
        env.locationObj.href = 'https://evil.example.test/steal'
        env.locationObj.origin = 'https://evil.example.test'
      },
    })
    const second = makeFakeInput({
      autocomplete: 'cc-number',
      rect: { left: 10, top: 60, right: 200, bottom: 90 },
    })
    env = makePageContext({ inputs: [first, second] })
    expect(
      runSerializedFill(env.context, TEST_URL, [
        { field: 'cc-name', value: TEST_CARD_NAME },
        { field: 'cc-number', value: TEST_CARD_NUMBER },
      ]),
    ).toBe(-1)
    expect(second.value).toBe('')
  })
})

describe('executeBrowserPaymentFill', () => {
  it('matches @dovo/protocol browserCommandSchema and fills via isolated world without logging', async () => {
    const consoleLog = vi.spyOn(console, 'log')
    const consoleWarn = vi.spyOn(console, 'warn')
    const consoleError = vi.spyOn(console, 'error')

    const decoded = decode(browserCommandSchema, makeCommand())
    expect(decoded.action).toBe('fill-payment')
    if (decoded.action !== 'fill-payment') throw new Error('Expected fill-payment command')

    const nameInput = makeFakeInput({
      autocomplete: 'cc-name',
      rect: { left: 10, top: 10, right: 200, bottom: 40 },
    })
    const cardInput = makeFakeInput({
      autocomplete: 'cc-number',
      rect: { left: 10, top: 60, right: 200, bottom: 90 },
    })
    const { context } = makePageContext({ inputs: [nameInput, cardInput] })

    const execute = vi.fn<
      BrowserPaymentTargetEntry['contents']['executeJavaScriptInIsolatedWorld']
    >(async (worldId, scripts) => {
      expect(worldId).toBe(BROWSER_PAYMENT_ISOLATED_WORLD_ID)
      expect(scripts).toHaveLength(1)
      return runInNewContext(scripts[0].code, context) as number
    })

    const entry = makeTargetEntry({ execute })
    const result = await executeBrowserPaymentFill({
      entry,
      viewKey: 'win:tab-pay',
      activeViewKey: 'win:tab-pay',
      command: decoded,
    })

    expect(result).toEqual({
      url: TEST_URL,
      back: true,
      forward: false,
      filledFields: 2,
    })
    expect(nameInput.value).toBe(TEST_CARD_NAME)
    expect(cardInput.value).toBe(TEST_CARD_NUMBER)
    expect(consoleLog).not.toHaveBeenCalled()
    expect(consoleWarn).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('rejects non-HTTPS, localhost HTTP, stale revision, wrong tab/profile, private profile, and loading state', async () => {
    const cases: Array<{
      label: string
      entry: BrowserPaymentTargetEntry
      activeViewKey?: string
      command?: BrowserPaymentFillCommand
    }> = [
      {
        label: 'http localhost',
        entry: makeTargetEntry({ url: 'http://localhost:3000/pay' }),
        command: makeCommand({ url: 'http://localhost:3000/pay' }),
      },
      {
        label: 'http origin',
        entry: makeTargetEntry({ url: 'http://checkout.example.test/pay' }),
        command: makeCommand({ url: 'http://checkout.example.test/pay' }),
      },
      {
        label: 'embedded credentials',
        entry: makeTargetEntry({ url: 'https://user:pass@checkout.example.test/pay' }),
        command: makeCommand({ url: 'https://user:pass@checkout.example.test/pay' }),
      },
      {
        label: 'stale revision',
        entry: makeTargetEntry({ documentRevision: 5 }),
        command: makeCommand({ revision: 4 }),
      },
      {
        label: 'url mismatch',
        entry: makeTargetEntry({ url: 'https://checkout.example.test/other' }),
      },
      {
        label: 'inactive view',
        entry: makeTargetEntry(),
        activeViewKey: 'win:other-tab',
      },
      {
        label: 'non-workspace view',
        entry: makeTargetEntry({ workspace: false }),
      },
      {
        label: 'background view',
        entry: makeTargetEntry({ foreground: false }),
      },
      {
        label: 'sleeping view',
        entry: makeTargetEntry({ sleeping: true }),
      },
      {
        label: 'profile mismatch',
        entry: makeTargetEntry({ profileId: 'work' }),
        command: makeCommand({ profileId: 'default' }),
      },
      {
        label: 'private profile',
        entry: makeTargetEntry({ profileId: 'private-00000000-0000-4000-8000-000000000001' }),
        command: makeCommand({ profileId: 'private-00000000-0000-4000-8000-000000000001' }),
      },
      {
        label: 'loading main frame',
        entry: makeTargetEntry({ loading: true }),
      },
      {
        label: 'destroyed webContents',
        entry: makeTargetEntry({ destroyed: true }),
      },
    ]

    for (const item of cases) {
      await expect(
        executeBrowserPaymentFill({
          entry: item.entry,
          viewKey: 'win:tab-pay',
          activeViewKey: item.activeViewKey ?? 'win:tab-pay',
          command: item.command ?? makeCommand(),
        }),
      ).rejects.toThrow(/HTTPS/i)
    }
  })

  it('never leaks card values if executeJavaScriptInIsolatedWorld rejects with raw script text', async () => {
    const entry = makeTargetEntry({
      execute: async () => {
        throw new Error(`Script failed near ${TEST_CARD_NUMBER}`)
      },
    })
    let thrown: unknown
    try {
      await executeBrowserPaymentFill({
        entry,
        viewKey: 'win:tab-pay',
        activeViewKey: 'win:tab-pay',
        command: makeCommand(),
      })
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toMatch(/Could not fill payment details/i)
    expect((thrown as Error).message).not.toContain(TEST_CARD_NUMBER)
  })

  it('rejects when page script reports -1 (page changed during execution)', async () => {
    const entry = makeTargetEntry({ execute: async () => -1 })
    await expect(
      executeBrowserPaymentFill({
        entry,
        viewKey: 'win:tab-pay',
        activeViewKey: 'win:tab-pay',
        command: makeCommand(),
      }),
    ).rejects.toThrow(/page changed/i)
  })

  it('contains no persistence, form submission, or console logging calls in electron payment module', () => {
    const source = readFileSync(
      fileURLToPath(new URL('./browser-payment.ts', import.meta.url)),
      'utf8',
    )
    expect(source).not.toMatch(/\bconsole\./)
    expect(source).not.toMatch(/\b(localStorage|sessionStorage|indexedDB|writeFile|appendFile)\b/)
    expect(source).not.toMatch(/\.submit\s*\(|requestSubmit\s*\(/)
  })
})
