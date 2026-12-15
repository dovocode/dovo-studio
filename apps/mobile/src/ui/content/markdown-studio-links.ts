import { studioMessageReferences, type ComposerReferenceStudioItem } from '@dovo/protocol'

function escapeMarkdownLinkLabel(label: string): string {
  return label.replace(/[\\[\]]/g, '\\$&')
}

/**
 * Replaces bare inline `@studio:...` / `studio:...` references in prose Markdown
 * with resolved `[Label](studio:...)` links so native mobile Markdown renders them
 * as clean Studio pills instead of raw IDs. Existing links, headings, and code
 * spans are left untouched by `studioMessageReferences`.
 */
export function formatStudioMarkdown(
  markdown: string,
  studioItems: readonly ComposerReferenceStudioItem[],
  streaming = false,
): string {
  if (!markdown.includes('studio:') && !markdown.includes('runtime:')) return markdown
  const references = studioMessageReferences(markdown, {
    skills: [],
    mcpServers: [],
    studioItems,
  })
  if (!references.length) return markdown
  let result = ''
  let offset = 0
  for (const reference of references) {
    if (!reference.reference) continue
    if (streaming && reference.end === markdown.length) continue
    result += markdown.slice(offset, reference.start)
    result += `[${escapeMarkdownLinkLabel(reference.label)}](${reference.reference})`
    offset = reference.end
  }
  if (offset === 0) return markdown
  result += markdown.slice(offset)
  return result
}
