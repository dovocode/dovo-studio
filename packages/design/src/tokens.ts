/** Canonical Dovo palette. Other Studio themes remain user choices. */
export const dovoColors = {
  dark: {
    background: '#0c0c0e',
    foreground: '#d4d7dd',
    sidebar: '#101012',
    card: '#171719',
    popover: '#171719',
    secondary: '#202024',
    'muted-foreground': '#a1a7b2',
    border: '#2b2b30',
    primary: '#89bde3',
    'primary-foreground': '#0c0c0e',
    selection: '#1e252e',
    action: '#89bde3',
    'action-foreground': '#0c0c0e',
    signal: '#b4dcef',
    pink: '#89bde3',
    'syntax-function': '#89bde3',
    'syntax-keyword': '#89bde3',
  },
  light: {
    background: '#f5f6f8',
    foreground: '#363d48',
    sidebar: '#edf0f4',
    card: '#fbfcfd',
    popover: '#fbfcfd',
    secondary: '#e7edf5',
    'muted-foreground': '#596371',
    border: '#dde2e8',
    primary: '#3565a1',
    'primary-foreground': '#ffffff',
    selection: '#e7edf5',
    action: '#3565a1',
    'action-foreground': '#ffffff',
    signal: '#275e80',
    pink: '#3565a1',
    'syntax-function': '#3565a1',
    'syntax-keyword': '#3565a1',
  },
} as const

/** Normal status palette. States also retain their icons and text. */
export const semanticColors = {
  dark: {
    success: '#8ad5b0',
    error: '#ff7e97',
    warning: '#e7c681',
    done: '#b79bf5',
    onError: '#341520',
  },
  light: {
    success: '#08734f',
    error: '#ba2549',
    warning: '#855700',
    done: '#7046b5',
    onError: '#ffffff',
  },
} as const

/** GitHub / Primer blue-orange colorblind palette, with readable light-mode accent shades. */
export const colorVisionColors = {
  dark: {
    success: '#58a6ff',
    error: '#f0883e',
    warning: '#d29922',
    done: '#b7bdc8',
    onError: '#241000',
  },
  light: {
    success: '#0550ae',
    error: '#953800',
    warning: '#7d4e00',
    done: '#6639ba',
    onError: '#ffffff',
  },
} as const

/** Stronger status colors are enabled only by the Higher contrast preference. */
export const highContrastStatusColors = {
  default: {
    dark: {
      success: '#ace8c6',
      error: '#ffb3c3',
      warning: '#ffe09c',
      done: '#d3abff',
      onError: '#341520',
    },
    light: {
      success: '#005638',
      error: '#8a1734',
      warning: '#603700',
      done: '#512598',
      onError: '#ffffff',
    },
  },
  'blue-orange': {
    dark: {
      success: '#addcff',
      error: '#ffb757',
      warning: '#f0b72f',
      done: '#d3abff',
      onError: '#241000',
    },
    light: {
      success: '#023b95',
      error: '#702c00',
      warning: '#603700',
      done: '#512598',
      onError: '#ffffff',
    },
  },
} as const

export const categoryColors = {
  dark: {
    normal: '#38bdf8',
    tests: '#c084fc',
    mocks: '#fb923c',
    docs: '#34d399',
    generated: '#c5a052',
  },
  light: {
    normal: '#0369a1',
    tests: '#7e22ce',
    mocks: '#c2410c',
    docs: '#047857',
    generated: '#946200',
  },
} as const

export const designTokens = {
  font: {
    sans: "Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  typography: {
    page: { size: 20, line: 28, weight: 600 },
    section: { size: 14, line: 20, weight: 600 },
    row: { size: 13, line: 18, weight: 500 },
    meta: { size: 12, line: 16, weight: 400 },
    machine: { size: 12, line: 16, weight: 400 },
  },
  radius: { control: 10, card: 16, composer: 22, overlay: 20 },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, section: 32 },
  touchTarget: 44,
  focusWidth: 2,
} as const

export function cssVariables(mode: keyof typeof dovoColors) {
  return (
    Object.entries(dovoColors[mode])
      .map(([name, value]) => '--dovo-' + name + ':' + value + ';')
      .join('') +
    Object.entries(semanticColors[mode])
      .map(([name, value]) => '--dovo-status-' + name + ':' + value + ';')
      .join('') +
    Object.entries(categoryColors[mode])
      .map(([name, value]) => '--dovo-cat-' + name + ':' + value + ';')
      .join('') +
    '--dovo-font-sans:' +
    designTokens.font.sans +
    ';--dovo-font-mono:' +
    designTokens.font.mono +
    ';' +
    Object.entries(designTokens.typography)
      .map(
        ([name, value]) =>
          `--dovo-type-${name}-size:${value.size / 16}rem;--dovo-type-${name}-line:${value.line / 16}rem;--dovo-type-${name}-weight:${value.weight};`,
      )
      .join('') +
    Object.entries(designTokens.radius)
      .map(([name, value]) => '--dovo-radius-' + name + ':' + value + 'px;')
      .join('')
  )
}
export const tokenStyles =
  ':root{' + cssVariables('dark') + '}\n:root[data-theme="light"]{' + cssVariables('light') + '}'
