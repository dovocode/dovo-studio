import type { ReactNode } from 'react'
import { View } from 'react-native'
import {
  isWorkspaceRowSpacer,
  type WorkspaceRowField,
  type WorkspaceRowLayout,
} from '@dovo/protocol'
import { useTheme } from '../ui/theme'
import { Text } from '../ui/content/text'

export type WorkspaceRowValues = Partial<
  Record<
    WorkspaceRowField,
    {
      label?: string
      text?: string
      time?: string
      icon?: ReactNode
      content?: ReactNode
      dimmed?: boolean
      bold?: boolean
    }
  >
>

const quietIconFields = new Set<WorkspaceRowField>([
  'provider',
  'computer',
  'profile',
  'url',
  'thread',
  'time',
  'branch',
])

export function WorkspaceRowContent({
  layout,
  values,
  reserveActions = false,
}: {
  layout: WorkspaceRowLayout
  values: WorkspaceRowValues
  reserveActions?: boolean
}) {
  const { colors, highContrast } = useTheme()
  const iconValue = values.icon
  const hasLeadingIcon =
    layout.lines.top[0] === 'icon' &&
    !!iconValue &&
    !!(iconValue.text || iconValue.icon || iconValue.content)

  const renderField = (
    item: WorkspaceRowField,
    reserveLabelSpace: boolean,
    leadingIcon = false,
  ) => {
    const value = values[item]
    if (!value || !(value.text || value.time || value.icon || value.content)) return null
    const title = item === 'title'
    const project = item === 'project'
    const branch = item === 'branch'
    const iconOnly = layout.iconOnly.includes(item) && !!value.icon
    const text = item === 'status' && layout.statusFormat === 'icon-time' ? '' : value.text
    const quietMeta = !title && !highContrast
    const quietIcon = quietIconFields.has(item) && !highContrast
    return (
      <View
        key={item}
        testID={`Workspace row field ${item}`}
        accessibilityLabel={value.label ?? (iconOnly ? value.text : undefined)}
        style={{
          minWidth: title
            ? 32
            : reserveLabelSpace && value.text && !iconOnly
              ? value.icon
                ? 28
                : 16
              : 0,
          maxWidth: project && !iconOnly ? '46%' : undefined,
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: leadingIcon ? 'center' : undefined,
          gap: 3.5,
          flex: title ? 1 : undefined,
          flexShrink:
            iconOnly ||
            item === 'icon' ||
            item === 'pulls' ||
            item === 'terminals' ||
            item === 'subthreads'
              ? 0
              : project
                ? 0.75
                : branch
                  ? 1.5
                  : 1,
          opacity: iconOnly && quietIcon ? 0.62 : 1,
        }}
      >
        {!value.content &&
          (value.icon && quietIcon && !iconOnly ? (
            <View style={{ opacity: 0.65 }}>{value.icon}</View>
          ) : (
            value.icon
          ))}
        {iconOnly
          ? value.content && value.icon
          : (value.content ??
            (text && (
              <Text
                numberOfLines={title ? layout.titleLines : 1}
                ellipsizeMode={branch ? 'middle' : 'tail'}
                style={{
                  flexShrink: 1,
                  color: title ? colors.text : colors.muted,
                  fontSize: title ? 15.5 : 12.5,
                  lineHeight: title ? 20 : 16,
                  letterSpacing: title ? -0.15 : 0,
                  fontWeight: title ? (value.bold ? '600' : '500') : '400',
                  opacity: title
                    ? value.dimmed && !highContrast
                      ? 0.86
                      : 1
                    : quietMeta
                      ? 0.78
                      : 1,
                }}
              >
                {text}
              </Text>
            )))}
        {value.time && (
          <Text
            numberOfLines={1}
            style={{
              color: colors.muted,
              fontSize: 12,
              lineHeight: 16,
              fontVariant: ['tabular-nums'],
              opacity: quietMeta ? 0.76 : 1,
            }}
          >
            {text ? `· ${value.time}` : value.time}
          </Text>
        )}
      </View>
    )
  }

  const lineHasContent = (line: 'top' | 'middle' | 'bottom') => {
    const items = layout.lines[line]
    if (!items.length) return false
    if (layout.height === 'uniform') return true
    return items.some((item) => {
      if (isWorkspaceRowSpacer(item)) return false
      const value = values[item]
      return !!value && !!(value.text || value.icon || value.content)
    })
  }
  const separateLeadingIcon =
    hasLeadingIcon && (lineHasContent('middle') || lineHasContent('bottom'))

  const lines = (['top', 'middle', 'bottom'] as const).map((line) => {
    const rawItems = layout.lines[line]
    const items = separateLeadingIcon && line === 'top' ? rawItems.slice(1) : rawItems
    if (!items.length) return null
    const reserveLabelSpace = items.includes('title') && items.length <= 5
    const children = items.map((item) => {
      if (isWorkspaceRowSpacer(item)) return <View key={item} style={{ flexGrow: 1 }} />
      return renderField(item, reserveLabelSpace)
    })
    if (
      layout.height === 'fit' &&
      !children.some((child, index) => child && !isWorkspaceRowSpacer(items[index]))
    )
      return null
    return (
      <View
        key={line}
        testID={`Workspace row line ${line}`}
        style={{
          flexDirection: 'row',
          minWidth: 0,
          alignItems: 'center',
          gap: 5,
          minHeight:
            layout.height === 'uniform'
              ? items.includes('title') && layout.titleLines === 2
                ? 42
                : 20
              : undefined,
        }}
      >
        {children}
      </View>
    )
  })

  if (separateLeadingIcon) {
    return (
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 11,
          paddingRight: reserveActions ? 36 : 0,
        }}
      >
        {renderField('icon', false, true)}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>{lines}</View>
      </View>
    )
  }

  return (
    <View style={{ flex: 1, minWidth: 0, gap: 2, paddingRight: reserveActions ? 36 : 0 }}>
      {lines}
    </View>
  )
}
