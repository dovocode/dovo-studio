export interface ClientStagedAttachment {
  id: string
  clientAttachmentId: string
  draftId: string
  taskId?: string
  name: string
  mimeType: string
  sizeBytes: number
  isDirectory?: boolean
  state: 'uploading' | 'ready' | 'failed' | 'consumed'
  error?: string
  createdAt: string
  updatedAt: string
}

export interface ClientCarriedTurnState {
  taskId: string
  runId: string
  status: 'working' | 'completed' | 'failed'
  lastEventId: number
  storedAnswer?: string
  updatedAt: string
}

function checkStagedDispatch(attachments: readonly ClientStagedAttachment[]): {
  ready: boolean
  pendingIds: string[]
  failedIds: string[]
} {
  const pendingIds: string[] = []
  const failedIds: string[] = []
  for (const att of attachments) {
    if (att.state === 'uploading') pendingIds.push(att.clientAttachmentId)
    else if (att.state === 'failed') failedIds.push(att.clientAttachmentId)
  }
  return { ready: pendingIds.length === 0 && failedIds.length === 0, pendingIds, failedIds }
}

/** #2: Tracks optimistic background staged uploads so users can press Send while files finish uploading. */
export class StagedUploadCoordinator {
  private readonly byDraft = new Map<string, Map<string, ClientStagedAttachment>>()
  private readonly pendingSends = new Map<string, { messageText: string; queuedAt: string }>()

  upsert(attachment: ClientStagedAttachment) {
    let draftMap = this.byDraft.get(attachment.draftId)
    if (!draftMap) {
      draftMap = new Map()
      this.byDraft.set(attachment.draftId, draftMap)
    }
    draftMap.set(attachment.clientAttachmentId, attachment)
    return checkStagedDispatch([...draftMap.values()])
  }

  requestSendWhileUploading(
    draftId: string,
    messageText: string,
    nowIso = new Date().toISOString(),
  ): { dispatchNow: boolean; pendingIds: string[]; failedIds: string[] } {
    const list = [...(this.byDraft.get(draftId)?.values() ?? [])]
    const status = checkStagedDispatch(list)
    if (status.ready) {
      this.pendingSends.delete(draftId)
      return { dispatchNow: true, pendingIds: [], failedIds: [] }
    }
    if (status.failedIds.length === 0) {
      this.pendingSends.set(draftId, { messageText, queuedAt: nowIso })
    }
    return { dispatchNow: false, pendingIds: status.pendingIds, failedIds: status.failedIds }
  }

  consumeReadySend(
    draftId: string,
  ): { messageText: string; attachments: ClientStagedAttachment[] } | undefined {
    const queued = this.pendingSends.get(draftId)
    if (!queued) return undefined
    const attachments = [...(this.byDraft.get(draftId)?.values() ?? [])]
    if (!checkStagedDispatch(attachments).ready) return undefined
    this.pendingSends.delete(draftId)
    return { messageText: queued.messageText, attachments }
  }
}

/** #11: Detect Cmd/Ctrl-click or Cmd/Ctrl-Enter for thread-only model/effort override. */
export function isThreadOnlyModelOverrideEvent(event: {
  metaKey?: boolean
  ctrlKey?: boolean
}): boolean {
  return Boolean(event.metaKey || event.ctrlKey)
}

/** #13: Instant-open blank mobile chat controller that binds a remote task ID once the host replies. */
export class InstantBlankChatController {
  private localDraftId: string
  private boundTaskId?: string
  private pendingFirstMessage?: string

  constructor(localDraftId: string) {
    this.localDraftId = localDraftId
  }

  queueFirstMessage(text: string): { localDraftId: string; boundTaskId?: string; text: string } {
    this.pendingFirstMessage = text
    return { localDraftId: this.localDraftId, boundTaskId: this.boundTaskId, text }
  }

  bindHostTask(taskId: string): { taskId: string; flushMessage?: string } {
    this.boundTaskId = taskId
    const flushMessage = this.pendingFirstMessage
    this.pendingFirstMessage = undefined
    return { taskId, ...(flushMessage ? { flushMessage } : {}) }
  }

  get state() {
    return {
      localDraftId: this.localDraftId,
      boundTaskId: this.boundTaskId,
      hasPendingFirstMessage: Boolean(this.pendingFirstMessage),
    }
  }
}

/** #16: Browser-style Back/Forward session navigation stack for Desktop & Web. */
export class ThreadHistoryNavigator {
  private readonly items: string[] = []
  private cursor = -1
  private readonly maxSize = 80

  visit(routeKey: string): void {
    if (this.cursor >= 0 && this.items[this.cursor] === routeKey) return
    this.items.splice(this.cursor + 1)
    this.items.push(routeKey)
    if (this.items.length > this.maxSize) this.items.shift()
    this.cursor = this.items.length - 1
  }

  back(): string | undefined {
    if (!this.canGoBack) return undefined
    this.cursor--
    return this.items[this.cursor]
  }

  forward(): string | undefined {
    if (!this.canGoForward) return undefined
    this.cursor++
    return this.items[this.cursor]
  }

  get canGoBack(): boolean {
    return this.cursor > 0
  }

  get canGoForward(): boolean {
    return this.cursor >= 0 && this.cursor < this.items.length - 1
  }

  get current(): string | undefined {
    return this.cursor >= 0 ? this.items[this.cursor] : undefined
  }
}

/** #18: Desktop Cmd/Ctrl+click & Shift-range multi-select reducer for sidebar thread rows. */
export class DesktopBulkSelectionState {
  private selected = new Set<string>()
  private anchorId?: string

  toggle(id: string): string[] {
    if (this.selected.has(id)) this.selected.delete(id)
    else this.selected.add(id)
    this.anchorId = id
    return this.ids()
  }

  selectRange(orderedIds: readonly string[], targetId: string): string[] {
    if (!this.anchorId) {
      this.selected.add(targetId)
      this.anchorId = targetId
      return this.ids()
    }
    const start = orderedIds.indexOf(this.anchorId)
    const end = orderedIds.indexOf(targetId)
    if (start < 0 || end < 0) return this.toggle(targetId)
    const [lo, hi] = start <= end ? [start, end] : [end, start]
    for (let i = lo; i <= hi; i++) this.selected.add(orderedIds[i]!)
    return this.ids()
  }

  clear(): void {
    this.selected.clear()
    this.anchorId = undefined
  }

  ids(): string[] {
    return [...this.selected]
  }
}

/** #19: Hold Alt in theme/skin picker to live A/B compare highlighted theme vs active theme. */
export class ThemeComparePreviewController {
  private activeThemeId: string
  private hoveredThemeId?: string
  private altHeld = false

  constructor(activeThemeId: string) {
    this.activeThemeId = activeThemeId
  }

  setActiveTheme(id: string): void {
    this.activeThemeId = id
  }

  setHoveredTheme(id?: string): void {
    this.hoveredThemeId = id
  }

  setAltHeld(held: boolean): void {
    this.altHeld = held
  }

  get renderedThemeId(): string {
    if (!this.hoveredThemeId) return this.activeThemeId
    return this.altHeld ? this.activeThemeId : this.hoveredThemeId
  }
}

/** #54: Tracks lastSeenEventId and recovers carried turns seamlessly across runtime restarts. */
export class CarriedTurnReconnectTracker {
  private readonly cursors = new Map<string, number>()

  recordEvent(taskId: string, eventId: number): void {
    const prev = this.cursors.get(taskId) ?? 0
    if (eventId > prev) this.cursors.set(taskId, eventId)
  }

  getLastSeenEventId(taskId: string): number {
    return this.cursors.get(taskId) ?? 0
  }

  reconcileAfterReconnect(
    taskId: string,
    carried: ClientCarriedTurnState | null,
    replayedCount: number,
  ): { action: 'keep_working' | 'apply_stored_answer' | 'idle'; storedAnswer?: string } {
    if (!carried) return { action: 'idle' }
    if (carried.lastEventId > this.getLastSeenEventId(taskId)) {
      this.recordEvent(taskId, carried.lastEventId)
    }
    if (carried.status === 'working') {
      return { action: 'keep_working' }
    }
    if (carried.status === 'completed' && replayedCount === 0 && carried.storedAnswer) {
      return { action: 'apply_stored_answer', storedAnswer: carried.storedAnswer }
    }
    return { action: 'idle' }
  }
}
