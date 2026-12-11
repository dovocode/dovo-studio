import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ComponentProps, ReactNode } from 'react'
import { FolderOpen, Globe2 } from 'lucide-react'
import { Button, ComposerSurface, ComposerSubmit, ComposerWorkspaceBar } from '@dovo/studio-ui'
import { StartupHeading } from '../task-creation/startup-heading'
import { BrowserAddressInput } from './browser-address-input'

export function BrowserStarter({
  address,
  controls,
  busy,
  onOpenLocalFile,
}: {
  address: ComponentProps<typeof BrowserAddressInput>
  controls: ReactNode
  busy: boolean
  onOpenLocalFile?: () => void
}) {
  const uiText = useInterfaceText()

  return (
    <div
      className="startup-draft flex h-full min-h-0 w-full flex-col overflow-y-auto"
      data-browser-starter
    >
      <StartupHeading heading="Where would you like to go?" />
      <div className="mb-auto w-full shrink-0 pb-8">
        <div className="task-composer">
          <ComposerSurface
            aria-label="New browser page"
            className="overflow-visible"
            controls={
              <span className="inline-flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
                <Globe2 className="size-3.5" />
                {uiText('Browser')}
              </span>
            }
            actions={
              <ComposerSubmit
                aria-label="Open browser"
                title="Open browser"
                busy={busy}
                disabled={busy || address.disabled || !address.value.trim()}
              />
            }
            onSubmit={(event) => {
              event.preventDefault()
              address.onNavigate(address.value, false)
            }}
          >
            <div data-composer-input className="relative flex min-h-14 items-center px-3 py-3">
              <BrowserAddressInput {...address} suggestOnFocus={false} />
              {onOpenLocalFile && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1.5 rounded-full px-2.5 text-xs font-normal text-muted-foreground/80 hover:text-foreground"
                  onClick={onOpenLocalFile}
                  disabled={busy || address.disabled}
                >
                  <FolderOpen className="size-3" />
                  Open local file…
                </Button>
              )}
            </div>
            {onOpenLocalFile && (
              <p className="mt-2 text-center text-[11px] text-muted-foreground/70">
                Drop an HTML, PDF, or image file anywhere in Browser to open it.
              </p>
            )}
          </ComposerSurface>
          <ComposerWorkspaceBar>{controls}</ComposerWorkspaceBar>
          <div
            className="mx-auto mt-3 flex max-w-[var(--chat-max)] flex-wrap justify-center gap-1.5"
            aria-label="Development servers"
          >
            {['localhost:3000', 'localhost:5173'].map((value) => (
              <Button
                key={value}
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 rounded-full px-2.5 text-xs font-normal text-muted-foreground/80 hover:text-foreground"
                onClick={() => address.onNavigate(value, false)}
                disabled={busy || address.disabled}
              >
                <Globe2 className="size-3" />
                {value}
              </Button>
            ))}
            {onOpenLocalFile && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 rounded-full px-2.5 text-xs font-normal text-muted-foreground/80 hover:text-foreground"
                onClick={onOpenLocalFile}
                disabled={busy || address.disabled}
              >
                <FolderOpen className="size-3" />
                Open local file…
              </Button>
            )}
          </div>
          {onOpenLocalFile && (
            <p className="mt-2 text-center text-[11px] text-muted-foreground/70">
              Drop an HTML, PDF, or image file anywhere in Browser to open it.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
