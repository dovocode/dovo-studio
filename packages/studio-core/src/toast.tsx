import { createContext, useContext } from 'react'

export interface ToastAction {
  label: string
  onClick: () => void | Promise<void>
}

export interface ToastOptions {
  id?: string
  title: string
  description?: string
  tone?: 'default' | 'success' | 'error'
  durationMs?: number
  action?: ToastAction
}

export interface ToastController {
  notify: (options: ToastOptions) => string
  dismiss: (id: string) => void
}

const noopToast: ToastController = {
  notify: () => '',
  dismiss: () => {},
}

export const ToastContext = createContext<ToastController>(noopToast)

/** Lightweight non-blocking notifications with optional Undo/Retry actions. */
export function useToast(): ToastController {
  return useContext(ToastContext)
}
