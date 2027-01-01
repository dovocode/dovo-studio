import { Image, Pressable, View } from 'react-native'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { AppScrollView } from '../ui/layout/scroll'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { browserTabSite } from '../browser/browser-state'
import { WorkspaceTypeBadge } from './type-badge'
import type { WorkspaceItem } from './workspace-items'

type BrowserWorkspaceItem = Extract<WorkspaceItem, { kind: 'browser' }>

export function PinnedPageStrip({
  items,
  workspaceType = false,
  onOpen,
  onActions,
}: {
  items: readonly BrowserWorkspaceItem[]
  workspaceType?: boolean
  onOpen: (item: BrowserWorkspaceItem) => void
  onActions: (item: BrowserWorkspaceItem) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  if (!items.length) return null
  return (
    <AppScrollView
      horizontal
      testID="Pinned pages strip"
      accessibilityLabel={uiText('Browser tabs')}
      style={{ marginBottom: 4 }}
      contentContainerStyle={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        paddingHorizontal: 10,
        paddingTop: 4,
        paddingBottom: 8,
      }}
    >
      {items.map((item) => {
        const icon =
          'favicon' in item.tab && typeof item.tab.favicon === 'string'
            ? item.tab.favicon
            : undefined
        const site = browserTabSite(item.tab)
        return (
          <Pressable
            key={item.key}
            testID={`Workspace browser ${item.title}`}
            accessibilityRole="button"
            accessibilityLabel={site ? `${item.title}, ${site}` : item.title}
            onPress={() => onOpen(item)}
            onLongPress={() => onActions(item)}
            style={({ pressed }) => ({
              width: 58,
              alignItems: 'center',
              gap: 5,
              paddingVertical: 4,
              paddingHorizontal: 2,
              borderRadius: 12,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <View style={{ position: 'relative', width: 44, height: 44 }}>
              <View
                style={{
                  flex: 1,
                  borderRadius: 12,
                  overflow: 'hidden',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.elevated,
                }}
              >
                {icon ? (
                  <Image
                    accessible={false}
                    source={{ uri: icon }}
                    style={{ width: 24, height: 24, borderRadius: 4 }}
                  />
                ) : (
                  <Text style={[styles.text, { fontSize: 14, fontWeight: '700' }]}>
                    {(site || item.title).slice(0, 2).toUpperCase()}
                  </Text>
                )}
              </View>
              {workspaceType && <WorkspaceTypeBadge kind="browser" />}
            </View>
            <Text
              numberOfLines={1}
              style={[
                styles.text,
                {
                  width: '100%',
                  fontSize: 12,
                  lineHeight: 15,
                  letterSpacing: -0.1,
                  textAlign: 'center',
                  color: colors.muted,
                  fontWeight: '500',
                },
              ]}
            >
              {item.title}
            </Text>
          </Pressable>
        )
      })}
    </AppScrollView>
  )
}
