import {
  connectorStatus,
  useLocalConnectors,
  localConnectorKinds,
} from '@dovo/studio-core/local-connectors'
import { useState } from 'react'
import { Schema } from 'effect'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ScrollView, TextInput, View } from 'react-native'
import { BOT_SECURITY_BOUNDARIES, type BotRoom } from '@dovo/protocol'
import * as runtimeProvider from '../runtime/connection/provider'
import { useRuntimeLiveRef, useSelectedRuntime } from '../runtime/connection/selector'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

import { MobileExternalSecretPicker } from '../resources/external-secret-picker'

export function MobileBotRoomsPanel({ botId }: { botId?: string } = {}) {
  const uiText = useInterfaceText()
  const runtimeRef = useRuntimeLiveRef(runtimeProvider)
  const {
    connection,
    connected,
    call,
    botRooms,
    localConnectorsSupported,
    connectorDeliveryReportSupported,
    telegramConnectorSupported,
    connectorReviewSupported,
    botAccessRequests,
    fallbackBotId,
  } = useSelectedRuntime(runtimeProvider, (runtime) => ({
    connection: runtime.connection,
    connected: runtime.connected,
    call: runtime.call,
    botRooms: runtime.snapshot?.botRooms,
    localConnectorsSupported: runtime.snapshot?.localConnectorsSupported === true,
    connectorDeliveryReportSupported: runtime.snapshot?.connectorDeliveryReportSupported === true,
    telegramConnectorSupported: runtime.snapshot?.telegramConnectorSupported === true,
    connectorReviewSupported: !!runtime.snapshot?.connectorReviewSupported,
    botAccessRequests: runtime.snapshot?.botAccessRequests,
    fallbackBotId: botId
      ? undefined
      : (runtime.snapshot?.workspace.tasks.find((t) => t.bot && !t.archivedAt)?.id ?? ''),
  }))
  const { colors, styles } = useTheme()
  const rooms: readonly BotRoom[] = botRooms ?? []
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')

  const [busy, setBusy] = useState(false)
  const activeRoom = rooms[0]
  const resolvedBotId = botId ?? fallbackBotId ?? ''

  const manager = useLocalConnectors(
    call,
    connection,
    resolvedBotId,
    connected && localConnectorsSupported,
    connectorDeliveryReportSupported,
  )
  const {
    connectors,
    label: connectorLabel,
    setLabel: setConnectorLabel,
    target: connectorTarget,
    setTarget: setConnectorTarget,
    kind: connectorKind,
    setKind: setConnectorKind,
  } = manager
  const [picking, setPicking] = useState(false)

  const createRoom = async () => {
    if (!title.trim() || !connected) return
    setBusy(true)
    try {
      const liveSnapshot = runtimeRef.current.snapshot
      const bots = (liveSnapshot?.workspace.tasks ?? []).filter((t) => t.bot && !t.archivedAt)
      await call(
        '/api/bot-rooms/create',
        {
          title: title.trim(),
          members: bots.slice(0, 4).map((b) => ({
            runtimeId: liveSnapshot?.runtimeId ?? 'local',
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
            {localConnectorKinds(telegramConnectorSupported).map((k) => (
              <Action
                key={k}
                label={k}
                secondary={connectorKind !== k}
                disabled={manager.busy}
                onPress={() => setConnectorKind(k)}
              />
            ))}
          </View>
          <TextInput
            editable={!manager.busy}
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
          {connectorKind !== 'slack-socket' && connectorKind !== 'telegram-local' && (
            <TextInput
              editable={!manager.busy}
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
            secondary
            label={
              manager.secretRef || picking
                ? uiText('Remove secret reference')
                : uiText('Use a secret reference')
            }
            disabled={manager.busy}
            onPress={() => {
              manager.setSecretRef(undefined)
              setPicking(!manager.secretRef && !picking)
            }}
          />
          {picking && (
            <MobileExternalSecretPicker
              key={connectorKind + resolvedBotId}
              onSelect={(ref) => {
                manager.setSecretRef(ref)
                setPicking(false)
              }}
            />
          )}
          <Action
            label={uiText('Add connector')}
            disabled={!manager.canAdd || picking}
            onPress={() => void manager.add()}
          />
          <Action
            secondary
            label={uiText('Refresh')}
            disabled={!connected || manager.busy}
            onPress={() => void manager.refresh()}
          />
          {!!manager.note && <Text style={styles.muted}>{manager.note}</Text>}
          {connectorReviewSupported &&
            botAccessRequests
              ?.filter((req) => req.botId === resolvedBotId && req.status === 'pending')
              .map((req) => (
                <View key={req.id} style={{ gap: 6 }}>
                  <Text>
                    {req.senderName} · {req.connector} · {req.externalUserId}
                  </Text>
                  <Text>
                    {uiText(
                      'Future access applies to this Bot across all sources of this provider. Messages wait for review.',
                    )}
                  </Text>
                  <Text style={styles.muted}>{req.preview}</Text>
                  {manager.canReviewMessage(req.id) && (
                    <Action
                      secondary
                      label={uiText('Review this message only')}
                      disabled={!connected || manager.busy}
                      onPress={() => void manager.decide(req.id, 'allow-once')}
                    />
                  )}
                  <Action
                    secondary
                    label={uiText('Allow future messages for review')}
                    disabled={!connected || manager.busy}
                    onPress={() => void manager.decide(req.id, 'allow-sender')}
                  />
                  <Action
                    secondary
                    label={uiText('Deny')}
                    disabled={!connected || manager.busy}
                    onPress={() => void manager.decide(req.id, 'deny')}
                  />
                </View>
              ))}
          {connectorReviewSupported &&
            manager.senders.map((sender) => (
              <View key={sender.connector + ':' + sender.externalUserId} style={{ gap: 6 }}>
                <Text>
                  {sender.displayName} · {sender.connector} · {sender.externalUserId} ·{' '}
                  {sender.executionMode}
                </Text>
                <Action
                  secondary
                  label={uiText('Revoke access')}
                  disabled={!connected || manager.busy}
                  onPress={() => void manager.revoke(sender)}
                />
              </View>
            ))}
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
                {`${c.label} · ${c.kind} · ${connectorStatus(c)}`}
              </Text>
              {!!c.lastError && <Text style={styles.error}>{c.lastError}</Text>}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Action
                  secondary
                  label={c.kind === 'slack-socket' ? uiText('Connect') : uiText('Poll now')}
                  disabled={!connected || manager.busy || !c.enabled}
                  onPress={() => void manager.poll(c)}
                />
                <Action
                  secondary
                  label={c.enabled ? uiText('Pause') : uiText('Resume')}
                  disabled={!connected || manager.busy}
                  onPress={() => void manager.toggle(c)}
                />
                <Action
                  secondary
                  destructive
                  label={uiText('Remove')}
                  disabled={!connected || manager.busy}
                  onPress={() => manager.setRemovingId(c.id)}
                />
              </View>
              {manager.removingId === c.id && (
                <>
                  <Text>
                    {uiText(
                      'Removing this connector deletes its local event history and checkpoint. Pause it to keep both.',
                    )}
                  </Text>
                  <Action
                    secondary
                    label={uiText('Cancel')}
                    onPress={() => manager.setRemovingId('')}
                  />
                  <Action
                    destructive
                    label={uiText('Remove connector')}
                    disabled={!connected || manager.busy}
                    onPress={() => void manager.confirmRemoval()}
                  />
                </>
              )}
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
