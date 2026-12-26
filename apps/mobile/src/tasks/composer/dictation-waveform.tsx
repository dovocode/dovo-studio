import { useEffect, useRef } from 'react'
import { Animated, View } from 'react-native'
import { usePowerConstrained } from '../../runtime/state/power'

const BAR_WEIGHTS = [0.46, 0.72, 0.94, 1, 0.92, 0.7, 0.44] as const

export function DictationWaveform({
  active,
  color,
  size = 'sm',
  getLevel,
  subscribeLevel,
}: {
  active: boolean
  color: string
  size?: 'sm' | 'lg'
  getLevel?: () => number
  subscribeLevel?: (listener: () => void) => () => void
}) {
  const powerConstrained = usePowerConstrained()
  const getLevelRef = useRef(getLevel)
  getLevelRef.current = getLevel
  const levelRef = useRef(0)
  const samplesRef = useRef<number[]>(Array(BAR_WEIGHTS.length).fill(0))
  const tickRef = useRef(0)

  const minHeight = size === 'lg' ? 5 : 4
  const maxHeight = size === 'lg' ? 28 : 20
  const barWidth = size === 'lg' ? 3.5 : 3
  const gap = size === 'lg' ? 3.5 : 2.5
  const minScale = minHeight / maxHeight

  const barScales = useRef(BAR_WEIGHTS.map(() => new Animated.Value(minScale))).current

  useEffect(() => {
    if (!active || !subscribeLevel) return
    const syncLevel = () => {
      const value = getLevelRef.current?.() ?? 0
      levelRef.current = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
    }
    syncLevel()
    return subscribeLevel(syncLevel)
  }, [active, subscribeLevel])

  useEffect(() => {
    if (!active) {
      levelRef.current = 0
      samplesRef.current = Array(BAR_WEIGHTS.length).fill(0)
      tickRef.current = 0
      for (const bar of barScales) bar.setValue(minScale)
      return
    }
    const intervalMs = powerConstrained ? 220 : 120
    const durationMs = Math.max(80, intervalMs - 20)
    const id = setInterval(() => {
      const raw = getLevelRef.current ? getLevelRef.current() : levelRef.current
      const current = Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0))
      levelRef.current = current
      tickRef.current = (tickRef.current + 1) % 64
      const nextSamples = [...samplesRef.current.slice(1), current]
      samplesRef.current = nextSamples
      const animations = BAR_WEIGHTS.map((weight, index) => {
        const sample = nextSamples[index] ?? 0
        const wave = 0.5 + 0.5 * Math.sin((tickRef.current + index * 1.4) * 0.48)
        const energy = Math.max(0.16, sample * 0.88 + wave * 0.28)
        const targetHeight = Math.max(
          minHeight,
          Math.min(maxHeight, minHeight + energy * weight * (maxHeight - minHeight)),
        )
        return Animated.timing(barScales[index]!, {
          toValue: targetHeight / maxHeight,
          duration: durationMs,
          useNativeDriver: true,
        })
      })
      Animated.parallel(animations).start()
    }, intervalMs)
    return () => {
      clearInterval(id)
      for (const bar of barScales) bar.stopAnimation()
    }
  }, [active, barScales, maxHeight, minHeight, minScale, powerConstrained])

  return (
    <View
      testID="Dictation waveform"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        height: maxHeight,
        gap,
      }}
    >
      {BAR_WEIGHTS.map((_, index) => (
        <Animated.View
          key={index}
          style={{
            width: barWidth,
            height: maxHeight,
            borderRadius: barWidth,
            backgroundColor: color,
            opacity: active ? 0.92 : 0.35,
            transform: [{ scaleY: barScales[index]! }],
          }}
        />
      ))}
    </View>
  )
}
