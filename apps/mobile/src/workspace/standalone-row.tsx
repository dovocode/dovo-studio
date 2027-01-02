import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Image, View } from 'react-native'
import { Pressable } from 'react-native-gesture-handler'
import {
  projectIcon,
  projectIconColor,
  projectIconInitials,
  type BrowserProfile,
} from '@dovo/protocol'
import { TaskSwipeActions } from '../tasks/list/task-swipe-actions'
import { chooseSnoozeDuration } from '../tasks/detail/use-task-lifecycle'
import { Icon } from '../ui/controls/icon'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { useMobilePreferences, useWorkspaceRowLayout } from '../runtime/preferences/app-preferences'
import { WorkspaceRowContent, type WorkspaceRowValues } from './row-content'
import { websiteRowValues } from './website-row-values'
import { browserTabSite } from '../browser/browser-state'
import { WorkspaceTypeBadge } from './type-badge'
import { useStandaloneActions } from './resource-actions'
import type { WorkspaceItem } from './workspace-items'

export function StandaloneRow({
  item,
  profile,
  workspaceType = false,
  cardPosition,
  borderless = false,
  nestDepth = 0,
  hasChildren = false,
  childCount = 0,
  childrenCollapsed = false,
  onToggleChildren,
  onOpen,
  onActions,
}: {
  item: Exclude<WorkspaceItem, { kind: 'thread' }>
  profile?: BrowserProfile
  workspaceType?: boolean
  cardPosition?: 'single' | 'first' | 'middle' | 'last'
  borderless?: boolean
  nestDepth?: number
  hasChildren?: boolean
  childCount?: number
  childrenCollapsed?: boolean
  onToggleChildren?: () => void
  onOpen: () => void
  onActions: () => void
}) {
  const uiText = useInterfaceText()

  const { colors, highContrast } = useTheme()
  const { threadDensity } = useMobilePreferences()
  const layout = useWorkspaceRowLayout(item.kind === 'browser' ? 'website' : 'terminal')
  const actions = useStandaloneActions(item)
  const minimal = threadDensity === 'minimal'
  const dense = threadDensity === 'compact'
  const comfortable = threadDensity === 'comfortable'
  const settled = item.section === 'settled'
  const repository = item.kind === 'terminal' ? item.repository : undefined
  const icon =
    item.kind === 'browser'
      ? 'favicon' in item.tab && typeof item.tab.favicon === 'string'
        ? item.tab.favicon
        : undefined
      : projectIcon(repository)
  const site = item.kind === 'browser' ? browserTabSite(item.tab) : ''
  const context = item.kind === 'terminal' ? (repository?.name ?? uiText('Home folder')) : site
  const detail =
    item.kind === 'terminal'
      ? [context, item.terminal.checkoutBranch].filter(Boolean).join(' · ')
      : [
          site,
          item.linkedProject ||
            (item.tab.profileId === 'device' || item.tab.profileId === 'default'
              ? ''
              : item.tab.profileId),
        ]
          .filter(Boolean)
          .join(' · ')
  // Thread rows use the same sizes. A square badge marks a page or terminal, a circle a thread.
  const badgeSize = minimal ? 20 : dense ? 24 : 26
  const badgeRadius = minimal ? 6 : dense ? 7 : 8
  const badgeTextSize = minimal ? 10 : 11
  const badge = (
    <View style={{ position: 'relative', width: badgeSize, height: badgeSize }}>
      <View
        style={{
          flex: 1,
          borderRadius: badgeRadius,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: repository ? 0 : 1,
          borderColor: colors.border,
          backgroundColor: repository ? projectIconColor(repository) : colors.elevated,
        }}
      >
        {icon ? (
          <Image
            accessible={false}
            source={{ uri: icon }}
            style={{ width: '100%', height: '100%' }}
          />
        ) : item.kind === 'browser' ? (
          <Text style={{ fontSize: badgeTextSize, fontWeight: '700' }}>
            {site.slice(0, 2).toUpperCase()}
          </Text>
        ) : repository ? (
          <Text style={{ color: colors.onSaturated, fontSize: badgeTextSize, fontWeight: '700' }}>
            {projectIconInitials(repository)}
          </Text>
        ) : (
          <Icon name="terminal" size={minimal ? 12 : dense ? 14 : 16} color={colors.muted} />
        )}
      </View>
      {workspaceType && <WorkspaceTypeBadge kind={item.kind} />}
    </View>
  )
  const statusColor = item.offline
    ? colors.muted
    : item.section === 'needs-input'
      ? colors.warning
      : item.section === 'working'
        ? colors.accent
        : settled
          ? colors.success
          : colors.muted
  const status = item.offline
    ? uiText('Offline')
    : item.section === 'snoozed'
      ? uiText('Snoozed')
      : item.status
  const layoutValues: WorkspaceRowValues | undefined = layout
    ? item.kind === 'browser'
      ? websiteRowValues(item.tab, {
          title: item.title,
          status,
          computer: item.computer ?? '',
          project: item.linkedProject,
          thread: item.linkedThread,
          profile,
          icon: badge,
          color: colors.muted,
        })
      : {
          title: {
            text: item.title,
            icon: item.pinned && <Icon name="pin" size={14} color={colors.muted} />,
          },
          icon: { content: badge },
          status: {
            content: (
              <Text numberOfLines={1} style={{ fontSize: 13, lineHeight: 18, color: statusColor }}>
                {status}
              </Text>
            ),
          },
          project: { text: context },
          branch: item.terminal.checkoutBranch
            ? {
                text: item.terminal.checkoutBranch,
                icon: <Icon name="changes" size={14} color={colors.muted} />,
              }
            : undefined,
          directory: item.terminal.directory
            ? {
                text: item.terminal.directory,
                icon: <Icon name="folder" size={14} color={colors.muted} />,
              }
            : undefined,
          activity: item.activityDetail
            ? {
                text: item.activityDetail,
                icon: <Icon name="info" size={14} color={colors.muted} />,
              }
            : undefined,
          children: item.childAttention
            ? {
                text: item.childAttention,
                icon: <Icon name="terminal" size={14} color={colors.warning} />,
              }
            : undefined,
          computer: {
            text: item.computer,
            icon: <Icon name="device" size={14} color={colors.muted} />,
          },
        }
    : undefined
  const groupedCard = !borderless && !!cardPosition
  const isCardLast = !cardPosition || cardPosition === 'single' || cardPosition === 'last'
  const hairline = highContrast ? 1 : 0.5
  const showStatus =
    item.kind === 'terminal' || item.offline || settled || item.section === 'snoozed'
  // Thread rows use the same title sizes, so a mixed list reads as one list.
  const titleStyle = {
    flex: 1,
    color: colors.text,
    fontSize: minimal ? 15.5 : dense ? 16.5 : 17.5,
    lineHeight: minimal ? 20 : dense ? 22 : 23,
    letterSpacing: -0.15,
    fontWeight: '500',
  } as const
  const content = (
    <View
      style={{
        marginTop: groupedCard ? 0 : 1,
        marginBottom: groupedCard ? (isCardLast ? 4 : 0) : 1,
        marginLeft: nestDepth > 0 ? nestDepth * 16 : 0,
        borderLeftWidth: nestDepth > 0 ? 2 : 0,
        borderLeftColor: colors.border,
        borderBottomWidth: borderless || (groupedCard && isCardLast) ? 0 : hairline,
        borderColor: colors.border,
        overflow: 'hidden',
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      {hasChildren && onToggleChildren && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            childrenCollapsed
              ? uiText('Expand nested tabs under {value0}', { value0: item.title })
              : uiText('Collapse nested tabs under {value0}', { value0: item.title })
          }
          accessibilityState={{ expanded: !childrenCollapsed }}
          onPress={onToggleChildren}
          style={({ pressed }) => ({
            width: 30,
            minHeight: minimal ? 44 : comfortable ? 54 : 48,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          <Icon name={childrenCollapsed ? 'next' : 'down'} size={13} color={colors.muted} />
        </Pressable>
      )}
      <Pressable
        testID={`Workspace ${item.kind} ${item.title}`}
        accessibilityRole="button"
        accessibilityLabel={`${item.kind === 'browser' ? uiText('Page') : uiText('Terminal')}: ${item.title}, ${item.detail}, ${status}`}
        accessibilityHint={uiText('Open. Long press for item actions.')}
        onPress={onOpen}
        onLongPress={onActions}
        accessibilityActions={[
          { name: 'activate' },
          { name: 'longpress', label: uiText('Item actions') },
        ]}
        onAccessibilityAction={({ nativeEvent }) =>
          nativeEvent.actionName === 'longpress' ? onActions() : onOpen()
        }
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          paddingVertical: comfortable ? 9 : 7,
          paddingLeft: hasChildren && onToggleChildren ? 2 : 10,
          paddingRight: 10,
          gap: comfortable ? 11 : 10,
          minHeight: minimal ? 44 : comfortable ? 54 : 48,
          borderRadius: 8,
          backgroundColor: pressed ? colors.selection : 'transparent',
          alignItems: !layout && comfortable ? 'flex-start' : 'center',
          flexDirection: 'row',
        })}
      >
        {layout && layoutValues ? (
          <WorkspaceRowContent layout={layout} values={layoutValues} reserveActions={!settled} />
        ) : minimal ? (
          <>
            {badge}
            <View
              style={{
                flex: 1,
                minWidth: 0,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingRight: settled ? 0 : 32,
              }}
            >
              <Text numberOfLines={1} style={titleStyle}>
                {item.title}
              </Text>
              {hasChildren && childrenCollapsed && childCount > 0 && (
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: colors.muted,
                    paddingHorizontal: 5,
                    paddingVertical: 1,
                    borderRadius: 6,
                    backgroundColor: colors.elevated,
                  }}
                >
                  +{childCount}
                </Text>
              )}
              {showStatus && (
                <Text
                  numberOfLines={1}
                  style={{ color: statusColor, fontSize: 13, fontWeight: '500', maxWidth: '40%' }}
                >
                  {status}
                </Text>
              )}
            </View>
          </>
        ) : (
          <>
            <View style={{ marginTop: comfortable ? 1 : 0 }}>{badge}</View>
            <View
              style={{
                flex: 1,
                minWidth: 0,
                gap: comfortable ? 4 : 3,
                paddingRight: settled ? 0 : 32,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text numberOfLines={comfortable ? 2 : 1} style={titleStyle}>
                  {item.title}
                </Text>
                {hasChildren && childrenCollapsed && childCount > 0 && (
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '600',
                      color: colors.muted,
                      paddingHorizontal: 5,
                      paddingVertical: 1,
                      borderRadius: 6,
                      backgroundColor: colors.elevated,
                    }}
                  >
                    +{childCount}
                  </Text>
                )}
                {showStatus && (
                  <Text
                    numberOfLines={1}
                    style={{
                      color: statusColor,
                      fontSize: 13,
                      fontWeight: '500',
                      maxWidth: '45%',
                    }}
                  >
                    {status}
                  </Text>
                )}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.muted,
                    fontSize: dense ? 13 : 14,
                    lineHeight: dense ? 18 : 19,
                    flex: 1,
                  }}
                >
                  {detail}
                </Text>
                {item.pinned && <Icon name="pin" size={14} color={colors.muted} />}
                {(item.kind === 'terminal' || item.tab.kind === 'remote') && (
                  <Icon name="device" size={14} color={colors.muted} />
                )}
              </View>
            </View>
          </>
        )}
      </Pressable>
      {!settled && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('Actions for {value0}', { value0: item.title })}
          onPress={onActions}
          style={{
            position: 'absolute',
            top: comfortable ? 8 : 4,
            right: 0,
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="more" size={18} color={colors.muted} />
        </Pressable>
      )}
    </View>
  )
  return (
    <TaskSwipeActions
      enabled={!actions.disabled}
      primary={{
        label: settled ? uiText('Restore') : uiText('Settle'),
        icon: settled ? 'reopen' : 'check',
        run: () => actions.change('settle'),
      }}
      secondary={
        settled
          ? undefined
          : {
              label: item.section === 'snoozed' ? uiText('Wake now') : uiText('Snooze'),
              icon: 'snooze',
              run: () =>
                item.section === 'snoozed'
                  ? actions.change('wake')
                  : chooseSnoozeDuration(
                      `Snooze ${item.kind === 'terminal' ? 'terminal' : 'page'}`,
                      (until) => actions.change('wake', until),
                    ),
            }
      }
    >
      {content}
    </TaskSwipeActions>
  )
}
