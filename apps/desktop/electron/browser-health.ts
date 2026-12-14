import { isPrivateBrowserProfile, type BrowserErrorSample } from '@dovo/protocol'

/** Keep counts for the current page. Never retain console messages, request URLs or headers. */
export function pageHealth(contents: Electron.WebContents, now = () => performance.now()) {
  let tracking: { start: number; total: number; samples: BrowserErrorSample[] } | undefined
  const record = (field: 'errors' | 'failedRequests' | 'httpErrors') => {
    if (!tracking) return
    tracking.total++
    const second = Math.floor((now() - tracking.start) / 1000)
    const previous = tracking.samples.at(-1)
    if (previous && previous.second === second) previous[field]++
    else {
      tracking.samples.push({ second, errors: 0, failedRequests: 0, httpErrors: 0, [field]: 1 })
      if (tracking.samples.length > 20) tracking.samples.shift()
    }
  }
  let errors = 0,
    warnings = 0,
    failedRequests = 0,
    version = 0
  const responses = new Map<number, number>()
  contents.on('did-start-navigation', (_event, _url, inPlace, main) => {
    if (!main || inPlace) return
    version++
    tracking = undefined
    errors = warnings = failedRequests = 0
    responses.clear()
  })
  contents.on('console-message', (event) => {
    if (event.level === 'error') {
      errors++
      record('errors')
    }
    if (event.level === 'warning') warnings++
  })
  return {
    track(enabled: boolean) {
      tracking = enabled ? { start: now(), total: 0, samples: [] } : undefined
      return tracking?.total
    },
    get trackedErrors() {
      return tracking?.total
    },
    get version() {
      return version
    },
    response(status: number) {
      if (status >= 400) {
        responses.set(status, (responses.get(status) ?? 0) + 1)
        record('httpErrors')
      }
    },
    failed() {
      failedRequests++
      record('failedRequests')
    },
    report() {
      return {
        ...(tracking ? { timeline: tracking.samples.map((sample) => ({ ...sample })) } : {}),
        errors,
        warnings,
        failedRequests,
        httpErrors: [...responses].map(([status, count]) => ({ status, count })),
      }
    },
  }
}

type Tab = {
  key: string
  windowId: number
  workspace?: boolean
  profileId: string
  contents: Electron.WebContents
}
export function browserResourceRows(
  views: Iterable<Tab>,
  windowId: number,
  metrics: Electron.ProcessMetric[],
) {
  const processes = new Map(metrics.map((metric) => [metric.pid, metric]))
  return [...views].flatMap((tab) => {
    if (
      tab.windowId !== windowId ||
      !tab.workspace ||
      isPrivateBrowserProfile(tab.profileId) ||
      tab.contents.isDestroyed()
    )
      return []
    const pid = tab.contents.getOSProcessId()
    const metric = processes.get(pid)
    if (!metric || !pid) return []
    return [
      {
        key: tab.key,
        pid,
        workingSetKiB: metric.memory.workingSetSize,
        cpu: metric.cpu.percentCPUUsage,
      },
    ]
  })
}
