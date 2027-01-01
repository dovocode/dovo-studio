export function shouldNotify(kind: string, skipFinished: boolean, paused: boolean) {
  return !paused && !(skipFinished && kind === 'done')
}

export interface DesktopNotificationEvent {
  readonly kind: string
  readonly projectKey: string
  readonly projectName: string
  readonly title: string
  readonly body?: string
}

export interface CoalescedDesktopNotification {
  readonly kind: string
  readonly projectKey: string
  readonly projectName: string
  readonly count: number
  readonly title: string
  readonly body: string
  readonly titles: readonly string[]
}

/** Group rapid 'done' alerts from the same project within windowMs into a single summary alert. */
export function createNotificationCoalescer({
  windowMs = 3500,
  onDeliver,
}: {
  windowMs?: number
  onDeliver: (notification: CoalescedDesktopNotification) => void
}) {
  const pending = new Map<
    string,
    {
      events: DesktopNotificationEvent[]
      timer: ReturnType<typeof setTimeout>
    }
  >()

  const deliverGroup = (projectKey: string) => {
    const entry = pending.get(projectKey)
    if (!entry) return
    pending.delete(projectKey)
    clearTimeout(entry.timer)
    const { events } = entry
    const first = events[0]
    if (!first) return
    if (events.length === 1) {
      onDeliver({
        kind: first.kind,
        projectKey: first.projectKey,
        projectName: first.projectName,
        count: 1,
        title: first.title,
        body: first.body ?? first.title,
        titles: [first.title],
      })
      return
    }
    const titles = events.map((event) => event.title)
    onDeliver({
      kind: 'done',
      projectKey: first.projectKey,
      projectName: first.projectName,
      count: events.length,
      title: `${events.length} tasks finished in ${first.projectName}`,
      body:
        titles.slice(0, 3).join(', ') + (titles.length > 3 ? ` (+${titles.length - 3} more)` : ''),
      titles,
    })
  }

  return {
    enqueue(event: DesktopNotificationEvent) {
      if (event.kind !== 'done') {
        onDeliver({
          kind: event.kind,
          projectKey: event.projectKey,
          projectName: event.projectName,
          count: 1,
          title: event.title,
          body: event.body ?? event.title,
          titles: [event.title],
        })
        return
      }
      const existing = pending.get(event.projectKey)
      if (existing) {
        existing.events.push(event)
        return
      }
      const timer = setTimeout(() => deliverGroup(event.projectKey), windowMs)
      pending.set(event.projectKey, { events: [event], timer })
    },
    flush() {
      for (const projectKey of [...pending.keys()]) deliverGroup(projectKey)
    },
    dispose() {
      for (const entry of pending.values()) clearTimeout(entry.timer)
      pending.clear()
    },
  }
}
