import { hostname } from 'node:os'
import {
  decodeResult,
  terminalActivitySchema,
  terminalChildActivityLimit,
  terminalChildIdSchema,
  terminalTextSchema,
  terminalTitleSchema,
  terminalTurnIdSchema,
  type TerminalActivity,
  type TerminalInfo,
  type TerminalProgress,
} from '@dovo/protocol'

type ChildEvent = { type: 'children'; id?: string; activity?: TerminalActivity }
export type MetadataEvent =
  | ChildEvent
  | { type: 'title'; title: string | undefined }
  | { type: 'activity'; activity: TerminalActivity | undefined; turnId?: string }
  | { type: 'cwd'; cwd: string }
  | { type: 'progress'; progress: TerminalProgress | undefined }
  | { type: 'command'; running: boolean; exitCode?: number }
  | { type: 'bell' }

const OSC_7501_CAPABILITY_REPLY_PREFIX =
  '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth'
const LOCAL_HOSTNAME = hostname().toLowerCase()
const UTF8_STRICT_DECODER = new TextDecoder('utf-8', { fatal: true })

function percentDecodeUtf8(input: string): string | undefined {
  const bytes: number[] = []
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    if (code === 0x25) {
      if (i + 2 >= input.length) return undefined
      const hex = input.slice(i + 1, i + 3)
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return undefined
      const byte = parseInt(hex, 16)
      if (byte === 0) return undefined
      bytes.push(byte)
      i += 2
      continue
    }
    const charBytes = Buffer.from(input[i]!, 'utf8')
    for (const b of charBytes) bytes.push(b)
  }
  try {
    return UTF8_STRICT_DECODER.decode(Uint8Array.from(bytes))
  } catch {
    return undefined
  }
}

/** Parse OSC 7 `file://[host]/path` working directory notifications safely. */
function parseOsc7Cwd(value: string): string | undefined {
  if (value.length < 8 || value.slice(0, 7).toLowerCase() !== 'file://') return undefined
  const rest = value.slice(7)
  let rawPath: string
  if (rest.startsWith('/')) {
    rawPath = rest
  } else {
    const slash = rest.indexOf('/')
    if (slash < 0) return undefined
    const host = rest.slice(0, slash).toLowerCase()
    if (host && host !== 'localhost' && host !== LOCAL_HOSTNAME) return undefined
    rawPath = rest.slice(slash)
  }
  let decoded = percentDecodeUtf8(rawPath)
  if (!decoded) return undefined
  if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(decoded)) {
    decoded = decoded.slice(1)
  }
  if (!decoded || decoded.length > 4096) return undefined
  return decodeResult(terminalTextSchema, decoded).success ? decoded : undefined
}

/** Parse OSC 9;4;<state>[;<progress>] (ConEmu / Windows Terminal / Ghostty) progress updates. */
function parseOsc9Progress(
  value: string,
): { clear: true } | { progress: TerminalProgress } | undefined {
  if (!value.startsWith('4;')) return undefined
  const parts = value.slice(2).split(';')
  const stateCode = parts[0]?.trim()
  const rawProgress = parts[1]?.trim()
  const parsed =
    rawProgress && /^\d{1,3}$/.test(rawProgress) ? Math.min(100, Number(rawProgress)) : undefined
  switch (stateCode) {
    case '0':
      return { clear: true }
    case '1':
      return { progress: { state: 'normal', ...(parsed !== undefined ? { value: parsed } : {}) } }
    case '2':
      return { progress: { state: 'error', ...(parsed !== undefined ? { value: parsed } : {}) } }
    case '3':
      return { progress: { state: 'indeterminate' } }
    case '4':
      return { progress: { state: 'paused', ...(parsed !== undefined ? { value: parsed } : {}) } }
    default:
      return undefined
  }
}

function sameProgress(a: TerminalProgress | undefined, b: TerminalProgress | undefined) {
  return a?.state === b?.state && a?.value === b?.value
}

// OSC 7501 specification: https://www.superlogical.com/rex/docs/build/program-status
function activityReport(
  body: string,
): { id?: string; activity?: TerminalActivity; turnId?: string } | undefined {
  const fields = new Map<string, string>()
  for (const pair of body.split(':')) {
    const equals = pair.indexOf('=')
    if (equals < 0) continue
    const key = pair.slice(0, equals).trim()
    const value = pair.slice(equals + 1).trim()
    if (Buffer.byteLength(key) > 16) return
    if (key === 'turnId') {
      if (!decodeResult(terminalTurnIdSchema, value).success) return
      fields.set(key, value)
      continue
    }
    if (key === 'id' && !decodeResult(terminalChildIdSchema, value).success) return
    if (
      (key === 'app' && Buffer.byteLength(value) > 32) ||
      (key === 'title' && value.length > 256) ||
      (key === 'msg' && value.length > 2732)
    )
      return
    if (/^[a-z]+$/.test(key) && /^[A-Za-z0-9_.,+/=-]*$/.test(value)) fields.set(key, value)
  }
  const state = fields.get('state')
  if (!state) return
  const text = (key: string, limit: number) => {
    const encoded = fields.get(key)
    if (!encoded) return ''
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return
    const bytes = Buffer.from(encoded, 'base64')
    if (
      bytes.length > limit ||
      bytes.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '') ||
      (encoded.includes('=') && encoded.length % 4 !== 0)
    )
      return
    const value = bytes.toString('utf8')
    if (!Buffer.from(value, 'utf8').equals(bytes)) return
    return decodeResult(terminalTextSchema, value).success ? value : undefined
  }
  const title = text('title', 192)
  const message = text('msg', 2048)
  if (title === undefined || message === undefined) return
  const id = fields.get('id')
  const turnId = fields.get('turnId')
  if (state === 'clear') return { id, ...(turnId ? { turnId } : {}) }
  const app = fields.get('app')
  const kind = state === 'blocked' ? fields.get('kind') : undefined
  const progress = fields.get('progress')
  const result = decodeResult(terminalActivitySchema, {
    state,
    ...(turnId ? { turnId } : {}),
    ...(app && /^[A-Za-z0-9_.+-]{1,32}$/.test(app) ? { app } : {}),
    ...(title ? { title } : {}),
    ...(message ? { message } : {}),
    ...(kind && ['permission', 'question', 'auth'].includes(kind) ? { kind } : {}),
    ...((state === 'working' || state === 'blocked') &&
    progress &&
    /^\d+$/.test(progress) &&
    Number(progress) <= 100
      ? { progress: Number(progress) }
      : {}),
  })
  return result.success ? { id, activity: result.data } : undefined
}

/** Child clear also removes descendants. Keep the most recently reported records at capacity. */
export function updateChildActivities(
  current: TerminalInfo['childActivities'],
  { id, activity }: ChildEvent,
): TerminalInfo['childActivities'] {
  if (!id) return undefined
  const records = (current ?? []).filter(
    (child) => child.id !== id && (activity !== undefined || !child.id.startsWith(id + '/')),
  )
  if (activity) records.push({ id, activity })
  return records.length ? records.slice(-terminalChildActivityLimit) : undefined
}

/** A bounded metadata observer. The PTY bytes themselves always pass through unchanged. */
export class TerminalMetadata {
  private mode: 'ground' | 'escape' | 'osc' | 'osc-escape' | 'string' | 'string-escape' = 'ground'
  private body = ''
  private oversized = false
  private activity: TerminalActivity | undefined
  private progress: TerminalProgress | undefined
  private cwd: string | undefined
  private commandRunning = false
  private readonly changed: (event: MetadataEvent) => void
  private readonly onQuery?: (reply: string) => void
  constructor(changed: (event: MetadataEvent) => void, onQuery?: (reply: string) => void) {
    this.changed = changed
    this.onQuery = onQuery
  }

  endProcess() {
    this.setProgress(undefined)
    if (this.commandRunning) {
      this.commandRunning = false
      this.changed({ type: 'command', running: false })
    }
    if (this.activity && !['done', 'error'].includes(this.activity.state)) this.setActivity()
    else this.changed({ type: 'children' })
  }

  private setProgress(progress: TerminalProgress | undefined) {
    if (sameProgress(this.progress, progress)) return
    this.progress = progress
    this.changed({ type: 'progress', progress })
  }

  private setActivity(activity?: TerminalActivity, turnId?: string) {
    if (!activity) this.changed({ type: 'children' })
    this.activity = activity
    this.changed({ type: 'activity', activity, ...(turnId ? { turnId } : {}) })
  }

  private complete(belTerminated: boolean) {
    const body = this.body
    this.body = ''
    this.mode = 'ground'
    if (this.oversized || Buffer.byteLength(body) + 4 > 4096) return
    const separator = body.indexOf(';')
    const command = body.slice(0, separator)
    const value = body.slice(separator + 1)
    if (separator < 0) return
    if (command === '0' || command === '2') {
      if (!value) this.changed({ type: 'title', title: undefined })
      else if (decodeResult(terminalTitleSchema, value).success)
        this.changed({ type: 'title', title: value })
    } else if (command === '7') {
      const cwd = parseOsc7Cwd(value)
      if (cwd && cwd !== this.cwd) {
        this.cwd = cwd
        this.changed({ type: 'cwd', cwd })
      }
    } else if (command === '9') {
      const parsed = parseOsc9Progress(value)
      if (!parsed) return
      if ('clear' in parsed) this.setProgress(undefined)
      else this.setProgress(parsed.progress)
    } else if (command === '7501') {
      if (value === '?') {
        this.onQuery?.(OSC_7501_CAPABILITY_REPLY_PREFIX + (belTerminated ? '\x07' : '\x1b\\'))
        return
      }
      const report = activityReport(value)
      if (!report) return
      if (report.id) this.changed({ type: 'children', ...report })
      else this.setActivity(report.activity, report.turnId)
    } else if (command === '133') {
      if (value === 'A' || value.startsWith('A;')) {
        this.endProcess()
      } else if (value === 'C' || value.startsWith('C;')) {
        if (!this.commandRunning) {
          this.commandRunning = true
          this.changed({ type: 'command', running: true })
        }
      } else if (value === 'D' || value.startsWith('D;')) {
        this.setProgress(undefined)
        const rawCode = value.length > 2 ? value.slice(2).split(';')[0]?.trim() : undefined
        const parsed = rawCode && /^-?\d{1,10}$/.test(rawCode) ? Number(rawCode) : undefined
        const exitCode = parsed !== undefined && Number.isSafeInteger(parsed) ? parsed : undefined
        const wasRunning = this.commandRunning
        this.commandRunning = false
        if (wasRunning || exitCode !== undefined) {
          this.changed({
            type: 'command',
            running: false,
            ...(exitCode !== undefined ? { exitCode } : {}),
          })
        }
      }
    }
  }

  write(data: string) {
    let belEmitted = false
    for (let index = 0; index < data.length; index++) {
      const char = data[index]
      if (this.mode === 'ground') {
        const esc = data.indexOf('\x1b', index)
        const bel = belEmitted ? -1 : data.indexOf('\x07', index)
        if (bel >= 0 && (esc < 0 || bel < esc)) {
          belEmitted = true
          this.changed({ type: 'bell' })
          index = bel
          continue
        }
        if (esc < 0) return
        index = esc
        this.mode = 'escape'
      } else if (this.mode === 'escape') {
        if (char === ']') {
          this.mode = 'osc'
          this.body = ''
          this.oversized = false
        } else if (['P', 'X', '^', '_'].includes(char)) this.mode = 'string'
        else {
          if (char === 'c') {
            this.setProgress(undefined)
            if (this.commandRunning) {
              this.commandRunning = false
              this.changed({ type: 'command', running: false })
            }
            this.setActivity()
          }
          this.mode = char === '\x1b' ? 'escape' : 'ground'
        }
      } else if (this.mode === 'string' || this.mode === 'string-escape') {
        if (char === '\x18' || char === '\x1a' || (this.mode === 'string-escape' && char === '\\'))
          this.mode = 'ground'
        else this.mode = char === '\x1b' ? 'string-escape' : 'string'
      } else if (char === '\x07' || (this.mode === 'osc-escape' && char === '\\')) {
        this.complete(char === '\x07')
      } else if (char === '\x18' || char === '\x1a') {
        this.body = ''
        this.mode = 'ground'
      } else if (char === '\x1b') this.mode = 'osc-escape'
      else if (this.mode === 'osc-escape') {
        // An ESC that isn't ST cancels this OSC and starts a new escape sequence.
        this.body = ''
        this.mode = this.oversized ? 'osc' : 'escape'
        if (!this.oversized) index--
      } else if (!this.oversized) {
        if (this.body.length >= 4092) {
          this.oversized = true
          this.body = ''
        } else this.body += char
      }
    }
  }
}
