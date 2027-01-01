import type { ReactNode } from 'react'
import {
  isWorkspaceRowSpacer,
  type WorkspaceRowField,
  type WorkspaceRowItem,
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
    hasSpacer: boolean,
    extraClassName?: string,
    previous?: WorkspaceRowField,
  ) => {
    const value = values[item]
    if (!value || !(value.text || value.time || value.icon || value.content)) return null
    const iconOnly = layout.iconOnly.includes(item) && !!value.icon
    const text = item === 'status' && layout.statusFormat === 'icon-time' ? '' : value.text
    const separatedByDot =
      item === 'branch' && !iconOnly && previous === 'project' && !value.keepIcon && !!text
    const keepWhole =
      iconOnly ||
      item === 'icon' ||
      item === 'pulls' ||
      item === 'terminals' ||
      item === 'subthreads' ||
      item === 'subagents' ||
      (item === 'status' && layout.statusFormat === 'icon-time')
    return (
      <span
        key={item}
        data-row-field={item}
        title={value.label ?? value.text}
        aria-label={value.label ?? (iconOnly ? value.text : undefined)}
        className={cn(
          'inline-flex min-w-0 items-center gap-1 text-micro leading-[15px]',
          !(item === 'title' || (item === 'project' && !iconOnly && !value.dimmed)) && quietText,
          item === 'title' &&
            cn(
              'min-w-8 text-control font-medium leading-[18px] tracking-[-0.01em] text-foreground',
              hasSpacer ? 'shrink' : 'flex-1',
            ),
          item === 'project' && !iconOnly && !value.dimmed && 'font-medium text-muted-foreground',
          iconOnly &&
            quietIconFields.has(item) &&
            'opacity-80 transition-opacity group-hover:opacity-100 group-hover/task:opacity-100 group-focus-within:opacity-100',
          keepWhole && 'shrink-0',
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
    const visibleItems: WorkspaceRowItem[] = []
    for (const item of items) {
      if (isWorkspaceRowSpacer(item)) {
        if (!visibleItems.length || !isWorkspaceRowSpacer(visibleItems[visibleItems.length - 1]!)) {
          visibleItems.push(item)
        }
        continue
      }
      const value = values[item]
      if (!value || !(value.text || value.time || value.icon || value.content)) continue
      visibleItems.push(item)
    }
    while (visibleItems.length && isWorkspaceRowSpacer(visibleItems[visibleItems.length - 1]!)) {
      visibleItems.pop()
    }
    if (layout.height === 'fit' && !visibleItems.length) return null
    const reserveLabelSpace = items.includes('title') && items.length <= 5
    const hasSpacer = visibleItems.some(isWorkspaceRowSpacer)
    let previous: WorkspaceRowField | undefined
    const children: ReactNode[] = []
    for (let index = 0; index < visibleItems.length; index++) {
      const item = visibleItems[index]!
      if (isWorkspaceRowSpacer(item)) {
        previous = undefined
        children.push(<span key={item} aria-hidden className="min-w-0 flex-1" />)
        continue
      }
      const next = visibleItems[index + 1]
      if (item === 'project' && next === 'branch') {
        const projectValue = values.project
        const branchValue = values.branch
        const projectPlain =
          !!projectValue?.text &&
          !projectValue.content &&
          !projectValue.icon &&
          !projectValue.time &&
          !layout.iconOnly.includes('project')
        const branchPlain =
          !!branchValue?.text &&
          !branchValue.content &&
          !branchValue.time &&
          !branchValue.keepIcon &&
          !layout.iconOnly.includes('branch')
        if (projectPlain && branchPlain) {
          children.push(
            <span
              key="project-branch"
              data-row-pair="project-branch"
              className={cn('block min-w-0 shrink truncate text-micro leading-[15px]', quietText)}
            >
              <span
                data-row-field="project"
                aria-label={projectValue.label}
                className={cn(!projectValue.dimmed && 'font-medium text-muted-foreground')}
              >
                {projectValue.text}
              </span>
              <span aria-hidden="true"> · </span>
              <span data-row-field="branch" aria-label={branchValue.label}>
                {branchValue.text}
              </span>
            </span>,
          )
          previous = 'branch'
          index++
          continue
        }
      }
      const field = renderField(item, reserveLabelSpace, hasSpacer, undefined, previous)
      if (field) {
        previous = item
        children.push(field)
      }
    }
    return (
      <span
        key={line}
        data-row-line={line}
        className={cn(
          'flex w-full min-w-0 items-center gap-1 overflow-hidden',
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
        {renderField('icon', false, false, 'self-center')}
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
