import { createContext } from 'react'
import type { MdxSignalDispatchResponse, MdxSignalEntry } from '@dovo/protocol'

export interface MdxSignalsRuntime {
  readonly signals: ReadonlyMap<string, MdxSignalEntry>
  readonly supported: boolean
  readonly dispatch?: (request: {
    key: string
    event: string
    payload?: unknown
    confirmed?: boolean
  }) => Promise<MdxSignalDispatchResponse>
}

export const MdxSignalsContext = createContext<MdxSignalsRuntime | undefined>(undefined)
