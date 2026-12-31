import { useRef, useState, type CSSProperties } from 'react'
import { Minus, Plus, SlidersHorizontal } from 'lucide-react'
import type { BrowserElement } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, IconButton, Input, Popover } from '@dovo/studio-ui'
import {
  designPatch,
  designPatchText,
  designProperties,
  mergeDesignText,
  stepDesignValue,
  type DesignEdits,
  type DesignProperty,
} from './design-token-patch'

/** The page stays unchanged. The edits become a request in the comment. */
export function DesignTokenPopover({
  element,
  comment,
  disabled,
  onCommentChange,
}: {
  element: BrowserElement
  comment: string
  disabled: boolean
  onCommentChange: (comment: string) => void
}) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(false)
  const [edits, setEdits] = useState<DesignEdits>({})
  const added = useRef('')
  const patch = designPatch(element, edits)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" disabled={disabled || !element.computedCss}>
          <SlidersHorizontal aria-hidden="true" className="size-3.5" />
          {uiText('Adjust styles')}
        </Button>
      </Popover.Trigger>
      <Popover.Content
        align="start"
        aria-label={uiText('Adjust styles')}
        className="z-50 grid max-h-[min(32rem,80dvh,var(--available-height))] w-80 gap-3 overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-3 text-xs shadow-lg"
      >
        <DesignTokenFields element={element} edits={edits} onChange={setEdits} />
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={!Object.keys(edits).length}
            onClick={() => setEdits({})}
          >
            {uiText('Reset')}
          </Button>
          <Button
            size="sm"
            disabled={!patch}
            onClick={() => {
              if (!patch) return
              const text = designPatchText(patch)
              onCommentChange(mergeDesignText(comment, added.current, text))
              added.current = text
              setOpen(false)
            }}
          >
            {uiText('Add to request')}
          </Button>
        </div>
      </Popover.Content>
    </Popover.Root>
  )
}

export function DesignTokenFields({
  element,
  edits,
  onChange,
}: {
  element: BrowserElement
  edits: DesignEdits
  onChange: (edits: DesignEdits) => void
}) {
  const uiText = useInterfaceText()
  const valueOf = (key: DesignProperty) => edits[key]?.value ?? element.computedCss?.[key] ?? ''
  const edit = (key: DesignProperty, change: { value?: string; token?: string }) =>
    onChange({
      ...edits,
      [key]: { value: valueOf(key), token: edits[key]?.token ?? '', ...change },
    })
  const sample: CSSProperties = Object.fromEntries(
    designProperties.map(({ key }) => [key, valueOf(key)]),
  )
  return (
    <>
      <div className="overflow-hidden rounded border border-border-hairline bg-surface-inset p-3">
        <div style={sample} className="truncate" data-design-sample>
          {element.text || element.label || uiText('Sample text')}
        </div>
      </div>
      {designProperties.map((property) => {
        const { key } = property
        const label = uiText(property.label)
        return (
          <div key={key} className="grid gap-1">
            <span className="font-medium text-muted-foreground">{label}</span>
            <div className="flex items-center gap-1">
              {'step' in property && (
                <IconButton
                  type="button"
                  label={uiText('Decrease {property}', { property: label })}
                  onClick={() => edit(key, { value: stepDesignValue(key, valueOf(key), -1) })}
                >
                  <Minus size={13} />
                </IconButton>
              )}
              <Input
                aria-label={label}
                className="min-w-0 flex-1"
                maxLength={200}
                value={valueOf(key)}
                onChange={(event) => edit(key, { value: event.target.value })}
              />
              {'step' in property && (
                <IconButton
                  type="button"
                  label={uiText('Increase {property}', { property: label })}
                  onClick={() => edit(key, { value: stepDesignValue(key, valueOf(key), 1) })}
                >
                  <Plus size={13} />
                </IconButton>
              )}
              <Input
                aria-label={uiText('Token for {property}', { property: label })}
                placeholder={uiText('Token')}
                className="w-24"
                maxLength={200}
                value={edits[key]?.token ?? ''}
                onChange={(event) => edit(key, { token: event.target.value })}
              />
            </div>
          </div>
        )
      })}
    </>
  )
}
