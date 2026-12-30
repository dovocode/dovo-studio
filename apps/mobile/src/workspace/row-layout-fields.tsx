import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import {
  Pressable,
  type ScrollView,
  View,
  type LayoutRectangle,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import {
  Gesture,
  GestureDetector,
  type PanGestureHandlerEventPayload,
} from 'react-native-gesture-handler'
import {
  canPlaceWorkspaceRowItem,
  moveWorkspaceRowItem,
  workspaceRowLineLabels,
  workspaceRowLines,
  type WorkspaceRowItem,
  type WorkspaceRowLayout,
  type WorkspaceRowLine,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useSettingsTheme } from '../screens/settings-theme'
import { Text } from '../ui/content/text'
import { Icon } from '../ui/controls/icon'

type Drop = { line: WorkspaceRowLine; before?: WorkspaceRowItem }
type FieldBounds = { line: WorkspaceRowLine; rect: LayoutRectangle }
type Finger = Pick<PanGestureHandlerEventPayload, 'absoluteX' | 'absoluteY' | 'x' | 'y'>
type Drag = { item: WorkspaceRowItem; left: number; top: number; width: number; drop?: Drop }

function findDrop(
  layout: WorkspaceRowLayout,
  item: WorkspaceRowItem,
  x: number,
  y: number,
  lines: Map<WorkspaceRowLine, LayoutRectangle>,
  fields: Map<WorkspaceRowItem, FieldBounds>,
): Drop | undefined {
  for (const line of workspaceRowLines) {
    const bounds = lines.get(line)
    if (
      !bounds ||
      x < bounds.x ||
      x > bounds.x + bounds.width ||
      y < bounds.y ||
      y > bounds.y + bounds.height
    )
      continue
    if (!canPlaceWorkspaceRowItem(item, line)) return
    const before = layout.lines[line].find((candidate) => {
      if (candidate === item) return false
      const field = fields.get(candidate)
      if (field?.line !== line) return false
      const { rect } = field
      const lineY = y - bounds.y
      // A wrapped chip starts a new visual row, but still follows the preceding chips.
      return (
        lineY < rect.y || (lineY <= rect.y + rect.height && x - bounds.x < rect.x + rect.width / 2)
      )
    })
    return { line, before }
  }
}

export function useWorkspaceRowFieldDrag(
  layout: WorkspaceRowLayout,
  onDrop: (layout: WorkspaceRowLayout, item: WorkspaceRowItem) => void,
) {
  const scrollGesture = useMemo(() => Gesture.Native(), [])
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const viewport = useRef({ height: 0, contentHeight: 0, offset: 0 })
  const editor = useRef<LayoutRectangle>(null)
  const lines = useRef(new Map<WorkspaceRowLine, LayoutRectangle>())
  const fields = useRef(new Map<WorkspaceRowItem, FieldBounds>())
  const active = useRef<{
    item: WorkspaceRowItem
    source: WorkspaceRowLine
    order: string
    rect: LayoutRectangle
    start: Finger
    finger: Finger
    offset: number
    editorY: number
  }>(null)
  const frame = useRef<number>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const order = JSON.stringify(layout.lines)
  const latest = useRef({ layout, order, onDrop })
  latest.current = { layout, order, onDrop }

  const position = () => {
    const current = active.current
    if (!current || current.order !== latest.current.order || !editor.current) return null
    const left = current.rect.x + current.finger.absoluteX - current.start.absoluteX
    const top =
      current.rect.y +
      current.finger.absoluteY -
      current.start.absoluteY +
      viewport.current.offset -
      current.offset +
      current.editorY -
      editor.current.y
    const y = top + current.start.y
    const viewportY = editor.current.y + y - viewport.current.offset
    return {
      item: current.item,
      left,
      top,
      width: current.rect.width,
      drop:
        viewportY >= 0 && viewportY <= viewport.current.height
          ? findDrop(
              latest.current.layout,
              current.item,
              left + current.start.x,
              y,
              lines.current,
              fields.current,
            )
          : undefined,
    }
  }
  const stop = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    active.current = null
  }
  useEffect(() => stop, [])

  const tick = () => {
    const current = active.current
    if (!current || current.order !== latest.current.order || !editor.current) return
    const view = viewport.current
    const y =
      current.editorY +
      current.rect.y +
      current.start.y -
      current.offset +
      current.finger.absoluteY -
      current.start.absoluteY
    const step = y < 32 ? -5 : y > view.height - 32 ? 5 : 0
    const offset = Math.max(0, Math.min(view.contentHeight - view.height, view.offset + step))
    if (step && offset !== view.offset) scroll.current?.scrollTo({ y: offset, animated: false })
    frame.current = requestAnimationFrame(tick)
  }
  const begin = (item: WorkspaceRowItem, finger: Finger) => {
    const field = fields.current.get(item)
    const line = field && lines.current.get(field.line)
    if (!field || !line || !editor.current || active.current) return
    active.current = {
      item,
      source: field.line,
      order: latest.current.order,
      rect: { ...field.rect, x: line.x + field.rect.x, y: line.y + field.rect.y },
      start: finger,
      finger,
      offset: viewport.current.offset,
      editorY: editor.current.y,
    }
    setDrag(position())
    frame.current = requestAnimationFrame(tick)
  }
  const move = (item: WorkspaceRowItem, finger: Finger) => {
    if (active.current?.item !== item) return
    active.current.finger = finger
    setDrag(position())
  }
  const finish = (item: WorkspaceRowItem, success: boolean) => {
    const current = active.current
    if (current?.item !== item) return
    const drop = success ? position()?.drop : undefined
    stop()
    setDrag(null)
    if (!drop) return
    const { layout, onDrop } = latest.current
    const items = layout.lines[current.source]
    if (drop.line === current.source && drop.before === items[items.indexOf(item) + 1]) return
    onDrop(moveWorkspaceRowItem(layout, item, drop.line, drop.before), item)
  }

  return {
    scrollGesture,
    scrollViewProps: {
      ref: scroll,
      scrollEventThrottle: 16,
      onLayout: ({ nativeEvent }: LayoutChangeEvent) => {
        viewport.current.height = nativeEvent.layout.height
      },
      onScroll: ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
        viewport.current.offset = nativeEvent.contentOffset.y
        if (active.current) setDrag(position())
      },
      onContentSizeChange: (_width: number, height: number) => {
        viewport.current.contentHeight = height
      },
    },
    editor,
    lines,
    fields,
    drag,
    begin,
    move,
    finish,
  }
}

type FieldDrag = ReturnType<typeof useWorkspaceRowFieldDrag>

export function WorkspaceRowFields({
  layout,
  selected,
  label,
  select,
  controller,
}: {
  layout: WorkspaceRowLayout
  selected: WorkspaceRowItem
  label: (item: WorkspaceRowItem) => string
  select: (item: WorkspaceRowItem) => void
  controller: FieldDrag
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useSettingsTheme()
  const { drag, editor, lines } = controller
  return (
    <View
      onLayout={({ nativeEvent }) => {
        editor.current = nativeEvent.layout
      }}
      style={{ gap: 12 }}
    >
      {workspaceRowLines.map((line) => (
        <View
          key={line}
          onLayout={({ nativeEvent }) => lines.current.set(line, nativeEvent.layout)}
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            borderWidth: 1,
            borderColor: drag?.drop?.line === line ? colors.accent : colors.border,
            borderRadius: 10,
            padding: 8,
            minHeight: 44,
            gap: 6,
          }}
        >
          <Text style={[styles.muted, { width: '100%' }]}>
            {uiText(workspaceRowLineLabels[line])}
          </Text>
          {layout.lines[line].map((item) => (
            <WorkspaceRowFieldChip
              key={item}
              item={item}
              line={line}
              label={label(item)}
              selected={selected === item}
              select={select}
              controller={controller}
            />
          ))}
        </View>
      ))}
      {drag && (
        <View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            ...chipStyle,
            position: 'absolute',
            zIndex: 1,
            left: drag.left,
            top: drag.top,
            width: drag.width,
            borderColor: colors.accent,
            backgroundColor: colors.selection,
          }}
        >
          <Icon name="drag" size={13} color={colors.muted} />
          <Text style={{ fontSize: 13, color: colors.text }}>{label(drag.item)}</Text>
        </View>
      )}
    </View>
  )
}

const chipStyle = {
  minHeight: 44,
  flexDirection: 'row',
  alignItems: 'center',
  gap: 4,
  paddingHorizontal: 8,
  borderWidth: 1,
  borderRadius: 8,
} as const

function WorkspaceRowFieldChip({
  item,
  line,
  label,
  selected,
  select,
  controller,
}: {
  item: WorkspaceRowItem
  line: WorkspaceRowLine
  label: string
  selected: boolean
  select: (item: WorkspaceRowItem) => void
  controller: FieldDrag
}) {
  const { colors } = useSettingsTheme()
  const { scrollGesture, drag, fields } = controller
  const latest = useRef(controller)
  latest.current = controller
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .minDistance(10)
        .activateAfterLongPress(300)
        .blocksExternalGesture(scrollGesture)
        .runOnJS(true)
        .onStart((event) => latest.current.begin(item, event))
        .onUpdate((event) => latest.current.move(item, event))
        .onFinalize((_event, success) => latest.current.finish(item, success)),
    [item, scrollGesture],
  )
  const before = drag?.drop?.line === line && drag.drop.before === item
  return (
    <GestureDetector gesture={gesture}>
      <Pressable
        collapsable={false}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={label}
        onPress={() => select(item)}
        onLayout={({ nativeEvent }) => fields.current.set(item, { line, rect: nativeEvent.layout })}
        style={{
          ...chipStyle,
          borderColor: selected ? colors.accent : colors.border,
          backgroundColor: selected ? colors.selection : colors.surface,
          opacity: drag?.item === item ? 0.4 : 1,
        }}
      >
        <Icon name="drag" size={13} color={colors.muted} />
        <Text style={{ fontSize: 13, color: colors.text }}>{label}</Text>
        {before && (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: -5,
              top: 0,
              bottom: 0,
              width: 2,
              backgroundColor: colors.accent,
            }}
          />
        )}
      </Pressable>
    </GestureDetector>
  )
}
