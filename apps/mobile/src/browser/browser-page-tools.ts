import { decodeResult, mutableStruct, previewUrl } from '@dovo/protocol'
import { Schema } from 'effect'
import type { ShareContent, ShareOptions } from 'react-native'
import { browserCopy } from './browser-copy'

export const BROWSER_FIND_CHANNEL = 'dovo-browser-find'
export const MAX_FIND_QUERY_LENGTH = 200
export const MAX_FIND_MATCHES = 500
export const DESKTOP_WEBVIEW_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export type FeatureSupport = { supported: true } | { supported: false; reason: string }
export type DesktopSiteSupport =
  | { supported: true; mode: 'contentMode' | 'userAgent' }
  | { supported: false; reason: string }

export type BrowserPageCapabilities = {
  shareUrl: string | null
  canShare: boolean
  findInPage: FeatureSupport
  desktopSite: DesktopSiteSupport
}

/** Validates an explicit HTTP(S) page URL without upgrading HTTP to HTTPS. */
export function shareablePageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const value = raw.trim()
  if (!value || value.length > 4096 || !/^https?:\/\//i.test(value)) return null
  try {
    const normalized = previewUrl(value)
    return normalized.length <= 4096 ? normalized : null
  } catch {
    return null
  }
}

export function browserPageCapabilities({
  kind,
  profileId,
  url,
  nativeAvailable,
  nativeOpening = false,
  nativeOpenFailed = false,
  nativeFind = false,
  remoteFind = false,
  nativeDesktop = false,
  platform,
}: {
  kind: 'local' | 'remote'
  profileId: string
  url: string
  nativeAvailable: boolean
  nativeOpening?: boolean
  nativeOpenFailed?: boolean
  nativeFind?: boolean
  remoteFind?: boolean
  nativeDesktop?: boolean
  platform: string
}): BrowserPageCapabilities {
  const shareUrl = shareablePageUrl(url)
  const canShare = !!shareUrl && !nativeOpening
  if (kind === 'remote') {
    return {
      shareUrl,
      canShare,
      findInPage:
        remoteFind && canShare
          ? { supported: true }
          : { supported: false, reason: browserCopy.findUnavailableRemote },
      desktopSite: { supported: false, reason: browserCopy.desktopSiteUnavailableRemote },
    }
  }
  if (nativeAvailable) {
    const openingReason = nativeOpenFailed
      ? browserCopy.nativeTabOpenFailed
      : browserCopy.nativeTabOpening
    return {
      shareUrl,
      canShare,
      findInPage:
        nativeFind && canShare
          ? { supported: true }
          : {
              supported: false,
              reason: !nativeFind
                ? browserCopy.findUnavailableNativeIos
                : nativeOpening
                  ? openingReason
                  : browserCopy.findUnavailableBlank,
            },
      desktopSite:
        nativeDesktop && !nativeOpening
          ? { supported: true, mode: 'contentMode' }
          : {
              supported: false,
              reason: nativeDesktop ? openingReason : browserCopy.desktopSiteUnavailableNativeIos,
            },
    }
  }
  if (profileId !== 'device') {
    return {
      shareUrl,
      canShare,
      findInPage: { supported: false, reason: browserCopy.findUnavailableProfile },
      desktopSite: { supported: false, reason: browserCopy.desktopSiteUnavailableProfile },
    }
  }
  return {
    shareUrl,
    canShare,
    findInPage: shareUrl
      ? { supported: true }
      : { supported: false, reason: browserCopy.findUnavailableBlank },
    desktopSite: { supported: true, mode: platform === 'ios' ? 'contentMode' : 'userAgent' },
  }
}

/** Why the certificate sheet has no certificate yet. Android WebView never exposes one. */
export function certificateNotice({
  http,
  nativeAvailable,
  canRead,
  documentLoaded,
  platform,
}: {
  http: boolean
  nativeAvailable: boolean
  canRead: boolean
  documentLoaded: boolean
  platform: string
}) {
  if (http) return 'This page uses HTTP and has no TLS certificate.'
  if (!nativeAvailable || (!canRead && platform === 'android'))
    return 'This device browser does not expose website certificates.'
  if (!canRead) return 'Update Dovo Studio to inspect website certificates on this device.'
  if (!documentLoaded) return 'Wait for the page to load, then open the certificate again.'
  return 'Reading the website certificate…'
}

export type SharePagePayload = {
  url: string
  content: ShareContent
  options?: ShareOptions
}

export function buildSharePagePayload(
  page: { url: string; title?: string },
  platform: string,
): SharePagePayload {
  const url = shareablePageUrl(page.url)
  if (!url) throw new Error(browserCopy.shareUnavailableBlank)
  const rawTitle = (page.title ?? '').trim().slice(0, 500)
  const title = rawTitle && rawTitle !== url ? rawTitle : ''
  if (platform === 'ios') {
    return {
      url,
      content: title ? { url, title } : { url },
      options: title ? { subject: title } : undefined,
    }
  }
  if (platform === 'android') {
    return {
      url,
      content: title ? { message: url, title } : { message: url },
      options: { dialogTitle: title || url },
    }
  }
  return {
    url,
    content: title ? { message: url, title } : { message: url },
  }
}

export type SharePageOutcome =
  | { outcome: 'shared'; url: string }
  | { outcome: 'dismissed'; url: string }
  | { outcome: 'copied-fallback'; url: string; cause: unknown }

export async function shareBrowserPage({
  url,
  title,
  platform,
  share,
  copyToClipboard,
}: {
  url: string
  title?: string
  platform: string
  share: (content: ShareContent, options?: ShareOptions) => Promise<{ action?: string } | void>
  copyToClipboard: (value: string) => Promise<unknown>
}): Promise<SharePageOutcome> {
  const payload = buildSharePagePayload({ url, title }, platform)
  try {
    const result = await share(payload.content, payload.options)
    if (result && result.action === 'dismissedAction') {
      return { outcome: 'dismissed', url: payload.url }
    }
    return { outcome: 'shared', url: payload.url }
  } catch (shareCause) {
    try {
      await copyToClipboard(payload.url)
      return { outcome: 'copied-fallback', url: payload.url, cause: shareCause }
    } catch (copyCause) {
      throw new Error(
        `Could not share or copy this page address: ${
          shareCause instanceof Error ? shareCause.message : String(shareCause)
        } (${copyCause instanceof Error ? copyCause.message : String(copyCause)})`,
      )
    }
  }
}

export function webViewDesktopSiteProps(
  desktopSite: boolean,
  platform: string,
): {
  contentMode?: 'recommended' | 'desktop'
  userAgent?: string
} {
  if (platform === 'ios') {
    return {
      contentMode: desktopSite ? 'desktop' : 'recommended',
      userAgent: undefined,
    }
  }
  return {
    contentMode: undefined,
    userAgent: desktopSite ? DESKTOP_WEBVIEW_USER_AGENT : undefined,
  }
}

export const browserFindResultSchema = mutableStruct({
  channel: Schema.Literal(BROWSER_FIND_CHANNEL),
  token: Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(128)),
  ),
  active: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    Schema.check(Schema.isLessThanOrEqualTo(MAX_FIND_MATCHES)),
  ),
  total: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    Schema.check(Schema.isLessThanOrEqualTo(MAX_FIND_MATCHES)),
  ),
  truncated: Schema.Boolean,
})

export type BrowserFindResult = Schema.Schema.Type<typeof browserFindResultSchema>

export function parseBrowserFindMessage(
  raw: string,
  expectedToken: string,
): BrowserFindResult | null {
  if (!expectedToken) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const decoded = decodeResult(browserFindResultSchema, parsed)
  if (!decoded.success || decoded.data.token !== expectedToken) return null
  if (decoded.data.total === 0 && decoded.data.active !== 0) return null
  if (
    decoded.data.total > 0 &&
    (decoded.data.active < 1 || decoded.data.active > decoded.data.total)
  )
    return null
  return decoded.data
}

export type FindInPageCommand =
  | { action: 'find'; query: string; token: string }
  | { action: 'step'; direction: 'next' | 'previous'; token: string }
  | { action: 'clear'; token: string }

function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * Self-contained DOM find-in-page script for react-native-webview.
 * Uses CSS Custom Highlight API when available (non-destructive for SPAs) and falls back
 * to reversible `<mark data-dovo-find>` wrappers that restore original text nodes on clear.
 */
export function buildFindInPageScript(command: FindInPageCommand): string {
  const payload =
    command.action === 'find'
      ? {
          action: 'find',
          query: command.query.slice(0, MAX_FIND_QUERY_LENGTH),
          token: command.token,
        }
      : command
  return `(() => {
  const CHANNEL = ${serializeForScript(BROWSER_FIND_CHANNEL)};
  const MAX_MATCHES = ${MAX_FIND_MATCHES};
  const STYLE_ID = '__dovo_find_style__';
  const STATE_KEY = Symbol.for('dovo.browser.find');
  const cmd = ${serializeForScript(payload)};
  const post = (active, total, truncated) => {
    try {
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          channel: CHANNEL,
          token: cmd.token,
          active,
          total,
          truncated: !!truncated,
        }));
      }
    } catch {}
  };
  const supportsCssHighlights = () =>
    typeof CSS !== 'undefined' &&
    !!CSS.highlights &&
    typeof Highlight === 'function';
  const ensureStyle = () => {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
      '::highlight(dovo-find){background-color:rgba(250,204,21,0.45);color:inherit;}' +
      '::highlight(dovo-find-active){background-color:rgba(249,115,22,0.75);color:#111;}' +
      'mark[data-dovo-find="match"]{background-color:rgba(250,204,21,0.45);color:inherit;border-radius:2px;}' +
      'mark[data-dovo-find="active"]{background-color:rgba(249,115,22,0.75);color:#111;border-radius:2px;}';
    (document.head || document.documentElement).appendChild(style);
  };
  const clearHighlights = (removeStyle) => {
    if (supportsCssHighlights()) {
      try {
        CSS.highlights.delete('dovo-find');
        CSS.highlights.delete('dovo-find-active');
      } catch {}
    }
    const marks = document.querySelectorAll('mark[data-dovo-find]');
    const parents = new Set();
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parents.add(parent);
    }
    for (const parent of parents) {
      if (typeof parent.normalize === 'function') parent.normalize();
    }
    if (removeStyle) {
      const style = document.getElementById(STYLE_ID);
      if (style && style.parentNode) style.parentNode.removeChild(style);
    }
  };
  const scrollTargetIntoView = (target, isRange) => {
    try {
      if (!target) return;
      if (!isRange) {
        if (typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
        return;
      }
      const parent = target.startContainer && target.startContainer.parentElement;
      const rect = typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
      if (parent && typeof parent.scrollIntoView === 'function') {
        if (!rect || rect.top < 48 || rect.bottom > window.innerHeight - 96 || (rect.width === 0 && rect.height === 0)) {
          parent.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
      }
      if (typeof target.getBoundingClientRect === 'function' && typeof window.scrollBy === 'function') {
        const after = target.getBoundingClientRect();
        if (after && (after.width > 0 || after.height > 0) && (after.top < 48 || after.bottom > window.innerHeight - 96)) {
          window.scrollBy(0, after.top - window.innerHeight / 2);
        }
      }
    } catch {}
  };
  const runSearch = (rawQuery) => {
    const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
    clearHighlights(!query);
    if (!query || !document.body) {
      window[STATE_KEY] = null;
      post(0, 0, false);
      return;
    }
    const needle = query.toLowerCase();
    const visibilityCache = new WeakMap();
    const isElementVisible = (el) => {
      if (!el) return false;
      if (visibilityCache.has(el)) return visibilityCache.get(el);
      if (typeof el.closest === 'function' && el.closest('script,style,noscript,template,textarea,select,input,iframe,svg,canvas,[hidden]')) {
        visibilityCache.set(el, false);
        return false;
      }
      let current = el;
      let visible = true;
      while (current && current.nodeType === 1) {
        if (visibilityCache.has(current)) {
          visible = visibilityCache.get(current);
          break;
        }
        const computed = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(current) : null;
        if (computed && (computed.display === 'none' || computed.visibility === 'hidden' || computed.visibility === 'collapse')) {
          visible = false;
          break;
        }
        current = current.parentElement;
      }
      visibilityCache.set(el, visible);
      return visible;
    };
    const matches = [];
    let truncated = false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue;
      if (!value || !value.trim()) continue;
      if (!isElementVisible(node.parentElement)) continue;
      const lower = value.toLowerCase();
      if (lower.length === value.length) {
        let pos = 0;
        while (pos <= lower.length - needle.length) {
          const idx = lower.indexOf(needle, pos);
          if (idx === -1) break;
          if (matches.length >= MAX_MATCHES) {
            truncated = true;
            break;
          }
          matches.push({ node, start: idx, end: idx + needle.length });
          pos = idx + needle.length;
        }
      } else {
        const lowerChars = [];
        const sourceOffsets = [];
        for (let i = 0; i < value.length; i++) {
          const piece = value[i].toLowerCase();
          for (let j = 0; j < piece.length; j++) {
            lowerChars.push(piece[j]);
            sourceOffsets.push(i);
          }
        }
        const mapped = lowerChars.join('');
        let pos = 0;
        while (pos <= mapped.length - needle.length) {
          const idx = mapped.indexOf(needle, pos);
          if (idx === -1) break;
          if (matches.length >= MAX_MATCHES) {
            truncated = true;
            break;
          }
          const start = sourceOffsets[idx];
          const end = sourceOffsets[idx + needle.length - 1] + 1;
          if (start >= 0 && end <= value.length && start < end) {
            matches.push({ node, start, end });
          }
          pos = idx + needle.length;
        }
      }
      if (truncated) break;
    }
    if (!matches.length) {
      window[STATE_KEY] = { query, mode: 'none', items: [], activeIndex: -1, truncated: false };
      post(0, 0, false);
      return;
    }
    ensureStyle();
    if (supportsCssHighlights()) {
      const ranges = [];
      for (const match of matches) {
        const range = document.createRange();
        range.setStart(match.node, match.start);
        range.setEnd(match.node, match.end);
        ranges.push(range);
      }
      CSS.highlights.set('dovo-find', new Highlight(...ranges));
      CSS.highlights.set('dovo-find-active', new Highlight(ranges[0]));
      window[STATE_KEY] = { query, mode: 'css', items: ranges, activeIndex: 0, truncated };
      scrollTargetIntoView(ranges[0], true);
      post(1, ranges.length, truncated);
      return;
    }
    const marks = [];
    for (let i = matches.length - 1; i >= 0; i--) {
      const match = matches[i];
      const textNode = match.node;
      if (!textNode.parentNode) continue;
      const target = textNode.splitText(match.start);
      target.splitText(match.end - match.start);
      const mark = document.createElement('mark');
      mark.setAttribute('data-dovo-find', 'match');
      target.parentNode.insertBefore(mark, target);
      mark.appendChild(target);
      marks.push(mark);
    }
    marks.reverse();
    if (!marks.length) {
      window[STATE_KEY] = { query, mode: 'none', items: [], activeIndex: -1, truncated: false };
      post(0, 0, false);
      return;
    }
    marks[0].setAttribute('data-dovo-find', 'active');
    window[STATE_KEY] = { query, mode: 'mark', items: marks, activeIndex: 0, truncated };
    scrollTargetIntoView(marks[0], false);
    post(1, marks.length, truncated);
  };
  try {
    if (cmd.action === 'clear') {
      clearHighlights(true);
      window[STATE_KEY] = null;
      post(0, 0, false);
      return;
    }
    if (cmd.action === 'find') {
      runSearch(cmd.query);
      return;
    }
    if (cmd.action === 'step') {
      const state = window[STATE_KEY];
      if (!state || !state.items || !state.items.length) {
        if (state && state.query) runSearch(state.query);
        else post(0, 0, false);
        return;
      }
      const connected = state.mode === 'css'
        ? state.items.every((range) => range.startContainer && range.startContainer.isConnected)
        : state.items.every((mark) => mark && mark.isConnected);
      if (!connected) {
        runSearch(state.query);
        return;
      }
      const total = state.items.length;
      const delta = cmd.direction === 'previous' ? -1 : 1;
      const nextIndex = (state.activeIndex + delta + total) % total;
      if (state.mode === 'css' && supportsCssHighlights()) {
        CSS.highlights.set('dovo-find-active', new Highlight(state.items[nextIndex]));
        state.activeIndex = nextIndex;
        scrollTargetIntoView(state.items[nextIndex], true);
      } else if (state.mode === 'mark') {
        if (state.items[state.activeIndex]) {
          state.items[state.activeIndex].setAttribute('data-dovo-find', 'match');
        }
        state.items[nextIndex].setAttribute('data-dovo-find', 'active');
        state.activeIndex = nextIndex;
        scrollTargetIntoView(state.items[nextIndex], false);
      }
      post(nextIndex + 1, total, state.truncated);
    }
  } catch {
    post(0, 0, false);
  }
})();true;`
}
