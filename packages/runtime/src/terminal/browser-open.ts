import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  resolveTerminalBrowserOpen,
  type TerminalBrowserOpenEvent,
  type TerminalBrowserRouteResult,
} from '@dovo/protocol'

const MAX_RECENT_EVENTS = 50

interface TerminalOpenToken {
  terminalId: string
  taskId: string
  token: string
}

/**
 * Generates an unprivileged `BROWSER` shim for integrated terminals and records validated
 * URL-open requests so desktop/web/mobile open them in the thread's integrated Browser workspace.
 */
export class TerminalBrowserOpenService {
  private readonly tokens = new Map<string, TerminalOpenToken>()
  private readonly events: TerminalBrowserOpenEvent[] = []
  private _revision = 0
  private shimPath?: string
  private origin?: string

  constructor(
    private readonly dir: string,
    private readonly onChanged?: () => void,
  ) {}

  get revision(): number {
    return this._revision
  }

  /** Set the local loopback runtime origin (`http://127.0.0.1:<port>`) once HTTP starts listening. */
  setOrigin(origin: string): void {
    this.origin = origin.replace(/\/$/, '')
  }

  list(): TerminalBrowserOpenEvent[] {
    return [...this.events]
  }

  acknowledge(id: string): boolean {
    const index = this.events.findIndex((event) => event.id === id)
    if (index < 0) return false
    this.events.splice(index, 1)
    this._revision++
    this.onChanged?.()
    return true
  }

  /** Issue a scoped per-terminal nonce and return env vars (`BROWSER`, `DOVO_BROWSER_OPEN_*`). */
  environmentForTerminal(terminalId: string, taskId: string): Record<string, string> {
    if (!this.origin) return {}
    const token = randomBytes(24).toString('base64url')
    this.tokens.set(terminalId, { terminalId, taskId, token })
    const shim = this.ensureShimScript()
    return {
      BROWSER: shim,
      DOVO_BROWSER_OPEN_URL: `${this.origin}/api/terminals/browser-open`,
      DOVO_BROWSER_OPEN_TOKEN: token,
      DOVO_BROWSER_OPEN_TERMINAL_ID: terminalId,
    }
  }

  releaseTerminal(terminalId: string): void {
    this.tokens.delete(terminalId)
  }

  /** Validate a per-terminal loopback token using constant-time comparison. */
  verifyTerminalToken(terminalId: string, candidate: string): TerminalOpenToken | undefined {
    const record = this.tokens.get(terminalId)
    if (!record || !candidate) return undefined
    const a = Buffer.from(record.token, 'utf8')
    const b = Buffer.from(candidate, 'utf8')
    if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined
    return record
  }

  /** Record a URL open request after pure scheme & safety validation. */
  record(input: {
    terminalId: string
    taskId: string
    rawUrl: string
    hasBrowserWorkspace?: boolean
  }): TerminalBrowserRouteResult & { event?: TerminalBrowserOpenEvent } {
    const routed = resolveTerminalBrowserOpen({
      rawUrl: input.rawUrl,
      hasBrowserWorkspace: input.hasBrowserWorkspace ?? true,
    })
    if (routed.route === 'reject' || !routed.url) {
      return routed
    }
    const event: TerminalBrowserOpenEvent = {
      id: randomUUID(),
      terminalId: input.terminalId,
      taskId: input.taskId,
      url: routed.url,
      openedAt: new Date().toISOString(),
    }
    this.events.push(event)
    if (this.events.length > MAX_RECENT_EVENTS) {
      this.events.splice(0, this.events.length - MAX_RECENT_EVENTS)
    }
    this._revision++
    this.onChanged?.()
    return { ...routed, event }
  }

  private ensureShimScript(): string {
    if (this.shimPath) return this.shimPath
    mkdirSync(this.dir, { recursive: true })
    if (process.platform === 'win32') {
      const scriptPath = join(this.dir, 'dovo-browser-open.cmd')
      const content = [
        '@echo off',
        'setlocal',
        'if "%~1"=="" exit /b 1',
        "node -e \"const u=process.argv[1];fetch(process.env.DOVO_BROWSER_OPEN_URL,{method:'POST',headers:{'content-type':'application/json','x-dovo-browser-open-token':process.env.DOVO_BROWSER_OPEN_TOKEN||''},body:JSON.stringify({terminalId:process.env.DOVO_BROWSER_OPEN_TERMINAL_ID,url:u})}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\" \"%~1\"",
        '',
      ].join('\r\n')
      writeFileSync(scriptPath, content, 'utf8')
      this.shimPath = scriptPath
      return scriptPath
    }
    const scriptPath = join(this.dir, 'dovo-browser-open.sh')
    const content = [
      '#!/bin/sh',
      'set -eu',
      'if [ "$#" -lt 1 ] || [ -z "${DOVO_BROWSER_OPEN_URL:-}" ]; then exit 1; fi',
      "exec node -e \"const u=process.argv[1];fetch(process.env.DOVO_BROWSER_OPEN_URL,{method:'POST',headers:{'content-type':'application/json','x-dovo-browser-open-token':process.env.DOVO_BROWSER_OPEN_TOKEN||''},body:JSON.stringify({terminalId:process.env.DOVO_BROWSER_OPEN_TERMINAL_ID,url:u})}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\" \"$1\"",
      '',
    ].join('\n')
    writeFileSync(scriptPath, content, { encoding: 'utf8', mode: 0o755 })
    chmodSync(scriptPath, 0o755)
    this.shimPath = scriptPath
    return scriptPath
  }
}
