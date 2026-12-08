import {
  configuredTaskHarness,
  defaultTaskHarness,
  titleSettingsForHarness,
  type Agent,
  type ModelCatalog,
} from '@dovo/protocol'
import type { Services } from '../../services.js'

type FallbackProvider = Exclude<Agent['provider'], 'codex' | 'acp'>
const FALLBACK_PROVIDERS: readonly FallbackProvider[] = [
  'claude',
  'opencode',
  'cursor',
  'copilot',
  'pi',
  'hermes',
  'vibe',
  'grok',
  'muse',
]

/** Compare advertised family versions, not catalogue order or which model happens to be default. */
export function latestCodexModel(catalog: ModelCatalog, family: 'sol' | 'luna') {
  const candidates = catalog.models.flatMap((model) => {
    const match = /^gpt-(\d+(?:\.\d+)*)-(sol|luna)(?:$|-)/.exec(model.id)
    return !model.hidden && match?.[2] === family
      ? [{ model, version: match[1].split('.').map(Number) }]
      : []
  })
  candidates.sort((a, b) => {
    for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
      const difference = (b.version[i] ?? 0) - (a.version[i] ?? 0)
      if (difference) return difference
    }
    return b.model.id.localeCompare(a.model.id, undefined, { numeric: true })
  })
  return candidates[0]?.model.id
}

async function detectFirstAvailableFallback(
  s: Pick<Services, 'agents'>,
): Promise<FallbackProvider | undefined> {
  const results = await Promise.all(
    FALLBACK_PROVIDERS.map(async (provider) => {
      try {
        const adapter = await s.agents.get(provider)
        const probeAgent: Agent = {
          ...defaultTaskHarness(provider),
          id: `automatic-defaults:${provider}`,
          name: provider,
        }
        const status = await adapter.probe(probeAgent)
        return status.available ? provider : undefined
      } catch {
        return undefined
      }
    }),
  )
  return results.find((provider): provider is FallbackProvider => !!provider)
}

/** Called by the runtime launcher before publishing its first connection. No prompts or paid turns. */
export async function initializeAgentDefaults(
  s: Pick<Services, 'agents' | 'defaults' | 'titles' | 'db'>,
) {
  const before = s.defaults.get()
  if (configuredTaskHarness(before) && s.titles.hasSavedSettings()) return
  const codex: Agent = { ...defaultTaskHarness('codex'), id: 'automatic-defaults', name: 'Codex' }
  const adapter = await s.agents.get('codex')
  const available = await adapter
    .probe(codex)
    .then((status) => status.available)
    .catch(() => false)
  let task: ReturnType<typeof defaultTaskHarness>
  let title: ReturnType<typeof defaultTaskHarness>
  if (available) {
    task = { ...defaultTaskHarness('codex'), model: 'gpt-6.1-sol', reasoning: 'medium' }
    title = { ...task, model: 'gpt-6-luna', reasoning: 'low' }
    if (adapter.models) {
      try {
        const catalog = await adapter.models(codex)
        task = { ...task, model: latestCodexModel(catalog, 'sol') ?? task.model }
        title = { ...title, model: latestCodexModel(catalog, 'luna') ?? title.model }
      } catch (cause) {
        console.warn(
          'Could not discover Codex models for initial defaults; using bundled Sol/Luna defaults.',
          cause,
        )
      }
    }
  } else {
    const detected = await detectFirstAvailableFallback(s)
    if (detected && detected !== 'claude') {
      task = defaultTaskHarness(detected)
      title = defaultTaskHarness(detected)
      try {
        const detectedAdapter = await s.agents.get(detected)
        if (detectedAdapter.models) {
          const detectedCatalog = await detectedAdapter.models(task)
          const preferred =
            detectedCatalog.models.find((item) => item.isDefault && !item.hidden)?.id ??
            detectedCatalog.models.find((item) => !item.hidden)?.id
          if (preferred) title = { ...title, model: preferred }
        }
      } catch {
        // Skip automatic title configuration if the detected harness does not advertise a model.
      }
    } else {
      task = { ...defaultTaskHarness('claude'), model: 'opus', reasoning: 'medium' }
      title = { ...task, model: 'sonnet', reasoning: 'low' }
    }
  }
  s.db.transaction(() => {
    const current = s.defaults.get()
    // User edits made during discovery take precedence over automatic setup.
    if (!configuredTaskHarness(current)) {
      s.defaults.save({
        ...current,
        harness: current.scopedSettings ? current.harness : task,
        ...(current.scopedSettings
          ? {
              scopedSettings: {
                ...current.scopedSettings,
                environment: {
                  ...current.scopedSettings.environment,
                  taskDefaults: {
                    ...current.scopedSettings.environment.taskDefaults,
                    harness: task,
                  },
                },
              },
            }
          : {}),
      })
    }
    if (!s.titles.hasSavedSettings() && title.model.trim())
      s.titles.save(titleSettingsForHarness({ ...title, id: 'automatic-title', name: 'Titles' }))
  })()
}
