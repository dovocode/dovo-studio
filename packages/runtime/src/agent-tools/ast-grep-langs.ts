import { lstatSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join } from 'node:path'
import type { DynamicLangRegistrations } from '@ast-grep/napi'

export type AstGrepNapiModule = typeof import('@ast-grep/napi')
export type AstGrepNapiLang = Parameters<AstGrepNapiModule['findInFiles']>[0]

export type BundledAstGrepDynamicLangSpec = {
  readonly id: string
  readonly pkg: string
  readonly aliases: readonly string[]
  readonly extensions: readonly string[]
}

export const BUILT_IN_AST_GREP_LANGS = ['css', 'html', 'javascript', 'tsx', 'typescript'] as const

export const BUNDLED_AST_GREP_DYNAMIC_LANGS: readonly BundledAstGrepDynamicLangSpec[] = [
  { id: 'angular', pkg: '@ast-grep/lang-angular', aliases: ['ng'], extensions: ['html'] },
  {
    id: 'bash',
    pkg: '@ast-grep/lang-bash',
    aliases: ['sh', 'shell', 'zsh'],
    extensions: [
      'bash',
      'bats',
      'cgi',
      'command',
      'env',
      'fcgi',
      'ksh',
      'sh',
      'tmux',
      'tool',
      'zsh',
    ],
  },
  { id: 'bicep', pkg: '@ast-grep/lang-bicep', aliases: [], extensions: ['bicep'] },
  { id: 'c', pkg: '@ast-grep/lang-c', aliases: [], extensions: ['c', 'h'] },
  {
    id: 'cpp',
    pkg: '@ast-grep/lang-cpp',
    aliases: ['c++', 'cxx', 'cc', 'hpp'],
    extensions: ['cc', 'hpp', 'cpp', 'hh', 'cxx', 'cu', 'ino'],
  },
  { id: 'csharp', pkg: '@ast-grep/lang-csharp', aliases: ['cs', 'c#'], extensions: ['cs'] },
  { id: 'dart', pkg: '@ast-grep/lang-dart', aliases: [], extensions: ['dart'] },
  { id: 'elixir', pkg: '@ast-grep/lang-elixir', aliases: ['ex', 'exs'], extensions: ['ex', 'exs'] },
  {
    id: 'glimmer-javascript',
    pkg: '@ast-grep/lang-glimmer-javascript',
    aliases: ['gjs', 'glimmer-js'],
    extensions: ['gjs'],
  },
  {
    id: 'glimmer-typescript',
    pkg: '@ast-grep/lang-glimmer-typescript',
    aliases: ['gts', 'glimmer-ts'],
    extensions: ['gts'],
  },
  { id: 'go', pkg: '@ast-grep/lang-go', aliases: ['golang'], extensions: ['go'] },
  { id: 'haskell', pkg: '@ast-grep/lang-haskell', aliases: ['hs'], extensions: ['hs'] },
  { id: 'java', pkg: '@ast-grep/lang-java', aliases: [], extensions: ['java'] },
  { id: 'json', pkg: '@ast-grep/lang-json', aliases: [], extensions: ['json'] },
  {
    id: 'kotlin',
    pkg: '@ast-grep/lang-kotlin',
    aliases: ['kt', 'kts'],
    extensions: ['kt', 'ktm', 'kts'],
  },
  { id: 'lua', pkg: '@ast-grep/lang-lua', aliases: [], extensions: ['lua'] },
  { id: 'markdown', pkg: '@ast-grep/lang-markdown', aliases: ['md'], extensions: ['md'] },
  { id: 'php', pkg: '@ast-grep/lang-php', aliases: [], extensions: ['php'] },
  { id: 'python', pkg: '@ast-grep/lang-python', aliases: ['py', 'python3'], extensions: ['py'] },
  { id: 'ruby', pkg: '@ast-grep/lang-ruby', aliases: ['rb'], extensions: ['rb', 'rbw', 'gemspec'] },
  { id: 'rust', pkg: '@ast-grep/lang-rust', aliases: ['rs'], extensions: ['rs'] },
  {
    id: 'scala',
    pkg: '@ast-grep/lang-scala',
    aliases: ['sc', 'sbt'],
    extensions: ['scala', 'sc', 'sbt'],
  },
  { id: 'sql', pkg: '@ast-grep/lang-sql', aliases: [], extensions: ['sql'] },
  { id: 'swift', pkg: '@ast-grep/lang-swift', aliases: [], extensions: ['swift'] },
  { id: 'toml', pkg: '@ast-grep/lang-toml', aliases: [], extensions: ['toml'] },
  { id: 'yaml', pkg: '@ast-grep/lang-yaml', aliases: ['yml'], extensions: ['yaml', 'yml'] },
]

export type LoadedAstGrepNapi = {
  napi: AstGrepNapiModule
  dynamicLangs: ReadonlySet<string>
  supportedLanguages: readonly string[]
}

type DynamicLangPackage = {
  libraryPath: string
  extensions: string[]
  languageSymbol?: string
  metaVarChar?: string
  expandoChar?: string
}

const DYNAMIC_ALIAS_TO_ID = new Map<string, string>()
const DYNAMIC_EXT_TO_ID = new Map<string, string>()
for (const spec of BUNDLED_AST_GREP_DYNAMIC_LANGS) {
  DYNAMIC_ALIAS_TO_ID.set(spec.id, spec.id)
  for (const alias of spec.aliases) DYNAMIC_ALIAS_TO_ID.set(alias, spec.id)
  for (const ext of spec.extensions) {
    // Built-in Html handles .html by default; angular is selected via explicit lang="angular".
    if (ext === 'html') continue
    if (!DYNAMIC_EXT_TO_ID.has(ext)) DYNAMIC_EXT_TO_ID.set(ext, spec.id)
  }
}

const DEFAULT_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.turbo',
  'target',
  'work',
  'coverage',
])

let cachedAstGrepNapi: Promise<LoadedAstGrepNapi | null> | undefined

/**
 * Load `@ast-grep/napi` and register all bundled `@ast-grep/lang-*` dynamic grammars that have a
 * prebuild for the active platform/architecture (e.g. skipped gracefully on Windows arm64 while
 * keeping the 5 built-in N-API languages available).
 */
export async function loadAstGrepNapi(): Promise<LoadedAstGrepNapi | null> {
  if (!cachedAstGrepNapi) {
    cachedAstGrepNapi = (async (): Promise<LoadedAstGrepNapi | null> => {
      let napi: AstGrepNapiModule
      try {
        napi = await import('@ast-grep/napi')
      } catch {
        return null
      }

      const runtimeRequire = createRequire(import.meta.url)
      const registrations: DynamicLangRegistrations = {}
      const loadedIds: string[] = []

      for (const spec of BUNDLED_AST_GREP_DYNAMIC_LANGS) {
        try {
          const mod = runtimeRequire(spec.pkg) as DynamicLangPackage
          // Accessing the getter resolves the prebuild path and throws when this platform has none.
          const libraryPath = mod.libraryPath
          if (!libraryPath) continue
          registrations[spec.id] = {
            libraryPath,
            extensions: Array.isArray(mod.extensions) ? mod.extensions : [...spec.extensions],
            ...(mod.languageSymbol ? { languageSymbol: mod.languageSymbol } : {}),
            ...(mod.metaVarChar ? { metaVarChar: mod.metaVarChar } : {}),
            ...(mod.expandoChar ? { expandoChar: mod.expandoChar } : {}),
          }
          loadedIds.push(spec.id)
        } catch {
          /* Platform/arch lacks a prebuild for this dynamic grammar; keep remaining languages. */
        }
      }

      if (loadedIds.length > 0) {
        try {
          napi.registerDynamicLanguage(registrations)
        } catch {
          loadedIds.length = 0
        }
      }

      const dynamicLangs = new Set(loadedIds)
      const supportedLanguages = [...BUILT_IN_AST_GREP_LANGS, ...loadedIds].sort((a, b) =>
        a.localeCompare(b),
      )
      return { napi, dynamicLangs, supportedLanguages }
    })()
  }
  return cachedAstGrepNapi
}

export function resolveAstGrepNapiLang(
  loaded: LoadedAstGrepNapi,
  lang?: string,
): AstGrepNapiLang | null {
  if (!lang) return null
  const normalized = lang.trim().toLowerCase()
  switch (normalized) {
    case 'ts':
    case 'typescript':
    case 'mts':
    case 'cts':
      return loaded.napi.Lang.TypeScript
    case 'tsx':
      return loaded.napi.Lang.Tsx
    case 'js':
    case 'javascript':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return loaded.napi.Lang.JavaScript
    case 'html':
    case 'htm':
      return loaded.napi.Lang.Html
    case 'css':
      return loaded.napi.Lang.Css
    default: {
      const dynamicId = DYNAMIC_ALIAS_TO_ID.get(normalized)
      return dynamicId && loaded.dynamicLangs.has(dynamicId) ? dynamicId : null
    }
  }
}

function langForFilePath(loaded: LoadedAstGrepNapi, filePath: string): AstGrepNapiLang | null {
  const ext = extname(filePath).slice(1).toLowerCase()
  if (!ext) return null
  switch (ext) {
    case 'tsx':
      return loaded.napi.Lang.Tsx
    case 'ts':
    case 'mts':
    case 'cts':
      return loaded.napi.Lang.TypeScript
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return loaded.napi.Lang.JavaScript
    case 'html':
    case 'htm':
      return loaded.napi.Lang.Html
    case 'css':
      return loaded.napi.Lang.Css
    default: {
      const dynamicId = DYNAMIC_EXT_TO_ID.get(ext)
      return dynamicId && loaded.dynamicLangs.has(dynamicId) ? dynamicId : null
    }
  }
}

/**
 * Infer which bundled N-API languages apply to explicit files or directories so `lang`-omitted
 * searches only scan languages present in the target tree.
 */
export function inferAstGrepNapiLangsFromPaths(
  loaded: LoadedAstGrepNapi,
  absPaths: readonly string[],
  skipDirs: ReadonlySet<string> = DEFAULT_SKIP_DIRS,
): AstGrepNapiLang[] | null {
  if (!absPaths.length) return null
  const inferred = new Set<AstGrepNapiLang>()
  let hasDirectory = false
  let inspectedFiles = 0
  const maxInspectedFiles = 2000

  const walkDir = (dir: string) => {
    if (inspectedFiles >= maxInspectedFiles) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (inspectedFiles >= maxInspectedFiles) return
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || skipDirs.has(entry.name)) continue
        walkDir(join(dir, entry.name))
        continue
      }
      if (!entry.isFile()) continue
      inspectedFiles++
      const lang = langForFilePath(loaded, entry.name)
      if (lang !== null) inferred.add(lang)
    }
  }

  for (const absPath of absPaths) {
    let st
    try {
      st = lstatSync(absPath)
    } catch {
      return null
    }
    if (st.isDirectory()) {
      hasDirectory = true
      walkDir(absPath)
    } else if (st.isFile()) {
      const lang = langForFilePath(loaded, absPath)
      if (lang === null) {
        if (!hasDirectory) return null
      } else {
        inferred.add(lang)
      }
    } else {
      return null
    }
  }

  return inferred.size > 0 ? [...inferred] : null
}
