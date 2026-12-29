import { parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5'
import { randomUUID } from 'node:crypto'
import {
  bugCapsuleSchema,
  decode,
  redactBugCapsuleHeaders,
  redactCredentialText,
  visualLayoutAuditReportSchema,
  type BugCapsule,
  type VisualLayoutAuditViewport,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { now, type RuntimeRecordStore } from '../storage/runtime-records.js'

function cleanUrl(input: string) {
  try {
    const url = new URL(input)
    if (!['http:', 'https:'].includes(url.protocol)) return '[REDACTED]'
    return url.origin + url.pathname
  } catch {
    return '[REDACTED]'
  }
}
const clean = (text: string) =>
  redactCredentialText(text).replace(
    /(authorization|cookie|api[-_]?key|token|password|secret)["']?\s*[:=]\s*[^\r\n]*/gi,
    '$1=[REDACTED]',
  )
function cleanDom(text: string) {
  const tree = parseFragment(text)
  const pending: DefaultTreeAdapterTypes.ParentNode[] = [tree]
  while (pending.length) {
    const node = pending.pop()!
    node.childNodes = node.childNodes.filter((child) => {
      if (!('tagName' in child)) return child.nodeName === '#text'
      if (
        ['script', 'style', 'textarea', 'template', 'noscript'].includes(child.tagName) ||
        child.attrs.some((attr) => attr.name === 'contenteditable')
      )
        return false
      child.attrs = []
      pending.push(child)
      return true
    })
  }
  return clean(serialize(tree)).slice(0, 16000)
}

export function auditLayout(url: string, viewports: VisualLayoutAuditViewport[]) {
  if (!viewports.length) throw new HttpError(400, 'At least one viewport is required')
  const results = viewports.map((v) => {
    if (
      v.width <= 0 ||
      v.height <= 0 ||
      Math.min(v.clippedElementCount, v.overlappingTapTargetCount, v.contrastViolationCount) < 0
    )
      throw new HttpError(400, 'Invalid viewport dimensions or violation counts')
    const findings = [
      ...(v.hasHorizontalOverflow ? ['Horizontal overflow'] : []),
      ...(v.clippedElementCount ? ['Clipped elements: ' + v.clippedElementCount] : []),
      ...(v.overlappingTapTargetCount
        ? ['Overlapping tap targets: ' + v.overlappingTapTargetCount]
        : []),
      ...(v.contrastViolationCount ? ['Low contrast: ' + v.contrastViolationCount] : []),
    ]
    return { ...v, findings, passed: !findings.length }
  })
  return decode(visualLayoutAuditReportSchema, {
    url: cleanUrl(url),
    viewports: results,
    passed: results.every((v) => v.passed),
    auditedAt: now(),
  })
}
export class BugCapsules {
  private records
  constructor(store: RuntimeRecordStore) {
    this.records = store.collection('capsule', bugCapsuleSchema)
  }
  capture(input: Omit<BugCapsule, 'id' | 'createdAt' | 'redactedFieldCount'>) {
    let redactedFieldCount = 0
    const networkEntries = input.networkEntries.map((entry) => {
      const { headers, redactedCount } = redactBugCapsuleHeaders(entry.headers)
      redactedFieldCount += redactedCount
      return {
        ...entry,
        url: cleanUrl(entry.url),
        errorText: entry.errorText && clean(entry.errorText),
        headers: Object.fromEntries(
          Object.entries(headers).map(([k, v]) => [
            k,
            /^(content-type|content-length|accept|cache-control)$/i.test(k)
              ? clean(v)
              : '[REDACTED]',
          ]),
        ),
      }
    })
    const id = randomUUID()
    return this.records.put(id, {
      ...input,
      id,
      createdAt: now(),
      screenshotRef:
        input.screenshotRef && /^[a-z0-9._-]+$/i.test(input.screenshotRef)
          ? input.screenshotRef
          : undefined,
      url: cleanUrl(input.url),
      domSnippet: cleanDom(input.domSnippet),
      consoleEntries: input.consoleEntries.map((e) => ({
        ...e,
        message: clean(e.message),
        source: e.source && cleanUrl(e.source),
      })),
      networkEntries,
      devServerStderrTail: clean(input.devServerStderrTail).slice(-16000),
      redactedFieldCount,
    })
  }
  list(taskId?: string) {
    return this.records.list().filter((c) => !taskId || c.taskId === taskId)
  }
  read(id: string, taskId?: string) {
    const c = this.records.require(id)
    if (taskId && c.taskId !== taskId) throw new HttpError(403, 'Outside this thread')
    return c
  }
  report(id: string, taskId?: string) {
    const c = this.read(id, taskId)
    return {
      capsuleId: id,
      viewport: c.viewport,
      createdAt: c.createdAt,
      redactedFieldCount: c.redactedFieldCount,
      consoleLevels: c.consoleEntries.map((e) => e.level),
      requests: c.networkEntries.map(({ method, status, failed, durationMs }) => ({
        method,
        status,
        failed,
        durationMs,
      })),
    }
  }
}

export async function inspectPreview(
  s: Services,
  taskId: string,
  input: string,
  audit: boolean,
  terminalId?: string,
) {
  let devServerStderrTail = ''
  if (terminalId) {
    const terminal = s.terminals.get(terminalId)
    if (terminal.info.taskId !== taskId)
      throw new HttpError(403, 'Choose a terminal in this thread')
    devServerStderrTail = terminal.buffer.slice(-16000)
  }
  const url = URL.parse(input)
  if (
    !url ||
    url.protocol !== 'http:' ||
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.username ||
    url.password ||
    !(await s.threadServers.list(taskId)).servers.some((server) => server.port === Number(url.port))
  )
    throw new HttpError(403, 'Choose a local preview owned by this thread')
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    await context.route('**/*', (route) => {
      const req = route.request()
      return new URL(req.url()).origin === url.origin && ['GET', 'HEAD'].includes(req.method())
        ? route.continue()
        : route.abort()
    })
    await context.routeWebSocket('**/*', (socket) => socket.close())
    const page = await context.newPage()
    const consoleEntries: BugCapsule['consoleEntries'] = [],
      networkEntries: BugCapsule['networkEntries'] = []
    page.on('console', (msg) => {
      if (consoleEntries.length < 100)
        consoleEntries.push({
          message: msg.text().slice(0, 4000),
          level: msg.type() === 'error' ? 'error' : msg.type() === 'warning' ? 'warn' : 'log',
          timestamp: now(),
        })
    })
    page.on('response', (response) => {
      if (networkEntries.length >= 100) return
      const req = response.request()
      networkEntries.push({
        method: req.method(),
        url: response.url(),
        status: response.status(),
        durationMs: Math.max(0, req.timing().responseStart),
        headers: response.headers(),
        failed: response.status() >= 400,
      })
    })
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 10000 })
    if (!audit)
      return {
        capsule: s.bugCapsules.capture({
          taskId,
          url: input,
          viewport: page.viewportSize()!,
          domSnippet: (await page.content()).slice(0, 16000),
          consoleEntries,
          networkEntries,
          devServerStderrTail,
        }),
      }
    const viewports: VisualLayoutAuditViewport[] = []
    for (const [name, width, height] of [
      ['desktop', 1440, 900],
      ['tablet', 768, 1024],
      ['mobile', 390, 844],
    ] as const) {
      await page.setViewportSize({ width, height })
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme })
        const result = await page.evaluate(() => {
          const targets = Array.from(
            document.querySelectorAll<HTMLElement>('button,a,input,[role=button]'),
          )
            .slice(0, 500)
            .filter((e) => e.offsetWidth && e.offsetHeight)
          const rects = targets.map((el) => el.getBoundingClientRect())
          const luminance = (rgb: string) => {
            const values = (rgb.match(/\d+/g) ?? [])
              .slice(0, 3)
              .map(Number)
              .map((n) => n / 255)
              .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
            return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722
          }
          return {
            hasHorizontalOverflow:
              document.documentElement.scrollWidth > document.documentElement.clientWidth,
            clippedElementCount: targets.filter(
              (e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1,
            ).length,
            overlappingTapTargetCount: rects.filter((a, i) =>
              rects
                .slice(i + 1)
                .some(
                  (b) =>
                    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
                ),
            ).length,
            contrastViolationCount: targets.filter((e) => {
              const css = getComputedStyle(e)
              if (!css.backgroundColor.startsWith('rgb(')) return false
              const a = luminance(css.color),
                b = luminance(css.backgroundColor)
              return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5
            }).length,
          }
        })
        viewports.push({ ...result, width, height, name, theme, findings: [], passed: false })
      }
    }
    return { report: auditLayout(input, viewports) }
  } finally {
    await browser.close()
  }
}
