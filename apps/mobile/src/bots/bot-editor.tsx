import { InterfaceText } from '@dovo/studio-core/interface-language'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, type ReactNode } from 'react'
import { botResourcesSchema, mutableArray, mutableStruct, type BotResources } from '@dovo/protocol'
import { Schema } from 'effect'
import { View } from 'react-native'
import {
  createDetailDrafts,
  useDetailDraft,
  type SavedDraftKey,
} from '../runtime/state/detail-drafts'
import { detailDraftStorage } from '../runtime/state/detail-draft-storage'
import { DraftStorageNotice } from '../ui/content/draft-storage-notice'
import { Sheet } from '../ui/layout/sheet'
import { Action } from '../ui/controls/action'
import { Text } from '../ui/content/text'
import { useAction } from '../ui/controls/use-action'
import { useTheme } from '../ui/theme'
import { BotFields } from './bot-fields'

export type BotText = {
  name: string
  role: string
  responsibilities: string
  backupAgentId?: string
  originalBackupAgentId?: string
  backupAgentIds?: string[]
  originalBackupAgentIds?: string[]
  resources?: BotResources
  expectedRevision?: string
  originalName?: string
  originalRole?: string
  originalResponsibilities?: string
}
// Unsaved settings stay on the device after the app restarts. A draft with a typed MCP
// credential stays in memory only.
const drafts = createDetailDrafts<BotText>({
  persist: {
    name: 'bot-settings',
    schema: mutableStruct({
      name: Schema.String,
      role: Schema.String,
      responsibilities: Schema.String,
      backupAgentId: Schema.optional(Schema.String),
      originalBackupAgentId: Schema.optional(Schema.String),
      backupAgentIds: Schema.optional(mutableArray(Schema.String)),
      originalBackupAgentIds: Schema.optional(mutableArray(Schema.String)),
      resources: Schema.optional(botResourcesSchema),
      expectedRevision: Schema.optional(Schema.String),
      originalName: Schema.optional(Schema.String),
      originalRole: Schema.optional(Schema.String),
      originalResponsibilities: Schema.optional(Schema.String),
    }),
    storage: detailDraftStorage,
  },
})

export function BotEditor({
  draftKey,
  initial,
  unavailable,
  busy: externalBusy = false,
  children,
  onSave,
  onClose,
}: {
  draftKey: SavedDraftKey
  initial: BotText
  unavailable?: string
  busy?: boolean
  children?:
    | ReactNode
    | ((draft: BotText, retain: (value: Partial<BotText>) => void, busy: boolean) => ReactNode)
  onSave: (value: BotText, retain: (value: Partial<BotText>) => void) => Promise<unknown>
  onClose: () => void
}) {
  const uiText = useInterfaceText()

  const currentKey = useRef(draftKey)
  currentKey.current = draftKey
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const { styles } = useTheme()
  const { draft, setField, clear, persistence } = useDetailDraft(drafts, draftKey, () => initial)
  const retain = (update: Partial<BotText>) => {
    for (const key of Object.keys(update) as (keyof BotText)[]) setField(key, update[key])
  }
  const { busy, error, act } = useAction()
  const pending = busy || externalBusy
  return (
    <Sheet
      title={uiText('Settings')}
      busy={pending}
      onClose={onClose}
      footer={
        <Action
          label={uiText('Save Bot')}
          wide
          disabled={pending || !!unavailable || !draft.name.trim() || !draft.role.trim()}
          onPress={() =>
            act(async () => {
              if (externalBusy || unavailable || !draft.name.trim() || !draft.role.trim()) return
              await onSave(
                { ...draft, name: draft.name.trim(), role: draft.role.trim() },
                (update) => {
                  for (const key of Object.keys(update) as (keyof BotText)[])
                    setField(key, update[key])
                },
              )
              const latest = drafts.read(draftKey)
              if (
                !latest ||
                (latest.name === draft.name &&
                  latest.role === draft.role &&
                  latest.backupAgentId === draft.backupAgentId &&
                  latest.responsibilities === draft.responsibilities &&
                  JSON.stringify(latest.resources) === JSON.stringify(draft.resources))
              )
                clear()
              if (mounted.current && currentKey.current === draftKey) onClose()
            })
          }
        />
      }
    >
      <View style={{ gap: 16 }}>
        {!!unavailable && (
          <Text accessibilityRole="alert" style={styles.muted}>
            {unavailable}
          </Text>
        )}
        <DraftStorageNotice persistence={persistence} />
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        <BotFields
          {...draft}
          disabled={pending || !!unavailable}
          onName={(value) => setField('name', value)}
          onRole={(value) => setField('role', value)}
          onResponsibilities={(value) => setField('responsibilities', value)}
        />
        {typeof children === 'function' ? children(draft, retain, busy) : children}
        <Text style={styles.muted}>
          <InterfaceText>{'Closing this sheet keeps your unsaved edits.'}</InterfaceText>
        </Text>
      </View>
    </Sheet>
  )
}
