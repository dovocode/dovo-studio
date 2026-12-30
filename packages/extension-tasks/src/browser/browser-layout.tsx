import {
  useEffect,
  useRef,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import type { BrowserTabCategory } from '@dovo/protocol'
import {
  useStudioHost,
  useWorkspaceSelector,
  WorkspaceScope,
  type useWorkspace,
} from '@dovo/studio-core'
import { IconButton, SidebarHeader, useNavigationSidebar } from '@dovo/studio-ui'
import { FloatingPreview, type PreviewPlacement } from '../detail/floating-preview'
import { ResizableSidebar } from '../detail/resizable-sidebar'
import { onNativeBrowserBackgroundClick } from './native-browser-layout'

export type BrowserPreviewBackground = {
  title: string
  url: string
  image?: string
}

const selectRuntimes = (value: ReturnType<typeof useWorkspace>) => value.runtimes

export function BrowserOwner({
  shared,
  runtimeId,
  children,
}: {
  shared: boolean
  runtimeId?: string
  children: ReactNode
}) {
  const runtimes = useWorkspaceSelector(selectRuntimes)
  if (!shared) return children
  const owner = runtimes.find((entry) => entry.profile.id === runtimeId)
  if (!owner)
    return (
      <p role="status" className="p-4 text-sm text-muted-foreground">
        This tab’s computer is no longer paired.
      </p>
    )
  return <WorkspaceScope profile={owner.profile}>{children}</WorkspaceScope>
}

export function BrowserTabGroup({
  category,
  count,
  open,
  bottom,
  onToggle,
  children,
}: {
  category: BrowserTabCategory
  count: number
  open: boolean
  bottom: boolean
  onToggle: () => void
  children: ReactNode
}) {
  if (category === 'active')
    return (
      <div aria-label="Active browser tabs" className="studio-browser-active-tabs shrink-0 py-1">
        {children}
      </div>
    )
  return (
    <details
      className={`group studio-browser-tab-group studio-list-section mb-1 shrink-0 ${bottom ? 'mt-auto' : ''}`}
      data-section={category}
      open={open}
    >
      <summary
        className="studio-list-section-header"
        onClick={(event) => {
          event.preventDefault()
          onToggle()
        }}
      >
        <ChevronDown size={11} className="studio-list-section-chevron" aria-hidden="true" />
        <span className="studio-thread-section-dot" aria-hidden="true" />
        <span className="min-w-0 truncate">{category === 'snoozed' ? 'Snoozed' : 'Settled'}</span>
        <span className="tabular-nums opacity-60">{count}</span>
      </summary>
      {open && <div className="pt-1">{children}</div>}
    </details>
  )
}

export function BrowserLayout({
  standalone,
  header,
  sidebar,
  devices,
  hasPage,
  themeColor,
  themeTone,
  children,
  preview,
  threadPanel,
  editor,
  fileDrop,
}: {
  standalone: boolean
  header: ReactNode
  sidebar: ReactNode
  threadPanel?: ReactNode
  editor?: ReactNode
  fileDrop?: {
    active: boolean
    onDragEnter: (event: DragEvent<HTMLElement>) => void
    onDragOver: (event: DragEvent<HTMLElement>) => void
    onDragLeave: (event: DragEvent<HTMLElement>) => void
    onDrop: (event: DragEvent<HTMLElement>) => void
  }
  devices: boolean
  hasPage: boolean
  themeColor?: string | null
  themeTone?: 'light' | 'dark'
  children: ReactNode
  preview?: {
    key: string
    title: string
    placement: PreviewPlacement
    background: BrowserPreviewBackground | null
    backgroundRef: RefObject<HTMLButtonElement | null>
    onPlacementChange: (placement: PreviewPlacement) => void
    onClose: () => void
    onReturnToOpener: () => void
    onPromote: () => void
    promoteLabel: string
  }
}) {
  const sidebarState = useNavigationSidebar()
  const { browserWindowId, onBrowserPreviewInput } = useStudioHost()
  const collapsed = standalone && !browserWindowId && !!sidebarState?.collapsed
  const sectionRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const panel = sectionRef.current?.closest<HTMLElement>('.studio-thread-tools-panel')
    if (!panel) return
    if (themeColor && themeTone) {
      panel.style.setProperty('--studio-browser-theme-color', themeColor)
      panel.dataset.browserThemeTone = themeTone
    } else {
      panel.style.removeProperty('--studio-browser-theme-color')
      delete panel.dataset.browserThemeTone
    }
    return () => {
      panel.style.removeProperty('--studio-browser-theme-color')
      delete panel.dataset.browserThemeTone
    }
  }, [themeColor, themeTone])
  const currentPreview = useRef(preview)
  currentPreview.current = preview
  const previewKey = preview?.key
  useEffect(() => {
    const slot = currentPreview.current?.backgroundRef.current
    if (slot && previewKey)
      return onNativeBrowserBackgroundClick(
        slot,
        () => {
          if (currentPreview.current?.key === previewKey) currentPreview.current.onReturnToOpener()
        },
        previewKey,
        onBrowserPreviewInput,
      )
  }, [previewKey, onBrowserPreviewInput])
  const themeStyle =
    themeColor && themeTone
      ? ({ '--studio-browser-theme-color': themeColor } as CSSProperties)
      : undefined
  return (
    <section
      ref={sectionRef}
      className="@container/browser relative flex h-full min-h-0 min-w-0"
      data-browser-workspace={standalone || undefined}
      aria-label={devices ? 'Device previews' : 'Browser previews'}
      onDragEnter={fileDrop?.onDragEnter}
      onDragOver={fileDrop?.onDragOver}
      onDragLeave={fileDrop?.onDragLeave}
      onDrop={fileDrop?.onDrop}
    >
      {fileDrop?.active && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute inset-2 z-50 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/85 text-sm font-medium text-foreground backdrop-blur-xs"
        >
          Drop HTML, PDF, or image files to open in Browser
        </div>
      )}
      <SidebarHeader enabled={collapsed} />
      {!collapsed && sidebar}
      <div
        data-native-browser-layout
        className="@container/browser flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {header}
        <div
          className="studio-browser-work-pane @container/browser relative isolate flex min-h-0 min-w-0 flex-1 overflow-hidden"
          data-browser-viewport
          data-browser-page={hasPage || undefined}
          data-browser-theme-tone={themeStyle ? themeTone : undefined}
          style={themeStyle}
        >
          {preview && (
            <button
              ref={preview.backgroundRef}
              type="button"
              data-browser-preview-background
              aria-label="Return to opener"
              title={preview.background?.url || preview.background?.title}
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-left focus-visible:outline-2 focus-visible:outline-ring"
            >
              {preview.background?.image && (
                <img
                  alt=""
                  src={preview.background.image}
                  className="min-h-0 w-full flex-1 object-fill"
                />
              )}
            </button>
          )}
          <FloatingPreview
            title={preview ? 'Link' : 'Browser'}
            displayTitle={preview?.title}
            minimalFrame={!!preview}
            placement={preview?.placement ?? 'inline'}
            onPlacementChange={(placement) => preview?.onPlacementChange(placement)}
            onClose={preview?.onClose}
            expandedReturnPlacement={preview ? 'floating' : 'inline'}
            returnLabel="Back to tab"
            inlineClassName="min-w-0 flex-1"
            hideInlineHeader
            startCentered={!!preview}
            contained
            actions={
              preview && (
                <IconButton
                  label={preview.promoteLabel}
                  className="size-7 shrink-0"
                  onClick={preview.onPromote}
                >
                  <ArrowUpRight size={14} />
                </IconButton>
              )
            }
          >
            {children}
          </FloatingPreview>
        </div>
      </div>
      {threadPanel && (
        <ResizableSidebar
          preference="toolsSidebarWidth"
          side="right"
          label="Browser tab thread"
          maxFraction={0.6}
          maxWidth={640}
          className="z-20 @max-[800px]/browser:absolute @max-[800px]/browser:inset-0 @max-[800px]/browser:!w-full @max-[800px]/browser:!max-w-full"
        >
          {threadPanel}
        </ResizableSidebar>
      )}
      {editor}
    </section>
  )
}
