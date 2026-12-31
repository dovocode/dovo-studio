import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Textarea,
} from '@dovo/studio-ui'
import type { BrowserBridge } from '@dovo/protocol'
import { compareScreenshots, type PageSnapshot } from './browser-comparison'
import { investigationDraft } from './browser-investigation'

export function BrowserWorkflow({
  browser,
  tabKey,
  profileId,
  url,
  open,
  onClose,
  onDraft,
}: {
  browser: BrowserBridge
  tabKey: string
  profileId: string
  url: string
  open: boolean
  onClose: () => void
  onDraft: (draft: string, image?: string) => void
}) {
  const uiText = useInterfaceText()

  const origin = new URL(url).origin
  const storage = 'dovo.browser.workflow.' + JSON.stringify([profileId, origin])
  const [paths, setPaths] = useState(new URL(url).pathname)
  const [expected, setExpected] = useState('')
  const [minutes, setMinutes] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<{
    draft: string
    image?: string
    preview?: string
    alert: boolean
  }>()
  const [baseline, setBaseline] = useState<PageSnapshot>()
  const current = useRef<object | undefined>(undefined)
  const steps = paths
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  const stop = () => {
    current.current = undefined
    setMinutes(0)
    setBusy(false)
  }
  useLayoutEffect(
    () => () => {
      current.current = undefined
    },
    [],
  )
  function edit(next: string, text: string) {
    stop()
    setPaths(next)
    setExpected(text)
    setBaseline(undefined)
    setResult(undefined)
    setMessage('')
  }
  async function history() {
    const token = {}
    current.current = token
    setBusy(true)
    try {
      const history = (await browser({ action: 'navigation-history', key: tabKey }))
        ?.navigationHistory
      if (current.current !== token) return
      if (!history) throw new Error('No navigation history available.')
      const list = history.entries
        .slice(0, history.currentIndex + 1)
        .slice(-12)
        .flatMap((entry) => {
          const page = new URL(entry.url)
          return page.origin === origin && !page.username && !page.password ? [page.pathname] : []
        })
      if (!list.length) throw new Error('There are no pages from this site.')
      edit(list.join('\n'), expected)
    } catch (error) {
      if (current.current === token) setMessage(String(error))
    } finally {
      if (current.current === token) {
        current.current = undefined
        setBusy(false)
      }
    }
  }
  async function run() {
    if (current.current || !steps.length) return
    const token = {}
    current.current = token
    setBusy(true)
    setMessage('')
    const description = [
      'Replay on ' + origin,
      ...steps.map((path, i) => i + 1 + '. ' + path),
      expected && 'Expected text: ' + expected,
    ]
      .filter(Boolean)
      .join('\n')
    try {
      const response = await browser({
        action: 'replay-browser',
        key: tabKey,
        profileId,
        origin,
        paths: steps,
        expected,
      })
      if (!response?.image || !response.health || response.url !== origin)
        throw new Error('The original page is no longer available.')
      const capture = { image: response.image, url: origin }
      const comparison = baseline && (await compareScreenshots(baseline, capture))
      if (current.current !== token) return
      if (!baseline) setBaseline(capture)
      const health = response.health
      const alert = !!(
        comparison?.changed ||
        health.errors ||
        health.httpErrors.length ||
        health.failedRequests
      )
      const summary = comparison?.summary ?? 'Baseline captured.'
      setMessage(summary + ' Checked at ' + new Date().toLocaleTimeString())
      setResult({
        image: capture.image,
        preview: comparison?.preview,
        alert,
        draft: [description, summary, investigationDraft(origin, health)].join('\n\n'),
      })
    } catch (error) {
      if (current.current !== token) return
      const reason = error instanceof Error ? error.message : 'Replay failed.'
      setMessage(reason)
      setResult({ alert: true, draft: description + '\n\nCheck failed: ' + reason })
    } finally {
      if (current.current === token) {
        current.current = undefined
        setBusy(false)
      }
    }
  }
  const check = useRef(run)
  useLayoutEffect(() => {
    check.current = run
  })
  useEffect(() => {
    if (!minutes) return
    const timer = setInterval(() => void check.current(), minutes * 60000)
    return () => clearInterval(timer)
  }, [minutes])
  function manage(action: 'save' | 'load' | 'delete') {
    try {
      if (action === 'load') {
        const data = JSON.parse(localStorage.getItem(storage) ?? 'null')
        if (
          !data ||
          typeof data.paths !== 'string' ||
          typeof data.expected !== 'string' ||
          data.expected.length > 300 ||
          data.paths.length > 24588
        )
          throw new Error('No saved check for this site and profile.')
        edit(data.paths, data.expected)
        setMessage('Check loaded. Review the paths before running.')
      } else if (action === 'delete') {
        localStorage.removeItem(storage)
        stop()
        setMessage('Saved check removed.')
      } else {
        localStorage.setItem(storage, JSON.stringify({ paths, expected }))
        setMessage('Check saved on this computer.')
      }
    } catch (error) {
      setMessage(String(error))
    }
  }
  return (
    <>
      {!open && minutes > 0 && (
        <p className="px-3 py-1 text-xs" role="status">
          Monitoring {origin} every {minutes} min · {result?.alert ? 'Review changes' : message}{' '}
          <Button size="sm" variant="outline" onClick={stop}>
            Stop monitoring
          </Button>
        </p>
      )}
      <Dialog
        open={open}
        onOpenChange={(visible) => {
          if (!visible) onClose()
        }}
      >
        <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-xl">
          <DialogTitle className="shrink-0">Replay and monitor</DialogTitle>
          <DialogDescription className="shrink-0">
            Visit up to 12 paths on {origin} in a fresh session. Only same-site reads are allowed.
            Review each path. GET requests can still change a site. Forms, sign-ins and typed values
            are excluded.
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void history()}>
              Use recent paths from this tab
            </Button>
            <label className="grid gap-1 text-sm">
              Paths, one per line
              <Textarea
                className="min-h-24 font-mono"
                maxLength={24588}
                value={paths}
                onChange={(event) => edit(event.target.value, expected)}
              />
            </label>
            <label className="text-sm">
              Expected text on the last page (optional)
              <Input
                maxLength={300}
                value={expected}
                onChange={(event) => edit(paths, event.target.value)}
              />
            </label>
            <p className="text-xs text-muted-foreground">
              Saving replaces this profile’s local check for the site, including paths and expected
              text. Screenshots stay in memory.
            </p>
            <div className="flex flex-wrap gap-1">
              {(['save', 'load', 'delete'] as const).map((action) => (
                <Button size="sm" variant="outline" key={action} onClick={() => manage(action)}>
                  {action === 'save'
                    ? 'Save check'
                    : action === 'load'
                      ? 'Load check'
                      : 'Delete saved check'}
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              <Button
                size="sm"
                disabled={busy || !steps.length || steps.length > 12}
                onClick={() => void run()}
              >
                {busy ? uiText('Checking…') : 'Replay now'}
              </Button>
              {baseline && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => edit(paths, expected)}
                >
                  Clear baseline
                </Button>
              )}
              {minutes > 0 ? (
                <Button size="sm" onClick={stop}>
                  Stop monitoring
                </Button>
              ) : (
                baseline &&
                [5, 30].map((m) => (
                  <Button key={m} size="sm" variant="outline" onClick={() => setMinutes(m)}>
                    Every {m} min
                  </Button>
                ))
              )}
            </div>
            <p className="text-xs">
              Monitoring stops when you switch tabs, sites or profiles or close this pane. Motion
              and changing content can affect the pixel count.
            </p>
            <p role="status" className="break-all text-sm">
              {result?.alert ? 'Review changes · ' : ''}
              {message}
            </p>
            {result?.preview && (
              <img className="max-h-44" alt="Replay changes in pink" src={result.preview} />
            )}
            {result && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => onDraft(result.draft, result.image)}
              >
                Review investigation draft
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
