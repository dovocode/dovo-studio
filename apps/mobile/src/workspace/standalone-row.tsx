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
  tile = false,
  workspaceType = false,
  cardPosition,
  borderless = false,
  onOpen,
  onActions,
}: {
  item: Exclude<WorkspaceItem, { kind: 'thread' }>
  profile?: BrowserProfile
  tile?: boolean
  workspaceType?: boolean
  cardPosition?: 'single' | 'first' | 'middle' | 'last'
  borderless?: boolean
  onOpen: () => void
  onActions: () => void
}) {
  const uiText = useInterfaceText()

  const { colors } = useTheme()
  const { threadDensity } = useMobilePreferences()
  const layout = useWorkspaceRowLayout(item.kind === 'browser' ? 'website' : 'terminal')
  const actions = useStandaloneActions(item)
  const minimal = !tile && threadDensity === 'minimal'
  const dense = !tile && threadDensity === 'compact'
  const comfortable = !tile && threadDensity === 'comfortable'
  const settled = item.section === 'settled'
  const repository = item.kind === 'terminal' ? item.repository : undefined
  const icon =
    item.kind === 'browser'
      ? 'favicon' in item.tab && typeof item.tab.favicon === 'string'
        ? item.tab.favicon
        : undefined
      : projectIcon(repository)
  const site = item.kind === 'browser' ? browserTabSite(item.tab) : ''
  const context = item.kind === 'terminal' ? (repository?.name ?? 'Home folder') : site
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
  const badgeSize = tile ? 36 : minimal ? 22 : comfortable ? 32 : 28
  const badgeRadius = tile ? 10 : minimal ? 6 : comfortable ? 9 : 8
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
          <Image source={{ uri: icon }} style={{ width: '100%', height: '100%' }} />
        ) : item.kind === 'browser' ? (
          <Text style={{ fontSize: tile ? 14 : minimal ? 10 : 12, fontWeight: '700' }}>
            {site.slice(0, 2).toUpperCase()}
          </Text>
        ) : repository ? (
          <Text
            style={{ color: colors.onSaturated, fontSize: minimal ? 10 : 12, fontWeight: '700' }}
          >
            {projectIconInitials(repository)}
          </Text>
        ) : (
          <Icon name="terminal" size={tile ? 22 : minimal ? 12 : 16} color={colors.muted} />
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
  const status = item.offline ? 'Offline' : item.section === 'snoozed' ? 'Snoozed' : item.status
  const layoutValues: WorkspaceRowValues | undefined =
    layout && !tile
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
                <Text
                  numberOfLines={1}
                  style={{ fontSize: 13, lineHeight: 18, color: statusColor }}
                >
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
  const groupedCard = !tile && !borderless && !!cardPosition
  const isCardFirst = !cardPosition || cardPosition === 'single' || cardPosition === 'first'
  const isCardLast = !cardPosition || cardPosition === 'single' || cardPosition === 'last'
  const cardTopRadius = borderless ? 12 : groupedCard ? (isCardFirst ? 16 : 0) : 14
  const cardBottomRadius = borderless ? 12 : groupedCard ? (isCardLast ? 16 : 0) : 14
  const showStatus =
    item.kind === 'terminal' || item.offline || settled || item.section === 'snoozed'
  const content = (
    <View
      style={{
        marginTop: tile ? 0 : groupedCard ? 0 : dense || minimal ? 1 : 2,
        marginBottom: tile ? 0 : groupedCard ? (isCardLast ? 10 : 0) : dense || minimal ? 1 : 2,
        borderTopLeftRadius: tile ? 12 : cardTopRadius,
        borderTopRightRadius: tile ? 12 : cardTopRadius,
        borderBottomLeftRadius: tile ? 12 : cardBottomRadius,
        borderBottomRightRadius: tile ? 12 : cardBottomRadius,
        borderLeftWidth: tile || borderless ? 0 : 1,
        borderRightWidth: tile || borderless ? 0 : 1,
        borderTopWidth: tile || borderless ? 0 : isCardFirst ? 1 : 0,
        borderBottomWidth: tile || borderless ? 0 : 1,
        borderColor: item.section === 'needs-input' ? colors.warning : colors.border,
        backgroundColor: tile ? colors.elevated : borderless ? 'transparent' : colors.surface,
        overflow: 'hidden',
      }}
    >
      <Pressable
        testID={`Workspace ${item.kind} ${item.title}`}
        accessibilityRole="button"
        accessibilityLabel={`${item.kind}: ${item.title}, ${item.detail}, ${status}`}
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
          paddingVertical: tile ? 12 : minimal ? 7 : comfortable ? 11 : 8,
          paddingLeft: tile ? 12 : comfortable ? 13 : 12,
          paddingRight: 12,
          gap: tile ? 4 : minimal ? 9 : comfortable ? 11 : 10,
          minHeight: tile ? 44 : minimal ? 44 : comfortable ? 62 : 52,
          opacity: pressed ? 0.55 : 1,
          width: tile ? 88 : undefined,
          alignItems: tile || layout ? 'center' : comfortable ? 'flex-start' : 'center',
          flexDirection: tile ? 'column' : 'row',
        })}
      >
        {tile ? (
          <>
            {badge}
            <Text numberOfLines={1} style={{ marginTop: 8, fontSize: 13 }}>
              {item.title}
            </Text>
          </>
        ) : layout && layoutValues ? (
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
              <Text
                numberOfLines={1}
                style={{
                  color: colors.text,
                  fontSize: 15.5,
                  lineHeight: 20,
                  fontWeight: '500',
                  flex: 1,
                }}
              >
                {item.title}
              </Text>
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
                <Text
                  numberOfLines={comfortable ? 2 : 1}
                  style={{
                    color: colors.text,
                    fontSize: dense ? 16.5 : 17.5,
                    lineHeight: dense ? 22 : 23,
                    letterSpacing: comfortable ? -0.2 : 0,
                    fontWeight: '500',
                    flex: 1,
                  }}
                >
                  {item.title}
                </Text>
                {showStatus && (
                  <View
                    style={
                      comfortable
                        ? {
                            paddingHorizontal: 7,
                            paddingVertical: 1.5,
                            borderRadius: 999,
                            backgroundColor: colors.elevated,
                            maxWidth: '45%',
                          }
                        : { maxWidth: '45%' }
                    }
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        color: statusColor,
                        fontSize: 13,
                        fontWeight: comfortable ? '600' : '400',
                      }}
                    >
                      {status}
                    </Text>
                  </View>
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
      {!tile && !settled && (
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
  if (tile) return content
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
