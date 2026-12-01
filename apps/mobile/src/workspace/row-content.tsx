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
    }
  >
>

export function WorkspaceRowContent({
  layout,
  values,
  reserveActions = false,
}: {
  layout: WorkspaceRowLayout
  values: WorkspaceRowValues
  reserveActions?: boolean
}) {
  const { colors } = useTheme()
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 2, paddingRight: reserveActions ? 36 : 0 }}>
      {(['top', 'middle', 'bottom'] as const).map((line) => {
        const items = layout.lines[line]
        if (!items.length) return null
        const reserveLabelSpace = items.includes('title') && items.length <= 5
        const children = items.map((item) => {
          if (isWorkspaceRowSpacer(item)) return <View key={item} style={{ flexGrow: 1 }} />
          const value = values[item]
          if (!value || !(value.text || value.icon || value.content)) return null
          const title = item === 'title'
          const iconOnly = layout.iconOnly.includes(item) && !!value.icon
          const text = item === 'status' && layout.statusFormat === 'icon-time' ? '' : value.text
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
                flexDirection: 'row',
                alignItems: 'center',
                gap: 3,
                flex: title ? 1 : undefined,
                flexShrink: iconOnly || item === 'icon' || item === 'pulls' ? 0 : 1,
              }}
            >
              {!value.content && value.icon}
              {iconOnly
                ? value.content && value.icon
                : (value.content ??
                  (text && (
                    <Text
                      numberOfLines={title ? layout.titleLines : 1}
                      style={{
                        flexShrink: 1,
                        color: title ? colors.text : colors.muted,
                        fontSize: title ? 15 : 11,
                        fontWeight: title ? '500' : '400',
                      }}
                    >
                      {text}
                    </Text>
                  )))}
              {value.time && (
                <Text
                  numberOfLines={1}
                  style={{ color: colors.muted, fontSize: 11, fontVariant: ['tabular-nums'] }}
                >
                  {text ? `· ${value.time}` : value.time}
                </Text>
              )}
            </View>
          )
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
              gap: 4,
              minHeight:
                layout.height === 'uniform'
                  ? items.includes('title') && layout.titleLines === 2
                    ? 42
                    : 24
                  : undefined,
            }}
          >
            {children}
          </View>
        )
      })}
    </View>
  )
}
