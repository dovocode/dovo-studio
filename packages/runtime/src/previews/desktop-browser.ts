import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import {
  decode,
  mutableStruct,
  previewUrl,
  STUDIO_BROWSER_SCOPE,
  isPrivateBrowserProfile,
  remoteBrowserInputSchema,
  browserPageCertificateSchema,
  browserConsoleDeltaSchema,
  browserFocusedFrameOriginSchema,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { HttpError } from '../errors.js'
import type { AgentBrowserCommand } from './agent-browser.js'
import { browserScript, browserScriptResult } from './browser-script.js'
import { staleBrowserRef, nextBrowserSnapshotId } from './browser-targets.js'
import { browserObservationSchema, readBrowserObservation } from './browser-observation.js'
import { readDesktopBrowserTargets, type DesktopBrowserTarget } from './desktop-browser-host.js'

export const DESKTOP_BROWSER_PREFIX = 'desktop:'
const snapshots = new Map<string, { document: number; url: string; refs: Map<string, number> }>()
const commands = new Map<string, Promise<void>>()

export function desktopWorkspaceTargets(): DesktopBrowserTarget[] {
  const targets = readDesktopBrowserTargets().filter(
    (target) =>
      target.taskId === STUDIO_BROWSER_SCOPE &&
      !!target.tabId &&
      !isPrivateBrowserProfile(target.profileId),
  )
  const endpoints = new Set(targets.map((target) => target.endpoint))
  for (const endpoint of snapshots.keys()) if (!endpoints.has(endpoint)) snapshots.delete(endpoint)
  return targets
}

export function desktopBrowserTarget(id: string) {
  if (!id.startsWith(DESKTOP_BROWSER_PREFIX)) return undefined
  const tabId = id.slice(DESKTOP_BROWSER_PREFIX.length)
  return desktopWorkspaceTargets().find((target) => target.tabId === tabId)
}

const targetListSchema = mutableStruct({
  title: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
})

/** Live title/URL for listing, from the target's own token-scoped /json endpoint. */
export async function desktopBrowserList() {
  return Promise.all(
    desktopWorkspaceTargets().map(async (target) => {
      let title = ''
      let url = ''
      try {
        const endpoint = new URL(target.endpoint)
        const token = endpoint.pathname.split('/')[1] ?? ''
        const response = await fetch(`http://${endpoint.host}/${token}/json`, {
          signal: AbortSignal.timeout(2000),
        })
        if (response.ok) {
          const list: unknown = await response.json()
          const first = Array.isArray(list) ? list[0] : undefined
          if (first) {
            const parsed = decode(targetListSchema, first)
            title = parsed.title ?? ''
            url = parsed.url ?? ''
          }
        }
      } catch {
        /* A tab that is closing simply lists without live page details. */
      }
      return {
        id: `${DESKTOP_BROWSER_PREFIX}${target.tabId}`,
        kind: 'desktop' as const,
        ...(target.certificateSupported ? { certificateSupported: true } : {}),
        ...(target.consoleDeltaSupported ? { consoleDeltaSupported: true } : {}),
        ...(target.focusedFrameOriginSupported ? { focusedFrameOriginSupported: true } : {}),
        tabId: target.tabId as string,
        profileId: target.profileId,
        url,
        title,
      }
    }),
  )
}

type AxNode = {
  nodeId: string
  ignored?: boolean
  role?: { value?: string }
  name?: { value?: string }
  childIds?: readonly string[]
  backendDOMNodeId?: number
  value?: { value?: string | number | boolean }
  properties?: readonly { name: string; value: { value?: string | number | boolean } }[]
}

/** Format a CDP accessibility tree like a compact aria snapshot (bounded, readable lines). */
export function formatAxSnapshot(
  nodes: readonly AxNode[],
  limit = 32000,
  refFor?: (node: AxNode) => string | undefined,
): string {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  const lines: string[] = []
  const visit = (node: AxNode, depth: number) => {
    if (lines.join('').length > limit || depth > 40) return
    const role = node.role?.value ?? 'generic'
    const name = (node.name?.value ?? '').replace(/\s+/g, ' ').trim()
    if (!node.ignored && role !== 'generic' && role !== 'none') {
      const ref = refFor?.(node)
      const states = (node.properties ?? [])
        .filter((property) =>
          ['disabled', 'checked', 'selected', 'expanded', 'required', 'readonly', 'level'].includes(
            property.name,
          ),
        )
        .map((property) => ` [${property.name}=${JSON.stringify(property.value.value)}]`)
        .join('')
      const value = !['textbox', 'searchbox', 'spinbutton', 'combobox'].includes(role)
        ? node.value?.value
        : undefined
      lines.push(
        `${'  '.repeat(depth)}- ${role}${name ? ` ${JSON.stringify(name)}` : ''}${ref ? ` [ref=${ref}]` : ''}${states}${value !== undefined ? `: ${JSON.stringify(value)}` : ''}`,
      )
    }
    for (const childId of node.childIds ?? []) {
      const child = byId.get(childId)
      if (child)
        visit(child, node.ignored || role === 'generic' || role === 'none' ? depth : depth + 1)
    }
  }
  if (nodes[0]) visit(nodes[0], 0)
  return lines.join('\n').slice(0, limit)
}

const axTreeSchema = mutableStruct({
  nodes: Schema.Array(
    mutableStruct({
      nodeId: Schema.String,
      ignored: Schema.optional(Schema.Boolean),
      role: Schema.optional(mutableStruct({ value: Schema.optional(Schema.String) })),
      name: Schema.optional(mutableStruct({ value: Schema.optional(Schema.String) })),
      childIds: Schema.optional(Schema.Array(Schema.String)),
      backendDOMNodeId: Schema.optional(Schema.Number),
      value: Schema.optional(
        mutableStruct({
          value: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
        }),
      ),
      properties: Schema.optional(
        Schema.Array(
          mutableStruct({
            name: Schema.String,
            value: mutableStruct({
              value: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
            }),
          }),
        ),
      ),
    }),
  ),
})
const screenshotSchema = mutableStruct({ data: Schema.String })
const historySchema = mutableStruct({
  currentIndex: Schema.Number,
  entries: Schema.Array(mutableStruct({ id: Schema.Number })),
})

/** Minimal page-scoped CDP client for one command at a time. */
class PageCdp {
  private socket: WebSocket
  private sequence = 0
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  private events = new Map<string, () => void>()
  private constructor(socket: WebSocket) {
    this.socket = socket
    socket.on('message', (raw) => {
      let message: { id?: number; method?: string; result?: unknown; error?: { message?: string } }
      try {
        message = JSON.parse(
          (Array.isArray(raw)
            ? Buffer.concat(raw)
            : Buffer.isBuffer(raw)
              ? raw
              : Buffer.from(raw)
          ).toString('utf8'),
        ) as typeof message
      } catch {
        return
      }
      if (message.id !== undefined) {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        if (message.error)
          pending.reject(new HttpError(400, message.error.message ?? 'Browser command failed'))
        else pending.resolve(message.result)
      } else if (message.method) this.events.get(message.method)?.()
    })
    socket.once('close', () => {
      for (const pending of this.pending.values())
        pending.reject(new HttpError(503, 'Desktop browser disconnected'))
      this.pending.clear()
    })
    socket.on('error', () => socket.close())
  }
  static async open(endpoint: string) {
    const socket = new WebSocket(endpoint, { maxPayload: 16 * 1024 * 1024 })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.terminate()
        reject(new HttpError(504, 'Desktop browser connection timed out'))
      }, 10000)
      socket.once('open', () => {
        clearTimeout(timer)
        resolve()
      })
      socket.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
    })
    return new PageCdp(socket)
  }
  send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(
          new HttpError(
            504,
            `Desktop browser command timed out: ${method}. Inspect the page before retrying an action.`,
          ),
        )
      }, 15000)
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      })
      this.socket.send(JSON.stringify({ id, method, params }), (error) => {
        if (error) {
          this.pending.delete(id)
          clearTimeout(timer)
          reject(error)
        }
      })
    })
  }
  onceEvent(method: string) {
    return new Promise<void>((resolve) => this.events.set(method, resolve))
  }
  close() {
    this.socket.close()
  }
}

const keys: Record<string, { key: string; code: string; keyCode: number; text?: string }> = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
}

/** Match the managed browser's key spelling. Chords use CDP's native editing events. */
export function desktopKeyInput(value: string) {
  const match = /^((?:(?:Control|Meta|Alt|Shift)\+)*)(.+)$/u.exec(value)
  if (!match) throw new HttpError(400, `Desktop browser tabs do not support the key: ${value}`)
  const prefix = match[1]!
  const key = match[2]!
  const modifiers = prefix
    .split('+')
    .filter(Boolean)
    .reduce(
      (mask, modifier) => mask | ({ Alt: 1, Control: 2, Meta: 4, Shift: 8 }[modifier] ?? 0),
      0,
    )
  const named = keys[key]
  if (!named && !prefix && /^.$/u.test(key)) return { text: key }
  const letter = /^[a-z]$/i.test(key)
  const digit = /^[0-9]$/.test(key)
  const punctuation: Record<string, [string, number]> = {
    '+': ['Equal', 187],
    '=': ['Equal', 187],
    '-': ['Minus', 189],
    '/': ['Slash', 191],
    '.': ['Period', 190],
    ',': ['Comma', 188],
    '[': ['BracketLeft', 219],
    ']': ['BracketRight', 221],
    ';': ['Semicolon', 186],
    "'": ['Quote', 222],
    '`': ['Backquote', 192],
    '\\': ['Backslash', 220],
  }
  const symbol = punctuation[key]
  if (!named && !letter && !digit && !symbol)
    throw new HttpError(400, `Desktop browser tabs do not support the key: ${value}`)
  return {
    key: named?.key ?? key,
    code: named?.code ?? (letter ? `Key${key.toUpperCase()}` : digit ? `Digit${key}` : symbol![0]),
    windowsVirtualKeyCode: named?.keyCode ?? symbol?.[1] ?? key.toUpperCase().charCodeAt(0),
    modifiers: modifiers | (key === '+' ? 8 : 0),
    ...(!modifiers && named?.text ? { text: named.text } : {}),
  }
}

type ElementCommand =
  | { action: 'click' }
  | { action: 'focus' }
  | { action: 'visible' }
  | { action: 'scroll_into_view' }
  | { action: 'select'; option: string }
  | { action: 'fill'; text: string }
  | { action: 'scroll'; deltaY: number }

function elementAction(command: ElementCommand) {
  if (command.action === 'click')
    return `el.scrollIntoView({ block: 'center' }); el.click(); return true`
  if (command.action === 'focus')
    return `el.focus({ preventScroll: true }); if (document.activeElement !== el && !el.contains(document.activeElement)) throw new Error('Element cannot receive keyboard input'); return true`
  if (command.action === 'visible')
    return `const size = el.getBoundingClientRect(); return size.width > 0 && size.height > 0 && getComputedStyle(el).visibility === 'visible'`
  if (command.action === 'scroll_into_view')
    return `el.scrollIntoView({ block: 'center' }); return true`
  if (command.action === 'select')
    return `if (!(el instanceof HTMLSelectElement) || el.matches(':disabled') || ![...el.options].some(option => option.value === ${JSON.stringify(command.option)} && !option.matches(':disabled'))) throw new Error('Choose an enabled select option'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(command.option)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true`
  if (command.action === 'scroll')
    return `el.scrollBy(0, ${JSON.stringify(command.deltaY)}); return true`
  return `{
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set ?? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if ('value' in el && setter) setter.call(el, ${JSON.stringify(command.text)}); else if (el.isContentEditable) el.textContent = ${JSON.stringify(command.text)}; else throw new Error('Element is not fillable');
        el.dispatchEvent(new InputEvent('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true
      }`
}

/** Locate exactly one element; never fall back to the user's focused page or control. */
function finderExpression(selector: string, command: ElementCommand) {
  if (/^(role|xpath|id|data-testid)=/.test(selector))
    throw new HttpError(
      400,
      'Desktop browser tabs support CSS selectors and text= lookups. Use a CSS selector, or evaluate a script for role-based lookup.',
    )
  const matches = selector.startsWith('text=')
    ? `[...document.querySelectorAll('body *')].filter((el) => el.children.length === 0 || ['BUTTON','A','LABEL','LI','SPAN'].includes(el.tagName)).filter((el) => (el.textContent ?? '').trim() === ${JSON.stringify(selector.slice(5).replace(/^"|"$/g, ''))})`
    : `[...document.querySelectorAll(${JSON.stringify(selector)})]`
  return `(() => { const matches = ${matches}; ${command.action === 'visible' ? 'if (!matches.length) return false;' : ''} if (matches.length !== 1) throw new Error('Expected one element; found ' + matches.length + '. Take a fresh snapshot and use its ref.'); const el = matches[0]; ${elementAction(command)} })()`
}

const withTimeout = async <T>(pending: Promise<T>, ms: number): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      pending,
      new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms))),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function actOnElement(
  cdp: PageCdp,
  endpoint: string,
  selector: string,
  command: ElementCommand,
  authorize: () => void,
) {
  if (!selector.startsWith('ref=')) {
    return browserScript(cdp, finderExpression(selector, command))
  }
  const snapshot = snapshots.get(endpoint)
  const backendNodeId = snapshot?.refs.get(selector.slice(4))
  if (!snapshot || backendNodeId === undefined) throw staleBrowserRef()
  let resolved: { object: { objectId?: string } }
  try {
    resolved = decode(
      mutableStruct({ object: mutableStruct({ objectId: Schema.optional(Schema.String) }) }),
      await cdp.send('DOM.resolveNode', { backendNodeId }),
    )
  } catch (error) {
    if (error instanceof HttpError && /no node with given id/i.test(error.message)) {
      throw staleBrowserRef()
    }
    throw error
  }
  const objectId = resolved.object.objectId
  if (!objectId) throw staleBrowserRef()
  try {
    authorize()
    return browserScriptResult(
      await cdp.send('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: `function() { const el = this; if (!el.isConnected || el.ownerDocument !== document || performance.timeOrigin !== ${snapshot.document} || location.href !== ${JSON.stringify(snapshot.url)}) throw new Error('This element reference is stale. Take a fresh snapshot.'); ${elementAction(command)} }`,
        returnByValue: true,
      }),
    )
  } finally {
    await cdp.send('Runtime.releaseObject', { objectId })
  }
}

/** Read bounded engine-side console entries since `(after, generation)` from a desktop tab. */
export async function desktopBrowserConsoleDelta(
  id: string,
  options: { after?: number; generation?: number; clear?: boolean },
  authorize: () => void,
) {
  authorize()
  const target = desktopBrowserTarget(id)
  if (!target)
    throw new HttpError(
      404,
      'Desktop browser tab not found. Open the tab in the desktop Browser workspace, then list sessions again.',
    )
  if (!target.consoleDeltaSupported)
    throw new HttpError(409, 'Update the desktop app on this computer to read console deltas.')
  const expectedEpoch = target.epoch
  const cdp = await PageCdp.open(target.endpoint)
  try {
    authorize()
    const delta = decode(browserConsoleDeltaSchema, await cdp.send('Dovo.consoleDelta', options))
    authorize()
    const latest = desktopBrowserTarget(id)
    if (
      !latest ||
      latest.endpoint !== target.endpoint ||
      (expectedEpoch !== undefined && latest.epoch !== expectedEpoch)
    )
      throw new HttpError(409, 'The desktop tab changed while reading console deltas.')
    return { ok: true as const, delta }
  } finally {
    cdp.close()
  }
}

/** Read the authoritative main-process focused-frame origin and documentId for a desktop tab. */
export async function desktopBrowserFocusedFrameOrigin(
  id: string,
  options: { expectedOrigin?: string; requireMatch?: boolean },
  authorize: () => void,
) {
  authorize()
  const target = desktopBrowserTarget(id)
  if (!target)
    throw new HttpError(
      404,
      'Desktop browser tab not found. Open the tab in the desktop Browser workspace, then list sessions again.',
    )
  if (!target.focusedFrameOriginSupported)
    throw new HttpError(
      409,
      'Update the desktop app on this computer to verify the focused frame origin.',
    )
  const expectedEpoch = target.epoch
  const cdp = await PageCdp.open(target.endpoint)
  try {
    authorize()
    const focus = decode(
      browserFocusedFrameOriginSchema,
      await cdp.send('Dovo.focusedFrameOrigin', options),
    )
    authorize()
    const latest = desktopBrowserTarget(id)
    if (
      !latest ||
      latest.endpoint !== target.endpoint ||
      (expectedEpoch !== undefined && latest.epoch !== expectedEpoch)
    )
      throw new HttpError(409, 'The desktop tab changed while checking the focused frame origin.')
    return { ok: true as const, focus }
  } finally {
    cdp.close()
  }
}

/** Run one agent browser command against a live desktop Browser-workspace tab. */
export async function desktopBrowserCommand(
  id: string,
  command: AgentBrowserCommand | { action: 'certificate' },
  authorize: () => void,
) {
  authorize()
  const target = desktopBrowserTarget(id)
  if (!target)
    throw new HttpError(
      404,
      'Desktop browser tab not found. Open the tab in the desktop Browser workspace, then list sessions again.',
    )
  const expectedEpoch = target.epoch
  const operation = (commands.get(target.endpoint) ?? Promise.resolve()).then(() =>
    runDesktopBrowserCommand(id, command, authorize, target.endpoint, expectedEpoch),
  )
  const settled = operation.then(
    () => {},
    () => {},
  )
  commands.set(target.endpoint, settled)
  try {
    return await operation
  } finally {
    if (commands.get(target.endpoint) === settled) commands.delete(target.endpoint)
  }
}

async function runDesktopBrowserCommand(
  id: string,
  command: AgentBrowserCommand | { action: 'certificate' },
  authorize: () => void,
  endpoint: string,
  expectedEpoch?: number,
) {
  authorize()
  const target = desktopBrowserTarget(id)
  if (
    !target ||
    target.endpoint !== endpoint ||
    (expectedEpoch !== undefined && target.epoch !== expectedEpoch)
  )
    throw new HttpError(
      404,
      'Desktop browser tab not found. Open the tab in the desktop Browser workspace, then list sessions again.',
    )
  if (command.action === 'certificate' && !target.certificateSupported)
    throw new HttpError(409, 'Update the desktop app on this computer to view the certificate.')
  const cdp = await PageCdp.open(target.endpoint)
  try {
    authorize()
    if (command.action === 'certificate') {
      const certificate = decode(
        browserPageCertificateSchema,
        await cdp.send('Dovo.getPageCertificate'),
      )
      authorize()
      if (desktopBrowserTarget(id)?.endpoint !== target.endpoint)
        throw new HttpError(409, 'The desktop tab changed during certificate inspection.')
      return { ok: true as const, certificate }
    }
    if (
      ('frame' in command && command.frame) ||
      (command.action === 'snapshot' && command.selector) ||
      ['hover', 'drag', 'network'].includes(command.action)
    )
      throw new HttpError(409, 'Choose a runtime browser tab for this action.')
    const isNav = ['navigate', 'back', 'forward', 'reload'].includes(command.action)
    if (isNav) {
      try {
        await cdp.send('Page.enable')
      } catch (error) {
        if (error instanceof HttpError && error.status === 504) {
          authorize()
          await delay(250)
          await cdp.send('Page.enable')
        } else {
          throw error
        }
      }
    }
    if (isNav || command.action === 'close') snapshots.delete(target.endpoint)
    const loaded = () => withTimeout(cdp.onceEvent('Page.loadEventFired'), 10000)
    let scriptResult: unknown
    let matched: boolean | undefined
    switch (command.action) {
      case 'close':
        await cdp.send('Page.close')
        return { ok: true as const }
      case 'navigate': {
        const waiting = loaded()
        await cdp.send('Page.navigate', { url: previewUrl(command.url) })
        await waiting
        break
      }
      case 'back':
      case 'forward': {
        const history = decode(historySchema, await cdp.send('Page.getNavigationHistory'))
        const entry = history.entries[history.currentIndex + (command.action === 'back' ? -1 : 1)]
        if (!entry) throw new HttpError(400, `Cannot go ${command.action} in this tab`)
        const waiting = loaded()
        await cdp.send('Page.navigateToHistoryEntry', { entryId: entry.id })
        await waiting
        break
      }
      case 'reload': {
        const waiting = loaded()
        await cdp.send('Page.reload')
        await waiting
        break
      }
      case 'evaluate':
        scriptResult = await browserScript(cdp, command.script)
        break
      case 'wait': {
        const { condition } = command
        if (condition.kind !== 'selector' && condition.kind !== 'url')
          throw new HttpError(409, 'Use a runtime browser tab to wait for browser events.')
        const until = performance.now() + (command.timeoutMs ?? 10000)
        for (;;) {
          authorize()
          matched =
            condition.kind === 'selector'
              ? (await actOnElement(
                  cdp,
                  target.endpoint,
                  condition.selector,
                  { action: 'visible' },
                  authorize,
                )) === (condition.visible ?? true)
              : (await browserScript(cdp, 'location.href')) ===
                new URL(previewUrl(condition.url)).href
          const remaining = until - performance.now()
          if (matched || remaining <= 0) break
          await delay(Math.min(100, remaining))
        }
        break
      }
      case 'click':
      case 'scroll_into_view':
      case 'select':
      case 'fill': {
        await actOnElement(cdp, target.endpoint, command.selector, command, authorize)
        break
      }
      case 'key': {
        decode(remoteBrowserInputSchema, { type: 'key', key: command.key })
        const input = desktopKeyInput(command.key)
        if (command.selector)
          await actOnElement(cdp, target.endpoint, command.selector, { action: 'focus' }, authorize)
        if (!('code' in input)) await cdp.send('Input.insertText', input)
        else {
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...input })
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...input, text: undefined })
        }
        break
      }
      case 'scroll':
        if (command.selector)
          await actOnElement(cdp, target.endpoint, command.selector, command, authorize)
        else await browserScript(cdp, `window.scrollBy(0, ${JSON.stringify(command.deltaY)})`)
        break
      case 'snapshot':
      case 'elements':
      case 'screenshot':
        break
    }
    authorize()
    const page = decode(
      mutableStruct({ url: Schema.String, title: Schema.String, document: Schema.Number }),
      await browserScript(
        cdp,
        '({ url: location.href, title: document.title, document: performance.timeOrigin })',
      ),
    )
    const details = {
      ok: true as const,
      url: page.url,
      title: page.title,
      ...(matched !== undefined ? { matched } : {}),
    }
    if (command.action === 'evaluate') return { ...details, result: scriptResult }
    if (command.action === 'elements')
      return {
        ...details,
        ...decode(
          browserObservationSchema,
          await browserScript(cdp, `(${readBrowserObservation.toString()})()`),
        ),
      }
    if (command.action === 'screenshot') {
      const screenshot = decode(
        screenshotSchema,
        await cdp.send('Page.captureScreenshot', { format: 'png' }),
      )
      return { ...details, image: screenshot.data }
    }
    await cdp.send('Accessibility.enable')
    snapshots.delete(target.endpoint)
    const tree = decode(axTreeSchema, await cdp.send('Accessibility.getFullAXTree'))
    const refs = new Map<string, number>()
    const generation = nextBrowserSnapshotId()
    const snapshot = formatAxSnapshot(tree.nodes, 32001, (node) => {
      if (!node.backendDOMNodeId) return undefined
      const ref = `${generation}-${node.nodeId}`
      refs.set(ref, node.backendDOMNodeId)
      return ref
    })
    snapshots.set(target.endpoint, { document: page.document, url: page.url, refs })
    return {
      ...details,
      snapshot: snapshot.slice(0, 32000),
      snapshotTruncated: snapshot.length > 32000,
    }
  } finally {
    cdp.close()
  }
}
