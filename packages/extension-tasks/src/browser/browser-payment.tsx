import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react'
import { browserPaymentFields, type BrowserBridge, type BrowserPaymentField } from '@dovo/protocol'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'

export type BrowserPaymentFieldEntry = {
  field: BrowserPaymentField
  value: string
}

export type BrowserPaymentProps = {
  browser: BrowserBridge
  tabKey: string
  url: string
  profileId: string
  revision: number
  open: boolean
  onClose: () => void
}

type PaymentFieldConfig = {
  label: string
  placeholder: string
  inputMode?: InputHTMLAttributes<HTMLInputElement>['inputMode']
  masked?: boolean
}

const paymentFieldConfigs: Record<BrowserPaymentField, PaymentFieldConfig> = {
  'cc-name': {
    label: 'Name on card',
    placeholder: 'Name as shown on card',
  },
  'cc-number': {
    label: 'Card number',
    placeholder: 'Card number',
    inputMode: 'numeric',
    masked: true,
  },
  'cc-exp': {
    label: 'Expiration (MM/YY)',
    placeholder: 'MM/YY',
    inputMode: 'numeric',
  },
  'cc-exp-month': {
    label: 'Expiration month',
    placeholder: 'MM',
    inputMode: 'numeric',
  },
  'cc-exp-year': {
    label: 'Expiration year',
    placeholder: 'YYYY',
    inputMode: 'numeric',
  },
}

const GENERIC_PAYMENT_ERROR =
  'Could not fill payment details on this page. Review the site and try again.'

/** Strict HTTPS-only top-level origin check; never allows HTTP, localhost HTTP, or embedded credentials. */
export function browserPaymentOrigin(value: string): string | undefined {
  try {
    const parsed = new URL(value)
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      !parsed.hostname ||
      !parsed.origin ||
      parsed.origin === 'null'
    )
      return undefined
    return parsed.origin
  } catch {
    return undefined
  }
}

/** Build ordered non-empty payment fields strictly limited to the 5 supported non-CVV fields. */
export function buildPaymentFillFields(
  values: Partial<Record<BrowserPaymentField, string>>,
): BrowserPaymentFieldEntry[] {
  return browserPaymentFields.flatMap((field) => {
    const value = values[field]?.trim()
    return value ? [{ field, value }] : []
  })
}

/** Ensure error status messages never reflect any entered payment value back into the UI. */
export function safePaymentErrorMessage(
  cause: unknown,
  submittedValues: readonly string[],
): string {
  const raw =
    cause instanceof Error ? cause.message.trim() : typeof cause === 'string' ? cause.trim() : ''
  if (!raw) return GENERIC_PAYMENT_ERROR
  const lower = raw.toLowerCase()
  for (const value of submittedValues) {
    const trimmed = value.trim()
    if (trimmed.length >= 2 && lower.includes(trimmed.toLowerCase())) return GENERIC_PAYMENT_ERROR
    const digits = trimmed.replace(/\D/g, '')
    if (digits.length >= 4 && raw.replace(/\D/g, '').includes(digits)) return GENERIC_PAYMENT_ERROR
  }
  return raw
}

export type OneShotPaymentFillOutcome = {
  filledFields?: number
  message: string
  shouldClear: boolean
}

/**
 * Execute one-shot reviewed payment autofill through the typed `@dovo/protocol` `BrowserBridge`.
 * Refuses non-HTTPS URLs and empty field sets, never logs, and signals immediate state clearing.
 */
export async function submitOneShotPaymentFill({
  browser,
  tabKey,
  url,
  profileId,
  revision,
  values,
}: {
  browser: BrowserBridge
  tabKey: string
  url: string
  profileId: string
  revision: number
  values: Partial<Record<BrowserPaymentField, string>>
}): Promise<OneShotPaymentFillOutcome> {
  const origin = browserPaymentOrigin(url)
  if (!origin) {
    return {
      message: 'Payment autofill is only available on HTTPS pages without embedded credentials.',
      shouldClear: true,
    }
  }

  const fields = buildPaymentFillFields(values)
  if (!fields.length) {
    return {
      message: 'Enter at least one payment field to fill.',
      shouldClear: false,
    }
  }

  const submittedValues = fields.map((item) => item.value)
  try {
    const result = await browser({
      action: 'fill-payment',
      key: tabKey,
      url,
      profileId,
      revision,
      fields,
    })
    if (result?.filledFields === undefined) {
      return {
        message: 'The page is unavailable. Reopen the form and try again.',
        shouldClear: true,
      }
    }
    if (result.filledFields > 0) {
      return {
        filledFields: result.filledFields,
        message:
          'Filled ' +
          result.filledFields +
          (result.filledFields === 1 ? ' visible field on ' : ' visible fields on ') +
          origin +
          ' and cleared entered values. Review the form, enter your security code (CVV) directly on the site, and submit manually.',
        shouldClear: true,
      }
    }
    return {
      filledFields: 0,
      message:
        'No empty, visible fields with explicit payment autocomplete hints were found on ' +
        origin +
        '. Scroll to the form and try again.',
      shouldClear: false,
    }
  } catch (cause) {
    return {
      message: safePaymentErrorMessage(cause, submittedValues),
      shouldClear: true,
    }
  }
}

export function BrowserPayment({
  browser,
  tabKey,
  url,
  profileId,
  revision,
  open,
  onClose,
}: BrowserPaymentProps) {
  const uiText = useInterfaceText()

  const [values, setValues] = useState<Partial<Record<BrowserPaymentField, string>>>({})
  const [revealNumber, setRevealNumber] = useState(false)
  const fieldId = useId()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const activeRequest = useRef<object | undefined>(undefined)

  const origin = browserPaymentOrigin(url)
  const fields = buildPaymentFillFields(values)

  const clearEnteredValues = () => {
    setValues({})
    setRevealNumber(false)
  }

  useEffect(() => {
    activeRequest.current = undefined
    setBusy(false)
    setValues({})
    setRevealNumber(false)
    setMessage('')
  }, [tabKey, url, profileId, revision])

  useEffect(() => {
    if (!open) {
      activeRequest.current = undefined
      setBusy(false)
      setValues({})
      setRevealNumber(false)
    }
  }, [open])

  useEffect(
    () => () => {
      activeRequest.current = undefined
    },
    [],
  )

  const closeAndClear = () => {
    activeRequest.current = undefined
    setBusy(false)
    clearEnteredValues()
    setMessage('')
    onClose()
  }

  const fill = async () => {
    if (busy || !origin || !fields.length) return
    const token = {}
    activeRequest.current = token
    setBusy(true)
    setMessage('')
    try {
      const outcome = await submitOneShotPaymentFill({
        browser,
        tabKey,
        url,
        profileId,
        revision,
        values,
      })
      if (activeRequest.current !== token) return
      if (outcome.shouldClear) clearEnteredValues()
      setMessage(outcome.message)
    } finally {
      if (activeRequest.current === token) {
        activeRequest.current = undefined
        setBusy(false)
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(visible) => {
        if (!visible) closeAndClear()
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-xl">
        <DialogTitle className="shrink-0">Fill payment details</DialogTitle>
        <DialogDescription className="shrink-0">
          {origin ? (
            <>
              Review the payment details to fill once on{' '}
              <strong className="break-all">{origin}</strong> (HTTPS top-level page only). Dovo
              fills only visible, empty fields with explicit payment autocomplete hints, never saves
              values, never includes CVV/security codes, and never submits the form.
            </>
          ) : (
            'Payment autofill is only available on HTTPS pages without embedded credentials.'
          )}
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          <div className="grid gap-2 sm:grid-cols-2">
            {browserPaymentFields.map((field) => {
              const config = paymentFieldConfigs[field]
              const isMaskedNumber = config.masked === true
              return (
                <div key={field} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor={`${fieldId}-${field}`}>{config.label}</label>
                    {isMaskedNumber && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy || !origin}
                        aria-label={
                          revealNumber ? uiText('Hide card number') : uiText('Show card number')
                        }
                        onClick={() => setRevealNumber((visible) => !visible)}
                      >
                        {revealNumber ? uiText('Hide') : uiText('Show')}
                      </Button>
                    )}
                  </div>
                  <Input
                    id={`${fieldId}-${field}`}
                    type={isMaskedNumber && !revealNumber ? 'password' : 'text'}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    inputMode={config.inputMode}
                    disabled={busy || !origin}
                    maxLength={200}
                    placeholder={config.placeholder}
                    value={values[field] ?? ''}
                    onChange={(event) => {
                      setMessage('')
                      setValues((previous) => ({ ...previous, [field]: event.target.value }))
                    }}
                  />
                </div>
              )
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            Security code (CVV/CVC) is intentionally excluded. Enter it directly on the checkout
            page before submitting.
          </p>
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button
            type="button"
            disabled={busy || !origin || !fields.length}
            onClick={() => void fill()}
          >
            {busy ? 'Filling…' : 'Fill visible fields once'}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              clearEnteredValues()
              setMessage('Cleared. Values already on the page remain there.')
            }}
          >
            {uiText('Clear')}
          </Button>
          <Button type="button" variant="ghost" onClick={closeAndClear}>
            {uiText('Done')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
