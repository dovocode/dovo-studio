import {
  harnessIconData,
  harnessIconProvider,
  type HarnessBrandTarget,
  type HarnessIconProvider,
} from '@dovo/protocol'
export function HarnessIcon({
  provider,
  harness,
  className = 'size-3.5',
}: {
  provider: HarnessIconProvider
  harness?: HarnessBrandTarget
  className?: string
}) {
  const iconProvider = harness ? harnessIconProvider(harness) : provider
  const data = harnessIconData[iconProvider] ?? harnessIconData.acp
  return (
    <svg
      aria-hidden="true"
      data-harness={iconProvider}
      viewBox={data.viewBox}
      className={className}
      fill={data.fill ?? 'currentColor'}
    >
      {data.paths.map((path) => (
        <path key={path.d} d={path.d} opacity={path.opacity} />
      ))}
    </svg>
  )
}
