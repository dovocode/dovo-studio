import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { BrowserTabGroupColor } from '@dovo/protocol'
import { useMemo, useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Action } from '../ui/controls/action'
import { Field, SearchField } from '../ui/controls/field'
import { Icon } from '../ui/controls/icon'
import { Text } from '../ui/content/text'
import { Sheet, type SheetHandle } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'
import { browserCopy } from './browser-copy'
import {
  BROWSER_TAB_GROUP_COLORS,
  BROWSER_TAB_GROUP_COLOR_HEX,
  duplicateTabIds,
  isGroupableBrowserTab,
  type BrowserTab,
} from './browser-state'

export function BrowserGroupsSheet({
  tabs,
  activeId,
  describe,
  onApply,
  onUngroup,
  onClose,
}: {
  tabs: readonly BrowserTab[]
  activeId: string
  describe: (tab: BrowserTab) => string
  onApply: (ids: ReadonlySet<string>, name: string, color: BrowserTabGroupColor) => void
  onUngroup: (ids: ReadonlySet<string>) => void
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { styles, colors } = useTheme()
  const sheet = useRef<SheetHandle>(null)
  const available = useMemo(() => tabs.filter(isGroupableBrowserTab), [tabs])
  const current = available.find((tab) => tab.id === activeId)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(current ? [current.id] : []))
  const [name, setName] = useState(current?.groupName ?? '')
  const [color, setColor] = useState<BrowserTabGroupColor>(current?.groupColor ?? 'blue')
  const [query, setQuery] = useState('')

  const duplicates = useMemo(() => duplicateTabIds(available), [available])
  const existingGroups = useMemo(() => {
    const map = new Map<string, BrowserTabGroupColor>()
    for (const tab of available) {
      const groupName = tab.groupName?.trim()
      if (groupName && !map.has(groupName)) map.set(groupName, tab.groupColor ?? 'blue')
    }
    return [...map.entries()]
  }, [available])

  const trimmedQuery = query.trim().toLowerCase()
  const matches = useMemo(
    () =>
      available.filter((tab) =>
        [tab.title, tab.url, tab.groupName ?? '', describe(tab)]
          .join(' ')
          .toLowerCase()
          .includes(trimmedQuery),
      ),
    [available, describe, trimmedQuery],
  )

  const toggleSelection = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <Sheet ref={sheet} title={browserCopy.organizeTabs} onClose={onClose}>
      <Text style={styles.muted}>{browserCopy.organizeTabsDescription}</Text>
      <SearchField
        label={browserCopy.filterOpenTabs}
        placeholder={browserCopy.filterOpenTabsPlaceholder}
        value={query}
        onChangeText={setQuery}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Action
          secondary
          compact
          label={browserCopy.selectMatches}
          disabled={!matches.length}
          onPress={() => setSelected(new Set(matches.map((tab) => tab.id)))}
        />
        <Action
          secondary
          compact
          label={browserCopy.selectDuplicates(duplicates.size)}
          disabled={!duplicates.size}
          onPress={() => {
            setQuery('')
            setSelected(new Set(duplicates))
          }}
        />
        <Action
          secondary
          compact
          label={browserCopy.clearSelection}
          disabled={!selected.size}
          onPress={() => setSelected(new Set())}
        />
      </View>
      <View style={{ gap: 6 }}>
        {matches.map((tab) => {
          const checked = selected.has(tab.id)
          const tabTitle = tab.title || tab.url || uiText('New tab')
          const detail = [tab.groupName, describe(tab)].filter(Boolean).join(' · ')
          return (
            <Pressable
              key={tab.id}
              accessibilityRole="checkbox"
              accessibilityLabel={tabTitle}
              accessibilityState={{ checked }}
              onPress={() => toggleSelection(tab.id)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                padding: 10,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: checked ? colors.accent : colors.border,
                backgroundColor: checked ? colors.selection : colors.surface,
              }}
            >
              <Icon
                name={checked ? 'checkCircle' : 'circle'}
                size={18}
                color={checked ? colors.accent : colors.muted}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text numberOfLines={1} style={styles.text}>
                  {tabTitle}
                </Text>
                <Text numberOfLines={1} style={styles.muted}>
                  {detail}
                </Text>
                {!!tab.url && (
                  <Text numberOfLines={1} style={styles.muted}>
                    {tab.url}
                  </Text>
                )}
              </View>
            </Pressable>
          )
        })}
        {!matches.length && <Text style={styles.muted}>{browserCopy.noGroupableTabs}</Text>}
      </View>
      {!!existingGroups.length && (
        <View style={{ gap: 6 }}>
          <Text style={styles.muted}>{browserCopy.existingGroups}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {existingGroups.map(([groupName, groupColor]) => (
              <Pressable
                key={groupName}
                accessibilityRole="button"
                accessibilityLabel={groupName}
                onPress={() => {
                  setName(groupName)
                  setColor(groupColor)
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: name.trim() === groupName ? colors.accent : colors.border,
                  backgroundColor: colors.surface,
                }}
              >
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: BROWSER_TAB_GROUP_COLOR_HEX[groupColor],
                  }}
                />
                <Text style={styles.muted}>{groupName}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
      <Field
        label={browserCopy.tabGroupName}
        placeholder={browserCopy.tabGroupNamePlaceholder}
        maxLength={60}
        value={name}
        onChangeText={setName}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        {BROWSER_TAB_GROUP_COLORS.map((value) => {
          const activeColor = color === value
          return (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityLabel={browserCopy.groupColorLabel(value)}
              accessibilityState={{ selected: activeColor }}
              onPress={() => setColor(value)}
              style={{
                minWidth: 44,
                minHeight: 44,
                borderRadius: 12,
                borderWidth: activeColor ? 2 : 1,
                borderColor: activeColor ? colors.accent : colors.border,
                backgroundColor: colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <View
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: 7,
                  backgroundColor: BROWSER_TAB_GROUP_COLOR_HEX[value],
                }}
              />
            </Pressable>
          )
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Action
          label={browserCopy.groupSelected(selected.size)}
          disabled={!selected.size || !name.trim()}
          onPress={() => {
            const ids = new Set(selected)
            const trimmed = name.trim()
            sheet.current?.dismiss(() => onApply(ids, trimmed, color))
          }}
        />
        <Action
          secondary
          label={browserCopy.ungroup}
          disabled={!selected.size}
          onPress={() => {
            const ids = new Set(selected)
            sheet.current?.dismiss(() => onUngroup(ids))
          }}
        />
        <Action
          secondary
          label={uiText('Cancel')}
          onPress={() => sheet.current?.dismiss(onClose)}
        />
      </View>
    </Sheet>
  )
}
