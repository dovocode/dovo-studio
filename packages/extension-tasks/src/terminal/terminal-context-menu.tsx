import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ReactNode } from 'react'
import {
  formatTerminalErrorForAgent,
  terminalScreenSchema,
  type RuntimeOverview,
  type TerminalInfo,
} from '@dovo/protocol'
import { useWorkspaceLiveRef } from '../workspace-selector'
import { ContextMenu } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  ArrowUpRight,
  Columns2,
  Copy,
  Folder,
  Pencil,
  Plus,
  Rows2,
  Sparkles,
  X,
} from 'lucide-react'
import { TerminalRename } from './terminal-rename'
import type { TerminalPaneCommand } from './terminal-pane'

export type TerminalContextActions = {
  owner: Pick<RuntimeOverview, 'profile' | 'connected' | 'snapshot'>
  session: TerminalInfo
  onError: (message: string) => void
  onNew: () => void
  onCommand: (action: TerminalPaneCommand['action']) => void
}
const itemClass =
  'flex cursor-default items-center gap-2 rounded-lg px-2.5 py-2 text-xs outline-none data-[highlighted]:bg-accent/65 data-[disabled]:pointer-events-none data-[disabled]:opacity-40 [&>svg]:size-3.5 [&>svg]:shrink-0'

/** Session commands shared by Unified and the Terminals sidebar. Text actions stay in the PTY. */
export function TerminalContextMenu({
  owner,
  session,
  onError,
  onNew,
  onCommand,
  onOpen,
  selected,
  disabled,
  lifecycle,
  children,
}: TerminalContextActions & {
  onOpen: () => void
  selected: boolean
  disabled: boolean
  lifecycle: ReactNode
  children: ReactNode
}) {
  const uiText = useInterfaceText()
  const workspaceRef = useWorkspaceLiveRef()

  const blocked = disabled || !owner.connected
  const copy = (text: string) =>
    void copyTextToClipboard(text).catch((cause: unknown) => onError(String(cause)))
  const copyForAgentFix = () => {
    const fallback = formatTerminalErrorForAgent(
      session.exited
        ? `Terminal "${session.title}" exited with code ${session.exitCode ?? 'non-zero'}.`
        : `Terminal "${session.title}" in ${session.directory ?? 'workspace'}.`,
      session.title,
    )
    if (!owner.connected || !owner.snapshot?.terminalScreenSupported) {
      copy(fallback)
      return
    }
    void workspaceRef.current
      .readRuntime(
        owner.profile,
        '/api/terminals/screen',
        { id: session.id, lines: 80 },
        terminalScreenSchema,
        'POST',
      )
      .then((screen) => {
        const lines = screen.text
          .split('\n')
          .map((line) => line.trimEnd())
          .filter((line, index, all) => line.length > 0 || index < all.length - 1)
        const tail = lines.slice(-40).join('\n').trim()
        const header = session.exited
          ? `Terminal "${session.title}" exited with code ${session.exitCode ?? 'non-zero'}.`
          : `Recent output from terminal "${session.title}" (${session.directory ?? 'workspace'}):`
        copy(formatTerminalErrorForAgent(tail ? `${header}\n\n${tail}` : header, session.title))
      })
      .catch(() => copy(fallback))
  }
  const directory = session.directory
  return (
    <TerminalRename owner={owner} session={session} onError={onError}>
      {(rename) => (
        <ContextMenu.Root>
          <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
          <ContextMenu.Content
            className="studio-menu-surface studio-row-menu z-50 max-h-[var(--available-height)] min-w-56 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
            collisionPadding={8}
          >
            <ContextMenu.Label className="max-w-64 truncate px-2.5 py-1.5 text-xs text-muted-foreground">
              {session.title}
            </ContextMenu.Label>
            {!selected && (
              <ContextMenu.Item className={itemClass} disabled={disabled} onSelect={onOpen}>
                <ArrowUpRight />
                {uiText('Open')}
              </ContextMenu.Item>
            )}
            <ContextMenu.Item className={itemClass} disabled={blocked} onSelect={rename}>
              <Pencil />
              Rename…
            </ContextMenu.Item>
            {lifecycle}
            <ContextMenu.Separator className="my-1 h-px bg-border/70" />
            <ContextMenu.Item
              className={itemClass}
              disabled={blocked || session.exited}
              onSelect={() => onCommand('split-columns')}
            >
              <Columns2 />
              Split left/right
            </ContextMenu.Item>
            <ContextMenu.Item
              className={itemClass}
              disabled={blocked || session.exited}
              onSelect={() => onCommand('split-rows')}
            >
              <Rows2 />
              Split top/bottom
            </ContextMenu.Item>
            <ContextMenu.Item
              className={itemClass}
              disabled={blocked}
              onSelect={() => onCommand('duplicate-cwd')}
            >
              <Copy />
              Duplicate in current directory
            </ContextMenu.Item>
            <ContextMenu.Item className={itemClass} onSelect={onNew}>
              <Plus />
              New terminal
            </ContextMenu.Item>
            <ContextMenu.Item className={itemClass} onSelect={copyForAgentFix}>
              <Sparkles />
              Copy for Agent fix
            </ContextMenu.Item>
            <ContextMenu.Separator className="my-1 h-px bg-border/70" />
            {directory && (
              <ContextMenu.Item className={itemClass} onSelect={() => copy(directory)}>
                <Folder />
                Copy working directory
              </ContextMenu.Item>
            )}
            <ContextMenu.Item className={itemClass} onSelect={() => copy(session.id)}>
              <Copy /> Copy terminal ID
            </ContextMenu.Item>
            <ContextMenu.Separator className="my-1 h-px bg-border/70" />
            <ContextMenu.Item
              className={`${itemClass} text-destructive`}
              disabled={blocked}
              onSelect={() => onCommand('close')}
            >
              <X />
              Close terminal…
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Root>
      )}
    </TerminalRename>
  )
}
