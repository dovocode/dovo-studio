import { providerSchema, type Agent, type HarnessAvailability } from '@dovo/protocol'

const providers: ReadonlySet<string> = new Set(providerSchema.literals)

/** The providers a computer can start now, from its built-in, registry and saved agents. */
export function startableProviders(
  availability: HarnessAvailability,
  agents: readonly Pick<Agent, 'id' | 'provider'>[],
): ReadonlySet<string> {
  return new Set(
    availability.flatMap(({ id, available }) => {
      if (!available) return []
      const [kind, name = ''] = id.split(/:(.*)/s)
      if (kind === 'harness' && providers.has(name)) return [name]
      if (kind === 'agent') return agents.find((agent) => agent.id === name)?.provider ?? []
      return ['acp']
    }),
  )
}

/** True when every computer answered and none of them can start the provider. An offline or older
 * computer leaves the answer open, so its history never gets a wrong tag. */
export function providerDisabled(
  provider: string,
  computers: readonly (ReadonlySet<string> | undefined)[],
) {
  return computers.length > 0 && computers.every((startable) => startable?.has(provider) === false)
}

/** Usage rows carry their provider only inside the key of the row. */
export function usageRowProvider(group: 'accounts' | 'models', key: string): string | undefined {
  if (group === 'models') return key.split('\u0000')[0]
  try {
    const value: unknown = JSON.parse(key)
    const provider: unknown = Array.isArray(value) ? value[0] : undefined
    return typeof provider === 'string' ? provider : undefined
  } catch {
    return undefined
  }
}
