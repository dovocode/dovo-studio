import { createContext } from 'react'

export const disabledContext = createContext(false)
export const actionErrorContext = createContext<(cause: unknown) => void>(() => undefined)
