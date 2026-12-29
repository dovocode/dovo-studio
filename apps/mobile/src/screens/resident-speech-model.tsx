import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { mutableStruct, type RuntimeProfile } from '@dovo/protocol'
import { Schema } from 'effect'
import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import type { Runtime } from '../runtime/connection/context'
import { useScreenActive } from '../runtime/state/app-active'
import { Text } from '../ui/content/text'
import { SettingsAction } from './settings-controls'
import { useSettingsTheme } from './settings-theme'

const residencySchema = mutableStruct({ loaded: Schema.Boolean })
const unloadSchema = mutableStruct({ ok: Schema.Boolean, loaded: Schema.Boolean })
const refreshMs = 15_000

/** Shows whether the computer holds a speech model in memory. The next dictation loads it again. */
export function ResidentSpeechModel({
  profile,
  readRuntime,
}: {
  profile: RuntimeProfile
  readRuntime: Runtime['readRuntime']
}) {
  const uiText = useInterfaceText()
  const { styles } = useSettingsTheme()
  const screenActive = useScreenActive()
  const [loaded, setLoaded] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refresh = useCallback(
    () => readRuntime(profile, '/api/dictation/status', {}, residencySchema),
    [profile, readRuntime],
  )
  useEffect(() => {
    if (!screenActive || busy) return
    let active = true
    const check = () =>
      void refresh().then(
        (status) => active && setLoaded(status.loaded),
        () => active && setLoaded(undefined),
      )
    check()
    const timer = setInterval(check, refreshMs)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [refresh, screenActive, busy])
  const unload = async () => {
    setBusy(true)
    setError('')
    try {
      setLoaded((await readRuntime(profile, '/api/dictation/unload', {}, unloadSchema)).loaded)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={{ gap: 4 }}>
      <Text accessibilityLiveRegion="polite" style={styles.muted}>
        {loaded === undefined
          ? uiText('Checking the speech model…')
          : loaded
            ? uiText('The speech model is loaded in memory on this computer.')
            : uiText('The speech model is not loaded in memory.')}
      </Text>
      <SettingsAction
        secondary
        label={busy ? uiText('Unloading…') : uiText('Unload speech model')}
        disabled={busy || !loaded}
        onPress={() => void unload()}
      />
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}
