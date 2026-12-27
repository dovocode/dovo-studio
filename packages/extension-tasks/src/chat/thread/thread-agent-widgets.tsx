import { memo, useCallback, useMemo, useState } from 'react'
import { Schema } from 'effect'
import { ExternalLink, Trash2 } from 'lucide-react'
import {
  agentWidgetSchema,
  mutableStruct,
  resolveTerminalBrowserOpen,
  type AgentWidget,
  type AgentWidgetInteraction,
} from '@dovo/protocol'
import {
  responses,
  useStudioHost,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { Button, Checkbox } from '@dovo/studio-ui'

const interactResponseSchema = mutableStruct({
  outcome: mutableStruct({
    allowed: Schema.Boolean,
    effect: Schema.optional(Schema.String),
    reason: Schema.optional(Schema.String),
  }),
  widget: agentWidgetSchema,
})

const deleteWidgetResponseSchema = Schema.Union([
  mutableStruct({ removed: Schema.Boolean }),
  responses.ok,
])

export { deleteWidgetResponseSchema }

const EMPTY_WIDGETS: readonly AgentWidget[] = []

export const ThreadAgentWidgets = memo(function ThreadAgentWidgets({ taskId }: { taskId: string }) {
  const { openBrowserLink, openExternalLink } = useStudioHost()
  const supported = useWorkspaceSelector(
    (store: WorkspaceContextValue) => store.snapshot?.agentWidgetsSupported === true,
  )
  const allWidgets = useWorkspaceSelector(
    (store: WorkspaceContextValue) => store.snapshot?.agentWidgets ?? EMPTY_WIDGETS,
  )
  const request = useWorkspaceSelector((store: WorkspaceContextValue) => store.request)
  const widgets = useMemo(
    () => allWidgets.filter((widget) => widget.taskId === taskId),
    [allWidgets, taskId],
  )
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const interact = useCallback(
    async (interaction: AgentWidgetInteraction, openUrl?: string) => {
      setBusyId(`${interaction.widgetId}:${interaction.elementId}`)
      setError('')
      try {
        const res = await request('/api/widgets/interact', interaction, interactResponseSchema)
        if (res.outcome.allowed && res.outcome.effect === 'open-url' && openUrl) {
          const routed = resolveTerminalBrowserOpen({
            rawUrl: openUrl,
            hasBrowserWorkspace: !!openBrowserLink,
          })
          if (routed.route === 'thread-browser' && routed.url && openBrowserLink) {
            await openBrowserLink(routed.url)
          } else if (routed.route !== 'reject' && routed.url) {
            if (openExternalLink) await openExternalLink(routed.url)
            else window.open(routed.url, '_blank', 'noopener,noreferrer')
          }
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusyId(null)
      }
    },
    [openBrowserLink, openExternalLink, request],
  )

  const remove = useCallback(
    async (widgetId: string) => {
      setBusyId(widgetId)
      setError('')
      try {
        await request('/api/widgets/delete', { id: widgetId }, deleteWidgetResponseSchema)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setBusyId(null)
      }
    },
    [request],
  )

  if (!supported || !widgets.length) return null

  return (
    <section
      aria-label="Interactive widgets"
      className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-2"
    >
      {widgets.map((widget) => (
        <div
          key={widget.id}
          className="rounded-xl border border-border/80 bg-card/80 p-3 text-xs shadow-xs"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate font-semibold text-foreground">{widget.title}</div>
              {widget.subtitle && (
                <div className="truncate text-micro text-muted-foreground">{widget.subtitle}</div>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busyId === widget.id}
              aria-label={`Remove widget ${widget.title}`}
              onClick={() => void remove(widget.id)}
              className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            {widget.elements.map((element) => {
              const elementKey = `${widget.id}:${element.id}`
              const disabled = busyId === elementKey
              if (element.kind === 'text') {
                return (
                  <p
                    key={element.id}
                    className={
                      element.emphasis === 'strong'
                        ? 'font-medium text-foreground'
                        : element.emphasis === 'muted'
                          ? 'text-muted-foreground'
                          : 'text-foreground/90'
                    }
                  >
                    {element.text}
                  </p>
                )
              }
              if (element.kind === 'button') {
                const openUrl = element.action.kind === 'open-url' ? element.action.url : undefined
                return (
                  <Button
                    key={element.id}
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() =>
                      void interact(
                        { kind: 'button', widgetId: widget.id, elementId: element.id },
                        openUrl,
                      )
                    }
                    className="w-fit gap-1.5"
                  >
                    <span>{element.label}</span>
                    {openUrl && <ExternalLink className="size-3" />}
                  </Button>
                )
              }
              if (element.kind === 'checklist') {
                return (
                  <ul key={element.id} className="space-y-1">
                    {element.items.map((item) => (
                      <li key={item.id}>
                        <label className="flex cursor-pointer items-center gap-2 text-foreground/90">
                          <Checkbox
                            checked={item.checked}
                            disabled={disabled}
                            onCheckedChange={() =>
                              void interact({
                                kind: 'toggle-checklist',
                                widgetId: widget.id,
                                elementId: element.id,
                                itemId: item.id,
                              })
                            }
                          />
                          <span className={item.checked ? 'line-through opacity-60' : undefined}>
                            {item.label}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )
              }
              return (
                <div key={element.id} className="flex items-center justify-between gap-2">
                  <span className="text-foreground/90">
                    {element.label}:{' '}
                    <strong className="tabular-nums text-foreground">{element.value}</strong>
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        disabled || (element.min !== undefined && element.value <= element.min)
                      }
                      aria-label={`Decrease ${element.label}`}
                      onClick={() =>
                        void interact({
                          kind: 'step-counter',
                          widgetId: widget.id,
                          elementId: element.id,
                          delta: -1,
                        })
                      }
                      className="h-6 w-6 p-0"
                    >
                      -
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        disabled || (element.max !== undefined && element.value >= element.max)
                      }
                      aria-label={`Increase ${element.label}`}
                      onClick={() =>
                        void interact({
                          kind: 'step-counter',
                          widgetId: widget.id,
                          elementId: element.id,
                          delta: 1,
                        })
                      }
                      className="h-6 w-6 p-0"
                    >
                      +
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
})
