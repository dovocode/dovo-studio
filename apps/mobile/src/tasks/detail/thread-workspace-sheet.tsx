import { useRef } from 'react'
import { Pressable, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Text } from '../../ui/content/text'
import { Icon, type IconName } from '../../ui/controls/icon'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

/** The sections of the Desktop thread tools, in the same order. */
const tileGroups = ['bot', 'workspace', 'review', 'previews'] as const
type ThreadWorkspaceTileGroup = (typeof tileGroups)[number]

export type ThreadWorkspaceTile = {
  id: string
  label: string
  icon: IconName
  /** Tiles without a group share one grid without a caption. */
  group?: ThreadWorkspaceTileGroup
  badge?: string
  /** The tool waits for the user. */
  attention?: boolean
  selected?: boolean
  disabled?: boolean
  onPress: () => void
}

const tileGap = 10

export function ThreadWorkspaceSheet({
  tiles,
  subtitle,
  subtitleTone = 'muted',
  onClose,
}: {
  tiles: readonly ThreadWorkspaceTile[]
  subtitle?: string
  subtitleTone?: 'muted' | 'error'
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  const sheet = useRef<SheetHandle>(null)
  const hairline = highContrast ? 1 : 0.5
  const groupLabel = (group: ThreadWorkspaceTileGroup) => {
    switch (group) {
      case 'bot':
        return uiText('Bot')
      case 'workspace':
        return uiText('Workspace')
      case 'review':
        return uiText('Review & checks')
      case 'previews':
        return uiText('Previews')
    }
  }
  const sections = [
    { key: 'ungrouped', label: '', tiles: tiles.filter((tile) => !tile.group) },
    ...tileGroups.map((group) => ({
      key: group,
      label: groupLabel(group),
      tiles: tiles.filter((tile) => tile.group === group),
    })),
  ].filter((section) => section.tiles.length > 0)

  return (
    <Sheet ref={sheet} title={uiText('Workspace')} onClose={onClose}>
      <View style={{ gap: 16 }}>
        {!!subtitle && (
          <Text
            style={[
              styles.muted,
              { fontSize: 13, paddingHorizontal: 2 },
              subtitleTone === 'error' ? styles.error : undefined,
            ]}
          >
            {subtitle}
          </Text>
        )}
        {sections.map((section) => (
          <View key={section.key} testID={`workspace-section-${section.key}`} style={{ gap: 8 }}>
            {!!section.label && (
              <Text accessibilityRole="header" style={[styles.caption, { paddingHorizontal: 2 }]}>
                {section.label}
              </Text>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', margin: -tileGap / 2 }}>
              {section.tiles.map((tile) => (
                <View key={tile.id} style={{ width: '50%', padding: tileGap / 2 }}>
                  <Pressable
                    testID={`workspace-tile-${tile.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={tile.badge ? `${tile.label} (${tile.badge})` : tile.label}
                    accessibilityValue={tile.attention ? { text: uiText('Needs you') } : undefined}
                    accessibilityState={{ selected: !!tile.selected, disabled: !!tile.disabled }}
                    disabled={tile.disabled}
                    onPress={() => sheet.current?.dismiss(tile.onPress)}
                    style={({ pressed }) => ({
                      minHeight: 68,
                      borderRadius: 12,
                      borderWidth: hairline,
                      borderColor: tile.selected ? colors.accent : colors.border,
                      backgroundColor: tile.selected || pressed ? colors.selection : colors.surface,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      justifyContent: 'space-between',
                      gap: 8,
                      opacity: tile.disabled ? 0.45 : 1,
                    })}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                      }}
                    >
                      <Icon
                        name={tile.icon}
                        size={18}
                        color={tile.selected ? colors.accent : colors.muted}
                      />
                      {tile.badge ? (
                        <View
                          testID={
                            tile.attention ? `workspace-tile-${tile.id}-attention` : undefined
                          }
                          style={{
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 999,
                            backgroundColor: tile.attention
                              ? colors.warning + '26'
                              : colors.elevated,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: '600',
                              color: tile.attention ? colors.warning : colors.text,
                            }}
                          >
                            {tile.badge}
                          </Text>
                        </View>
                      ) : (
                        tile.attention && (
                          <View
                            testID={`workspace-tile-${tile.id}-attention`}
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 4,
                              backgroundColor: colors.warning,
                            }}
                          />
                        )
                      )}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 14,
                        fontWeight: tile.selected ? '600' : '500',
                        color: colors.text,
                      }}
                    >
                      {tile.label}
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          </View>
        ))}
      </View>
    </Sheet>
  )
}
