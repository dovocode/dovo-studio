import type { CDPSession } from 'playwright'
import { decode, remoteBrowserFindResultSchema, type RemoteBrowserFind } from '@dovo/protocol'
import { HttpError } from '../errors.js'

// This runs in an isolated Chromium world. Keep the query out of the site's JavaScript.
function searchDocument({
  url,
  text,
  matchCase,
  regex,
  index,
}: Pick<RemoteBrowserFind, 'url' | 'text' | 'matchCase' | 'regex' | 'index'>) {
  if (location.href !== url) return null
  const name = 'dovo-remote-find'
  CSS.highlights.delete(name)
  const state = globalThis as typeof globalThis & { dovoSearchStyle?: CSSStyleSheet }
  if (state.dovoSearchStyle) {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (sheet) => sheet !== state.dovoSearchStyle,
    )
    delete state.dovoSearchStyle
  }
  if (!text || !document.body) return { active: 0, total: 0, limited: false }
  let pattern: RegExp
  try {
    pattern = new RegExp(
      regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      matchCase ? 'gu' : 'giu',
    )
  } catch (cause) {
    return {
      active: 0,
      total: 0,
      limited: false,
      error: cause instanceof Error ? cause.message : 'Invalid regular expression.',
    }
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const ranges: Range[] = []
  let limited = false,
    nodes = 0,
    characters = 0
  outer: for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (++nodes > 20000) {
      limited = true
      break
    }
    if (
      !parent ||
      parent.closest(
        'script,style,noscript,textarea,input,select,[hidden],[inert],[contenteditable]',
      )
    )
      continue
    const content = node.nodeValue ?? ''
    characters += content.length
    if (characters > 2000000) {
      limited = true
      break
    }
    if (
      !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      getComputedStyle(parent).display !== 'contents'
    )
      continue
    pattern.lastIndex = 0
    for (let match = pattern.exec(content); match; match = pattern.exec(content)) {
      if (match[0].length === 0) {
        pattern.lastIndex += 1
        continue
      }
      if (ranges.length >= 500) {
        limited = true
        break outer
      }
      const range = new Range()
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      if (range.getClientRects().length) ranges.push(range)
    }
  }
  const total = ranges.length
  if (!total) return { active: 0, total, limited }
  const selected = (index + total) % total
  const range = ranges[selected]!
  const sheet = new CSSStyleSheet()
  sheet.replaceSync('::highlight(dovo-remote-find){background-color:#ffb73b;color:#111}')
  state.dovoSearchStyle = sheet
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  CSS.highlights.set(name, new Highlight(range))
  range.startContainer.parentElement?.scrollIntoView({
    block: 'center',
    inline: 'nearest',
    behavior: 'instant',
  })
  const rect = range.getBoundingClientRect()
  if (rect.top < 0 || rect.bottom > innerHeight)
    window.scrollBy({ top: rect.top - innerHeight / 2, behavior: 'instant' })
  return { active: selected + 1, total, limited }
}

const pending = new WeakMap<CDPSession, object>()
export async function findRemoteText(
  cdp: CDPSession,
  { url, text, matchCase, regex, index }: RemoteBrowserFind,
) {
  const operation = {}
  pending.set(cdp, operation)
  async function search() {
    const { frameTree } = await cdp.send('Page.getFrameTree')
    const { executionContextId } = await cdp.send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
      worldName: 'dovo-remote-find',
    })
    if (pending.get(cdp) !== operation) throw new HttpError(409, 'Search was superseded.')
    const { result, exceptionDetails } = await cdp.send('Runtime.callFunctionOn', {
      executionContextId,
      functionDeclaration: searchDocument.toString(),
      arguments: [{ value: { url, text, matchCase, regex: Boolean(regex), index } }],
      returnByValue: true,
    })
    if (exceptionDetails || !result.value)
      throw new HttpError(409, 'Page changed or search is unavailable.')
    return decode(remoteBrowserFindResultSchema, result.value)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      search(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new HttpError(504, 'Page search timed out.')), 3000)
      }),
    ])
  } finally {
    clearTimeout(timer)
    if (pending.get(cdp) === operation) pending.delete(cdp)
  }
}
