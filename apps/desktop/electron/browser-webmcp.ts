import { classifyWebMcpRisk, type WebMcpTool } from '@dovo/protocol'

/** #57 (Orca #64305): Ensure Electron main-process fetches omit ambient session cookies by default. */
export function buildCookieFreeMainFetchInit(init: RequestInit = {}): RequestInit {
  return {
    ...init,
    credentials: 'omit',
  }
}

/** #29: Normalize raw `navigator.modelContext` page tool declarations from Browser Workspace preload. */
export function normalizeDiscoveredWebMcpTools(
  pageOrigin: string,
  rawTools: unknown,
): Array<WebMcpTool & ReturnType<typeof classifyWebMcpRisk>> {
  if (!Array.isArray(rawTools)) return []
  const normalized: Array<WebMcpTool & ReturnType<typeof classifyWebMcpRisk>> = []
  for (const raw of rawTools) {
    if (!raw || typeof raw !== 'object') continue
    const rec = raw as Record<string, unknown>
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    if (!name || name.length > 160) continue
    const description = typeof rec.description === 'string' ? rec.description.slice(0, 1000) : ''
    const tool: WebMcpTool = {
      name,
      description,
      pageOrigin,
      ...(typeof rec.readOnlyHint === 'boolean' ? { readOnlyHint: rec.readOnlyHint } : {}),
      ...(typeof rec.destructiveHint === 'boolean' ? { destructiveHint: rec.destructiveHint } : {}),
      ...(rec.inputSchema
        ? { inputSchemaJson: JSON.stringify(rec.inputSchema).slice(0, 16_000) }
        : {}),
    }
    normalized.push({ ...tool, ...classifyWebMcpRisk(tool) })
    if (normalized.length >= 64) break
  }
  return normalized
}
