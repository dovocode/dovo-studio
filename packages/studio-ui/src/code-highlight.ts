import type { Lang, ThemedToken } from '@pierre/highlights'
import { pierreTheme } from '@dovo/studio-core/pierre-theme'
import type { resolveCodeTheme } from '@dovo/studio-core/code-themes'

export type SourceCodeTheme = ReturnType<typeof resolveCodeTheme>

export type HighlightedCodeResult = {
  lang: Lang
  tokens: readonly (readonly ThemedToken[])[]
  bg: string
  fg: string
}

type HighlightsModule = typeof import('@pierre/highlights')

let engine: HighlightsModule | undefined
let loading: Promise<HighlightsModule> | undefined

function loadEngine(): Promise<HighlightsModule> {
  if (engine) return Promise.resolve(engine)
  const pending = (loading ??= import('@pierre/highlights').then(
    (value) => {
      engine = value
      return value
    },
    (error: unknown) => {
      if (loading === pending) loading = undefined
      throw error
    },
  ))
  return pending
}

const SPECIAL_FILENAMES: Record<string, string> = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  justfile: 'justfile',
  'cmakelists.txt': 'cmake',
  codeowners: 'codeowners',
  gemfile: 'ruby',
  rakefile: 'ruby',
  podfile: 'ruby',
  fastfile: 'ruby',
  vagrantfile: 'ruby',
  'cargo.lock': 'toml',
  'poetry.lock': 'toml',
  '.bashrc': 'bash',
  '.zshrc': 'bash',
  '.profile': 'bash',
  '.bash_profile': 'bash',
  '.zprofile': 'bash',
  '.gitignore': 'ini',
  '.dockerignore': 'ini',
  '.editorconfig': 'ini',
  '.npmrc': 'ini',
}

const EXTENSION_ALIASES: Record<string, string> = {
  markdown: 'markdown',
  cfg: 'ini',
  conf: 'ini',
  plist: 'xml',
  csproj: 'xml',
  vcxproj: 'xml',
  xhtml: 'xml',
  mjs: 'js',
  cjs: 'js',
  mts: 'ts',
  cts: 'ts',
}

/** Extract a Pierre language ID from a file path, URL, or explicit language name. */
export function resolveCodeLanguage(
  pathOrLanguage: string | undefined,
  isSupported: (lang: string) => lang is Lang,
): Lang {
  if (!pathOrLanguage) return 'text'
  const stripped = pathOrLanguage
    .replace(/[?#].*$/, '')
    .replace(/:\d+(?::\d+)?$/, '')
    .trim()
  if (!stripped) return 'text'
  const lowerFull = stripped.toLowerCase()
  if (!stripped.includes('/') && !stripped.includes('\\') && !stripped.includes('.')) {
    if (isSupported(lowerFull)) return lowerFull
  }
  const baseName = stripped.split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (!baseName) return 'text'
  const exact = SPECIAL_FILENAMES[baseName]
  if (exact && isSupported(exact)) return exact
  if (baseName === '.env' || baseName.startsWith('.env.')) {
    if (isSupported('dotenv')) return 'dotenv'
  }
  if (baseName.startsWith('dockerfile.') || baseName.startsWith('containerfile.')) {
    if (isSupported('dockerfile')) return 'dockerfile'
  }
  const dot = baseName.lastIndexOf('.')
  if (dot > 0 && dot < baseName.length - 1) {
    const ext = baseName.slice(dot + 1)
    if (isSupported(ext)) return ext
    const alias = EXTENSION_ALIASES[ext]
    if (alias && isSupported(alias)) return alias
  }
  return 'text'
}

export function normalizeCodeNewlines(code: string): string {
  return code.includes('\r') ? code.replace(/\r\n?/g, '\n') : code
}

function fingerprintCode(text: string): string {
  let hash = 2166136261
  const step = text.length > 8192 ? Math.floor(text.length / 2048) : 1
  for (let i = 0; i < text.length; i += step) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`
}

type CacheEntry = {
  code: string
  result: HighlightedCodeResult
  bytes: number
}

const MAX_CACHE_ENTRIES = 24
const MAX_CACHE_BYTES = 6 * 1024 * 1024

// Key caches per theme object identity so edited imported themes never collide and old themes GC.
const themeCaches = new WeakMap<
  SourceCodeTheme,
  { entries: Map<string, CacheEntry>; bytes: number }
>()

function getThemeCache(theme: SourceCodeTheme) {
  let cache = themeCaches.get(theme)
  if (!cache) {
    cache = { entries: new Map(), bytes: 0 }
    themeCaches.set(theme, cache)
  }
  return cache
}

/** Synchronously return cached tokens when already warm; avoids an unhighlighted frame on reopen. */
export function readCachedCodeHighlight(
  code: string,
  pathOrLanguage: string | undefined,
  theme: SourceCodeTheme,
): HighlightedCodeResult | undefined {
  if (!engine) return undefined
  const normalized = normalizeCodeNewlines(code)
  const lang = resolveCodeLanguage(pathOrLanguage, engine.isSupportedLanguage)
  const key = `${lang}\0${fingerprintCode(normalized)}`
  const cache = themeCaches.get(theme)
  const cached = cache?.entries.get(key)
  if (!cached || cached.code !== normalized) return undefined
  cache!.entries.delete(key)
  cache!.entries.set(key, cached)
  return cached.result
}

/** Lazy-load Pierre's WASM highlighter and tokenize code into line-aligned Shiki-compatible tokens. */
export async function highlightCodeLines(
  code: string,
  pathOrLanguage: string | undefined,
  theme: SourceCodeTheme,
): Promise<HighlightedCodeResult> {
  const highlights = await loadEngine()
  const normalized = normalizeCodeNewlines(code)
  const lang = resolveCodeLanguage(pathOrLanguage, highlights.isSupportedLanguage)
  const key = `${lang}\0${fingerprintCode(normalized)}`
  const cache = getThemeCache(theme)
  const existing = cache.entries.get(key)
  if (existing && existing.code === normalized) {
    cache.entries.delete(key)
    cache.entries.set(key, existing)
    return existing.result
  }
  const tokenized = highlights.codeToTokens(normalized, {
    lang,
    theme: pierreTheme(theme),
    tokenizeMaxLineLength: 2000,
  })
  const result: HighlightedCodeResult = {
    lang,
    tokens: tokenized.tokens,
    bg: tokenized.bg ?? theme.bg,
    fg: tokenized.fg ?? theme.fg,
  }
  const estimatedBytes =
    normalized.length * 2 + result.tokens.reduce((sum, line) => sum + 32 + line.length * 96, 0)
  if (estimatedBytes <= MAX_CACHE_BYTES) {
    if (existing) {
      cache.entries.delete(key)
      cache.bytes -= existing.bytes
    }
    while (
      cache.entries.size >= MAX_CACHE_ENTRIES ||
      cache.bytes + estimatedBytes > MAX_CACHE_BYTES
    ) {
      const oldest = cache.entries.entries().next().value
      if (!oldest) break
      cache.entries.delete(oldest[0])
      cache.bytes -= oldest[1].bytes
    }
    cache.entries.set(key, { code: normalized, result, bytes: estimatedBytes })
    cache.bytes += estimatedBytes
  }
  return result
}
