import { designTokens } from '@dovo/design'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { appChannel } from '../../runtime/preferences/app-build'
import { createContext, useContext, useRef, type ReactNode } from 'react'
import { Stack } from 'expo-router'
import { Platform, Pressable, useWindowDimensions, View } from 'react-native'
import { NavigationContext } from '../../shell/navigation'
import { useTaskPanes } from '../../shell/task-panes'
import { Sheet, useInsideSheet, type SheetHandle } from './sheet'
import { Icon } from '../controls/icon'
import { useApplicationState } from '../../runtime/state/application-state'
import type { IconName } from '../controls/icon'
import { iconAssets } from '../controls/icon-assets'
import { IconButton } from '../controls/icon-button'
import { flushPressFill } from '../controls/press-fill'
import { Text } from '../content/text'
import { useTheme } from '../theme'
import { useChromeInsets } from './chrome-insets'
import { BarSurface } from './bar-surface'
import { Surface } from './surface'
import { useLiquidGlass } from './floating-chrome'
import { avatarTitleInset, barTextScale, headerTitleWidth } from './header-title-width'

/** Route-owned back actions work in both the native iOS toolbar and Android/web headers. */
export const InlineScreenHeaderContext = createContext(false)

export const ScreenBackContext = createContext<(() => void) | null>(null)

export type HeaderAction = {
  label: string
  icon: IconName
  onPress: () => void
  disabled?: boolean
  selected?: boolean
  overflow?: boolean
  group?: string
  destructive?: boolean
}

/**
 * UIKit owns navigation sizing, button grouping and back gestures on iOS.
 * A floating header reserves its height here, so fixed content never sits behind it. Set
 * `scrollUnder` only while the next thing on screen is a scroll view with automatic insets.
 */
/** The back control for an inline header, on the same surface as the other bar buttons. */
export function HeaderBackButton({ label, onPress }: { label?: string; onPress: () => void }) {
  const uiText = useInterfaceText()
  return (
    <BarSurface interactive>
      <IconButton label={label ?? uiText('Back')} icon="back" onPress={onPress} />
    </BarSurface>
  )
}

export function ScreenHeader({
  title: screenTitle,
  titleContent,
  titleMenu = false,
  titleMenuDisabled = false,
  titleMenuLabel,
  titleMenuContext,
  subtitle,
  leading,
  actions,
  buttons,
  collapsedMenuGroups = [],
  testID,
  onBack,
  gestureEnabled = true,
  hidden = false,
  scrollUnder = false,
}: {
  title: string
  titleContent?: ReactNode
  titleMenu?: boolean | 'avatar'
  titleMenuDisabled?: boolean
  titleMenuLabel?: string
  titleMenuContext?: string
  subtitle?: string
  leading?: ReactNode
  actions?: ReactNode
  buttons?: HeaderAction[]
  collapsedMenuGroups?: readonly string[]
  testID?: string
  onBack?: () => void
  gestureEnabled?: boolean
  hidden?: boolean
  scrollUnder?: boolean
}) {
  const uiText = useInterfaceText()

  const { colors, mode } = useTheme()

  const title = appChannel ? `${screenTitle} · ${appChannel}` : screenTitle
  const navigation = useContext(NavigationContext)
  const inSheet = useInsideSheet()
  const { width } = useWindowDimensions()
  const { detailWidth } = useTaskPanes()
  const chrome = useChromeInsets()
  const inline = useContext(InlineScreenHeaderContext)
  const [menu, setMenu] = useApplicationState(false)
  const glass = useLiquidGlass() && !inSheet
  const native = Platform.OS === 'ios' && !inSheet && !inline
  const directButtons = buttons?.filter((button) => !button.overflow) ?? []
  const directActions = directButtons.length + Number(!!actions)
  const hasMenu = !!buttons?.some((button) => button.overflow) && !titleMenu
  const avatar = titleMenu === 'avatar'
  const titleWidth =
    native || avatar
      ? headerTitleWidth(detailWidth || width, directActions + Number(hasMenu))
      : undefined
  const titlePadding = glass ? 14 : 0
  const menuButton = {
    accessibilityRole: 'button',
    accessibilityLabel: titleMenuLabel ?? uiText('Thread actions'),
    accessibilityHint: titleMenuContext,
    disabled: titleMenuDisabled,
    accessibilityState: { disabled: titleMenuDisabled },
    onPress: () => setMenu(true),
  } as const
  // UIKit constrains the title view to one toolbar row. The name sits below that row.
  const floatingName = native && scrollUnder && chrome.top > 0
  const namePill = avatar && (
    <View
      pointerEvents="box-none"
      style={{
        alignItems: 'center',
        marginTop: avatarTitleInset - designTokens.touchTarget,
        ...(floatingName && {
          position: 'absolute',
          top: chrome.top,
          left: 0,
          right: 0,
          zIndex: 3,
        }),
      }}
    >
      <Pressable
        {...menuButton}
        style={{ maxWidth: titleWidth, height: designTokens.touchTarget, justifyContent: 'center' }}
      >
        <Surface
          glass={glass}
          interactive={!titleMenuDisabled}
          borderRadius={999}
          style={{ minHeight: 32, paddingHorizontal: 13, justifyContent: 'center' }}
        >
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={barTextScale}
            style={{ color: colors.text, fontSize: 16, lineHeight: 20, fontWeight: '600' }}
          >
            {screenTitle}
          </Text>
        </Surface>
      </Pressable>
    </View>
  )
  const heading = avatar ? (
    <Pressable
      {...menuButton}
      accessibilityLabel={screenTitle}
      style={{ alignSelf: 'center', zIndex: 1 }}
    >
      {titleContent}
    </Pressable>
  ) : titleMenu ? (
    <BarSurface interactive={!titleMenuDisabled} style={{ width: titleWidth }}>
      <Pressable
        {...menuButton}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minHeight: designTokens.touchTarget,
          paddingHorizontal: titlePadding,
          borderRadius: 10,
          // Interactive glass draws its own press feedback.
          ...(!glass && pressed ? flushPressFill(colors.selection, 8) : {}),
        })}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          {titleContent ?? (
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={native ? barTextScale : undefined}
              style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}
            >
              {title}
            </Text>
          )}
        </View>
        <Icon name="down" size={14} color={colors.muted} />
      </Pressable>
    </BarSurface>
  ) : (
    titleContent
  )
  // Sheets have their own close button; the page's back arrow belongs to the page header only.
  const contextBack = useContext(ScreenBackContext)
  const back = onBack ?? contextBack
  if (native) {
    const reserved = !scrollUnder && chrome.top > 0 && <View style={{ height: chrome.top }} />
    // PRs and pipelines keep their content mounted; only the visible collection owns the bar.
    if (navigation && !navigation.focused) {
      if (!avatar || hidden || floatingName) return reserved || null
      return <View style={{ height: chrome.top + avatarTitleInset }} />
    }
    if (hidden)
      return (
        <>
          <Stack.Screen
            options={{
              headerShown: false,
              gestureEnabled: false,
              fullScreenGestureEnabled: false,
              statusBarStyle: mode === 'dark' ? 'light' : 'dark',
            }}
          />
          {reserved}
        </>
      )
    const nativeTitle =
      heading ??
      (subtitle ? (
        <BarSurface
          style={{
            maxWidth: titleWidth,
            minHeight: designTokens.touchTarget,
            paddingHorizontal: titlePadding,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            testID={testID}
            accessibilityRole="header"
            numberOfLines={1}
            maxFontSizeMultiplier={barTextScale}
            style={{ color: colors.text, fontSize: 16, lineHeight: 20, fontWeight: '600' }}
          >
            {title}
          </Text>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={barTextScale}
            style={{ color: colors.muted, fontSize: 12, lineHeight: 16 }}
          >
            {subtitle}
          </Text>
        </BarSurface>
      ) : undefined)
    return (
      <>
        <Stack.Screen
          options={{
            title,
            headerTitle: nativeTitle ? () => nativeTitle : title,
            headerShown: true,
            statusBarStyle: mode === 'dark' ? 'light' : 'dark',
            headerBackVisible: !back,
            headerBackImageSource: iconAssets.back,
            gestureEnabled,
            fullScreenGestureEnabled: gestureEnabled ? undefined : false,
          }}
        />
        {!!back && (
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.Button
              icon={iconAssets.back}
              iconRenderingMode="template"
              accessibilityLabel={uiText('Back')}
              onPress={back}
            >
              {uiText('Back')}
            </Stack.Toolbar.Button>
          </Stack.Toolbar>
        )}
        <Stack.Toolbar placement="right">
          {buttons
            ?.filter((button) => !button.overflow)
            .map((button) => (
              <Stack.Toolbar.Button
                key={button.label}
                icon={iconAssets[button.icon]}
                iconRenderingMode="template"
                accessibilityLabel={button.label}
                disabled={button.disabled}
                selected={button.selected}
                tintColor={button.selected ? colors.accent : colors.text}
                onPress={button.onPress}
              >
                {button.label}
              </Stack.Toolbar.Button>
            ))}
          {hasMenu && (
            <Stack.Toolbar.Menu
              icon={iconAssets.more}
              iconRenderingMode="template"
              accessibilityLabel={uiText('More actions')}
              tintColor={colors.text}
              separateBackground={directActions > 0}
            >
              {groupHeaderActions(buttons ?? []).map(({ name, actions }) => {
                const items = actions.map((button) => (
                  <Stack.Toolbar.MenuAction
                    key={button.label}
                    icon={iconAssets[button.icon]}
                    iconRenderingMode="template"
                    disabled={button.disabled}
                    isOn={button.selected}
                    destructive={button.destructive}
                    onPress={button.onPress}
                  >
                    {button.label}
                  </Stack.Toolbar.MenuAction>
                ))
                return name ? (
                  <Stack.Toolbar.Menu
                    key={name}
                    title={name}
                    inline={!collapsedMenuGroups.includes(name)}
                  >
                    {items}
                  </Stack.Toolbar.Menu>
                ) : (
                  items
                )
              })}
            </Stack.Toolbar.Menu>
          )}
          {!!actions && (
            <Stack.Toolbar.View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>{actions}</View>
            </Stack.Toolbar.View>
          )}
        </Stack.Toolbar>
        {reserved}
        {namePill}
        {menu && (
          <HeaderActionSheet
            title={screenTitle}
            context={titleMenuContext}
            buttons={buttons ?? []}
            collapsedGroups={collapsedMenuGroups}
            onClose={() => setMenu(false)}
          />
        )}
      </>
    )
  }
  if (hidden) return null
  return (
    <View
      testID="Screen header"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 56,
        paddingHorizontal: 16,
        paddingTop: 6,
        paddingBottom: avatar ? 6 + avatarTitleInset : 6,
        gap: 10,
      }}
    >
      {leading ?? (back && !inSheet && <HeaderBackButton onPress={back} />)}
      {avatar && <View style={{ flex: 1 }} />}
      <View
        pointerEvents={avatar ? 'box-none' : undefined}
        style={
          avatar
            ? { position: 'absolute', top: 6, left: 0, right: 0 }
            : { flex: 1, minWidth: 0, gap: 2 }
        }
      >
        {heading ?? (
          <>
            <Text
              testID={testID}
              accessibilityRole="header"
              numberOfLines={1}
              style={{ color: colors.text, fontSize: 16, fontWeight: '600', letterSpacing: -0.3 }}
            >
              {title}
            </Text>
            {!!subtitle && (
              <Text
                numberOfLines={1}
                accessibilityLabel={subtitle}
                style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}
              >
                {subtitle}
              </Text>
            )}
          </>
        )}
        {namePill}
      </View>
      {(!!actions || directButtons.length > 0 || hasMenu) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0, gap: 2 }}>
          {(directButtons.length > 0 || hasMenu) && (
            <BarSurface interactive style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
              {directButtons.map((button) => (
                <IconButton key={button.label} {...button} />
              ))}
              {/* Android has no toolbar menu; the same overflow actions open in a sheet. */}
              {hasMenu && (
                <IconButton
                  label={uiText('More actions')}
                  icon="more"
                  onPress={() => setMenu(true)}
                />
              )}
            </BarSurface>
          )}
          {actions}
        </View>
      )}
      {menu && (
        <HeaderActionSheet
          title={screenTitle}
          context={titleMenuContext}
          buttons={buttons ?? []}
          collapsedGroups={collapsedMenuGroups}
          onClose={() => setMenu(false)}
        />
      )}
    </View>
  )
}

/** Rows reach past the sheet padding, so the pressed fill has room around the text. */
const menuRow = {
  minHeight: 52,
  flexDirection: 'row',
  alignItems: 'center',
  marginHorizontal: -8,
  paddingHorizontal: 8,
  borderRadius: 12,
} as const

function HeaderActionSheet({
  title,
  context,
  buttons,
  onClose,
  collapsedGroups,
}: {
  title: string
  context?: string
  buttons: HeaderAction[]
  collapsedGroups: readonly string[]
  onClose: () => void
}) {
  const { colors } = useTheme()
  const [expanded, setExpanded] = useApplicationState<string[]>([])
  const sheet = useRef<SheetHandle>(null)
  return (
    <Sheet size="half" ref={sheet} title={title} onClose={onClose}>
      {!!context && <Text style={{ color: colors.muted, fontSize: 13 }}>{context}</Text>}
      {groupHeaderActions(buttons).map(({ name, actions }) => (
        <View key={name} style={{ gap: name ? 2 : 12 }}>
          {!!name &&
            (collapsedGroups.includes(name) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={name}
                accessibilityState={{ expanded: expanded.includes(name) }}
                onPress={() =>
                  setExpanded((current) =>
                    current.includes(name)
                      ? current.filter((item) => item !== name)
                      : [...current, name],
                  )
                }
                style={({ pressed }) => ({
                  ...menuRow,
                  gap: 12,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <Text style={{ color: colors.text, fontSize: 17, flex: 1 }}>{name}</Text>
                <Icon
                  name={expanded.includes(name) ? 'down' : 'next'}
                  size={18}
                  color={colors.muted}
                />
              </Pressable>
            ) : (
              <Text
                accessibilityRole="header"
                style={{
                  color: colors.muted,
                  fontSize: 12,
                  fontWeight: '600',
                  paddingTop: 16,
                  paddingBottom: 4,
                }}
              >
                {name}
              </Text>
            ))}
          {(!collapsedGroups.includes(name) || expanded.includes(name)) &&
            actions.map((button) => (
              <Pressable
                key={button.label}
                accessibilityRole="button"
                accessibilityLabel={button.label}
                accessibilityState={{ disabled: button.disabled, selected: button.selected }}
                disabled={button.disabled}
                onPress={() => {
                  sheet.current?.dismiss(button.onPress)
                }}
                style={({ pressed }) => ({
                  ...menuRow,
                  gap: 14,
                  opacity: button.disabled ? 0.4 : 1,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                })}
              >
                <Icon
                  name={button.icon}
                  size={20}
                  color={
                    button.destructive
                      ? colors.error
                      : button.selected
                        ? colors.accent
                        : colors.text
                  }
                />
                <Text
                  style={{
                    color: button.destructive
                      ? colors.error
                      : button.selected
                        ? colors.accent
                        : colors.text,
                    fontSize: 17,
                    lineHeight: 22,
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  {button.label}
                </Text>
                {button.selected && <Icon name="check" size={18} color={colors.accent} />}
              </Pressable>
            ))}
        </View>
      ))}
    </Sheet>
  )
}

function groupHeaderActions(buttons: readonly HeaderAction[]) {
  const groups = new Map<string, HeaderAction[]>()
  for (const button of buttons) {
    if (!button.overflow) continue
    const name = button.group ?? ''
    const actions = groups.get(name) ?? []
    actions.push(button)
    groups.set(name, actions)
  }
  return Array.from(groups, ([name, actions]) => ({ name, actions }))
}
