import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { SettingsPage, SettingsStorageInfo } from './settings-layout'
import { useEffect, useRef, type ReactNode } from 'react'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  useConfirmSettingsNavigation,
  useOptionalSettingsTarget,
  useRuntimeSources,
  WorkspaceScope,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { ChoicePicker } from './choice-picker'
import { Button } from './components/ui/button'

/** A settings page for one computer, with a picker like Codex's host selector. Pages list
 * every saved computer; a linked host takes precedence over the active one. */
export function HostSettingsPage({
  title,
  description,
  initialRuntimeId,
  children,
  localSettings,
  saveInfo,
}: {
  title: string
  description: string
  initialRuntimeId?: string
  children: ReactNode
  localSettings?: ReactNode
  saveInfo?: string
}) {
  const uiText = useInterfaceText()

  const sources = useRuntimeSources()
  const confirmNavigation = useConfirmSettingsNavigation()
  const settingsTarget = useOptionalSettingsTarget()
  const { activeRuntimeId, refreshRuntime } = useSelectedWorkspace((store) => ({
    activeRuntimeId: store.activeRuntimeId,
    refreshRuntime: store.refreshRuntime,
  }))
  const [chosen, setChosen] = useApplicationState(initialRuntimeId ?? '')
  const [refreshing, setRefreshing] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const generation = useRef(0)
  const setSettingsTarget = settingsTarget?.setTarget
  useEffect(() => {
    let active = true
    void (async () => {
      if (
        initialRuntimeId &&
        setSettingsTarget &&
        !(await setSettingsTarget({ environmentId: initialRuntimeId, projectId: '' }))
      )
        return
      if (active) setChosen(initialRuntimeId ?? '')
    })()
    return () => {
      active = false
    }
  }, [initialRuntimeId, setChosen, setSettingsTarget])
  const selectedId = initialRuntimeId ? chosen : settingsTarget?.target.environmentId || chosen
  const source = selectedId
    ? sources.find((entry) => entry.profile.id === selectedId)
    : (sources.find((entry) => entry.profile.id === activeRuntimeId) ?? sources[0])
  const missingSelection = !!selectedId && !source
  useEffect(() => {
    generation.current++
    setRefreshing(false)
    setError('')
    return () => {
      generation.current++
    }
  }, [source?.scope, setRefreshing, setError])
  const retry = async () => {
    if (!source || refreshing) return
    const current = generation.current
    setRefreshing(true)
    setError('')
    try {
      await refreshRuntime(source.profile)
    } catch (failure) {
      if (current === generation.current)
        setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (current === generation.current) setRefreshing(false)
    }
  }
  return (
    <SettingsPage
      title={title}
      description={description}
      beforeToolbar={localSettings}
      toolbar={
        (source || missingSelection) && (
          <div className="studio-settings-target">
            <div className="studio-settings-target-inner flex max-w-3xl flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <SettingsStorageInfo>
                  {source ? (
                    <span title={`Computer: ${source.name}`}>Computer: {source.name}</span>
                  ) : (
                    <span role="status">Selected computer unavailable</span>
                  )}
                  {source?.connected && saveInfo && (
                    <>
                      {' '}
                      · <span>{saveInfo}</span>
                    </>
                  )}
                </SettingsStorageInfo>
                {source && !source.connected && (
                  <span role="status" className="text-control leading-normal text-foreground/80">
                    {uiText('Offline · edits kept here')}
                  </span>
                )}
              </div>
              {(sources.length > 1 || (missingSelection && sources.length > 0)) && (
                <ChoicePicker
                  aria-label={uiText('Computer')}
                  className="w-48 min-w-0 max-w-full shrink-0"
                  value={source?.profile.id ?? selectedId}
                  disabled={refreshing}
                  onValueChange={async (value) => {
                    const current = ++generation.current
                    const accepted = settingsTarget
                      ? await settingsTarget.setTarget({
                          environmentId: value,
                          projectId:
                            settingsTarget.target.environmentId === value
                              ? settingsTarget.target.projectId
                              : '',
                        })
                      : await confirmNavigation()
                    if (accepted && current === generation.current) setChosen(value)
                  }}
                >
                  {missingSelection && (
                    <option value={selectedId}>{uiText('Unavailable computer')}</option>
                  )}
                  {sources.map((entry) => (
                    <option key={entry.profile.id} value={entry.profile.id}>
                      {entry.name}
                      {entry.connected ? '' : uiText(' · Offline')}
                    </option>
                  ))}
                </ChoicePicker>
              )}
            </div>
          </div>
        )
      }
    >
      {!source ? (
        <p className="text-control leading-normal text-foreground/80">
          {missingSelection && sources.length
            ? 'Choose a saved computer to change these settings.'
            : 'Connect a computer in Devices & runtime to change these settings.'}
        </p>
      ) : (
        <WorkspaceScope key={source.scope} profile={source.profile}>
          {!source.connected && (
            <div className="space-y-3">
              <p role="status" className="text-control leading-normal text-foreground/80">
                {source.name} is offline. Your unsaved edits are kept here. Reconnect to save
                changes.
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={refreshing}
                onClick={() => void retry()}
              >
                {refreshing ? uiText('Connecting…') : 'Retry connection'}
              </Button>
              {error && (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
          )}
          {children}
        </WorkspaceScope>
      )}
    </SettingsPage>
  )
}
