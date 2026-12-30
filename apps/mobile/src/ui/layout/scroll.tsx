import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type Ref,
} from 'react'
import * as ReactNative from 'react-native'
import type {
  FlatList as RNFlatListType,
  FlatListProps,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView as RNScrollViewType,
  ScrollViewProps,
  SectionList as RNSectionListType,
  SectionListProps,
  StyleProp,
  ViewStyle,
} from 'react-native'
import { useTheme } from '../theme'

const RNScrollView = ReactNative.ScrollView
const View = ReactNative.View

/**
 * Prevents React Native's `baseHorizontal` default (`flexGrow: 1`) from expanding a horizontal
 * ScrollView past its parent width or stretching vertically inside column layouts.
 */
export const HORIZONTAL_SCROLL_BASE_STYLE: ViewStyle = {
  flexGrow: 0,
  maxWidth: '100%',
}

const HORIZONTAL_SCROLL_BOUNDED_STYLE: ViewStyle = {
  maxWidth: '100%',
}

function flattenViewStyle(style: StyleProp<ViewStyle>): ViewStyle | undefined {
  if (!style) return undefined
  if (typeof style === 'number') {
    return ReactNative.StyleSheet?.flatten?.(style)
  }
  if (!Array.isArray(style)) return style as ViewStyle
  let merged: ViewStyle | undefined
  for (const item of style) {
    const part = flattenViewStyle(item)
    if (part) merged = merged ? { ...merged, ...part } : { ...part }
  }
  return merged
}

/**
 * Keeps horizontal ScrollViews bounded while preserving explicit caller `flex` or `flexGrow`.
 * In Yoga, prepending `flexGrow: 0` overrides a caller's shorthand `flex: 1` while keeping
 * `flexBasis: 0`, collapsing the ScrollView to zero width on iOS and Android.
 */
export function resolveHorizontalScrollStyle(style: StyleProp<ViewStyle>): StyleProp<ViewStyle> {
  if (!style) return HORIZONTAL_SCROLL_BASE_STYLE
  const flat = flattenViewStyle(style)
  if (!flat || (flat.flex === undefined && flat.flexGrow === undefined)) {
    return [HORIZONTAL_SCROLL_BASE_STYLE, style]
  }
  if (flat.flexGrow !== undefined) {
    return [HORIZONTAL_SCROLL_BOUNDED_STYLE, style]
  }
  const flexGrow = typeof flat.flex === 'number' && flat.flex > 0 ? flat.flex : 0
  return [HORIZONTAL_SCROLL_BOUNDED_STYLE, style, { flexGrow }]
}

export type ScrollIndicatorTone = 'white' | 'black'

export interface ScrollThumbMetrics {
  readonly visible: boolean
  readonly length: number
  readonly offset: number
}

export interface ViewportScrollMetrics {
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly contentWidth: number
  readonly contentHeight: number
  readonly scrollX: number
  readonly scrollY: number
}

const EMPTY_METRICS: ViewportScrollMetrics = {
  viewportWidth: 0,
  viewportHeight: 0,
  contentWidth: 0,
  contentHeight: 0,
  scrollX: 0,
  scrollY: 0,
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function srgbToLinear(channel: number): number {
  const normalized = channel / 255
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
}

/**
 * Returns WCAG relative luminance (0..1) for a `#RGB`, `#RRGGBB`, or `#RRGGBBAA` color string,
 * or `undefined` when the string is not a recognized hex color.
 */
export function parseHexLuminance(color: string | undefined): number | undefined {
  if (!color || !color.startsWith('#')) return undefined
  const digits = color.slice(1)
  if (!/^[0-9a-fA-F]+$/.test(digits)) return undefined
  let r: number
  let g: number
  let b: number
  if (digits.length === 3 || digits.length === 4) {
    r = Number.parseInt(digits[0]! + digits[0]!, 16)
    g = Number.parseInt(digits[1]! + digits[1]!, 16)
    b = Number.parseInt(digits[2]! + digits[2]!, 16)
  } else if (digits.length === 6 || digits.length === 8) {
    r = Number.parseInt(digits.slice(0, 2), 16)
    g = Number.parseInt(digits.slice(2, 4), 16)
    b = Number.parseInt(digits.slice(4, 6), 16)
  } else {
    return undefined
  }
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b)
}

/**
 * Picks a high-contrast native scroll indicator tone for the active appearance mode
 * or a specific container background (for example a dark code theme inside light mode).
 */
export function scrollIndicatorStyle(
  mode: 'light' | 'dark',
  backgroundColor?: string,
): ScrollIndicatorTone {
  const luminance = parseHexLuminance(backgroundColor)
  if (luminance !== undefined) return luminance < 0.42 ? 'white' : 'black'
  return mode === 'dark' ? 'white' : 'black'
}

/**
 * Computes thumb length and position along one axis for viewport-pinned scrollbar overlays.
 */
export function computeScrollThumb(input: {
  readonly viewport: number
  readonly content: number
  readonly offset: number
  readonly minThumb?: number
  readonly insetStart?: number
  readonly insetEnd?: number
}): ScrollThumbMetrics {
  const insetStart = input.insetStart ?? 4
  const insetEnd = input.insetEnd ?? 4
  const minThumb = input.minThumb ?? 28
  if (input.viewport <= 0 || input.content <= input.viewport + 1) {
    return { visible: false, length: 0, offset: 0 }
  }
  const track = Math.max(0, input.viewport - insetStart - insetEnd)
  if (track <= 0) return { visible: false, length: 0, offset: 0 }
  const length = clamp(
    Math.round((input.viewport / input.content) * track),
    Math.min(minThumb, track),
    track,
  )
  const maxScroll = Math.max(1, input.content - input.viewport)
  const progress = clamp(input.offset / maxScroll, 0, 1)
  const offset = insetStart + Math.round(progress * (track - length))
  return { visible: true, length, offset }
}

/**
 * Maps a touch position along a scrollbar track back to a clamped scroll offset.
 * Centers the thumb under the touch point when the caller passes the raw track coordinate.
 */
export function computeScrollOffsetFromTrack(input: {
  readonly trackPosition: number
  readonly viewport: number
  readonly content: number
  readonly thumbLength: number
  readonly insetStart?: number
  readonly insetEnd?: number
}): number {
  const insetStart = input.insetStart ?? 4
  const insetEnd = input.insetEnd ?? 4
  const maxScroll = Math.max(0, input.content - input.viewport)
  if (maxScroll <= 0) return 0
  const track = Math.max(0, input.viewport - insetStart - insetEnd)
  const travel = Math.max(0, track - input.thumbLength)
  if (travel <= 0) return 0
  const thumbStart = input.trackPosition - input.thumbLength / 2
  const progress = clamp(thumbStart / travel, 0, 1)
  return Math.round(progress * maxScroll)
}

/**
 * Standard horizontal scroll props that prevent parent vertical ScrollViews and FlatLists
 * from stealing gestures, while keeping scroll indicators legible across themes.
 */
export function horizontalScrollProps(
  mode: 'light' | 'dark',
  options?: {
    readonly backgroundColor?: string
    readonly showsIndicator?: boolean
    readonly persistent?: boolean
    readonly bounces?: boolean
  },
): Pick<
  ScrollViewProps,
  | 'horizontal'
  | 'directionalLockEnabled'
  | 'nestedScrollEnabled'
  | 'alwaysBounceHorizontal'
  | 'alwaysBounceVertical'
  | 'indicatorStyle'
  | 'showsHorizontalScrollIndicator'
  | 'persistentScrollbar'
  | 'keyboardShouldPersistTaps'
> {
  const show = options?.showsIndicator ?? true
  return {
    horizontal: true,
    directionalLockEnabled: true,
    nestedScrollEnabled: true,
    alwaysBounceHorizontal: options?.bounces ?? false,
    alwaysBounceVertical: false,
    indicatorStyle: scrollIndicatorStyle(mode, options?.backgroundColor),
    showsHorizontalScrollIndicator: show,
    persistentScrollbar: options?.persistent ?? show,
    keyboardShouldPersistTaps: 'handled',
  }
}

/**
 * Standard vertical scroll props that keep nested scrolling reliable on Android and iOS
 * and guarantee contrast-matched native scrollbars with safe edge insets.
 */
export function verticalScrollProps(
  mode: 'light' | 'dark',
  options?: {
    readonly backgroundColor?: string
    readonly showsIndicator?: boolean
    readonly persistent?: boolean
    readonly insetTop?: number
    readonly insetBottom?: number
    readonly insetRight?: number
  },
): Pick<
  ScrollViewProps,
  | 'directionalLockEnabled'
  | 'nestedScrollEnabled'
  | 'indicatorStyle'
  | 'showsVerticalScrollIndicator'
  | 'persistentScrollbar'
  | 'scrollIndicatorInsets'
> {
  const show = options?.showsIndicator ?? true
  return {
    directionalLockEnabled: true,
    nestedScrollEnabled: true,
    indicatorStyle: scrollIndicatorStyle(mode, options?.backgroundColor),
    showsVerticalScrollIndicator: show,
    persistentScrollbar: options?.persistent ?? false,
    scrollIndicatorInsets: {
      top: options?.insetTop ?? 0,
      bottom: options?.insetBottom ?? 0,
      right: options?.insetRight ?? 1,
    },
  }
}

/** Hook returning theme-aware vertical or horizontal ScrollView props. */
export function useHorizontalScrollProps(options?: {
  readonly backgroundColor?: string
  readonly showsIndicator?: boolean
  readonly persistent?: boolean
  readonly bounces?: boolean
}) {
  const { mode } = useTheme()
  return useMemo(
    () => horizontalScrollProps(mode, options),
    [
      mode,
      options?.backgroundColor,
      options?.showsIndicator,
      options?.persistent,
      options?.bounces,
    ],
  )
}

export function useVerticalScrollProps(options?: {
  readonly backgroundColor?: string
  readonly showsIndicator?: boolean
  readonly persistent?: boolean
  readonly insetTop?: number
  readonly insetBottom?: number
  readonly insetRight?: number
}) {
  const { mode } = useTheme()
  return useMemo(
    () => verticalScrollProps(mode, options),
    [
      mode,
      options?.backgroundColor,
      options?.showsIndicator,
      options?.persistent,
      options?.insetTop,
      options?.insetBottom,
      options?.insetRight,
    ],
  )
}

export type AppScrollViewRef = ComponentRef<typeof RNScrollViewType>

export function AppScrollView({
  ref,
  horizontal,
  surfaceColor,
  indicatorStyle,
  nestedScrollEnabled = true,
  directionalLockEnabled = true,
  alwaysBounceVertical,
  alwaysBounceHorizontal,
  showsHorizontalScrollIndicator,
  showsVerticalScrollIndicator,
  persistentScrollbar,
  scrollIndicatorInsets,
  keyboardShouldPersistTaps,
  style,
  ...props
}: ScrollViewProps & {
  readonly ref?: Ref<AppScrollViewRef>
  /** Container background hex color used to match scrollbar contrast on custom surfaces. */
  readonly surfaceColor?: string
}) {
  const { mode } = useTheme()
  const resolvedShowsHorizontal = showsHorizontalScrollIndicator ?? Boolean(horizontal)
  const resolvedShowsVertical = showsVerticalScrollIndicator ?? !horizontal
  const resolvedStyle = horizontal ? resolveHorizontalScrollStyle(style) : style
  return (
    <RNScrollView
      ref={ref}
      horizontal={horizontal}
      nestedScrollEnabled={nestedScrollEnabled}
      directionalLockEnabled={directionalLockEnabled}
      indicatorStyle={indicatorStyle ?? scrollIndicatorStyle(mode, surfaceColor)}
      alwaysBounceVertical={alwaysBounceVertical ?? (horizontal ? false : undefined)}
      alwaysBounceHorizontal={alwaysBounceHorizontal ?? (horizontal ? false : undefined)}
      showsHorizontalScrollIndicator={resolvedShowsHorizontal}
      showsVerticalScrollIndicator={resolvedShowsVertical}
      persistentScrollbar={persistentScrollbar ?? (horizontal && resolvedShowsHorizontal)}
      scrollIndicatorInsets={scrollIndicatorInsets ?? (!horizontal ? { right: 1 } : undefined)}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps ?? (horizontal ? 'handled' : undefined)}
      style={resolvedStyle}
      {...props}
    />
  )
}

export function AppFlatList<ItemT>({
  ref,
  horizontal,
  inverted,
  surfaceColor,
  indicatorStyle,
  nestedScrollEnabled = true,
  directionalLockEnabled = true,
  alwaysBounceVertical,
  alwaysBounceHorizontal,
  showsHorizontalScrollIndicator,
  showsVerticalScrollIndicator,
  persistentScrollbar,
  scrollIndicatorInsets,
  contentInsetAdjustmentBehavior,
  automaticallyAdjustsScrollIndicatorInsets,
  style,
  ...props
}: FlatListProps<ItemT> & {
  readonly ref?: Ref<RNFlatListType<ItemT>>
  /** Container background hex color used to match scrollbar contrast on custom surfaces. */
  readonly surfaceColor?: string
}) {
  const { mode } = useTheme()
  const resolvedShowsHorizontal = showsHorizontalScrollIndicator ?? Boolean(horizontal)
  const resolvedShowsVertical = showsVerticalScrollIndicator ?? !horizontal
  const resolvedStyle = horizontal ? resolveHorizontalScrollStyle(style) : style
  // UIKit automatic insets target the wrong end of a vertically flipped list; disable unless
  // the caller explicitly opts in.
  const resolvedContentInsetBehavior =
    contentInsetAdjustmentBehavior ?? (inverted ? 'never' : undefined)
  const resolvedAutoIndicatorInsets =
    automaticallyAdjustsScrollIndicatorInsets ?? (inverted ? false : undefined)
  const RNFlatList = ReactNative.FlatList as typeof RNFlatListType
  return (
    <RNFlatList
      ref={ref}
      horizontal={horizontal}
      inverted={inverted}
      nestedScrollEnabled={nestedScrollEnabled}
      directionalLockEnabled={directionalLockEnabled}
      indicatorStyle={indicatorStyle ?? scrollIndicatorStyle(mode, surfaceColor)}
      alwaysBounceVertical={alwaysBounceVertical ?? (horizontal ? false : undefined)}
      alwaysBounceHorizontal={alwaysBounceHorizontal ?? (horizontal ? false : undefined)}
      showsHorizontalScrollIndicator={resolvedShowsHorizontal}
      showsVerticalScrollIndicator={resolvedShowsVertical}
      persistentScrollbar={persistentScrollbar ?? (horizontal && resolvedShowsHorizontal)}
      scrollIndicatorInsets={scrollIndicatorInsets ?? (!horizontal ? { right: 1 } : undefined)}
      contentInsetAdjustmentBehavior={resolvedContentInsetBehavior}
      automaticallyAdjustsScrollIndicatorInsets={resolvedAutoIndicatorInsets}
      style={resolvedStyle}
      {...props}
    />
  )
}

export function AppSectionList<ItemT, SectionT = Record<string, unknown>>({
  ref,
  horizontal,
  inverted,
  surfaceColor,
  indicatorStyle,
  nestedScrollEnabled = true,
  directionalLockEnabled = true,
  alwaysBounceVertical,
  alwaysBounceHorizontal,
  showsHorizontalScrollIndicator,
  showsVerticalScrollIndicator,
  persistentScrollbar,
  scrollIndicatorInsets,
  contentInsetAdjustmentBehavior,
  automaticallyAdjustsScrollIndicatorInsets,
  style,
  ...props
}: SectionListProps<ItemT, SectionT> & {
  readonly ref?: Ref<RNSectionListType<ItemT, SectionT>>
  /** Container background hex color used to match scrollbar contrast on custom surfaces. */
  readonly surfaceColor?: string
}) {
  const { mode } = useTheme()
  const resolvedShowsHorizontal = showsHorizontalScrollIndicator ?? Boolean(horizontal)
  const resolvedShowsVertical = showsVerticalScrollIndicator ?? !horizontal
  const resolvedStyle = horizontal ? resolveHorizontalScrollStyle(style) : style
  const resolvedContentInsetBehavior =
    contentInsetAdjustmentBehavior ?? (inverted ? 'never' : undefined)
  const resolvedAutoIndicatorInsets =
    automaticallyAdjustsScrollIndicatorInsets ?? (inverted ? false : undefined)
  const RNSectionList = ReactNative.SectionList as typeof RNSectionListType
  return (
    <RNSectionList
      ref={ref}
      horizontal={horizontal}
      inverted={inverted}
      nestedScrollEnabled={nestedScrollEnabled}
      directionalLockEnabled={directionalLockEnabled}
      indicatorStyle={indicatorStyle ?? scrollIndicatorStyle(mode, surfaceColor)}
      alwaysBounceVertical={alwaysBounceVertical ?? (horizontal ? false : undefined)}
      alwaysBounceHorizontal={alwaysBounceHorizontal ?? (horizontal ? false : undefined)}
      showsHorizontalScrollIndicator={resolvedShowsHorizontal}
      showsVerticalScrollIndicator={resolvedShowsVertical}
      persistentScrollbar={persistentScrollbar ?? (horizontal && resolvedShowsHorizontal)}
      scrollIndicatorInsets={scrollIndicatorInsets ?? (!horizontal ? { right: 1 } : undefined)}
      contentInsetAdjustmentBehavior={resolvedContentInsetBehavior}
      automaticallyAdjustsScrollIndicatorInsets={resolvedAutoIndicatorInsets}
      style={resolvedStyle}
      {...props}
    />
  )
}

/**
 * Tracks 2D viewport and scroll offsets so overlay scrollbars stay pinned to the visible frame
 * even when an inner FlatList or ScrollView is wider or taller than the screen.
 */
export function useViewportScrollbars(options?: {
  readonly contentWidth?: number
  readonly contentHeight?: number
  /** Changing this key clears stale content sizes and offsets while keeping viewport size. */
  readonly resetKey?: string | number
}) {
  const [metrics, setMetrics] = useState<ViewportScrollMetrics>(EMPTY_METRICS)
  const [active, setActive] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const lastResetKey = useRef(options?.resetKey)

  const pulse = useCallback(() => {
    setActive(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = undefined
      setActive(false)
    }, 900)
  }, [])

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  useEffect(() => {
    if (lastResetKey.current === options?.resetKey) return
    lastResetKey.current = options?.resetKey
    setMetrics((prev) => ({
      viewportWidth: prev.viewportWidth,
      viewportHeight: prev.viewportHeight,
      contentWidth: 0,
      contentHeight: 0,
      scrollX: 0,
      scrollY: 0,
    }))
  }, [options?.resetKey])

  const onViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    setMetrics((prev) =>
      Math.abs(prev.viewportWidth - width) < 1 && Math.abs(prev.viewportHeight - height) < 1
        ? prev
        : { ...prev, viewportWidth: width, viewportHeight: height },
    )
  }, [])

  const onHorizontalLayout = useCallback((event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout
    if (width <= 0) return
    setMetrics((prev) =>
      Math.abs(prev.viewportWidth - width) < 1 ? prev : { ...prev, viewportWidth: width },
    )
  }, [])

  const onVerticalLayout = useCallback((event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout
    if (height <= 0) return
    setMetrics((prev) =>
      Math.abs(prev.viewportHeight - height) < 1 ? prev : { ...prev, viewportHeight: height },
    )
  }, [])

  const onHorizontalScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
      pulse()
      setMetrics((prev) => {
        const nextViewportW = layoutMeasurement.width || prev.viewportWidth
        const nextContentW = contentSize.width || prev.contentWidth
        if (
          Math.abs(prev.scrollX - contentOffset.x) < 1 &&
          Math.abs(prev.contentWidth - nextContentW) < 1 &&
          Math.abs(prev.viewportWidth - nextViewportW) < 1
        ) {
          return prev
        }
        return {
          ...prev,
          viewportWidth: nextViewportW,
          contentWidth: nextContentW,
          scrollX: contentOffset.x,
        }
      })
    },
    [pulse],
  )

  const onHorizontalContentSizeChange = useCallback((width: number) => {
    setMetrics((prev) =>
      Math.abs(prev.contentWidth - width) < 1 ? prev : { ...prev, contentWidth: width },
    )
  }, [])

  const onVerticalScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
      pulse()
      setMetrics((prev) => {
        const nextViewportH = layoutMeasurement.height || prev.viewportHeight
        const nextContentH = contentSize.height || prev.contentHeight
        if (
          Math.abs(prev.scrollY - contentOffset.y) < 1 &&
          Math.abs(prev.contentHeight - nextContentH) < 1 &&
          Math.abs(prev.viewportHeight - nextViewportH) < 1
        ) {
          return prev
        }
        return {
          ...prev,
          viewportHeight: nextViewportH,
          contentHeight: nextContentH,
          scrollY: contentOffset.y,
        }
      })
    },
    [pulse],
  )

  const onVerticalContentSizeChange = useCallback((_width: number, height: number) => {
    setMetrics((prev) =>
      Math.abs(prev.contentHeight - height) < 1 ? prev : { ...prev, contentHeight: height },
    )
  }, [])

  const syncScrollOffset = useCallback(
    (axis: 'x' | 'y', offset: number) => {
      pulse()
      setMetrics((prev) => {
        if (axis === 'x') {
          if (Math.abs(prev.scrollX - offset) < 1) return prev
          return { ...prev, scrollX: offset }
        }
        if (Math.abs(prev.scrollY - offset) < 1) return prev
        return { ...prev, scrollY: offset }
      })
    },
    [pulse],
  )

  const resolvedMetrics = useMemo<ViewportScrollMetrics>(
    () => ({
      ...metrics,
      contentWidth:
        options?.contentWidth !== undefined
          ? Math.max(metrics.contentWidth, options.contentWidth)
          : metrics.contentWidth,
      contentHeight:
        options?.contentHeight !== undefined
          ? Math.max(metrics.contentHeight, options.contentHeight)
          : metrics.contentHeight,
    }),
    [metrics, options?.contentWidth, options?.contentHeight],
  )

  return {
    metrics: resolvedMetrics,
    active,
    onViewportLayout,
    onHorizontalLayout,
    onVerticalLayout,
    onHorizontalScroll,
    onHorizontalContentSizeChange,
    onVerticalScroll,
    onVerticalContentSizeChange,
    syncScrollOffset,
  }
}

/**
 * Draws calm, viewport-pinned vertical and horizontal scrollbar thumbs so 2D code blocks,
 * diffs, and tables always keep both axes visible. When scroll callbacks are provided,
 * users can also drag either scrollbar rail directly without blocking content touches.
 */
export function ViewportScrollbarOverlay({
  metrics,
  active,
  showVertical = true,
  showHorizontal = true,
  thumbColor,
  insetBottom = 4,
  insetRight = 3,
  onScrollVertical,
  onScrollHorizontal,
  style,
}: {
  readonly metrics: ViewportScrollMetrics
  readonly active: boolean
  readonly showVertical?: boolean
  readonly showHorizontal?: boolean
  readonly thumbColor?: string
  readonly insetBottom?: number
  readonly insetRight?: number
  readonly onScrollVertical?: (offset: number) => void
  readonly onScrollHorizontal?: (offset: number) => void
  readonly style?: StyleProp<ViewStyle>
}) {
  const { colors, highContrast } = useTheme()
  const [draggingAxis, setDraggingAxis] = useState<'x' | 'y' | null>(null)
  const verticalInsetStart = 4
  const verticalInsetEnd = showHorizontal ? insetBottom + 10 : insetBottom
  const horizontalInsetStart = 4
  const horizontalInsetEnd = showVertical ? insetRight + 10 : insetRight

  const vertical = showVertical
    ? computeScrollThumb({
        viewport: metrics.viewportHeight,
        content: metrics.contentHeight,
        offset: metrics.scrollY,
        insetStart: verticalInsetStart,
        insetEnd: verticalInsetEnd,
      })
    : { visible: false, length: 0, offset: 0 }
  const horizontal = showHorizontal
    ? computeScrollThumb({
        viewport: metrics.viewportWidth,
        content: metrics.contentWidth,
        offset: metrics.scrollX,
        insetStart: horizontalInsetStart,
        insetEnd: horizontalInsetEnd,
      })
    : { visible: false, length: 0, offset: 0 }

  const latest = useRef({
    metrics,
    vertical,
    horizontal,
    verticalInsetStart,
    verticalInsetEnd,
    horizontalInsetStart,
    horizontalInsetEnd,
    onScrollVertical,
    onScrollHorizontal,
  })
  latest.current = {
    metrics,
    vertical,
    horizontal,
    verticalInsetStart,
    verticalInsetEnd,
    horizontalInsetStart,
    horizontalInsetEnd,
    onScrollVertical,
    onScrollHorizontal,
  }

  const dragOrigin = useRef({ thumbCenter: 0 })

  const verticalResponder = useMemo(() => {
    const PanResponderApi = ReactNative.PanResponder
    if (!PanResponderApi?.create) return undefined
    return PanResponderApi.create({
      onStartShouldSetPanResponder: () => Boolean(latest.current.onScrollVertical),
      onMoveShouldSetPanResponder: (_event, gesture) =>
        Boolean(latest.current.onScrollVertical) &&
        Math.abs(gesture.dy) >= 2 &&
        Math.abs(gesture.dy) >= Math.abs(gesture.dx),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        const cur = latest.current
        if (!cur.onScrollVertical || !cur.vertical.visible) return
        setDraggingAxis('y')
        const localY = event.nativeEvent.locationY
        const thumbStartInRail = cur.vertical.offset - cur.verticalInsetStart
        const thumbEndInRail = thumbStartInRail + cur.vertical.length
        if (localY >= thumbStartInRail && localY <= thumbEndInRail) {
          dragOrigin.current = {
            thumbCenter: thumbStartInRail + cur.vertical.length / 2,
          }
          return
        }
        const next = computeScrollOffsetFromTrack({
          trackPosition: localY,
          viewport: cur.metrics.viewportHeight,
          content: cur.metrics.contentHeight,
          thumbLength: cur.vertical.length,
          insetStart: cur.verticalInsetStart,
          insetEnd: cur.verticalInsetEnd,
        })
        dragOrigin.current = { thumbCenter: localY }
        cur.onScrollVertical(next)
      },
      onPanResponderMove: (_event, gesture) => {
        const cur = latest.current
        if (!cur.onScrollVertical || !cur.vertical.visible) return
        const next = computeScrollOffsetFromTrack({
          trackPosition: dragOrigin.current.thumbCenter + gesture.dy,
          viewport: cur.metrics.viewportHeight,
          content: cur.metrics.contentHeight,
          thumbLength: cur.vertical.length,
          insetStart: cur.verticalInsetStart,
          insetEnd: cur.verticalInsetEnd,
        })
        cur.onScrollVertical(next)
      },
      onPanResponderRelease: () => setDraggingAxis(null),
      onPanResponderTerminate: () => setDraggingAxis(null),
    })
  }, [])

  const horizontalResponder = useMemo(() => {
    const PanResponderApi = ReactNative.PanResponder
    if (!PanResponderApi?.create) return undefined
    return PanResponderApi.create({
      onStartShouldSetPanResponder: () => Boolean(latest.current.onScrollHorizontal),
      onMoveShouldSetPanResponder: (_event, gesture) =>
        Boolean(latest.current.onScrollHorizontal) &&
        Math.abs(gesture.dx) >= 2 &&
        Math.abs(gesture.dx) >= Math.abs(gesture.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        const cur = latest.current
        if (!cur.onScrollHorizontal || !cur.horizontal.visible) return
        setDraggingAxis('x')
        const localX = event.nativeEvent.locationX
        const thumbStartInRail = cur.horizontal.offset - cur.horizontalInsetStart
        const thumbEndInRail = thumbStartInRail + cur.horizontal.length
        if (localX >= thumbStartInRail && localX <= thumbEndInRail) {
          dragOrigin.current = {
            thumbCenter: thumbStartInRail + cur.horizontal.length / 2,
          }
          return
        }
        const next = computeScrollOffsetFromTrack({
          trackPosition: localX,
          viewport: cur.metrics.viewportWidth,
          content: cur.metrics.contentWidth,
          thumbLength: cur.horizontal.length,
          insetStart: cur.horizontalInsetStart,
          insetEnd: cur.horizontalInsetEnd,
        })
        dragOrigin.current = { thumbCenter: localX }
        cur.onScrollHorizontal(next)
      },
      onPanResponderMove: (_event, gesture) => {
        const cur = latest.current
        if (!cur.onScrollHorizontal || !cur.horizontal.visible) return
        const next = computeScrollOffsetFromTrack({
          trackPosition: dragOrigin.current.thumbCenter + gesture.dx,
          viewport: cur.metrics.viewportWidth,
          content: cur.metrics.contentWidth,
          thumbLength: cur.horizontal.length,
          insetStart: cur.horizontalInsetStart,
          insetEnd: cur.horizontalInsetEnd,
        })
        cur.onScrollHorizontal(next)
      },
      onPanResponderRelease: () => setDraggingAxis(null),
      onPanResponderTerminate: () => setDraggingAxis(null),
    })
  }, [])

  if (!vertical.visible && !horizontal.visible) return null

  const color = thumbColor ?? colors.text
  const interactive = Boolean(
    (vertical.visible && onScrollVertical) || (horizontal.visible && onScrollHorizontal),
  )
  const baseThickness = ReactNative.Platform?.OS === 'web' ? 4 : 3
  const vActive = active || draggingAxis === 'y'
  const hActive = active || draggingAxis === 'x'
  const vOpacity =
    draggingAxis === 'y' ? 0.85 : highContrast ? (vActive ? 0.72 : 0.48) : vActive ? 0.58 : 0.3
  const hOpacity =
    draggingAxis === 'x' ? 0.85 : highContrast ? (hActive ? 0.72 : 0.48) : hActive ? 0.58 : 0.3

  return (
    <View
      pointerEvents={interactive ? 'box-none' : 'none'}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }, style]}
    >
      {vertical.visible &&
        (onScrollVertical && verticalResponder ? (
          <View
            {...verticalResponder.panHandlers}
            style={{
              position: 'absolute',
              top: verticalInsetStart,
              right: 0,
              bottom: verticalInsetEnd,
              width: 20,
            }}
          >
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: vertical.offset - verticalInsetStart,
                right: insetRight,
                width: draggingAxis === 'y' ? baseThickness + 2 : baseThickness,
                height: vertical.length,
                borderRadius: 999,
                backgroundColor: color,
                opacity: vOpacity,
              }}
            />
          </View>
        ) : (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: vertical.offset,
              right: insetRight,
              width: baseThickness,
              height: vertical.length,
              borderRadius: 999,
              backgroundColor: color,
              opacity: vOpacity,
            }}
          />
        ))}
      {horizontal.visible &&
        (onScrollHorizontal && horizontalResponder ? (
          <View
            {...horizontalResponder.panHandlers}
            style={{
              position: 'absolute',
              left: horizontalInsetStart,
              right: horizontalInsetEnd,
              bottom: Math.max(0, insetBottom - 4),
              height: 20,
            }}
          >
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: horizontal.offset - horizontalInsetStart,
                bottom: Math.min(4, insetBottom),
                width: horizontal.length,
                height: draggingAxis === 'x' ? baseThickness + 2 : baseThickness,
                borderRadius: 999,
                backgroundColor: color,
                opacity: hOpacity,
              }}
            />
          </View>
        ) : (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: horizontal.offset,
              bottom: insetBottom,
              width: horizontal.length,
              height: baseThickness,
              borderRadius: 999,
              backgroundColor: color,
              opacity: hOpacity,
            }}
          />
        ))}
    </View>
  )
}
