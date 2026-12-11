import { Pressable, TextInput, View } from 'react-native'
import { Text } from '../ui/content/text'
import { useState } from 'react'
import type { BotAskRecord, StagedAttachment } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'

/** #2: Mobile send-while-uploading status strip. */
export function MobileStagedUploadsStrip({
  attachments,
  onRetry,
}: {
  attachments: readonly StagedAttachment[]
  onRetry?: (clientAttachmentId: string) => void
}) {
  if (attachments.length === 0) return null
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 4 }}>
      {attachments.map((att) => (
        <Pressable
          key={att.clientAttachmentId}
          onPress={att.state === 'failed' ? () => onRetry?.(att.clientAttachmentId) : undefined}
          style={{
            borderWidth: 1,
            borderRadius: 8,
            paddingHorizontal: 8,
            paddingVertical: 4,
          }}
        >
          <Text style={{ fontSize: 12 }}>
            {att.name} · {att.state}
          </Text>
        </Pressable>
      ))}
    </View>
  )
}

/** #21: Connected subagent tree rows with compact stop controls for Mobile. */
export function MobileConnectedSubagentTree({
  nodes,
  onStop,
}: {
  nodes: readonly { id: string; title: string; depth: number; status: string }[]
  onStop?: (id: string) => void
}) {
  const uiText = useInterfaceText()
  if (nodes.length === 0) return null
  return (
    <View style={{ gap: 6, paddingVertical: 6 }}>
      {nodes.map((node) => (
        <View
          key={node.id}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingLeft: Math.min(node.depth, 4) * 14,
          }}
        >
          <Text style={{ fontSize: 13, flex: 1 }} numberOfLines={1}>
            {node.depth > 0 ? '└ ' : ''}
            {node.title} ({node.status})
          </Text>
          {node.status === 'running' && onStop && (
            <Pressable
              onPress={() => onStop(node.id)}
              style={{ paddingHorizontal: 8, paddingVertical: 4 }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600' }}>{uiText('Stop')}</Text>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  )
}

/** #7/#14: Mobile multi-form interactive question card with voice dictation & recommended highlight. */
export function MobileOpenFormCard({
  prompt,
  context,
  choices,
  onSubmit,
  onDictate,
}: {
  prompt: string
  context?: string
  choices?: readonly { id: string; label: string; recommended?: boolean }[]
  onSubmit: (answer: string) => void
  onDictate?: () => void
}) {
  const uiText = useInterfaceText()
  const [answer, setAnswer] = useState('')
  return (
    <View style={{ borderWidth: 1, borderRadius: 10, padding: 10, gap: 6 }}>
      <Text style={{ fontSize: 14, fontWeight: '600' }}>{prompt}</Text>
      {context ? <Text style={{ fontSize: 12 }}>{context}</Text> : null}
      {choices?.map((choice) => (
        <Pressable
          key={choice.id}
          onPress={() => onSubmit(choice.label)}
          style={{ borderWidth: 1, borderRadius: 8, padding: 8 }}
        >
          <Text style={{ fontSize: 13 }}>
            {choice.label}
            {choice.recommended ? ' (Recommended)' : ''}
          </Text>
        </Pressable>
      ))}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <TextInput
          value={answer}
          onChangeText={setAnswer}
          placeholder={uiText('Reply')}
          style={{
            flex: 1,
            borderWidth: 1,
            borderRadius: 8,
            paddingHorizontal: 8,
            paddingVertical: 6,
          }}
        />
        {onDictate && (
          <Pressable onPress={onDictate} style={{ paddingHorizontal: 8, paddingVertical: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: '600' }}>{uiText('Voice')}</Text>
          </Pressable>
        )}
        <Pressable
          onPress={() => {
            if (!answer.trim()) return
            onSubmit(answer.trim())
            setAnswer('')
          }}
          style={{ paddingHorizontal: 10, paddingVertical: 6 }}
        >
          <Text style={{ fontSize: 12, fontWeight: '600' }}>{uiText('Send')}</Text>
        </Pressable>
      </View>
    </View>
  )
}

/** #38: Mobile Bot Asks Ledger showing waiting -> answered -> delivered status. */
export function MobileBotAsksLedger({ asks }: { asks: readonly BotAskRecord[] }) {
  if (asks.length === 0) return null
  return (
    <View style={{ gap: 6, paddingVertical: 6 }}>
      {asks.map((ask) => (
        <View
          key={ask.id}
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            borderWidth: 1,
            borderRadius: 8,
            padding: 8,
          }}
        >
          <Text style={{ fontSize: 13, flex: 1 }} numberOfLines={2}>
            {ask.prompt}
          </Text>
          <Text style={{ fontSize: 11, fontWeight: '600', marginLeft: 8 }}>{ask.state}</Text>
        </View>
      ))}
    </View>
  )
}
