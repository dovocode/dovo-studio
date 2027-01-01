import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState } from 'react'
import { Image, View } from 'react-native'
import {
  artifactOwnerKey,
  artifactSnapshotSchema,
  type ArtifactMetadata,
  type RuntimeProfile,
} from '@dovo/protocol'
import * as runtimeProvider from '../../runtime/connection/provider'
import type { Runtime } from '../../runtime/connection/context'
import { useSelectedRuntime } from '../../runtime/connection/selector'

const selectReadRuntime = (runtime: Runtime) => runtime.readRuntime
import { ArtifactFormatIcon } from './artifact-presentation'
import { Text } from './text'
import { useTheme } from '../theme'

export function ArtifactSnapshot({
  profile,
  artifact,
  connected,
  connecting,
  refreshKey,
  decorative = false,
}: {
  profile: RuntimeProfile
  artifact: ArtifactMetadata
  connected: boolean
  connecting: boolean
  refreshKey: number
  decorative?: boolean
}) {
  const uiText = useInterfaceText()

  const readRuntime = useSelectedRuntime(runtimeProvider, selectReadRuntime)
  const { colors } = useTheme()
  const identity = JSON.stringify([
    artifactOwnerKey(profile),
    artifact.taskId,
    artifact.id,
    artifact.revision,
  ])
  const [snapshot, setSnapshot] = useState<{
    identity: string
    preview?: typeof artifactSnapshotSchema.Type
    error?: string
  }>()
  const current = snapshot?.identity === identity ? snapshot : undefined
  const preview = current?.preview
  useEffect(() => {
    if (!connected) return
    let stopped = false
    setSnapshot((previous) =>
      previous?.identity === identity ? { ...previous, error: undefined } : undefined,
    )
    void readRuntime(
      profile,
      '/api/artifacts/snapshot',
      { taskId: artifact.taskId, id: artifact.id, revision: artifact.revision },
      artifactSnapshotSchema,
    )
      .then((result) => {
        if (!stopped) setSnapshot({ identity, preview: result })
      })
      .catch((cause: unknown) => {
        if (!stopped)
          setSnapshot((previous) => ({
            identity,
            preview: previous?.identity === identity ? previous.preview : undefined,
            error: String(cause),
          }))
      })
    return () => {
      stopped = true
    }
  }, [
    connected,
    refreshKey,
    (decorative = false),
    identity,
    readRuntime,
    profile,
    artifact.id,
    artifact.taskId,
    artifact.revision,
  ])
  return (
    <View
      accessible={false}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
      style={{
        height: 140,
        overflow: 'hidden',
        backgroundColor: colors.elevated,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {preview?.image ? (
        <Image
          accessible={!decorative}
          accessibilityLabel={decorative ? undefined : artifact.title}
          source={{ uri: preview.image }}
          resizeMode="cover"
          style={{ width: '100%', height: '100%' }}
        />
      ) : preview?.excerpt ? (
        <Text
          numberOfLines={8}
          style={{
            padding: 16,
            alignSelf: 'stretch',
            fontSize: 11,
            lineHeight: 15,
            color: colors.muted,
          }}
        >
          {preview.excerpt}
        </Text>
      ) : (
        <ArtifactFormatIcon format={artifact.format} size={64} />
      )}
      {(!connected || current?.error) && (
        <Text
          style={{
            position: 'absolute',
            bottom: 4,
            right: 8,
            left: 8,
            fontSize: 12,
            color: colors.muted,
            textAlign: 'right',
            backgroundColor: colors.elevated,
          }}
        >
          {!connected
            ? connecting
              ? uiText('Connecting…')
              : uiText('Computer offline')
            : uiText('Snapshot unavailable')}
        </Text>
      )}
    </View>
  )
}
