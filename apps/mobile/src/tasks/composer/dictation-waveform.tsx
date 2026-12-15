import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'

const BAR_WEIGHTS = [0.46, 0.72, 0.94, 1, 0.92, 0.7, 0.44] as const
const NOOP_SUBSCRIBE = () => () => {}
const ZERO_LEVEL = () => 0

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
  const level = useSyncExternalStore(
    subscribeLevel ?? NOOP_SUBSCRIBE,
    getLevel ?? ZERO_LEVEL,
    getLevel ?? ZERO_LEVEL,
  )
  const levelRef = useRef(level)
  levelRef.current = level
  const [samples, setSamples] = useState<number[]>(() => Array(BAR_WEIGHTS.length).fill(0))
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!active) {
      setSamples(Array(BAR_WEIGHTS.length).fill(0))
      return
    }
    const id = setInterval(() => {
      const current = Math.max(
        0,
        Math.min(1, Number.isFinite(levelRef.current) ? levelRef.current : 0),
      )
      setTick((value) => (value + 1) % 64)
      setSamples((prev) => [...prev.slice(1), current])
    }, 90)
    return () => clearInterval(id)
  }, [active])

  const minHeight = size === 'lg' ? 5 : 4
  const maxHeight = size === 'lg' ? 28 : 20
  const barWidth = size === 'lg' ? 3.5 : 3
  const gap = size === 'lg' ? 3.5 : 2.5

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
      {BAR_WEIGHTS.map((weight, index) => {
        const sample = samples[index] ?? 0
        const wave = active ? 0.5 + 0.5 * Math.sin((tick + index * 1.4) * 0.48) : 0
        const energy = active ? Math.max(0.16, sample * 0.88 + wave * 0.28) : 0
        const height = Math.max(
          minHeight,
          Math.min(maxHeight, Math.round(minHeight + energy * weight * (maxHeight - minHeight))),
        )
        return (
          <View
            key={index}
            style={{
              width: barWidth,
              height,
              borderRadius: barWidth,
              backgroundColor: color,
              opacity: active ? 0.92 : 0.35,
            }}
          />
        )
      })}
    </View>
  )
}
