import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState } from 'react'
import { browserContactFields, type BrowserBridge, type BrowserContactField } from '@dovo/protocol'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
} from '@dovo/studio-ui'

const labels: Record<BrowserContactField, string> = {
  name: 'Full name',
  'given-name': 'First name',
  'family-name': 'Last name',
  email: 'Email',
  tel: 'Phone',
  organization: 'Organization',
  'address-line1': 'Street address',
  'address-line2': 'Address line 2',
  'address-level2': 'City',
  'address-level1': 'State or province',
  'postal-code': 'Postal code',
  'country-name': 'Country',
}

export function BrowserContact({
  browser,
  tabKey,
  url,
  profileId,
  revision,
  open,
  onClose,
}: {
  browser: BrowserBridge
  tabKey: string
  url: string
  profileId: string
  revision: number
  open: boolean
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const [values, setValues] = useState<Partial<Record<BrowserContactField, string>>>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const fields = browserContactFields.flatMap((field) => {
    const value = values[field]?.trim()
    return value ? [{ field, value }] : []
  })
  const fill = async () => {
    setBusy(true)
    setMessage('')
    try {
      const result = await browser({
        action: 'fill-contact',
        key: tabKey,
        url,
        profileId,
        revision,
        fields,
      })
      if (result?.filledFields === undefined)
        throw new Error('The page is unavailable. Reopen the form and try again.')
      setMessage(
        result.filledFields
          ? 'Fields filled: ' + result.filledFields + '. Review the form on the page.'
          : 'No empty, visible fields with matching autocomplete hints. Scroll to the form and try again.',
      )
    } catch (cause) {
      setMessage(String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(visible) => {
        if (!visible) {
          setMessage('')
          onClose()
        }
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-xl">
        <DialogTitle className="shrink-0">Fill contact details</DialogTitle>
        <DialogDescription className="shrink-0">
          Review the information you want to share with{' '}
          <strong className="break-all">{new URL(url).origin}</strong>. The site can read it
          immediately. Dovo fills empty, visible fields and keeps this card in memory until you
          leave this tab or clear it.
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          <div className="grid gap-2 sm:grid-cols-2">
            {browserContactFields.map((field) => (
              <label key={field} className="text-sm">
                {labels[field]}
                <Input
                  autoComplete="off"
                  disabled={busy}
                  maxLength={200}
                  value={values[field] ?? ''}
                  onChange={(event) => {
                    setMessage('')
                    setValues({ ...values, [field]: event.target.value })
                  }}
                />
              </label>
            ))}
          </div>
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button disabled={busy || !fields.length} onClick={() => void fill()}>
            Fill visible fields
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setValues({})
              setMessage('Card cleared. Values already on the page remain there.')
            }}
          >
            Clear card
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setMessage('')
              onClose()
            }}
          >
            {uiText('Done')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
