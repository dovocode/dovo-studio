import { useEffect, useState } from 'react'
import { ChoicePicker, Input } from '@dovo/studio-ui'
import {
  createRuntimeClient,
  quickAiOptionsSchema,
  snapshotSchema,
  type AiWorkflow,
  type RuntimeRegistry,
  type QuickAiModel,
} from '@dovo/protocol'

export function LauncherWorkflow({
  registry,
  value,
  change,
}: {
  registry: RuntimeRegistry
  value: AiWorkflow
  change: (next: AiWorkflow) => void
}) {
  const [id, choose] = useState(value.preferred?.runtimeId ?? '')
  const profile = registry.profiles.find((p) => p.id === id)
  const [models, set] = useState<QuickAiModel[]>([])
  const [error, fail] = useState('')
  useEffect(() => {
    set([])
    fail('')
    if (!profile) return
    const c = new AbortController()
    const client = createRuntimeClient(profile.connection)
    const options = { method: 'GET' as const, signal: c.signal }
    async function load() {
      const snapshot = await client.request(
        '/api/snapshot?scope=overview',
        undefined,
        snapshotSchema,
        options,
      )
      if (!snapshot.quickAiSupported) throw new Error('Update this computer for Quick AI.')
      const result = await client.request(
        '/api/desktop/quick-ai',
        undefined,
        quickAiOptionsSchema,
        options,
      )
      if (!result.models.length) throw new Error('Configure a model in Titles & dictation first.')
      if (!c.signal.aborted) set(result.models)
    }
    void load().catch((e) => {
      if (!c.signal.aborted) fail(String(e))
    })
    return () => c.abort()
  }, [profile])
  return (
    <div className="space-y-2 text-xs">
      <p>Preferred computer and model</p>
      <div className="grid grid-cols-2 gap-2">
        <ChoicePicker
          aria-label="Command computer"
          value={id}
          onValueChange={(runtimeId) => {
            choose(runtimeId)
            change({ ...value, preferred: undefined })
          }}
        >
          <option value="">Active computer</option>
          {id && !profile && <option value={id}>Missing computer</option>}
          {registry.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </ChoicePicker>
        {profile && (
          <ChoicePicker
            aria-label="Command model"
            disabled={!models.length}
            value={value.preferred?.model ?? ''}
            onValueChange={(model) =>
              change({ ...value, preferred: model ? { runtimeId: id, model } : undefined })
            }
          >
            <option value="">Choose a model to save</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </ChoicePicker>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {id && !value.preferred && (
        <p>Until you choose a model, this command uses the active computer.</p>
      )}
      <Input
        aria-label="Follow-up instructions"
        placeholder="Optional follow-up instructions"
        maxLength={4000}
        value={value.followUp ?? ''}
        onChange={(e) =>
          change({
            ...value,
            followUp: e.target.value,
            contains: e.target.value ? value.contains : undefined,
          })
        }
      />
      {value.followUp && (
        <>
          <Input
            aria-label="Answer contains"
            placeholder="Offer only when the answer contains…"
            maxLength={120}
            value={value.contains ?? ''}
            onChange={(e) => change({ ...value, contains: e.target.value })}
          />
          <p>
            Leave blank to always offer the follow-up. Review the answer and instructions before
            sending.
          </p>
        </>
      )}
    </div>
  )
}
