import { Schema } from 'effect'
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser'
import { sha256 } from '@noble/hashes/sha2.js'
import { decodeResult, mutableArray, mutableStruct } from '@dovo/protocol'
import {
  studioSyntaxTheme,
  studioThemeIds,
  type StudioThemeId,
  type StudioThemeMode,
} from './themes'

export const maxCodeThemeBytes = 1024 * 1024
const text = Schema.String.pipe(Schema.check(Schema.isMaxLength(256)))
const color = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (value) => /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value),
      { message: 'Theme colors must be hexadecimal colors' },
    ),
  ),
)
const tokenSchema = mutableStruct({
  scope: Schema.optional(
    Schema.Union([
      Schema.String.pipe(Schema.check(Schema.isMaxLength(8192))),
      mutableArray(text).pipe(Schema.check(Schema.isMaxLength(512))),
    ]),
  ),
  settings: mutableStruct({
    foreground: Schema.optional(color),
    background: Schema.optional(color),
    fontStyle: Schema.optional(
      Schema.String.pipe(
        Schema.check(
          Schema.makeFilter((value) =>
            value
              .split(/\s+/)
              .every((style) =>
                ['', 'normal', 'regular', 'italic', 'bold', 'underline', 'strikethrough'].includes(
                  style,
                ),
              ),
          ),
        ),
      ),
    ),
  }),
})
const sourceSchema = mutableStruct({
  name: Schema.optional(text),
  type: Schema.optional(Schema.Literals(['dark', 'light', 'hc', 'hcLight'])),
  include: Schema.optional(Schema.String),
  colors: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(color))),
  tokenColors: Schema.optional(
    mutableArray(tokenSchema).pipe(Schema.check(Schema.isMaxLength(4096))),
  ),
})
export const importedCodeThemeSchema = mutableStruct({
  name: text,
  label: text,
  type: Schema.Literals(['dark', 'light']),
  fg: color,
  bg: color,
  colors: Schema.Record(Schema.String, color),
  tokenColors: mutableArray(tokenSchema).pipe(Schema.check(Schema.isMaxLength(4096))),
  source: Schema.optional(
    mutableStruct({
      registry: Schema.Literal('open-vsx'),
      publisher: text,
      extension: text,
      version: text,
      license: Schema.optional(text),
    }),
  ),
})
export const importedCodeThemesSchema = mutableArray(importedCodeThemeSchema).pipe(
  Schema.check(Schema.isMaxLength(20)),
)
export type ImportedCodeTheme = Schema.Schema.Type<typeof importedCodeThemeSchema>
export const codeThemeSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (value) =>
        value === 'app' ||
        studioThemeIds.some((id) => id === value) ||
        /^dovo-import-[a-f0-9]{64}$/.test(value),
    ),
  ),
)

function isLightColor(color: string) {
  const hex = color.slice(1)
  const expanded = hex.length <= 4 ? Array.from(hex, (digit) => digit + digit).join('') : hex
  return (
    [0.299, 0.587, 0.114].reduce(
      (sum, weight, index) =>
        sum + weight * Number.parseInt(expanded.slice(index * 2, index * 2 + 2), 16),
      0,
    ) > 127
  )
}

/** Parse theme data without following references or executing extension code. */
export function parseCodeThemeSource(contents: string) {
  if (new TextEncoder().encode(contents).byteLength > maxCodeThemeBytes)
    throw new Error('Choose a theme file smaller than 1 MB.')
  const errors: ParseError[] = []
  const raw: unknown = parse(contents, errors, { allowTrailingComma: true })
  if (errors.length) throw new Error(`Invalid theme JSON: ${printParseErrorCode(errors[0].error)}.`)
  const result = decodeResult(sourceSchema, raw)
  if (!result.success)
    throw new Error('Invalid VS Code theme. Check colors, scopes and token settings.')
  return result.data
}

/** Standalone VS Code JSON/JSONC themes; never execute extension code or fetch includes. */
export function importCodeTheme(contents: string, filename: string): ImportedCodeTheme {
  const source = parseCodeThemeSource(contents)
  if (source.include !== undefined)
    throw new Error(
      'This theme includes another file. In VS Code, run “Developer: Generate Color Theme From Current Settings” and import the exported JSON.',
    )
  if (!source.colors && !source.tokenColors?.length)
    throw new Error('This file contains no theme colors.')
  const colors = Object.fromEntries(
    Object.entries(source.colors ?? {}).filter(
      (entry): entry is [string, string] => entry[1] !== null,
    ),
  )
  const defaults = source.tokenColors
    ?.filter((token) => !token.scope)
    .reduce<{ foreground?: string; background?: string }>(
      (settings, token) => ({ ...settings, ...token.settings }),
      {},
    )
  const background = colors['editor.background'] ?? defaults?.background
  const inferredMode = background && isLightColor(background) ? 'light' : 'dark'
  const type =
    source.type === undefined
      ? inferredMode
      : source.type === 'light' || source.type === 'hcLight'
        ? 'light'
        : 'dark'
  const fallback = studioSyntaxTheme('vscode', type)
  const fg = colors['editor.foreground'] ?? defaults?.foreground ?? fallback.fg
  const bg = colors['editor.background'] ?? defaults?.background ?? fallback.bg
  const label = (
    source.name?.trim() ||
    filename.replace(/\.jsonc?$/i, '') ||
    'Imported theme'
  ).slice(0, 256)
  const definition = {
    label,
    type,
    fg,
    bg,
    colors: { ...colors, 'editor.foreground': fg, 'editor.background': bg },
    tokenColors: (source.tokenColors ?? []).map((token) => ({
      ...token,
      settings: {
        ...token.settings,
        ...(token.settings.fontStyle !== undefined
          ? {
              fontStyle: token.settings.fontStyle
                .split(/\s+/)
                .filter((style) => style !== 'normal' && style !== 'regular')
                .join(' '),
            }
          : {}),
      },
    })),
  }
  const hash = Array.from(sha256(new TextEncoder().encode(JSON.stringify(definition))), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  return { ...definition, type, name: `dovo-import-${hash}` }
}

export function addImportedCodeTheme(
  existing: readonly ImportedCodeTheme[],
  theme: ImportedCodeTheme,
) {
  const current = existing.filter((item) => item.name !== theme.name)
  if (current.length >= 20)
    throw new Error('Remove an imported theme before adding another (maximum 20).')
  return [...current, theme]
}

export function resolveCodeTheme(
  selection: string,
  imported: readonly ImportedCodeTheme[],
  palette: StudioThemeId,
  mode: StudioThemeMode,
) {
  const custom = imported.find((theme) => theme.name === selection)
  if (custom) return custom
  const selectedPalette = studioThemeIds.find((id) => id === selection) ?? palette
  return studioSyntaxTheme(selectedPalette, mode)
}

/** Native Prism renderers map their token categories onto TextMate theme scopes. */
export function nativeCodeColors(theme: ReturnType<typeof resolveCodeTheme>) {
  const token = (scope: string) => {
    let value = theme.fg
    let specificity = 0
    for (const rule of theme.tokenColors) {
      const scopes =
        typeof rule.scope === 'string'
          ? rule.scope.split(',').map((part) => part.trim())
          : (rule.scope ?? [])
      for (const part of scopes) {
        if (
          (scope === part || scope.startsWith(`${part}.`)) &&
          part.length >= specificity &&
          rule.settings.foreground
        ) {
          value = rule.settings.foreground
          specificity = part.length
        }
      }
    }
    return value
  }
  return {
    background: theme.bg,
    text: theme.fg,
    selection:
      theme.colors['editor.selectionBackground'] ?? (theme.type === 'dark' ? '#264f78' : '#add6ff'),
    addition: theme.type === 'dark' ? '#8ad5b0' : '#087f5b',
    deletion: theme.type === 'dark' ? '#ff7e97' : '#ba2549',
    comment: token('comment'),
    keyword: token('keyword'),
    string: token('string'),
    number: token('constant.numeric'),
    function: token('entity.name.function'),
    type: token('entity.name.type'),
    gutter: theme.colors['editorLineNumber.foreground'] ?? token('comment'),
  }
}

function parseHexRgb(hexColor: string): [number, number, number] | null {
  const raw = hexColor.trim().replace(/^#/, '')
  const expanded =
    raw.length === 3 || raw.length === 4
      ? Array.from(raw.slice(0, 3), (char) => char + char).join('')
      : raw.length === 6 || raw.length === 8
        ? raw.slice(0, 6)
        : ''
  if (expanded.length !== 6 || !/^[0-9a-f]{6}$/i.test(expanded)) return null
  return [
    Number.parseInt(expanded.slice(0, 2), 16),
    Number.parseInt(expanded.slice(2, 4), 16),
    Number.parseInt(expanded.slice(4, 6), 16),
  ]
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (channel: number) => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

/** WCAG 2.1 contrast ratio between two hex colors (1 to 21). */
export function hexContrastRatio(foreground: string, background: string): number {
  const fg = parseHexRgb(foreground)
  const bg = parseHexRgb(background)
  if (!fg || !bg) return 1
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2))
}

function ensureReadableForeground(
  foreground: string,
  background: string,
  minRatio: number,
  mode: StudioThemeMode,
): string {
  if (hexContrastRatio(foreground, background) >= minRatio) return foreground
  const fallback = mode === 'dark' ? '#f4f6fa' : '#111827'
  return hexContrastRatio(fallback, background) >= hexContrastRatio(foreground, background)
    ? fallback
    : foreground
}

export type ImportedThemeContrastReport = {
  ok: boolean
  editorContrast: number
  sidebarContrast: number
  terminalContrast: number
  warnings: string[]
  ansiPalette: Record<string, string>
}

const DEFAULT_DARK_ANSI: Record<string, string> = {
  black: '#1f2328',
  red: '#f85149',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#58a6ff',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#d0d7de',
}

const DEFAULT_LIGHT_ANSI: Record<string, string> = {
  black: '#24292f',
  red: '#cf222e',
  green: '#1a7f37',
  yellow: '#9a6700',
  blue: '#0969da',
  magenta: '#8250df',
  cyan: '#1b7c83',
  white: '#6e7781',
}

/** Extract terminal ANSI colors and verify WCAG legibility across editor, sidebar, and terminal. */
export function validateImportedCodeThemeContrast(
  theme: ImportedCodeTheme,
): ImportedThemeContrastReport {
  const sidebarBg = theme.colors['sideBar.background'] ?? theme.bg
  const sidebarFg = theme.colors['sideBar.foreground'] ?? theme.fg
  const terminalBg = theme.colors['terminal.background'] ?? theme.bg
  const terminalFg = theme.colors['terminal.foreground'] ?? theme.fg

  const editorContrast = hexContrastRatio(theme.fg, theme.bg)
  const sidebarContrast = hexContrastRatio(sidebarFg, sidebarBg)
  const terminalContrast = hexContrastRatio(terminalFg, terminalBg)

  const warnings: string[] = []
  if (editorContrast < 4.5) {
    warnings.push(`Editor foreground contrast is ${editorContrast}:1 (below WCAG AA 4.5:1).`)
  }
  if (sidebarContrast < 4.5) {
    warnings.push(`Sidebar foreground contrast is ${sidebarContrast}:1 (below WCAG AA 4.5:1).`)
  }
  if (terminalContrast < 4.5) {
    warnings.push(`Terminal foreground contrast is ${terminalContrast}:1 (below WCAG AA 4.5:1).`)
  }

  const defaults = theme.type === 'dark' ? DEFAULT_DARK_ANSI : DEFAULT_LIGHT_ANSI
  const ansiKeys = [
    ['black', 'terminal.ansiBlack'],
    ['red', 'terminal.ansiRed'],
    ['green', 'terminal.ansiGreen'],
    ['yellow', 'terminal.ansiYellow'],
    ['blue', 'terminal.ansiBlue'],
    ['magenta', 'terminal.ansiMagenta'],
    ['cyan', 'terminal.ansiCyan'],
    ['white', 'terminal.ansiWhite'],
  ] as const

  const ansiPalette: Record<string, string> = {}
  for (const [name, key] of ansiKeys) {
    const raw = theme.colors[key] ?? defaults[name]
    ansiPalette[name] = ensureReadableForeground(raw, terminalBg, 3.0, theme.type)
  }

  return {
    ok: warnings.length === 0,
    editorContrast,
    sidebarContrast,
    terminalContrast,
    warnings,
    ansiPalette,
  }
}

/** Map an imported VS Code / OpenVSX theme into contrast-safe Studio surface and diff tokens. */
export function importedThemeToStudioTokens(theme: ImportedCodeTheme) {
  const fallback = studioSyntaxTheme('vscode', theme.type)
  const bg = theme.colors['editor.background'] ?? theme.bg
  const sidebar = theme.colors['sideBar.background'] ?? bg
  const card = theme.colors['panel.background'] ?? theme.colors['editorWidget.background'] ?? bg
  const fg = ensureReadableForeground(theme.fg, bg, 4.5, theme.type)
  const muted = ensureReadableForeground(
    theme.colors['descriptionForeground'] ??
      theme.colors['editorLineNumber.foreground'] ??
      fallback.colors['editorLineNumber.foreground'],
    bg,
    3.5,
    theme.type,
  )
  const border =
    theme.colors['panel.border'] ??
    theme.colors['sideBar.border'] ??
    (theme.type === 'dark' ? '#30363d' : '#d0d7de')
  const accent = ensureReadableForeground(
    theme.colors['focusBorder'] ??
      theme.colors['textLink.foreground'] ??
      theme.colors['button.background'] ??
      (theme.type === 'dark' ? '#58a6ff' : '#0969da'),
    bg,
    3.5,
    theme.type,
  )
  const selection =
    theme.colors['editor.selectionBackground'] ?? (theme.type === 'dark' ? '#264f78' : '#add6ff')
  const report = validateImportedCodeThemeContrast(theme)
  return {
    type: theme.type,
    background: bg,
    sidebar,
    card,
    foreground: fg,
    mutedForeground: muted,
    border,
    accent,
    selection,
    terminalBackground: theme.colors['terminal.background'] ?? bg,
    terminalForeground: ensureReadableForeground(
      theme.colors['terminal.foreground'] ?? fg,
      theme.colors['terminal.background'] ?? bg,
      4.5,
      theme.type,
    ),
    ansiPalette: report.ansiPalette,
    contrast: report,
  }
}
