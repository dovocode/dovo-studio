/** Keep catalogue labels, with compact OpenAI and Gemini names; IDs are never changed. */
export function modelDisplayName(id: string, name?: string) {
  if (name && name !== id)
    return name
      .replace(/^(?:GPT|Gemini)[- ]?(?=\d)/i, '')
      .replace(/^(\d[^ ]*)-(Sol|Astra|Luna)\b/i, '$1 $2')
  const claude = id.replace(
    /(^|\/)claude-(opus|sonnet|haiku)-(\d+)-(\d+)(?:-\d{8})?$/i,
    (_match, prefix: string, family: string, major: string, minor: string) =>
      `${prefix}Claude ${family[0].toUpperCase()}${family.slice(1)} ${major}.${minor}`,
  )
  const gemini = claude.replace(
    /(^|\/)gemini-(\d[^/]+)/i,
    (_match, prefix: string, suffix: string) =>
      `${prefix}${suffix.replace(/-([a-z])/gi, (_match, letter: string) => ` ${letter.toUpperCase()}`)}`,
  )
  return gemini.replace(
    /(^|\/)gpt-(\d[^/]+)/i,
    (_match, prefix: string, suffix: string) =>
      `${prefix}${suffix.replace(/-([a-z])/g, (_match, letter: string) => ` ${letter.toUpperCase()}`)}`,
  )
}

const reasoningShortLabels: Record<string, string> = {
  default: 'Default',
  auto: 'Auto',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra',
  max: 'Max',
  ultra: 'Ultra',
  minimal: 'Minimal',
  none: 'None',
}

/** Compact reasoning/difficulty label for composer triggers and thread summaries. */
export function reasoningShortLabel(level: string | undefined) {
  if (!level) return ''
  return reasoningShortLabels[level.toLowerCase()] ?? level
}
