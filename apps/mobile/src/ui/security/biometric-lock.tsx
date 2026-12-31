import { requireOptionalNativeModule } from 'expo'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Platform, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useMobilePreferences } from '../../runtime/preferences/app-preferences'
import { Text } from '../content/text'
import { Action } from '../controls/action'
import { SafeModal } from '../layout/safe-modal'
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

export async function authenticateBiometricLock(
  promptMessage = 'Unlock Dovo Studio',
): Promise<{ success: boolean; error?: string }> {
  const mod = getLocalAuth()
  if (!mod?.authenticateAsync) {
    return { success: false, error: 'Biometric authentication is unavailable on this device.' }
  }
  const available = await isBiometricLockAvailable()
  if (!available) {
    return { success: false, error: 'Biometric authentication is not enrolled on this device.' }
  }
  return mod.authenticateAsync({ promptMessage, disableDeviceFallback: false })
}

/** Opt-in Face ID / Touch ID / fingerprint app lock overlay (reversible in General settings) (#36). */
export function BiometricLockGate() {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { biometricAppLock, ready } = useMobilePreferences()
  const [locked, setLocked] = useState(false)
  const [message, setMessage] = useState('')
  const prompting = useRef(false)
  const initialized = useRef(false)

  const unlock = useCallback(async () => {
    if (prompting.current) return
    prompting.current = true
    setMessage('')
    try {
      const result = await authenticateBiometricLock('Unlock Dovo Studio')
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
    if (!ready) return
    if (!biometricAppLock) {
      initialized.current = true
      setLocked(false)
      setMessage('')
      return
    }
    if (!initialized.current) {
      initialized.current = true
      setLocked(true)
      void unlock()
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
  }, [ready, biometricAppLock, unlock])

  if (!biometricAppLock || !locked) return null

  return (
    <SafeModal
      visible
      transparent={false}
      animationType="none"
      presentationStyle="overFullScreen"
      onRequestClose={() => {}}
    >
      <View
        accessibilityViewIsModal
        style={{
          flex: 1,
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
    </SafeModal>
  )
}
