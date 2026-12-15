import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { dictationSession } from '@dovo/studio-core/dictation-session'

const SIZE_CONFIG = {
  xs: {
    bars: 5,
    minHeight: 3,
    maxHeight: 13,
    barWidth: 'w-[2px]',
    gap: 'gap-[2px]',
    containerHeight: 'h-3.5',
    weights: [0.55, 0.85, 1, 0.85, 0.55],
  },
  sm: {
    bars: 10,
    minHeight: 3,
    maxHeight: 18,
    barWidth: 'w-[2.5px]',
    gap: 'gap-[2.5px]',
    containerHeight: 'h-5',
    weights: [0.42, 0.62, 0.82, 0.96, 1, 0.94, 0.88, 0.74, 0.58, 0.4],
  },
  lg: {
    bars: 18,
    minHeight: 4,
    maxHeight: 36,
    barWidth: 'w-1',
    gap: 'gap-1',
    containerHeight: 'h-10',
    weights: [
      0.34, 0.48, 0.62, 0.78, 0.9, 1, 0.94, 0.84, 0.98, 0.92, 0.82, 0.96, 0.88, 0.74, 0.6, 0.48,
      0.38, 0.3,
    ],
  },
} as const

export type DictationWaveformSize = keyof typeof SIZE_CONFIG

/** Pure audio waveform visualizer with a scrolling level trail and subtle idle breathing while active. */
export function DictationWaveform({
  active,
  level = 0,
  size = 'sm',
  barClassName,
  className,
}: {
  active: boolean
  level?: number
  size?: DictationWaveformSize
  barClassName?: string
  className?: string
}) {
  const config = SIZE_CONFIG[size]
  const levelRef = useRef(level)
  levelRef.current = level
  const [samples, setSamples] = useState<number[]>(() => Array(config.bars).fill(0))
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!active) {
      setSamples(Array(config.bars).fill(0))
      return
    }
    const id = setInterval(() => {
      const current = Math.max(
        0,
        Math.min(1, Number.isFinite(levelRef.current) ? levelRef.current : 0),
      )
      setTick((value) => (value + 1) % 64)
      setSamples((prev) => {
        const next = prev.length === config.bars ? prev.slice(1) : Array(config.bars - 1).fill(0)
        next.push(current)
        return next
      })
    }, 85)
    return () => clearInterval(id)
  }, [active, config.bars])

  return (
    <span
      className={
        `inline-flex items-center justify-center ${config.containerHeight} ${config.gap}` +
        (className ? ` ${className}` : '')
      }
      aria-hidden="true"
      data-testid="dictation-waveform"
      data-active={active ? 'true' : 'false'}
    >
      {config.weights.map((weight, index) => {
        const sample = samples[index] ?? 0
        const wave = active ? 0.5 + 0.5 * Math.sin((tick + index * 1.35) * 0.45) : 0
        const energy = active ? Math.max(0.14, sample * 0.9 + wave * 0.22) : 0
        const height = Math.max(
          config.minHeight,
          Math.min(
            config.maxHeight,
            Math.round(config.minHeight + energy * weight * (config.maxHeight - config.minHeight)),
          ),
        )
        return (
          <span
            key={index}
            className={
              `${config.barWidth} rounded-full transition-[height,background-color] duration-100 ` +
              (barClassName ?? (active ? 'bg-status-danger' : 'bg-ink-tertiary/30'))
            }
            style={{ height: `${height}px` }}
          />
        )
      })}
    </span>
  )
}

/** Subscribes directly to desktop dictation audio levels so parent views do not re-render per audio chunk. */
export function LiveDictationWaveform({
  active,
  size = 'sm',
  barClassName,
  className,
}: {
  active: boolean
  size?: DictationWaveformSize
  barClassName?: string
  className?: string
}) {
  const level = useSyncExternalStore(
    dictationSession.subscribeLevel,
    dictationSession.readLevel,
    dictationSession.readLevel,
  )
  return (
    <DictationWaveform
      active={active}
      level={level}
      size={size}
      barClassName={barClassName}
      className={className}
    />
  )
}
