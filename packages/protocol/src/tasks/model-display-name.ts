/** Keep catalogue labels, with compact OpenAI and Gemini names; IDs are never changed. */
export function modelDisplayName(id: string, name?: string) {
  if (name && name !== id)
    return name
      .replace(/^(?:GPT|Gemini)[- ]?(?=\d)/i, '')
      .replace(/^(\d[^ ]*)-(Sol|Astra|Luna)\b/i, '$1 $2')
  const claude = id.replace(
    /(^|\/)claude-(opus|sonnet|haiku|fable)-(\d+)(?:[.-](\d+))?(?:-\d{8})?(\[1m\])?$/i,
    (
      _match,
      prefix: string,
      family: string,
      major: string,
      minor: string | undefined,
      contextSuffix: string | undefined,
    ) =>
      `${prefix}Claude ${family[0].toUpperCase()}${family.slice(1).toLowerCase()} ${minor ? `${major}.${minor}` : major}${contextSuffix ? ' (1M)' : ''}`,
  )
  const gemini = claude
    .replace(
      /(^|\/)gemini-(\d[^/]*)/i,
      (_match, prefix: string, suffix: string) =>
        `${prefix}${suffix.replace(/-([a-z])/gi, (_match, letter: string) => ` ${letter.toUpperCase()}`)}`,
    )
    .replace(
      /(^|\/)gemini-(helium|neon|carbon|hydrogen|argon)$/i,
      (_match, prefix: string, element: string) =>
        `${prefix}Gemini ${element[0].toUpperCase()}${element.slice(1).toLowerCase()}`,
    )
  return gemini.replace(
    /(^|\/)gpt-(\d[^/]*)/i,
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
