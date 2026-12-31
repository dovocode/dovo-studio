import { useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pressable, TextInput, View } from 'react-native'
import { Sheet } from '../ui/layout/sheet'
import {
  formatAnnotationTrayDraft,
  type BrowserAnnotationItem,
  type BrowserElementSnapshot,
} from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'

export function MobileDesignAnnotationTray({
  snapshot,
  items,
  onUpdateNote,
  onRemoveItem,
  onDetectWithMirage,
  onSendBatch,
}: {
  snapshot?: BrowserElementSnapshot
  items: readonly BrowserAnnotationItem[]
  onUpdateNote: (id: string, note: string) => void
  onRemoveItem: (id: string) => void
  onDetectWithMirage?: () => void
  onSendBatch: (draftText: string, items: readonly BrowserAnnotationItem[]) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const [sheetOpen, setSheetOpen] = useState(false)
  const visibleItems = items.slice(0, 2)

  const renderItem = (item: BrowserAnnotationItem, idx: number) => (
    <View
      key={item.id}
      style={{
        padding: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        gap: 6,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <Text
          numberOfLines={2}
          style={{ flexShrink: 1, minWidth: 0, fontWeight: '600', fontSize: 13 }}
        >
          {item.kind === 'element'
            ? `#${idx + 1} ${item.element.selector}`
            : `#${idx + 1} ${uiText('Screenshot drawing')}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${uiText('Remove')} ${idx + 1}`}
          hitSlop={14}
          onPress={() => onRemoveItem(item.id)}
        >
          <Text style={styles.muted}>{uiText('Remove')}</Text>
        </Pressable>
      </View>
      <TextInput
        value={item.note}
        onChangeText={(value) => onUpdateNote(item.id, value)}
        accessibilityLabel={uiText('Add feedback note…')}
        placeholder={uiText('Add feedback note…')}
        placeholderTextColor={colors.muted}
        style={{
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
          paddingHorizontal: 10,
          paddingVertical: 6,
          color: colors.text,
        }}
      />
    </View>
  )

  return (
    <View style={{ gap: 10, padding: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {!!onDetectWithMirage && (
          <Action secondary label={uiText('Detect UI (Mirage)')} onPress={onDetectWithMirage} />
        )}
        <Action
          label={`${uiText('Send tray')} (${items.length})`}
          disabled={!snapshot || items.length === 0}
          onPress={() => {
            if (snapshot) onSendBatch(formatAnnotationTrayDraft(snapshot, items), items)
          }}
        />
        {items.length > visibleItems.length && (
          <Action
            secondary
            label={`${uiText('View all')} (${items.length})`}
            onPress={() => setSheetOpen(true)}
          />
        )}
      </View>
      {visibleItems.length > 0 && <View style={{ gap: 8 }}>{visibleItems.map(renderItem)}</View>}
      {sheetOpen && (
        <Sheet
          size="half"
          title={`${uiText('Design feedback')} (${items.length})`}
          onClose={() => setSheetOpen(false)}
        >
          <View style={{ gap: 8 }}>{items.map(renderItem)}</View>
        </Sheet>
      )}
    </View>
  )
}
