import { useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ScrollView, TextInput, View } from 'react-native'
import { BOT_SECURITY_BOUNDARIES, type BotRoom } from '@dovo/protocol'
import { useRuntime } from '../runtime/connection/provider'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

export function MobileBotRoomsPanel() {
  const uiText = useInterfaceText()
  const { snapshot, connected, call } = useRuntime()
  const { colors, styles } = useTheme()
  const rooms: readonly BotRoom[] = snapshot?.botRooms ?? []
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const activeRoom = rooms[0]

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
