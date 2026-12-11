import { Check, ChevronDown, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useConfirmation, type useStudioSourcePolicy } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, DropdownMenu } from '@dovo/studio-ui'

const accessMenuContent =
  'studio-menu-surface z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-48 overflow-auto border p-1'
const accessMenuItem =
  'flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs outline-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50'

export function ExtensionSourceAccess({
  policy,
  title,
  app = false,
  menu = false,
}: {
  policy: ReturnType<typeof useStudioSourcePolicy>
  title: string
  app?: boolean
  menu?: boolean
}) {
  const uiText = useInterfaceText()
  const confirm = useConfirmation(title)
  const current = policy.policy
  const allow = async (access: 'session' | 'persistent') => {
    if (
      await confirm({
        title: uiText(app ? 'Allow MCP App tool access?' : 'Allow extension tool access?'),
        description: uiText(
          app
            ? 'Allow this MCP App to use its server tools? These tools can make changes.'
            : 'Allow this extension to use the selected MCP tool?',
        ),
        details: title,
        confirmLabel: uiText(access === 'persistent' ? 'Always allow' : 'Allow for session'),
      })
    )
      void policy.save({ access, autoLoad: current?.autoLoad ?? false })
  }
  if (menu) {
    if (!current) return null
    const granted = current.access !== 'off'
    const label =
      current.access === 'persistent'
        ? current.autoLoad
          ? 'Auto-load'
          : 'Allowed'
        : current.access === 'session'
          ? 'Session'
          : 'Access'
    return (
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={policy.saving}
            aria-label={uiText('Extension access')}
            className="h-6 gap-1 px-2 text-[11px] font-medium text-ink-secondary hover:text-ink-primary"
          >
            {granted ? (
              <ShieldCheck className="size-3 text-status-success" aria-hidden="true" />
            ) : (
              <ShieldAlert className="size-3 text-ink-tertiary" aria-hidden="true" />
            )}
            <span>{label}</span>
            <ChevronDown className="size-3 text-ink-tertiary" aria-hidden="true" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={accessMenuContent} align="end" sideOffset={6}>
            <DropdownMenu.Item
              className={accessMenuItem}
              disabled={policy.saving || current.access === 'session'}
              onSelect={() => void allow('session')}
            >
              <span>{uiText('Allow for session')}</span>
              {current.access === 'session' && <Check className="size-3 text-ink-accent" />}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={accessMenuItem}
              disabled={policy.saving || current.access === 'persistent'}
              onSelect={() => void allow('persistent')}
            >
              <span>{uiText('Always allow')}</span>
              {current.access === 'persistent' && <Check className="size-3 text-ink-accent" />}
            </DropdownMenu.Item>
            {granted && (
              <>
                <DropdownMenu.Item
                  className={accessMenuItem}
                  disabled={policy.saving}
                  onSelect={() => void policy.save({ ...current, autoLoad: !current.autoLoad })}
                >
                  <span>{uiText(current.autoLoad ? 'Disable load on open' : 'Load on open')}</span>
                  {current.autoLoad && <Check className="size-3 text-ink-accent" />}
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item
                  className={`${accessMenuItem} text-destructive`}
                  disabled={policy.saving}
                  onSelect={() => void policy.save({ access: 'off', autoLoad: false })}
                >
                  <span>{uiText('Revoke access')}</span>
                </DropdownMenu.Item>
              </>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    )
  }
  return (
    <div className="space-y-1">
      {current && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={policy.saving || current.access === 'session'}
            onClick={() => allow('session')}
          >
            {uiText('Allow for session')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={policy.saving || current.access === 'persistent'}
            onClick={() => allow('persistent')}
          >
            {uiText('Always allow')}
          </Button>
          {current.access !== 'off' && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={policy.saving}
                onClick={() => void policy.save({ access: 'off', autoLoad: false })}
              >
                {uiText('Revoke access')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={policy.saving}
                aria-pressed={current.autoLoad}
                onClick={() => void policy.save({ ...current, autoLoad: !current.autoLoad })}
              >
                {uiText(current.autoLoad ? 'Disable load on open' : 'Load on open')}
              </Button>
            </>
          )}
        </div>
      )}
      {policy.error && (
        <p role="alert" className="text-destructive">
          {policy.error}
        </p>
      )}
    </div>
  )
}
