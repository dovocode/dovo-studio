import type { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { useHarnessAvailability } from './use-harness-availability'

/** Explains why a harness list is short, so an empty picker is never silent. */
export function harnessAvailabilityText(
  availability: Pick<
    ReturnType<typeof useHarnessAvailability>,
    'available' | 'error' | 'loaded' | 'loading'
  >,
  uiText: ReturnType<typeof useInterfaceText>,
) {
  if (availability.loading) return uiText('Checking available providers…')
  if (availability.error)
    return uiText('Could not check available providers: {value0}', { value0: availability.error })
  if (availability.loaded && !availability.available.size)
    return uiText('No providers available on this runtime. Configure agents in Settings.')
  return ''
}
