import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { mutableArray, mutableStruct, type BotItem } from '@dovo/protocol'
import { Schema } from 'effect'
import { Pressable, View } from 'react-native'
import { useRuntime } from '../runtime/connection/provider'
import { detailDraftStorage } from '../runtime/state/detail-draft-storage'
import {
  computerDraftKey,
  createDetailDrafts,
  useDetailDraft,
} from '../runtime/state/detail-drafts'
import { DraftStorageNotice } from '../ui/content/draft-storage-notice'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Field } from '../ui/controls/field'
import { useTheme } from '../ui/theme'

// Bot Home closes with its sheet, so an unsent decision stays on the device.
const drafts = createDetailDrafts({
  persist: {
    name: 'bot-item-decision',
    schema: mutableStruct({ comment: Schema.String, choices: mutableArray(Schema.String) }),
    storage: detailDraftStorage,
  },
})

export function MobileBotItemDecision({
  item,
  disabled,
  onSend,
}: {
  item: BotItem
  disabled: boolean
  onSend: (selectedValues: string[], comment: string) => Promise<boolean>
}) {
  const uiText = useInterfaceText()
  const { colors } = useTheme()
  const { profile } = useRuntime()
  const { draft, setField, clear, persistence } = useDetailDraft(
    drafts,
    computerDraftKey(profile, 'bot-item-decision', item.botId, item.id),
    () => ({ comment: '', choices: [] }),
  )
  if (!item.needsYou) return null
  const { prompt } = item.needsYou
  // A later question can offer other options, so keep only current ones.
  const selected = (prompt?.options ?? [])
    .map((option) => option.value)
    .filter((value) => draft.choices.includes(value))
  const toggle = (value: string) =>
    setField(
      'choices',
      !prompt?.multi
        ? [value]
        : selected.includes(value)
          ? selected.filter((entry) => entry !== value)
          : [...selected, value],
    )
  return (
    <View style={{ gap: 8 }}>
      {!!item.needsYou.comment && <Text>{item.needsYou.comment}</Text>}
      {!!prompt && (
        <View style={{ gap: 6 }}>
          <Text style={{ fontWeight: '600' }}>{prompt.ask}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {prompt.options.map((option) => {
              const chosen = selected.includes(option.value)
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: chosen, disabled }}
                  disabled={disabled}
                  onPress={() => toggle(option.value)}
                  style={{
                    minHeight: 44,
                    justifyContent: 'center',
                    paddingHorizontal: 14,
                    borderRadius: 22,
                    borderWidth: 1,
                    borderColor: chosen ? colors.accent : colors.border,
                    backgroundColor: chosen ? colors.elevated : colors.surface,
                  }}
                >
                  <Text style={{ fontSize: 13.5, lineHeight: 18 }}>{option.label}</Text>
                </Pressable>
              )
            })}
          </View>
        </View>
      )}
      <Field
        label={uiText('Note or decision')}
        value={draft.comment}
        onChangeText={(value) => setField('comment', value)}
        placeholder={uiText('Add a note or decision…')}
      />
      <DraftStorageNotice persistence={persistence} />
      <Action
        label={uiText('Send decision')}
        disabled={disabled}
        onPress={() =>
          void onSend(selected, draft.comment).then((sent) => {
            if (sent) clear()
          })
        }
      />
    </View>
  )
}
