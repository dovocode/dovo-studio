import { artifactPreviewHtml } from '@dovo/protocol'
import { useImperativeHandle, type Ref } from 'react'
import {
  useCheckpointReview,
  type CheckpointReviewProps,
} from '@dovo/studio-core/checkpoint-review'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Textarea,
} from '@dovo/studio-ui'

export type CheckpointReviewAction = { label: string; open: () => void }

export function CheckpointReview(
  props: CheckpointReviewProps & { ref?: Ref<CheckpointReviewAction> },
) {
  const r = useCheckpointReview(props)
  const { title, setOpen } = r
  useImperativeHandle(props.ref, () => ({ label: title, open: () => setOpen(true) }), [
    title,
    setOpen,
  ])
  const app = r.app
  const view = app?.view
  const text = useInterfaceText()
  return (
    <Dialog open={r.open} onOpenChange={r.setOpen}>
      <DialogContent className="flex max-h-[90dvh] max-w-3xl flex-col overflow-hidden text-sm">
        <DialogTitle className="shrink-0">{r.title}</DialogTitle>
        <DialogDescription className="shrink-0">
          {text(
            'Compare saved files and prepare an independent draft. Drafting does not start an agent.',
          )}
        </DialogDescription>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={r.busy}
            onClick={r.showBriefing}
          >
            {r.briefLabel}
          </Button>
          {r.brief && (
            <div className="text-xs">
              <p>{r.brief}</p>
              {r.attention?.map((item) => (
                <Button
                  type="button"
                  size="sm"
                  variant="link"
                  key={item.id}
                  onClick={() => props.onSelect(item.id)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
          )}
          {r.options.length > 0 ? (
            <ChoicePicker
              aria-label={r.title}
              value={String(r.index)}
              disabled={r.busy}
              onValueChange={(id) => r.select(Number(id))}
            >
              {r.options.map((label, i) => (
                <option key={i} value={String(i)}>
                  {label}
                </option>
              ))}
            </ChoicePicker>
          ) : (
            !r.busy && !r.error && <p>{r.empty}</p>
          )}
          {r.busy && <p role="status">{text('Loading…')}</p>}
          {r.error && (
            <p className="text-destructive" role="alert">
              {r.error}
            </p>
          )}
          {r.report && (
            <>
              <div className="rounded-md border p-3 text-xs wrap-anywhere">
                {r.lines.map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
                {r.report.related.map((t) => (
                  <Button
                    type="button"
                    key={t.taskId}
                    size="sm"
                    variant="link"
                    onClick={() => props.onSelect(t.taskId)}
                  >
                    {t.label}
                  </Button>
                ))}
              </div>
              {r.localChecks.map((check) => (
                <Button
                  type="button"
                  key={check.label}
                  size="sm"
                  variant="outline"
                  disabled={r.busy}
                  onClick={check.run}
                >
                  {check.label}
                </Button>
              ))}
              {r.targets.length > 0 && (
                <details>
                  <summary>{r.checkLabel}</summary>
                  {r.targets.map((target) => (
                    <Button
                      type="button"
                      key={target.id}
                      size="sm"
                      variant="outline"
                      disabled={r.busy}
                      onClick={target.run}
                    >
                      {target.label}
                    </Button>
                  ))}
                </details>
              )}
              {r.result && (
                <>
                  <p role="status">{r.result}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={r.busy}
                    onClick={r.addResult}
                  >
                    {r.addResultLabel}
                  </Button>
                </>
              )}
              {app && (
                <section className="grid gap-2 rounded-md border p-3">
                  <p className="text-xs text-muted-foreground">{app.hint}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" disabled={r.busy} onClick={app.start}>
                      {app.label}
                    </Button>
                    {app.stop && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={r.busy}
                        onClick={app.stop}
                      >
                        {app.stopLabel}
                      </Button>
                    )}
                    <span className="text-xs text-muted-foreground">{app.expires}</span>
                  </div>
                  {view && (
                    <>
                      <p className="truncate text-sm">{view.title}</p>
                      {r.audit?.map((line) => (
                        <p key={line}>{line}</p>
                      ))}
                      <button
                        type="button"
                        aria-label={view.target}
                        disabled={r.busy}
                        className="mx-auto block w-full max-w-[390px] cursor-pointer overflow-hidden rounded-md border"
                        onClick={(event) => {
                          if (!event.detail) return
                          const rect = event.currentTarget.getBoundingClientRect()
                          view.click(
                            (event.clientX - rect.left) / rect.width,
                            (event.clientY - rect.top) / rect.height,
                          )
                        }}
                      >
                        <img
                          className="block h-auto w-full"
                          alt={view.title}
                          draggable={false}
                          src={view.uri}
                          width={view.width}
                          height={view.height}
                        />
                      </button>
                      <div className="flex flex-wrap gap-1">
                        {view.controls.map((control) => (
                          <Button
                            type="button"
                            key={control.label}
                            size="sm"
                            variant="outline"
                            disabled={r.busy}
                            onClick={control.run}
                          >
                            {control.label}
                          </Button>
                        ))}
                      </div>
                      <div className="flex items-center gap-2">
                        <Textarea
                          rows={1}
                          aria-label={view.placeholder}
                          placeholder={view.placeholder}
                          maxLength={500}
                          disabled={r.busy}
                          value={view.typing}
                          onChange={(event) => view.setTyping(event.target.value)}
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={r.busy || !view.typing}
                          onClick={view.type}
                        >
                          {view.typeLabel}
                        </Button>
                      </div>
                    </>
                  )}
                </section>
              )}
              {props.artifacts && (
                <Button type="button" variant="outline" disabled={r.busy} onClick={r.togglePreview}>
                  {r.previewLabel}
                </Button>
              )}
              {r.preview && (
                <iframe
                  className="h-[40dvh] w-full rounded-md border"
                  sandbox="allow-scripts"
                  title={r.preview.file}
                  srcDoc={artifactPreviewHtml(r.preview.content)}
                />
              )}
              <Textarea
                aria-label={r.prompt}
                placeholder={r.prompt}
                maxLength={4000}
                value={r.note}
                onChange={(event) => r.setNote(event.target.value)}
                disabled={r.busy}
              />
              <div className="flex flex-wrap gap-2">
                {r.actions.map((a) => (
                  <Button
                    type="button"
                    key={a.purpose}
                    size="sm"
                    variant={a.purpose === 'feedback' ? 'default' : 'outline'}
                    disabled={r.busy || a.disabled}
                    onClick={() => r.draft(a.purpose)}
                  >
                    {a.label}
                  </Button>
                ))}
                {r.report.memoryEnabled && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={r.busy || (!r.report.correction && !r.note.trim())}
                    onClick={r.memory}
                  >
                    {r.memoryLabel}
                  </Button>
                )}
              </div>
              {r.team && (
                <section className="space-y-2 rounded-lg border p-3">
                  <h3 className="font-medium">{r.team.title}</h3>
                  {r.team.lines.map((line, i) => (
                    <p key={i} className="break-words text-xs text-muted-foreground">
                      {line}
                    </p>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    {r.team.actions.map((action) => (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        key={action.label}
                        disabled={r.busy || r.team?.pending || action.disabled}
                        onClick={action.run}
                      >
                        {action.label}
                      </Button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
