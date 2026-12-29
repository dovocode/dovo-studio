import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useAppPreferences } from '@dovo/studio-core'
import {
  modelMentionLabel,
  modelMentionReasoningCapabilitiesNote,
  parseModelMention,
} from '@dovo/protocol'
import { canonicalModelMentionKey } from '@dovo/studio-core/model-mentions'
import { EffortBar } from './effort-bar'
import {
  effortShortcut,
  insertedReasoning,
  modelEffort,
  moveEffort,
  type EffortChoice,
} from './model-effort'
import type { ActiveModelChip } from './rich-composer-editor'
import { useScopedModelMentions } from './use-scoped-model-mentions'

/** Changes the effort of a model chip that is already in the draft. */
export function ModelChipEffort({
  taskId,
  chip,
  onChoose,
  onClose,
}: {
  taskId: string
  chip: ActiveModelChip
  onChoose: (reasoning: string | undefined) => void
  /** Called with true when focus should return to the draft. */
  onClose: (restoreFocus: boolean) => void
}) {
  const uiText = useInterfaceText()
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const { modelMentionStickyReasoning } = useAppPreferences()
  const mention = parseModelMention(chip.reference)
  const { models, loading, error, reasoningSupported } = useScopedModelMentions(
    taskId,
    mention?.model,
  )
  const effort = reasoningSupported
    ? modelEffort(
        { value: chip.reference, reasoning: mention?.reasoning },
        models,
        modelMentionStickyReasoning,
      )
    : undefined
  // A chip without an effort uses the provider default, whatever was used last elsewhere.
  const [choice, setChoice] = useState<EffortChoice>(
    mention?.reasoning ? { kind: 'auto' } : { kind: 'provider-default' },
  )
  const reference = canonicalModelMentionKey(chip.reference)
  const model = models.find((entry) => canonicalModelMentionKey(entry.reference) === reference)
  const name = modelMentionLabel({
    reference,
    model: mention?.model ?? '',
    name: model?.name ?? mention?.model ?? '',
    provider: model?.provider ?? '',
  })
  useEffect(() => {
    panel.current?.focus()
  }, [])
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target)) onClose(false)
    }
    const moved = () => onClose(false)
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('resize', moved)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('resize', moved)
    }
  }, [onClose])
  const width = 360
  const left = Math.max(8, Math.min(chip.bounds.left, window.innerWidth - width - 8))
  const note = modelMentionReasoningCapabilitiesNote(reasoningSupported)
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      tabIndex={-1}
      aria-label={uiText('Change reasoning effort')}
      style={{ left, bottom: window.innerHeight - chip.bounds.top + 6, maxWidth: width }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose(true)
          return
        }
        if (!effort) return
        const next =
          event.key === 'ArrowLeft' || event.key === 'ArrowRight'
            ? moveEffort(effort, choice, event.key)
            : effortShortcut(effort, event)
        if (next) {
          event.preventDefault()
          setChoice(next)
        } else if (event.key === 'Enter') {
          event.preventDefault()
          onChoose(insertedReasoning(effort, choice))
        }
      }}
      className="studio-menu-surface fixed z-50 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] text-popover-foreground outline-none"
    >
      {effort ? (
        <EffortBar id={id} name={name} effort={effort} choice={choice} onChoose={onChoose} />
      ) : (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
          {note
            ? uiText(note)
            : loading
              ? uiText('Loading models…')
              : error || uiText('{value0} has no effort levels.', { value0: name })}
        </p>
      )}
    </div>,
    document.body,
  )
}
