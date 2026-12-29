import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  dictationModelList,
  mutableStruct,
  runtimeComputerName,
  type RuntimeProfile,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { Schema } from 'effect'
import { useCallback, useEffect, useState } from 'react'
import { useSelectedWorkspace } from '../workspace-selector'
import { SettingRow, SettingsGroup } from './layout'

const residencySchema = mutableStruct({
  loaded: Schema.Boolean,
  loadedModelId: Schema.optional(Schema.String),
  estimatedMb: Schema.optional(Schema.Number),
})
const unloadSchema = mutableStruct({ ok: Schema.Boolean, loaded: Schema.Boolean })
type Residency = (typeof residencySchema)['Type']
const refreshMs = 15_000
const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** Shows which computers hold a speech model in memory. The next dictation loads it again. */
export function ResidentSpeechModels() {
  const uiText = useInterfaceText()
  const { runtimes, readRuntime } = useSelectedWorkspace((store) => ({
    runtimes: store.runtimes ?? [],
    readRuntime: store.readRuntime,
  }))
  const computers = runtimes.filter((entry) => entry.snapshot?.runtimeDictationSupported)
  if (!computers.length) return null
  return (
    <SettingsGroup
      title={uiText('Speech model memory')}
      description={uiText(
        'Unload a speech model to free the memory it uses on that computer. A dictation in progress there stops. The next dictation loads the model again.',
      )}
    >
      {computers.map((entry) =>
        entry.connected && entry.snapshot?.dictationUnloadSupported ? (
          <ResidentSpeechModel
            key={entry.profile.id}
            name={runtimeComputerName(entry)}
            profile={entry.profile}
            readRuntime={readRuntime}
          />
        ) : (
          <SettingRow
            key={entry.profile.id}
            label={runtimeComputerName(entry)}
            description={
              entry.connected
                ? uiText('Update Dovo Studio on this computer to unload its speech model.')
                : uiText('This computer is offline.')
            }
          >
            <Button variant="outline" size="sm" disabled>
              {uiText('Unload speech model')}
            </Button>
          </SettingRow>
        ),
      )}
    </SettingsGroup>
  )
}

function ResidentSpeechModel({
  name,
  profile,
  readRuntime,
}: {
  name: string
  profile: RuntimeProfile
  readRuntime: WorkspaceContextValue['readRuntime']
}) {
  const uiText = useInterfaceText()
  const [residency, setResidency] = useState<Residency>()
  const [busy, setBusy] = useState(false)
  const [statusError, setStatusError] = useState('')
  // Stays until the next attempt, because a status check follows every attempt.
  const [unloadError, setUnloadError] = useState('')
  const refresh = useCallback(
    () => readRuntime(profile, '/api/dictation/status', {}, residencySchema, 'POST'),
    [profile, readRuntime],
  )
  useEffect(() => {
    if (busy) return
    let active = true
    const check = () => {
      if (document.hidden) return
      refresh().then(
        (value) => {
          if (!active) return
          setResidency(value)
          setStatusError('')
        },
        (cause: unknown) => active && setStatusError(errorText(cause)),
      )
    }
    check()
    const timer = setInterval(check, refreshMs)
    document.addEventListener('visibilitychange', check)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [refresh, busy])
  const unload = async () => {
    setBusy(true)
    setUnloadError('')
    try {
      const { loaded } = await readRuntime(
        profile,
        '/api/dictation/unload',
        {},
        unloadSchema,
        'POST',
      )
      setResidency({ loaded })
    } catch (cause) {
      setUnloadError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }
  const error = unloadError || statusError
  const details = residency?.loaded
    ? [
        dictationModelList.find((model) => model.id === residency.loadedModelId)?.name,
        residency.estimatedMb && `${Math.round(residency.estimatedMb)} MB`,
      ].filter(Boolean)
    : []
  return (
    <SettingRow
      label={name}
      description={
        <span role="status">
          {!residency
            ? uiText('Checking the speech model…')
            : residency.loaded
              ? uiText('The speech model is loaded in memory on this computer.')
              : uiText('The speech model is not loaded in memory.')}
          {!!details.length && ` ${details.join(' · ')}`}
        </span>
      }
    >
      <div className="flex min-w-0 flex-col items-end gap-1.5">
        <Button
          variant="outline"
          size="sm"
          aria-label={uiText('Unload speech model on {value0}', { value0: name })}
          disabled={busy || !residency?.loaded}
          onClick={() => void unload()}
        >
          {busy ? uiText('Unloading…') : uiText('Unload speech model')}
        </Button>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </SettingRow>
  )
}
