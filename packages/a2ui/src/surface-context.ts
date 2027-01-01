import { createContext } from 'react'
import type { App } from '@dovo/studio-ui/mcp-app-sdk'

export const disabledContext = createContext(false)
export const downloadContext = createContext<Pick<App, 'downloadFile'> | null>(null)
export const actionErrorContext = createContext<(cause: unknown) => void>(() => undefined)
