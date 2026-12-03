import type { ReactNode } from 'react'
import {
  isWorkspaceRowSpacer,
  type WorkspaceRowField,
  type WorkspaceRowLayout,
} from '@dovo/protocol'
import { cn } from './lib/utils'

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
  className,
}: {
  layout: WorkspaceRowLayout
  values: WorkspaceRowValues
  className?: string
}) {
  return (
    <span
      className={cn('flex w-full min-w-0 flex-1 flex-col justify-center gap-0.5', className)}
      data-custom-row
    >
      {(['top', 'middle', 'bottom'] as const).map((line) => {
        const items = layout.lines[line]
        if (!items.length) return null
        const reserveLabelSpace = items.includes('title') && items.length <= 5
        const children = items.map((item) => {
          if (isWorkspaceRowSpacer(item))
            return <span key={item} aria-hidden className="min-w-1 grow" />
          const value = values[item]
          if (!value || !(value.text || value.icon || value.content)) return null
          const iconOnly = layout.iconOnly.includes(item) && !!value.icon
          const text = item === 'status' && layout.statusFormat === 'icon-time' ? '' : value.text
          return (
            <span
              key={item}
              data-row-field={item}
              title={value.label ?? value.text}
              aria-label={value.label ?? (iconOnly ? value.text : undefined)}
              className={cn(
                'inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground',
                item === 'title' && 'min-w-8 flex-1 text-sm font-medium text-foreground',
                item === 'project' && !iconOnly && 'max-w-[44%] shrink-0',
                (iconOnly || item === 'icon' || item === 'pulls') && 'shrink-0',
                !iconOnly && item !== 'icon' && 'overflow-hidden',
                reserveLabelSpace &&
                  item !== 'title' &&
                  value.text &&
                  !iconOnly &&
                  (value.icon ? 'min-w-7' : 'min-w-4'),
              )}
            >
              {!value.content && value.icon}
              {iconOnly
                ? value.content && value.icon
                : (value.content ??
                  (text && (
                    <span
                      className={
                        item === 'title' && layout.titleLines === 2
                          ? 'line-clamp-2 [overflow-wrap:anywhere]'
                          : 'truncate'
                      }
                    >
                      {text}
                    </span>
                  )))}
              {value.time && (
                <span className="shrink-0 whitespace-nowrap tabular-nums">
                  {text ? `· ${value.time}` : value.time}
                </span>
              )}
            </span>
          )
        })
        if (
          layout.height === 'fit' &&
          !children.some((child, index) => child && !isWorkspaceRowSpacer(items[index]))
        )
          return null
        return (
          <span
            key={line}
            data-row-line={line}
            className={cn(
              'flex min-w-0 items-center gap-1',
              layout.height === 'uniform' &&
                (items.includes('title') && layout.titleLines === 2 ? 'min-h-10' : 'min-h-6'),
            )}
          >
            {children}
          </span>
        )
      })}
    </span>
  )
}
