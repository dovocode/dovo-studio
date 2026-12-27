import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'
import { findRipgrepBinary } from '../agent-tools/ripgrep.js'
import {
  TabRewindBuffer,
  buildLivePageTextEditDraft,
  canDispatchBrowserInput,
  createBrowserLease,
  createResponseForkScenario,
  evaluateRegionReading,
  handoffBrowserLease,
  holdForkedResponse,
  releaseForkedResponse,
  type BrowserControllerLease,
  type BrowserRegionBinding,
  type ForkedResponseRule,
  type ResponseForkScenario,
  type RewindDiagnosticEvent,
  type RewindFrame,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

const runExec = promisify(execFile)

/**
 * Runtime manager for Browser Rounds 1 & 2 capabilities:
 * - Opt-in Tab Rewind buffers (private tabs excluded)
 * - Continue-on-Phone controller leases with generation fencing
 * - Fork-the-Next-Response deterministic scenarios
 * - Signed-in Browser Region bindings (private profiles excluded)
 * - Live-page text edit -> exact `file:line` source locator
 */
function normalizeComparableUrl(raw: string): string {
  try {
    const parsed = new URL(raw)
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/'
    return `${parsed.origin}${pathname}`
  } catch {
    return raw.replace(/\/+$/, '')
  }
}

function urlMatchesBinding(pageUrl: string, bindingUrl: string): boolean {
  if (!pageUrl || !bindingUrl) return false
  if (pageUrl === bindingUrl) return true
  const pageNorm = normalizeComparableUrl(pageUrl)
  const bindingNorm = normalizeComparableUrl(bindingUrl)
  return pageNorm === bindingNorm || pageUrl.startsWith(bindingUrl)
}

export class BrowserLiveTools {
  private readonly rewindBuffers = new Map<string, TabRewindBuffer>()
  private readonly rewindSequences = new Map<string, number>()
  private readonly leases = new Map<string, BrowserControllerLease>()
  private readonly forkScenarios = new Map<string, ResponseForkScenario>()
  private readonly regionBindings = new Map<string, BrowserRegionBinding>()

  // --- Tab Rewind ---

  enableRewind(tabId: string, isPrivate: boolean): { enabled: boolean; reason?: string } {
    if (isPrivate) {
      return { enabled: false, reason: 'Private tabs are excluded from Tab Rewind.' }
    }
    if (!this.rewindBuffers.has(tabId)) {
      this.rewindBuffers.set(tabId, new TabRewindBuffer(tabId, false))
      this.rewindSequences.set(tabId, 0)
    }
    return { enabled: true }
  }

  isRewindEnabled(tabId: string): boolean {
    return this.rewindBuffers.has(tabId)
  }

  captureRewindFrame(
    tabId: string,
    data: Uint8Array | Buffer | string,
    url: string,
    drawnByViewer: boolean,
    mimeType = 'image/jpeg',
  ): boolean {
    if (!this.rewindBuffers.has(tabId)) return false
    let dataUrl: string
    let byteLength: number
    if (typeof data === 'string') {
      dataUrl = data.startsWith('data:') ? data : `data:${mimeType};base64,${data}`
      const payload = data.startsWith('data:') ? (data.split(',')[1] ?? '') : data
      byteLength = Buffer.byteLength(payload, 'base64')
    } else {
      const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      dataUrl = `data:${mimeType};base64,${buf.toString('base64')}`
      byteLength = buf.byteLength
    }
    if (byteLength <= 0) return false
    const seq = (this.rewindSequences.get(tabId) ?? 0) + 1
    this.rewindSequences.set(tabId, seq)
    return this.recordRewindFrame(tabId, {
      seq,
      drawnAt: Date.now(),
      drawnByViewer,
      byteLength,
      dataUrl,
      url,
    })
  }

  recordRewindFrame(tabId: string, frame: RewindFrame): boolean {
    return this.rewindBuffers.get(tabId)?.recordFrame(frame) ?? false
  }

  recordRewindEvent(tabId: string, event: RewindDiagnosticEvent): boolean {
    return this.rewindBuffers.get(tabId)?.recordEvent(event) ?? false
  }

  inspectRewind(tabId: string, seq?: number) {
    const buf = this.rewindBuffers.get(tabId)
    if (!buf) return { frames: [], correlatedEvents: [] }
    const frames = buf.listFrames()
    if (seq === undefined) return { frames, correlatedEvents: [] }
    return { frames, ...buf.inspectAt(seq) }
  }

  clearRewind(tabId: string): void {
    this.rewindBuffers.get(tabId)?.clear()
    this.rewindBuffers.delete(tabId)
    this.rewindSequences.delete(tabId)
  }

  // --- Continue on Phone (Controller Lease) ---

  handoffSession(
    sessionId: string,
    nextDeviceId: string,
    isPrivate = false,
  ): BrowserControllerLease {
    if (isPrivate) {
      throw new HttpError(403, 'Private tabs cannot be handed off across devices.')
    }
    const existing = this.leases.get(sessionId)
    const next = existing
      ? handoffBrowserLease(existing, nextDeviceId)
      : createBrowserLease(sessionId, nextDeviceId)
    this.leases.set(sessionId, next)
    return next
  }

  assertInputLease(sessionId: string, deviceId: string, generation: number): void {
    const lease = this.leases.get(sessionId)
    if (!lease) return
    if (!canDispatchBrowserInput(lease, deviceId, generation)) {
      throw new HttpError(
        409,
        `Stale browser controller rejected: active=${lease.controllerDeviceId}@gen${lease.generation}`,
      )
    }
  }

  // --- Fork the Next Response ---

  createForkScenario(
    scenarioId: string,
    routePattern: string,
    rules: readonly ForkedResponseRule[],
  ): ResponseForkScenario {
    const scenario = createResponseForkScenario(scenarioId, routePattern, rules)
    this.forkScenarios.set(scenarioId, scenario)
    return scenario
  }

  holdForkTab(scenarioId: string, tabId: string): ResponseForkScenario {
    const current = this.forkScenarios.get(scenarioId)
    if (!current) throw new HttpError(404, 'Response fork scenario not found')
    const next = holdForkedResponse(current, tabId)
    this.forkScenarios.set(scenarioId, next)
    return next
  }

  releaseForkTab(scenarioId: string, tabId: string) {
    const current = this.forkScenarios.get(scenarioId)
    if (!current) throw new HttpError(404, 'Response fork scenario not found')
    const result = releaseForkedResponse(current, tabId)
    this.forkScenarios.set(scenarioId, result.scenario)
    return result
  }

  // --- Signed-in Browser Region Bindings ---

  upsertRegionBinding(binding: BrowserRegionBinding): BrowserRegionBinding {
    if (binding.isPrivate) {
      throw new HttpError(403, 'Private browser profiles cannot be pinned as region tiles.')
    }
    this.regionBindings.set(binding.id, binding)
    return binding
  }

  listRegionBindings(): BrowserRegionBinding[] {
    return [...this.regionBindings.values()]
  }

  matchingRegionBindings(url: string, profileId?: string): BrowserRegionBinding[] {
    if (!url) return []
    const out: BrowserRegionBinding[] = []
    for (const binding of this.regionBindings.values()) {
      if (binding.isPrivate) continue
      if (profileId && binding.profileId !== 'default' && binding.profileId !== profileId) continue
      if (urlMatchesBinding(url, binding.url)) out.push(binding)
    }
    return out
  }

  removeRegionBinding(id: string): boolean {
    return this.regionBindings.delete(id)
  }

  recordRegionReading(id: string, observedText: string | null) {
    const current = this.regionBindings.get(id)
    if (!current) throw new HttpError(404, 'Region binding not found')
    const res = evaluateRegionReading(current, observedText)
    this.regionBindings.set(id, res.binding)
    return res
  }

  // --- Live-Page Text Edit -> Exact Source Locator ---

  async locateLiveEditSource(input: {
    repoCwd: string
    url: string
    selector: string
    beforeText: string
    afterText: string
  }): Promise<{
    candidates: Array<{ file: string; line: number }>
    exactMatch: boolean
    draft: string
  }> {
    const candidates: Array<{ file: string; line: number }> = []
    const needle = input.beforeText.trim()
    if (needle.length >= 2 && needle.length <= 120) {
      try {
        const rg = findRipgrepBinary(input.repoCwd)
        if (!rg) throw new Error('ripgrep unavailable')
        const { stdout } = await runExec(
          rg.binary,
          [
            '-n',
            '-F',
            '--max-count',
            '3',
            '--glob',
            '*.{ts,tsx,js,jsx,html,vue,svelte}',
            needle,
            '.',
          ],
          { cwd: input.repoCwd, timeout: 8000, maxBuffer: 256 * 1024 },
        )
        for (const row of stdout.split('\n')) {
          const match = row.match(/^([^:]+):(\d+):/)
          if (match)
            candidates.push({ file: match[1]!.replace(/^\.\//, ''), line: Number(match[2]) })
          if (candidates.length >= 3) break
        }
      } catch {
        // Fallback when ripgrep is not installed on the host.
        const walk = (dir: string) => {
          if (candidates.length >= 3) return
          for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (candidates.length >= 3) return
            if (entry.name === 'node_modules' || entry.name === '.git') continue
            const full = join(dir, entry.name)
            if (entry.isDirectory()) walk(full)
            else if (/\.(?:ts|tsx|js|jsx|html|vue|svelte)$/.test(entry.name)) {
              const lines = readFileSync(full, 'utf8').split('\n')
              for (let i = 0; i < lines.length && candidates.length < 3; i++) {
                if (lines[i]!.includes(needle))
                  candidates.push({ file: relative(input.repoCwd, full), line: i + 1 })
              }
            }
          }
        }
        try {
          walk(input.repoCwd)
        } catch {
          // Directory unreadable
        }
      }
    }
    return {
      candidates,
      exactMatch: candidates.length === 1,
      draft: buildLivePageTextEditDraft({
        url: input.url,
        selector: input.selector,
        beforeText: input.beforeText,
        afterText: input.afterText,
        candidates,
      }),
    }
  }
}
