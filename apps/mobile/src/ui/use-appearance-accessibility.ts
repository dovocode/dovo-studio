import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useState } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

const CACHE_KEY = 'dovo.appearance-accessibility.v1'

type AccessibilitySnapshot = {
  reduceTransparency: boolean
  highContrast: boolean
}

let cachedSnapshot: AccessibilitySnapshot = {
  // Default false on iOS so standard launches do not flash opaque chrome before the async check resolves;
  // cached value overrides immediately if Reduce Transparency was previously enabled.
  reduceTransparency: Platform.OS !== 'ios',
  highContrast: false,
}
let hydrated = false

function persistSnapshot(next: AccessibilitySnapshot) {
  cachedSnapshot = next
  void AsyncStorage.setItem(CACHE_KEY, JSON.stringify(next)).catch(() => {})
}

// Kick off eager hydration at module load so cold starts reuse the last known system state immediately.
const preload = (async () => {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        const record = parsed as Record<string, unknown>
        cachedSnapshot = {
          reduceTransparency:
            typeof record.reduceTransparency === 'boolean'
              ? record.reduceTransparency
              : cachedSnapshot.reduceTransparency,
          highContrast:
            typeof record.highContrast === 'boolean'
              ? record.highContrast
              : cachedSnapshot.highContrast,
        }
      }
    }
  } catch {
    // Ignore cache read failures.
  } finally {
    hydrated = true
  }
})()

/** Resolve once above navigation so new controls use known system accessibility preferences on both iOS and Android (#32). */
export function useAppearanceAccessibility() {
  const [reduceTransparency, setReduceTransparency] = useState(
    () => cachedSnapshot.reduceTransparency,
  )
  const [highContrast, setHighContrast] = useState(() => cachedSnapshot.highContrast)

  useEffect(() => {
    if (Platform.OS === 'web') return
    let active = true
    let transparencyChanged = false
    let contrastChanged = false

    const applyTransparency = (value: boolean) => {
      setReduceTransparency(value)
      persistSnapshot({ ...cachedSnapshot, reduceTransparency: value })
    }
    const applyContrast = (value: boolean) => {
      setHighContrast(value)
      persistSnapshot({ ...cachedSnapshot, highContrast: value })
    }

    const subscriptions: Array<{ remove: () => void }> = []
    if (Platform.OS === 'ios') {
      subscriptions.push(
        AccessibilityInfo.addEventListener('reduceTransparencyChanged', (value) => {
          transparencyChanged = true
          applyTransparency(value)
        }),
      )
      subscriptions.push(
        AccessibilityInfo.addEventListener('darkerSystemColorsChanged', (value) => {
          contrastChanged = true
          applyContrast(value)
        }),
      )
    } else if (Platform.OS === 'android') {
      subscriptions.push(
        AccessibilityInfo.addEventListener('invertColorsChanged', (value) => {
          contrastChanged = true
          applyContrast(value)
        }),
      )
      subscriptions.push(
        AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
          if (!transparencyChanged && value) applyTransparency(true)
        }),
      )
    }

    const syncFromSystem = async () => {
      if (!hydrated) await preload
      if (!active) return
      if (!transparencyChanged) setReduceTransparency(cachedSnapshot.reduceTransparency)
      if (!contrastChanged) setHighContrast(cachedSnapshot.highContrast)

      if (Platform.OS === 'ios') {
        void AccessibilityInfo.isReduceTransparencyEnabled()
          .then((value) => {
            if (active && !transparencyChanged) applyTransparency(value)
          })
          .catch(() => console.warn('Could not read the system Reduce Transparency setting.'))
        void AccessibilityInfo.isDarkerSystemColorsEnabled()
          .then((value) => {
            if (active && !contrastChanged) applyContrast(value)
          })
          .catch(() => console.warn('Could not read the system Increase Contrast setting.'))
      } else if (Platform.OS === 'android') {
        const a11y = AccessibilityInfo as typeof AccessibilityInfo & {
          isHighTextContrastEnabled?: () => Promise<boolean>
          isInvertColorsEnabled?: () => Promise<boolean>
          isReduceTransparencyEnabled?: () => Promise<boolean>
          isReduceMotionEnabled?: () => Promise<boolean>
        }
        void Promise.allSettled([
          a11y.isReduceTransparencyEnabled?.() ?? Promise.resolve(false),
          a11y.isReduceMotionEnabled?.() ?? Promise.resolve(false),
          a11y.isHighTextContrastEnabled?.() ?? Promise.resolve(false),
          a11y.isInvertColorsEnabled?.() ?? Promise.resolve(false),
        ]).then(([transparencyRes, motionRes, highTextRes, invertRes]) => {
          if (!active) return
          const nextTransparency =
            (transparencyRes.status === 'fulfilled' && transparencyRes.value) ||
            (motionRes.status === 'fulfilled' && motionRes.value)
          const nextContrast =
            (highTextRes.status === 'fulfilled' && highTextRes.value) ||
            (invertRes.status === 'fulfilled' && invertRes.value)
          if (!transparencyChanged) applyTransparency(nextTransparency)
          if (!contrastChanged) applyContrast(nextContrast)
        })
      }
    }

    void syncFromSystem()
    return () => {
      active = false
      subscriptions.forEach((sub) => sub.remove())
    }
  }, [])

  return { reduceTransparency, highContrast }
}
