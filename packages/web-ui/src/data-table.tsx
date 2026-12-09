'use client'

import * as React from 'react'

import { cn } from './utils.js'

const DataTable = React.forwardRef<HTMLTableElement, React.TableHTMLAttributes<HTMLTableElement>>(
  ({ className, ...props }, ref) => (
    <div
      data-slot="data-table-container"
      className="relative w-full min-w-0 overflow-x-auto rounded-[var(--radius-card)] border border-border-default bg-[var(--surface-module-effective)]"
    >
      <table
        ref={ref}
        data-slot="data-table"
        className={cn(
          'w-full border-collapse text-left text-[length:var(--type-body-ui-size)] text-ink-primary',
          className,
        )}
        {...props}
      />
    </div>
  ),
)
DataTable.displayName = 'DataTable'

const DataTableHeader = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <thead
    ref={ref}
    data-slot="data-table-header"
    className={cn(
      'sticky top-0 z-[var(--z-sticky)] bg-[var(--surface-raised-effective)] border-b border-border-default',
      className,
    )}
    {...props}
  />
))
DataTableHeader.displayName = 'DataTableHeader'

const DataTableBody = React.forwardRef<
  HTMLTableSectionElement,
  React.HTMLAttributes<HTMLTableSectionElement>
>(({ className, ...props }, ref) => (
  <tbody
    ref={ref}
    data-slot="data-table-body"
    className={cn('[&_tr:last-child]:border-b-0', className)}
    {...props}
  />
))
DataTableBody.displayName = 'DataTableBody'

const DataTableRow = React.forwardRef<
  HTMLTableRowElement,
  React.HTMLAttributes<HTMLTableRowElement> & { selected?: boolean }
>(({ className, selected, ...props }, ref) => (
  <tr
    ref={ref}
    data-slot="data-table-row"
    data-selected={selected ? 'true' : undefined}
    className={cn(
      'h-[var(--table-row-h)] border-b border-border-hairline transition-colors duration-[var(--motion-instant)] hover:bg-control-hover data-[selected=true]:bg-surface-selection focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-[-2px] focus-visible:outline-border-focus',
      className,
    )}
    {...props}
  />
))
DataTableRow.displayName = 'DataTableRow'

const DataTableHead = React.forwardRef<
  HTMLTableCellElement,
  React.ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }
>(({ className, numeric, ...props }, ref) => (
  <th
    ref={ref}
    data-slot="data-table-head"
    className={cn(
      'h-[var(--table-header-h)] px-3 text-[length:var(--type-caption-meta-size)] font-semibold text-ink-secondary whitespace-nowrap',
      numeric && 'text-right tabular-nums',
      className,
    )}
    {...props}
  />
))
DataTableHead.displayName = 'DataTableHead'

const DataTableCell = React.forwardRef<
  HTMLTableCellElement,
  React.TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }
>(({ className, numeric, ...props }, ref) => (
  <td
    ref={ref}
    data-slot="data-table-cell"
    className={cn(
      'px-3 py-1.5 align-middle text-ink-primary',
      numeric && 'text-right font-mono text-xs tabular-nums',
      className,
    )}
    {...props}
  />
))
DataTableCell.displayName = 'DataTableCell'

export { DataTable, DataTableHeader, DataTableBody, DataTableRow, DataTableHead, DataTableCell }
