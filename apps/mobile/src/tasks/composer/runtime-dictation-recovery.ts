import type { DictationLanguage, DictationModelId } from '@dovo/protocol'

export type DictationRoute = {
  readonly runtimeId: string
  readonly computerName: string
  readonly modelId?: DictationModelId
  readonly draftKey: string
  readonly taskId?: string
}

export type ActiveDictationDestination = {
  readonly runtimeId?: string
  readonly computerName?: string
  readonly modelId?: DictationModelId
}

export type PendingDictationRecording = {
  readonly id: string
  readonly reason: 'interrupted' | 'destination-changed'
  readonly uri: string
  readonly size: number
  readonly language: DictationLanguage
  readonly origin: DictationRoute
  readonly currentDestination?: ActiveDictationDestination
  readonly createdAt: number
}

export type DictationUploadCheck =
  | { readonly action: 'upload'; readonly route: DictationRoute }
  | {
      readonly action: 'confirm-destination'
      readonly origin: DictationRoute
      readonly current: ActiveDictationDestination
    }

/**
 * Rechecks the original computer and transcription model before uploading dictation audio (#52).
 * If either changed while recording, audio stays local until the user confirms the original route or discards it.
 */
export function evaluateDictationDestination(
  origin: DictationRoute,
  current: ActiveDictationDestination,
): DictationUploadCheck {
  const runtimeChanged =
    Boolean(origin.runtimeId) &&
    current.runtimeId !== undefined &&
    current.runtimeId !== origin.runtimeId
  const modelChanged =
    origin.modelId !== undefined &&
    current.modelId !== undefined &&
    current.modelId !== origin.modelId

  if (runtimeChanged || modelChanged) {
    return {
      action: 'confirm-destination',
      origin,
      current,
    }
  }
  return {
    action: 'upload',
    route: origin,
  }
}

export type InterruptDecision =
  | { readonly action: 'retain-local'; readonly pending: PendingDictationRecording }
  | { readonly action: 'discard' }

/**
 * Handles an app switch or background interruption during remote phone dictation (#51).
 * Never sends audio automatically while the user's choice is pending.
 */
export function decideInterruptedDictation(input: {
  readonly retainLocalOnInterrupt: boolean
  readonly id: string
  readonly uri?: string | null
  readonly size: number
  readonly language: DictationLanguage
  readonly origin: DictationRoute
  readonly now?: number
}): InterruptDecision {
  if (!input.retainLocalOnInterrupt || !input.uri || input.size <= 0) {
    return { action: 'discard' }
  }
  return {
    action: 'retain-local',
    pending: {
      id: input.id,
      reason: 'interrupted',
      uri: input.uri,
      size: input.size,
      language: input.language,
      origin: input.origin,
      createdAt: input.now ?? Date.now(),
    },
  }
}

/**
 * Completes an explicitly confirmed pending recording against its original computer and draft (#51/#52).
 * Deletes the temporary local file after attempting transcription or on discard.
 */
export async function resolvePendingDictationChoice(
  pending: PendingDictationRecording,
  choice: 'resume-origin' | 'discard',
  ports: {
    readonly readBase64: (uri: string) => Promise<string>
    readonly deleteLocalFile: (uri: string) => Promise<void> | void
    readonly transcribeOnOrigin: (
      route: DictationRoute,
      payload: { readonly id: string; readonly language: DictationLanguage; readonly data: string },
    ) => Promise<{ readonly text: string }>
    readonly deliverToOriginDraft: (draftKey: string, text: string) => void
  },
): Promise<{ readonly transcribed: boolean; readonly text?: string }> {
  if (choice === 'discard') {
    await ports.deleteLocalFile(pending.uri)
    return { transcribed: false }
  }
  try {
    const data = await ports.readBase64(pending.uri)
    const result = await ports.transcribeOnOrigin(pending.origin, {
      id: pending.id,
      language: pending.language,
      data,
    })
    ports.deliverToOriginDraft(pending.origin.draftKey, result.text)
    return { transcribed: true, text: result.text }
  } finally {
    await ports.deleteLocalFile(pending.uri)
  }
}
