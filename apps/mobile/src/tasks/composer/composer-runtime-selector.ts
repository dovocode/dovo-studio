import {
  composerBotAvatarSignature,
  composerReferenceBots,
  composerReferenceStudioItems,
  composerStudioItemsSignature,
  runtimeComputerName,
} from '@dovo/protocol'
import type { useRuntime } from '../../runtime/connection/provider'

export type ComposerRuntimeSelection = {
  call: ReturnType<typeof useRuntime>['call']
  commandCall: ReturnType<typeof useRuntime>['callEffect']
  activeId: ReturnType<typeof useRuntime>['activeId']
  legacyDraftRuntimeId: ReturnType<typeof useRuntime>['legacyDraftRuntimeId']
  botAvatarSig: string
  studioItemsSig: string
  dictationDevicesSig: string
  machineName: string
}

let lastComposerRuntimeInput: {
  snapshot: ReturnType<typeof useRuntime>['snapshot']
  overviews: ReturnType<typeof useRuntime>['overviews']
  activeId: ReturnType<typeof useRuntime>['activeId']
  call: ReturnType<typeof useRuntime>['call']
  callEffect: ReturnType<typeof useRuntime>['callEffect']
  legacyDraftRuntimeId: ReturnType<typeof useRuntime>['legacyDraftRuntimeId']
} | null = null
let lastComposerRuntimeSelection: ComposerRuntimeSelection | null = null

/** Memoized selector extracting stable signatures and active machine metadata for the mobile composer. */
export const selectComposerRuntime = (
  runtime: ReturnType<typeof useRuntime>,
): ComposerRuntimeSelection => {
  if (
    lastComposerRuntimeInput &&
    lastComposerRuntimeSelection &&
    lastComposerRuntimeInput.snapshot === runtime.snapshot &&
    lastComposerRuntimeInput.overviews === runtime.overviews &&
    lastComposerRuntimeInput.activeId === runtime.activeId &&
    lastComposerRuntimeInput.call === runtime.call &&
    lastComposerRuntimeInput.callEffect === runtime.callEffect &&
    lastComposerRuntimeInput.legacyDraftRuntimeId === runtime.legacyDraftRuntimeId
  )
    return lastComposerRuntimeSelection

  const selection: ComposerRuntimeSelection = {
    call: runtime.call,
    commandCall: runtime.callEffect,
    activeId: runtime.activeId,
    legacyDraftRuntimeId: runtime.legacyDraftRuntimeId,
    botAvatarSig: composerBotAvatarSignature(
      composerReferenceBots([
        ...(runtime.snapshot
          ? [
              {
                runtimeId: runtime.snapshot.runtimeId ?? runtime.activeId ?? 'local',
                tasks: runtime.snapshot.workspace.tasks,
              },
            ]
          : []),
        ...(runtime.overviews ?? []).map((owner) => ({
          runtimeId:
            owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
          tasks: owner.snapshot?.workspace.tasks,
        })),
      ]),
    ),
    studioItemsSig: composerStudioItemsSignature(
      composerReferenceStudioItems([
        ...(runtime.snapshot
          ? [
              {
                runtimeId: runtime.snapshot.runtimeId ?? runtime.activeId ?? 'local',
                name: (() => {
                  const activeOwner = (runtime.overviews ?? []).find(
                    (owner) => owner.profile.id === runtime.activeId,
                  )
                  return activeOwner || runtime.snapshot.runtimeHost
                    ? runtimeComputerName({
                        profile: activeOwner?.profile,
                        snapshot: runtime.snapshot ?? activeOwner?.snapshot,
                      })
                    : undefined
                })(),
                runtimeIcon: runtime.snapshot.runtimeIcon,
                tasks: runtime.snapshot.workspace.tasks,
              },
            ]
          : []),
        ...(runtime.overviews ?? []).map((owner) => ({
          runtimeId:
            owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
          name: runtimeComputerName(owner),
          runtimeIcon: owner.snapshot?.runtimeIcon,
          tasks: owner.snapshot?.workspace.tasks,
        })),
      ]),
    ),
    dictationDevicesSig: JSON.stringify(
      (runtime.overviews ?? []).map((owner) => ({
        runtimeId:
          owner.snapshot?.runtimeId ?? owner.profile.connection.runtimeId ?? owner.profile.id,
        name: runtimeComputerName(owner),
        connected: owner.connected,
        supported: owner.snapshot?.runtimeDictationSupported === true,
        modelSelection: owner.snapshot?.dictationModelSelectionSupported === true,
        tinyAsr: owner.snapshot?.tinyAsrSupported === true,
      })),
    ),
    machineName: (() => {
      const activeOwner = (runtime.overviews ?? []).find(
        (owner) => owner.profile.id === runtime.activeId,
      )
      return activeOwner || runtime.snapshot?.runtimeHost
        ? runtimeComputerName({
            profile: activeOwner?.profile,
            snapshot: runtime.snapshot ?? activeOwner?.snapshot,
          })
        : ''
    })(),
  }
  lastComposerRuntimeInput = {
    snapshot: runtime.snapshot,
    overviews: runtime.overviews,
    activeId: runtime.activeId,
    call: runtime.call,
    callEffect: runtime.callEffect,
    legacyDraftRuntimeId: runtime.legacyDraftRuntimeId,
  }
  lastComposerRuntimeSelection = selection
  return selection
}
