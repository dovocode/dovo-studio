import { requireOptionalNativeModule } from 'expo'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Platform, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useMobilePreferences } from '../../runtime/preferences/app-preferences'
import { Text } from '../content/text'
import { Action } from '../controls/action'
import { useTheme } from '../theme'

interface LocalAuthModule {
  hasHardwareAsync?: () => Promise<boolean>
  isEnrolledAsync?: () => Promise<boolean>
  authenticateAsync?: (options?: {
    promptMessage?: string
    fallbackLabel?: string
    disableDeviceFallback?: boolean
  }) => Promise<{ success: boolean; error?: string }>
}

interface NativeBiometricBridge {
  isBiometricAvailable?: () => Promise<boolean>
  authenticateBiometric?: (reason: string) => Promise<{ success: boolean; error?: string }>
}

function getLocalAuth(): LocalAuthModule | null {
  if (Platform.OS === 'web') return null
  const expoAuth = requireOptionalNativeModule<LocalAuthModule>('ExpoLocalAuthentication')
  if (expoAuth?.authenticateAsync) return expoAuth
  const dovoBridge = requireOptionalNativeModule<NativeBiometricBridge>('DovoKeyboard')
  if (dovoBridge?.isBiometricAvailable && dovoBridge?.authenticateBiometric) {
    return {
      hasHardwareAsync: () => dovoBridge.isBiometricAvailable!(),
      isEnrolledAsync: () => dovoBridge.isBiometricAvailable!(),
      authenticateAsync: (opts) =>
        dovoBridge.authenticateBiometric!(opts?.promptMessage ?? 'Unlock Dovo Studio'),
    }
  }
  return null
}

export async function isBiometricLockAvailable(): Promise<boolean> {
  const mod = getLocalAuth()
  if (!mod?.hasHardwareAsync || !mod.isEnrolledAsync) return false
  try {
    return (await mod.hasHardwareAsync()) && (await mod.isEnrolledAsync())
  } catch {
    return false
  }
}

/** Opt-in Face ID / Touch ID / fingerprint app lock overlay (reversible in General settings) (#36). */
export function BiometricLockGate() {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { biometricAppLock } = useMobilePreferences()
  const [locked, setLocked] = useState(false)
  const [message, setMessage] = useState('')
  const prompting = useRef(false)

  const unlock = useCallback(async () => {
    if (prompting.current) return
    const mod = getLocalAuth()
    if (!mod?.authenticateAsync) {
      setLocked(false)
      return
    }
    prompting.current = true
    setMessage('')
    try {
      const available = await isBiometricLockAvailable()
      if (!available) {
        setLocked(false)
        return
      }
      const result = await mod.authenticateAsync({
        promptMessage: 'Unlock Dovo Studio',
        disableDeviceFallback: false,
      })
      if (result.success) {
        setLocked(false)
      } else {
        setMessage(result.error || 'Authentication cancelled.')
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause))
    } finally {
      prompting.current = false
    }
  }, [])

  useEffect(() => {
    if (!biometricAppLock) {
      setLocked(false)
      return
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        setLocked(true)
      } else if (state === 'active') {
        setLocked((wasLocked) => {
          if (wasLocked) void unlock()
          return wasLocked
        })
      }
    })
    return () => sub.remove()
  }, [biometricAppLock, unlock])

  if (!biometricAppLock || !locked) return null

  return (
    <View
      accessibilityViewIsModal
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 999,
        backgroundColor: colors.background,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        gap: 16,
      }}
    >
      <Text style={[styles.text, { fontSize: 18, fontWeight: '700' }]}>{'Dovo Studio'}</Text>
      {!!message && <Text style={styles.muted}>{message}</Text>}
      <Action label={uiText('Continue')} onPress={() => void unlock()} />
    </View>
  )
}
