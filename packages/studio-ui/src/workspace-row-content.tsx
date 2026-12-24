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
      dimmed?: boolean
      /** Keep the icon beside a project name when it tells a folder from a branch. */
      keepIcon?: boolean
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

// Secondary metadata keeps 4.5:1 text contrast in both modes.
const quietText = 'text-muted-foreground/90 dark:text-muted-foreground/72'

export function WorkspaceRowContent({
  layout,
  values,
  className,
}: {
  layout: WorkspaceRowLayout
  values: WorkspaceRowValues
  className?: string
}) {
  const iconValue = values.icon
  const hasLeadingIcon =
    layout.lines.top[0] === 'icon' &&
    !!iconValue &&
    !!(iconValue.text || iconValue.icon || iconValue.content)
  const renderField = (
    item: WorkspaceRowField,
    reserveLabelSpace: boolean,
    extraClassName?: string,
    previous?: WorkspaceRowField,
  ) => {
    const value = values[item]
    if (!value || !(value.text || value.time || value.icon || value.content)) return null
    const iconOnly = layout.iconOnly.includes(item) && !!value.icon
    const text = item === 'status' && layout.statusFormat === 'icon-time' ? '' : value.text
    const separatedByDot =
      item === 'branch' && !iconOnly && previous === 'project' && !value.keepIcon && !!text
    return (
      <span
        key={item}
        data-row-field={item}
        title={value.label ?? value.text}
        aria-label={value.label ?? (iconOnly ? value.text : undefined)}
        className={cn(
          'inline-flex min-w-0 items-center gap-1 text-[11px] leading-[15px]',
          !(item === 'title' || (item === 'project' && !iconOnly && !value.dimmed)) && quietText,
          item === 'title' &&
            'min-w-8 flex-1 text-[13px] font-medium leading-[18px] tracking-[-0.01em] text-foreground',
          item === 'project' &&
            !iconOnly &&
            (value.dimmed
              ? 'max-w-[58%] shrink-0'
              : 'max-w-[58%] shrink-0 font-medium text-muted-foreground'),
          item === 'branch' && !iconOnly && 'min-w-8',
          iconOnly &&
            quietIconFields.has(item) &&
            'opacity-80 transition-opacity group-hover:opacity-100 group-hover/task:opacity-100 group-focus-within:opacity-100',
          (iconOnly ||
            item === 'icon' ||
            item === 'pulls' ||
            item === 'terminals' ||
            item === 'subthreads') &&
            'shrink-0',
          !iconOnly && item !== 'icon' && 'overflow-hidden',
          reserveLabelSpace &&
            item !== 'title' &&
            value.text &&
            !iconOnly &&
            (value.icon ? 'min-w-7' : 'min-w-4'),
          extraClassName,
        )}
      >
        {separatedByDot && <span aria-hidden="true">·</span>}
        {!value.content && !separatedByDot && value.icon}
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
    let previous: WorkspaceRowField | undefined
    const children = items.map((item) => {
      if (isWorkspaceRowSpacer(item)) {
        previous = undefined
        return <span key={item} aria-hidden className="min-w-1 grow" />
      }
      const field = renderField(item, reserveLabelSpace, undefined, previous)
      if (field) previous = item
      return field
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
            (items.includes('title') && layout.titleLines === 2 ? 'min-h-9' : 'min-h-5'),
        )}
      >
        {children}
      </span>
    )
  })

  if (separateLeadingIcon) {
    return (
      <span
        className={cn('flex w-full min-w-0 flex-1 items-center gap-2.5', className)}
        data-custom-row
      >
        {renderField('icon', false, 'self-center')}
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">{lines}</span>
      </span>
    )
  }

  return (
    <span
      className={cn('flex w-full min-w-0 flex-1 flex-col justify-center gap-0.5', className)}
      data-custom-row
    >
      {lines}
    </span>
  )
}
