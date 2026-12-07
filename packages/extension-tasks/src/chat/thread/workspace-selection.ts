import type { useWorkspace } from '@dovo/studio-core'

export const selectConversationConnection = (value: ReturnType<typeof useWorkspace>) => ({
  connection: value.connection,
  request: value.request,
  connected: value.connected,
  activeRuntimeId: value.activeRuntimeId,
})

export const selectRequestConnection = (value: ReturnType<typeof useWorkspace>) => ({
  request: value.request,
  connected: value.connected,
})

export const selectActivityConnection = (value: ReturnType<typeof useWorkspace>) => ({
  requestEffect: value.requestEffect,
  connected: value.connected,
  connection: value.connection,
  activeRuntimeId: value.activeRuntimeId,
})

export const selectActiveRuntimeId = (value: ReturnType<typeof useWorkspace>) =>
  value.activeRuntimeId
