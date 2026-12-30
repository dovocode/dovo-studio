import type { FleetResult } from '@dovo/studio-core/fleet-client'

/** The answer of a computer, or an error that says why it cannot answer. */
export function fleetData<T>(result: FleetResult<T>): T {
  if (result.status === 'unavailable') throw new Error(result.message)
  return result.data
}
