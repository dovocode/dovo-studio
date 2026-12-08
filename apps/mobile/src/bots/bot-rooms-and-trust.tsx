import { useEffect, useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ScrollView, TextInput, View } from 'react-native'
import { BOT_SECURITY_BOUNDARIES, type BotRoom, type LocalConnectorKind } from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

interface MobileConnectorItem {
  id: string
  botId: string
  kind: LocalConnectorKind
  label: string
  enabled: boolean
  lastStatus?: 'idle' | 'connected' | 'error'
  lastError?: string
}

export function MobileBotRoomsPanel({ botId }: { botId?: string } = {}) {
  const uiText = useInterfaceText()
  const { snapshot, connected, call } = useRuntime()
  const { colors, styles } = useTheme()
  const rooms: readonly BotRoom[] = snapshot?.botRooms ?? []
  const localConnectorsSupported = snapshot?.localConnectorsSupported === true
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [connectors, setConnectors] = useState<MobileConnectorItem[]>([])
  const [connectorLabel, setConnectorLabel] = useState('')
  const [connectorTarget, setConnectorTarget] = useState('')
  const [connectorKind, setConnectorKind] = useState<LocalConnectorKind>('github-poll')
  const [busy, setBusy] = useState(false)
  const activeRoom = rooms[0]
  const resolvedBotId =
    botId ?? (snapshot?.workspace.tasks ?? []).find((t) => t.bot && !t.archivedAt)?.id ?? ''

  const refreshConnectors = async () => {
    if (!connected || !localConnectorsSupported || !resolvedBotId) return
    const res = (await call('/api/connectors/list', { botId: resolvedBotId }, Schema.Unknown)) as {
      connectors?: MobileConnectorItem[]
    }
    setConnectors(res.connectors ?? [])
  }

  useEffect(() => {
    if (!connected || !localConnectorsSupported || !resolvedBotId) return
    void refreshConnectors().catch(() => {})
  }, [connected, localConnectorsSupported, resolvedBotId])

  const createRoom = async () => {
    if (!title.trim() || !connected) return
    setBusy(true)
    try {
      const bots = (snapshot?.workspace.tasks ?? []).filter((t) => t.bot && !t.archivedAt)
      await call(
        '/api/bot-rooms/create',
        {
          title: title.trim(),
          members: bots.slice(0, 4).map((b) => ({
            runtimeId: snapshot?.runtimeId ?? 'local',
            botId: b.id,
            displayName: b.title,
          })),
        },
        Schema.Unknown,
      )
      setTitle('')
    } finally {
      setBusy(false)
    }
  }

  const postMessage = async () => {
    if (!activeRoom || !message.trim() || !connected) return
    setBusy(true)
    try {
      await call(
        '/api/bot-rooms/post',
        {
          roomId: activeRoom.id,
          text: message.trim(),
          mentionedBotIds: activeRoom.members.map((m) => m.botId),
        },
        Schema.Unknown,
      )
      setMessage('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Text style={{ fontWeight: '700', fontSize: 16 }}>
        {`${uiText('Bot Rooms')} (${rooms.length})`}
      </Text>
      <TextInput
        value={title}
        onChangeText={setTitle}
        placeholder={uiText('New Bot Room name…')}
        placeholderTextColor={colors.muted}
        style={{
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
          paddingHorizontal: 10,
          paddingVertical: 8,
          color: colors.text,
        }}
      />
      <Action
        label={uiText('Create room')}
        disabled={!connected || busy || !title.trim()}
        onPress={() => void createRoom()}
      />
      {!!activeRoom && (
        <View
          style={{
            padding: 12,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            gap: 8,
          }}
        >
          <Text style={{ fontWeight: '600' }}>{activeRoom.title}</Text>
          <Text style={styles.muted}>
            {activeRoom.members.map((m) => `@${m.displayName}`).join(' · ')}
          </Text>
          <TextInput
            value={message}
            onChangeText={setMessage}
            placeholder={uiText('Post to room and mention Bots…')}
            placeholderTextColor={colors.muted}
            style={{
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 8,
              color: colors.text,
            }}
          />
          <Action
            label={uiText('Send')}
            disabled={!connected || busy || !message.trim()}
            onPress={() => void postMessage()}
          />
        </View>
      )}
      {localConnectorsSupported && !!resolvedBotId && (
        <View
          style={{
            padding: 12,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            gap: 8,
          }}
        >
          <Text style={{ fontWeight: '700', fontSize: 14 }}>
            {`${uiText('Local connectors')} (${connectors.length})`}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {(['slack-socket', 'google-direct', 'github-poll', 'linear-poll'] as const).map((k) => (
              <Action
                key={k}
                label={k}
                secondary={connectorKind !== k}
                onPress={() => setConnectorKind(k)}
              />
            ))}
          </View>
          <TextInput
            value={connectorLabel}
            onChangeText={setConnectorLabel}
            placeholder={uiText('Connector label…')}
            placeholderTextColor={colors.muted}
            style={{
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 8,
              color: colors.text,
            }}
          />
          {connectorKind !== 'slack-socket' && (
            <TextInput
              value={connectorTarget}
              onChangeText={setConnectorTarget}
              placeholder={uiText('API endpoint URL')}
              placeholderTextColor={colors.muted}
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                color: colors.text,
              }}
            />
          )}
          <Action
            label={uiText('Add connector')}
            disabled={!connected || busy || !connectorLabel.trim()}
            onPress={async () => {
              setBusy(true)
              try {
                await call(
                  '/api/connectors/upsert',
                  {
                    botId: resolvedBotId,
                    kind: connectorKind,
                    label: connectorLabel.trim(),
                    enabled: true,
                    ...(connectorTarget.trim() ? { target: connectorTarget.trim() } : {}),
                  },
                  Schema.Unknown,
                )
                setConnectorLabel('')
                setConnectorTarget('')
                await refreshConnectors()
              } finally {
                setBusy(false)
              }
            }}
          />
          {connectors.map((c) => (
            <View
              key={c.id}
              style={{
                padding: 8,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                gap: 6,
              }}
            >
              <Text style={{ fontWeight: '600' }}>
                {`${c.label} · ${c.kind} · ${c.lastStatus ?? 'idle'}`}
              </Text>
              {!!c.lastError && <Text style={styles.error}>{c.lastError}</Text>}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Action
                  secondary
                  label={c.kind === 'slack-socket' ? uiText('Connect') : uiText('Poll now')}
                  disabled={!connected || busy}
                  onPress={async () => {
                    setBusy(true)
                    try {
                      await call(
                        c.kind === 'slack-socket'
                          ? '/api/connectors/connect-slack'
                          : '/api/connectors/poll',
                        { id: c.id },
                        Schema.Unknown,
                      )
                      await refreshConnectors()
                    } finally {
                      setBusy(false)
                    }
                  }}
                />
                <Action
                  secondary
                  destructive
                  label={uiText('Remove')}
                  disabled={!connected || busy}
                  onPress={async () => {
                    setBusy(true)
                    try {
                      await call('/api/connectors/remove', { id: c.id }, Schema.Unknown)
                      await refreshConnectors()
                    } finally {
                      setBusy(false)
                    }
                  }}
                />
              </View>
            </View>
          ))}
        </View>
      )}
      <View style={{ gap: 6, marginTop: 8 }}>
        <Text style={{ fontWeight: '700', fontSize: 14 }}>
          {uiText('Enforced by Dovo runtime')}
        </Text>
        {BOT_SECURITY_BOUNDARIES.enforcedByRuntime.map((line, i) => (
          <Text key={i} style={styles.muted}>{`• ${line}`}</Text>
        ))}
        <Text style={{ fontWeight: '700', fontSize: 14, marginTop: 6 }}>
          {uiText('Guidance to the model (not a hard boundary)')}
        </Text>
        {BOT_SECURITY_BOUNDARIES.guidanceToModel.map((line, i) => (
          <Text key={i} style={styles.muted}>{`• ${line}`}</Text>
        ))}
      </View>
    </ScrollView>
  )
}
