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
  getEnrolledLevelAsync?: () => Promise<number>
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

function getLocalAuth(): { module: LocalAuthModule; supportsDevicePasscode: boolean } | null {
  if (Platform.OS === 'web') return null
  const expoAuth = requireOptionalNativeModule<LocalAuthModule>('ExpoLocalAuthentication')
  if (expoAuth?.authenticateAsync) return { module: expoAuth, supportsDevicePasscode: true }
  const dovoBridge = requireOptionalNativeModule<NativeBiometricBridge>('DovoKeyboard')
  if (dovoBridge?.isBiometricAvailable && dovoBridge?.authenticateBiometric) {
    return {
      module: {
        hasHardwareAsync: () => dovoBridge.isBiometricAvailable!(),
        isEnrolledAsync: () => dovoBridge.isBiometricAvailable!(),
        authenticateAsync: (opts) =>
          dovoBridge.authenticateBiometric!(opts?.promptMessage ?? 'Unlock Dovo Studio'),
      },
      supportsDevicePasscode: false,
    }
  }
  return null
}

export async function isBiometricLockAvailable(): Promise<boolean> {
  const auth = getLocalAuth()
  if (!auth) return false
  const { module: mod, supportsDevicePasscode } = auth
  try {
    if (mod.hasHardwareAsync && mod.isEnrolledAsync) {
      if ((await mod.hasHardwareAsync()) && (await mod.isEnrolledAsync())) return true
    }
    if (supportsDevicePasscode && mod.getEnrolledLevelAsync) {
      // SecurityLevel.NONE === 0; SECRET (passcode/PIN) === 1; BIOMETRIC >= 2.
      return (await mod.getEnrolledLevelAsync()) > 0
    }
  } catch {
    return false
  }
  return false
}

export async function authenticateBiometricLock(
  promptMessage = 'Unlock Dovo Studio',
): Promise<{ success: boolean; error?: string; fallbackBypass?: boolean }> {
  const auth = getLocalAuth()
  const authenticate = auth?.module.authenticateAsync
  if (!auth || !authenticate) {
    return {
      success: false,
      error: 'Biometric authentication is unavailable on this device.',
      fallbackBypass: true,
    }
  }
  const { supportsDevicePasscode } = auth
  if (!supportsDevicePasscode) {
    const available = await isBiometricLockAvailable()
    if (!available) {
      return {
        success: false,
        error: 'Biometric authentication is not enrolled on this device.',
        fallbackBypass: true,
      }
    }
  }
  // Always keep disableDeviceFallback: false so users whose OS biometrics were disabled or
  // reset can still unlock with their device passcode/PIN instead of being locked out.
  const result = await authenticate({
    promptMessage,
    disableDeviceFallback: false,
  })
  if (
    !result.success &&
    result.error &&
    /not_enrolled|not_available|passcode_not_set/i.test(result.error)
  ) {
    return { ...result, fallbackBypass: true }
  }
  return result
}

/** Opt-in Face ID / Touch ID / fingerprint & passcode app lock overlay with inactive privacy cover and configurable grace timeout (#31). */
export function BiometricLockGate() {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { biometricAppLock, biometricLockGraceSeconds, ready } = useMobilePreferences()
  const [locked, setLocked] = useState(false)
  const [obscured, setObscured] = useState(false)
  const [message, setMessage] = useState('')
  const [allowEmergencyUnlock, setAllowEmergencyUnlock] = useState(false)
  const prompting = useRef(false)
  const initialized = useRef(false)
  const backgroundedAt = useRef<number | null>(null)
  const graceSecondsRef = useRef(biometricLockGraceSeconds)
  graceSecondsRef.current = biometricLockGraceSeconds

  const unlock = useCallback(async () => {
    if (prompting.current) return
    prompting.current = true
    setMessage('')
    setAllowEmergencyUnlock(false)
    try {
      const result = await authenticateBiometricLock('Unlock Dovo Studio')
      if (result.success) {
        setLocked(false)
        setObscured(false)
        backgroundedAt.current = null
      } else {
        setMessage(result.error || 'Authentication cancelled.')
        if (result.fallbackBypass) setAllowEmergencyUnlock(true)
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
      backgroundedAt.current = null
      setLocked(false)
      setObscured(false)
      setMessage('')
      setAllowEmergencyUnlock(false)
      return
    }
    if (!initialized.current) {
      initialized.current = true
      setLocked(true)
      void unlock()
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'inactive') {
        // Immediately obscure screen content so app-switcher snapshots never capture sensitive threads.
        setObscured(true)
      } else if (state === 'background') {
        setObscured(true)
        if (backgroundedAt.current === null) backgroundedAt.current = Date.now()
        if (graceSecondsRef.current === 0) setLocked(true)
      } else if (state === 'active') {
        const leftAt = backgroundedAt.current
        backgroundedAt.current = null
        const graceMs = graceSecondsRef.current * 1000
        const shouldLockNow = leftAt !== null && Date.now() - leftAt >= graceMs
        if (shouldLockNow) {
          setLocked(true)
          setObscured(false)
          void unlock()
        } else {
          setObscured(false)
          setLocked((wasLocked) => {
            if (wasLocked) void unlock()
            return wasLocked
          })
        }
      }
    })
    return () => sub.remove()
  }, [ready, biometricAppLock, unlock])

  if (!biometricAppLock || (!locked && !obscured)) return null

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
        {locked && (
          <>
            {!!message && <Text style={styles.muted}>{message}</Text>}
            <Action label={uiText('Continue')} onPress={() => void unlock()} />
            {allowEmergencyUnlock && (
              <Action
                secondary
                label={uiText('Done')}
                onPress={() => {
                  setLocked(false)
                  setObscured(false)
                }}
              />
            )}
          </>
        )}
      </View>
    </SafeModal>
  )
}
