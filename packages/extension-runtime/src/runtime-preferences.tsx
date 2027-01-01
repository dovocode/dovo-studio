import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Effect, Schema } from 'effect'
import { SlidersHorizontal, WandSparkles } from 'lucide-react'
import {
  studioToolSettings,
  studioPeerAccessSetting,
  normalizeBranchPrefix,
  runtimePreferencesSchema,
  runtimeReachability,
  preferenceSaveInput,
  taskModelSelectionSchema,
  artifactRetentionChoices,
  artifactRetentionSchema,
  decode,
  mutableArray,
  mutableStruct,
  DIAGNOSTIC_RETENTION_DAYS,
} from '@dovo/protocol'
import {
  clientTaskScope,
  useSettingsDraft,
  useStudioHost,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { LifecycleLink } from './lifecycle-link'
import { PreferenceLayers } from './computer-settings/preference-layers'
import { WorkspacePowerToolsSettings } from './power-tools-settings'
import { useSelectedWorkspace, useSelectedWorkspaceExact } from './workspace-selector'
import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingRow,
  SettingsGroup,
  Toggle,
  Button,
} from '@dovo/studio-ui'

type Preferences = typeof runtimePreferencesSchema.Type

export const mcpPoolStatsSchema = mutableStruct({
  pools: mutableArray(
    mutableStruct({
      poolKey: Schema.String,
      serverId: Schema.String,
      activeThreads: Schema.Number,
      lastUsedAt: Schema.Number,
    }),
  ),
})

export type McpPoolStat = (typeof mcpPoolStatsSchema.Type)['pools'][number]

export function formatMcpPoolSummary(pools: readonly McpPoolStat[]): string {
  if (!pools.length) return ''
  let pooledCount = 0
  let isolatedCount = 0
  let activeThreads = 0
  for (const pool of pools) {
    if (pool.poolKey.startsWith('isolated:')) isolatedCount += 1
    else pooledCount += 1
    activeThreads += pool.activeThreads
  }
  const parts: string[] = []
  if (pooledCount > 0) {
    parts.push(`${pooledCount} pooled ${pooledCount === 1 ? 'connection' : 'connections'}`)
  }
  if (isolatedCount > 0) {
    parts.push(`${isolatedCount} isolated ${isolatedCount === 1 ? 'connection' : 'connections'}`)
  }
  if (!parts.length) return ''
  return `${parts.join(', ')} across ${activeThreads} ${activeThreads === 1 ? 'thread' : 'threads'}.`
}

function selectPreferencesRequest(store: WorkspaceContextValue) {
  return {
    requestEffect: store.requestEffect,
    connected: store.connected,
    compare: store.snapshot?.preferenceCompareSupported,
  }
}

function selectRunningTaskCapabilities(store: WorkspaceContextValue) {
  return {
    webRulesSupported: store.snapshot?.allowWebRequests !== undefined,
    promptSuggestionsSupported: store.snapshot?.promptSuggestionsEnabled !== undefined,
    smartModelSelectionSupported: store.snapshot?.smartModelSelectionEnabled !== undefined,
    autoProjectSelectionSupported: store.snapshot?.autoProjectSelectionEnabled !== undefined,
    compactAgentToolsSupported: store.snapshot?.compactAgentToolsSupported === true,
    mcpConnectionPoolingSupported: store.snapshot?.mcpConnectionPoolingSupported === true,
    lazySubdirInstructionsSupported: store.snapshot?.lazySubdirInstructionsSupported === true,
    otlpExportSupported: store.snapshot?.otlpExportSupported === true,
  }
}

function selectPullRequestPreferencesWorkspace(store: WorkspaceContextValue) {
  return {
    runtimeRegistry: store.runtimeRegistry,
    githubEventStreamsSupported: store.snapshot?.githubEventStreamsSupported === true,
  }
}

const selectFreezeProfilesSupported = (store: WorkspaceContextValue) =>
  store.snapshot?.freezeProfilesSupported === true

function selectWorktreeCapabilities(store: WorkspaceContextValue) {
  return {
    worktreeCowSupported: store.snapshot?.worktreeCowSupported === true,
    worktreeCopyOnWriteSupported: store.snapshot?.worktreeCopyOnWriteSupported === true,
    worktreeCowStatus: store.snapshot?.worktreeCowStatus,
  }
}

const selectStudioPeerRegistrationEnabled = (store: WorkspaceContextValue) =>
  store.snapshot?.studioPeerRegistrationEnabled

function selectRemoteDesktopSupport(store: WorkspaceContextValue) {
  return {
    supported: store.snapshot?.remoteDesktopEnabled !== undefined,
    loaded: store.connected && !!store.snapshot,
    reachability: runtimeReachability({ connected: store.connected, error: store.syncError }),
  }
}

/** Loads and saves the computer's own preferences; saves send only the changed fields. */
function useRuntimePreferences(onSaved?: () => void) {
  const { requestEffect, connected, compare } = useSelectedWorkspace(selectPreferencesRequest)
  const [value, setValue] = useApplicationState<Preferences | null>(null)
  const [loading, setLoading] = useApplicationState(true)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const generation = useRef(0)
  const saving = useRef(false)
  useEffect(() => {
    const version = ++generation.current
    saving.current = false
    setBusy(false)
    setLoading(connected)
    setError('')
    if (!connected) return
    const scope = clientTaskScope()
    void scope.run(
      requestEffect('/api/runtime/preferences/read', {}, runtimePreferencesSchema).pipe(
        Effect.tap((settings) =>
          Effect.sync(() => {
            if (version === generation.current) {
              setValue(settings)
              setLoading(false)
            }
          }),
        ),
        Effect.asVoid,
        Effect.catch((error) =>
          Effect.sync(() => {
            if (version === generation.current) {
              setError(error.message)
              setLoading(false)
            }
          }),
        ),
      ),
    )
    return () => {
      ++generation.current
      void scope.stop()
    }
  }, [requestEffect, connected])
  const save = (changes: Partial<Preferences>) => {
    if (!connected || saving.current) return
    saving.current = true
    const version = generation.current
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setBusy(true)
    setError('')
    void Effect.runPromise(
      requestEffect(
        '/api/runtime/preferences/save',
        preferenceSaveInput(changes, value, compare),
        runtimePreferencesSchema,
      ).pipe(
        Effect.tap((settings) =>
          Effect.sync(() => {
            if (version === generation.current) {
              setValue(settings)
              onSaved?.()
            }
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (version === generation.current) setError(error.message)
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (version !== generation.current) return
            saving.current = false
            setBusy(false)
            requestAnimationFrame(() => {
              if (
                version === generation.current &&
                focused?.isConnected &&
                document.activeElement === document.body
              )
                focused.focus()
            })
          }),
        ),
      ),
    )
  }
  return {
    value,
    save,
    error,
    busy,
    connected,
    disabled: !connected || busy || loading || value === null,
  }
}

/** Settings → Computers → Running threads: what this computer does with tasks on its own. Stored
 * on the computer, so every device that manages it sees the same choices. */
export function RunningTaskPreferences({
  children,
  showSaveInfo = true,
}: {
  children?: ReactNode
  showSaveInfo?: boolean
}) {
  const uiText = useInterfaceText()

  const {
    webRulesSupported,
    promptSuggestionsSupported,
    smartModelSelectionSupported,
    autoProjectSelectionSupported,
    compactAgentToolsSupported,
    mcpConnectionPoolingSupported,
    lazySubdirInstructionsSupported,
    otlpExportSupported,
  } = useSelectedWorkspace(selectRunningTaskCapabilities)
  const { requestEffect } = useSelectedWorkspace(selectPreferencesRequest)
  const [mcpPoolStats, setMcpPoolStats] = useApplicationState<McpPoolStat[]>([])
  const [poolStatsTick, setPoolStatsTick] = useApplicationState(0)
  const { value, save, error, busy, connected, disabled } = useRuntimePreferences(() =>
    setPoolStatsTick((tick) => tick + 1),
  )
  useEffect(() => {
    if (!mcpConnectionPoolingSupported || !connected) {
      setMcpPoolStats([])
      return
    }
    let active = true
    const scope = clientTaskScope()
    void scope.run(
      requestEffect('/api/mcp/pool/stats', undefined, mcpPoolStatsSchema, 'GET').pipe(
        Effect.tap((result) =>
          Effect.sync(() => {
            if (active) setMcpPoolStats(result.pools)
          }),
        ),
        Effect.asVoid,
        Effect.catch(() =>
          Effect.sync(() => {
            if (active) setMcpPoolStats([])
          }),
        ),
      ),
    )
    return () => {
      active = false
      void scope.stop()
    }
  }, [
    mcpConnectionPoolingSupported,
    connected,
    requestEffect,
    value?.enableMcpConnectionPooling,
    poolStatsTick,
  ])
  const mcpPoolSummary = formatMcpPoolSummary(mcpPoolStats)
  return (
    <>
      <PreferencesStatus
        error={error}
        loaded={value !== null}
        busy={busy}
        connected={connected}
        textFields
        showSaveInfo={showSaveInfo}
      />
      {children}
      <SettingsGroup title={uiText('Prompt suggestions')}>
        <SettingRow
          label={uiText('Tab completion')}
          source={<PreferenceLayers field="suggestNextPrompt" label={uiText('Tab completion')} />}
          description="Suggest a next prompt after a Claude or Codex turn. Press Tab to insert it without sending, or Escape to dismiss it. Each suggestion makes an extra model request and uses plan usage."
        >
          <Toggle
            label={uiText('Tab completion')}
            checked={value?.suggestNextPrompt ?? false}
            disabled={disabled || !promptSuggestionsSupported}
            onChange={(suggestNextPrompt) => save({ suggestNextPrompt })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup advanced title={uiText('Model modes (experimental)')}>
        <SettingRow
          label={uiText('Tune & Maestro modes (experimental)')}
          source={
            <PreferenceLayers
              field="enableSmartModelSelection"
              label={uiText('Tune & Maestro modes (experimental)')}
            />
          }
          description="Tune chooses a model within the default agent. Maestro chooses the agent and model together. Both choose reasoning once before the first turn. Inherit keeps project defaults."
        >
          <Toggle
            label={uiText('Tune & Maestro modes (experimental)')}
            checked={value?.enableSmartModelSelection ?? false}
            disabled={disabled || !smartModelSelectionSupported}
            onChange={(enableSmartModelSelection) => save({ enableSmartModelSelection })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup advanced title={uiText('Project mode (experimental)')}>
        <SettingRow
          label={uiText('Scope mode (experimental)')}
          source={
            <PreferenceLayers
              field="enableAutoProjectSelection"
              label={uiText('Scope mode (experimental)')}
            />
          }
          description="Find primary and linked projects from the first message on this computer. If no project matches, continue without a project."
        >
          <Toggle
            label={uiText('Scope mode (experimental)')}
            checked={value?.enableAutoProjectSelection ?? false}
            disabled={disabled || !autoProjectSelectionSupported}
            onChange={(enableAutoProjectSelection) => save({ enableAutoProjectSelection })}
          />
        </SettingRow>
        {value?.enableAutoProjectSelection && (
          <SettingRow
            label={uiText('Scope model mode')}
            source={
              <PreferenceLayers
                field="autoProjectModelSelection"
                label={uiText('Scope model mode')}
              />
            }
            description="Independent of normal thread defaults. Inherit uses the selected project's harness/model; Tune chooses a model within it; Maestro chooses both."
          >
            <Select
              value={value.autoProjectModelSelection}
              disabled={disabled}
              onValueChange={(mode) =>
                save({ autoProjectModelSelection: decode(taskModelSelectionSchema, mode) })
              }
            >
              <SelectTrigger aria-label={uiText('Scope model mode')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="inherit">{uiText('Inherit')}</SelectItem>
                <SelectItem value="auto" disabled={!value.enableSmartModelSelection}>
                  <span className="flex items-center gap-2">
                    <SlidersHorizontal className="size-4" aria-hidden="true" />
                    Tune
                  </span>
                </SelectItem>
                <SelectItem value="smart" disabled={!value.enableSmartModelSelection}>
                  <span className="flex items-center gap-2">
                    <WandSparkles className="size-4" aria-hidden="true" />
                    Maestro
                  </span>
                </SelectItem>
              </SelectContent>
            </Select>
          </SettingRow>
        )}
      </SettingsGroup>
      <SettingsGroup title={uiText('Agent tools')}>
        <SettingRow
          label={uiText('Linked projects tool')}
          source={
            <PreferenceLayers
              field="enableLinkedProjectsTool"
              label={uiText('Linked projects tool')}
            />
          }
          description="Let agents discover projects and stage links for their own thread’s next turn. Existing links and manual project linking are unaffected. Disabling blocks calls immediately; tool visibility updates next turn."
        >
          <Toggle
            label={uiText('Linked projects tool')}
            checked={value?.enableLinkedProjectsTool ?? true}
            disabled={disabled}
            onChange={(enableLinkedProjectsTool) => save({ enableLinkedProjectsTool })}
          />
        </SettingRow>
        {compactAgentToolsSupported && (
          <SettingRow
            label={uiText('Compact MCP tool discovery')}
            source={
              <PreferenceLayers
                field="compactAgentTools"
                label={uiText('Compact MCP tool discovery')}
              />
            }
            description="Advertise a lean core set of Dovo tools directly and keep specialized tools discoverable on demand via Code mode, cutting per-turn prompt overhead by over 65%."
          >
            <Toggle
              label={uiText('Compact MCP tool discovery')}
              checked={value?.compactAgentTools ?? true}
              disabled={disabled}
              onChange={(compactAgentTools) => save({ compactAgentTools })}
            />
          </SettingRow>
        )}
        {mcpConnectionPoolingSupported && (
          <SettingRow
            label={uiText('Pool remote MCP connections')}
            source={
              <PreferenceLayers
                field="enableMcpConnectionPooling"
                label={uiText('Pool remote MCP connections')}
              />
            }
            description={
              mcpPoolSummary
                ? `Share one connection per stateless remote HTTP MCP server across open threads and worktrees to cut latency and rate limits. Live: ${mcpPoolSummary}`
                : 'Share one connection per stateless remote HTTP MCP server across open threads and worktrees to cut latency and rate limits.'
            }
          >
            <Toggle
              label={uiText('Pool remote MCP connections')}
              checked={value?.enableMcpConnectionPooling ?? true}
              disabled={disabled}
              onChange={(enableMcpConnectionPooling) => save({ enableMcpConnectionPooling })}
            />
          </SettingRow>
        )}
        {lazySubdirInstructionsSupported && (
          <SettingRow
            label={uiText('Lazy subdirectory instructions')}
            source={
              <PreferenceLayers
                field="lazySubdirInstructions"
                label={uiText('Lazy subdirectory instructions')}
              />
            }
            description="Deliver nested AGENTS.md and CLAUDE.md files via tool results on first access to keep LLM prompt caches warm."
          >
            <Toggle
              label={uiText('Lazy subdirectory instructions')}
              checked={value?.lazySubdirInstructions ?? true}
              disabled={disabled}
              onChange={(lazySubdirInstructions) => save({ lazySubdirInstructions })}
            />
          </SettingRow>
        )}
        {otlpExportSupported && (
          <SettingRow
            label={uiText('Disable V8 JIT in Code Mode sandbox')}
            source={
              <PreferenceLayers
                field="disableCodeModeV8Jit"
                label={uiText('Disable V8 JIT in Code Mode sandbox')}
              />
            }
            description="Run Code Mode scripts without V8 JIT compilation for a smaller attack surface."
          >
            <Toggle
              label={uiText('Disable V8 JIT in Code Mode sandbox')}
              checked={value?.disableCodeModeV8Jit ?? false}
              disabled={disabled}
              onChange={(disableCodeModeV8Jit) => save({ disableCodeModeV8Jit })}
            />
          </SettingRow>
        )}
      </SettingsGroup>
      <SettingsGroup title={uiText('Supervised mode')}>
        <SettingRow
          label={uiText('Always allow web requests')}
          source={
            <PreferenceLayers
              field="allowWebRequests"
              label={uiText('Always allow web requests')}
            />
          }
          description={
            webRulesSupported
              ? 'Allow browsing and search in every project and thread on this computer. Shell commands and file changes keep their existing approvals.'
              : 'Update Dovo on this computer to use web approval rules.'
          }
        >
          <Toggle
            label={uiText('Always allow web requests on this computer')}
            checked={value?.allowWebRequests ?? false}
            disabled={disabled || !webRulesSupported}
            onChange={(allowWebRequests) => save({ allowWebRequests })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('After a restart')}>
        <SettingRow
          label={uiText('Continue interrupted threads')}
          source={
            <PreferenceLayers
              field="autoContinueAfterRestart"
              label={uiText('Continue interrupted threads')}
            />
          }
          description="Computer default for threads set to Inherit. Resumes interrupted turns; queued messages stay paused. Stopped threads and automations still need Retry."
        >
          <Toggle
            label="Continue interrupted threads after a runtime restart"
            checked={value?.autoContinueAfterRestart ?? false}
            disabled={disabled}
            onChange={(autoContinueAfterRestart) => save({ autoContinueAfterRestart })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Scheduled workers')}>
        <SettingRow
          label={uiText('Worker capacity')}
          source={
            <PreferenceLayers field="maxConcurrentWorkers" label={uiText('Worker capacity')} />
          }
          description="Scheduled jobs wait when this computer reaches the threshold. One slot stays available for conversation work. Direct messages and children needed by active work can exceed it. Running work is never stopped."
        >
          <Select
            value={String(value?.maxConcurrentWorkers ?? 0)}
            disabled={disabled}
            onValueChange={(next) => save({ maxConcurrentWorkers: Number(next) })}
          >
            <SelectTrigger aria-label={uiText('Worker capacity')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[0, 2, 4, 8, 16, 32].map((limit) => (
                <SelectItem key={limit} value={String(limit)}>
                  {limit === 0 ? uiText('Automatic') : String(limit)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Child agents')}>
        <ChildAgentLimit
          value={value?.maxActiveChildAgents}
          disabled={disabled}
          onSave={(maxActiveChildAgents) => save({ maxActiveChildAgents })}
        />
      </SettingsGroup>
      <SettingsGroup title={uiText('While threads run')}>
        <SettingRow
          label={uiText('Keep this computer awake')}
          source={
            <PreferenceLayers
              field="preventSleepWhileRunning"
              label={uiText('Keep this computer awake')}
            />
          }
          description="macOS only. Prevents idle sleep while a thread is working. The display can still sleep."
        >
          <Toggle
            label="Keep this computer awake while threads run"
            checked={value?.preventSleepWhileRunning ?? false}
            disabled={disabled}
            onChange={(preventSleepWhileRunning) => save({ preventSleepWhileRunning })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Archiving')}>
        <SettingRow
          label={uiText('Auto-archive inactive threads')}
          source={
            <PreferenceLayers
              field="autoArchiveDays"
              label={uiText('Auto-archive inactive threads')}
            />
          }
          description="Computer fallback when no scoped archiving rule is set. A scoped On archives after time in Settled; scoped Off disables automatic archiving. Running, waiting, pinned threads and open terminals are protected."
        >
          <Select
            disabled={disabled}
            value={String(value?.autoArchiveDays ?? 0)}
            onValueChange={(days) =>
              save({
                autoArchiveDays: decode(
                  runtimePreferencesSchema.fields.autoArchiveDays,
                  Number(days),
                ),
              })
            }
          >
            <SelectTrigger
              aria-label={uiText('Auto-archive inactive threads')}
              className="min-w-36"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">{uiText('Never')}</SelectItem>
              <SelectItem value="7">{uiText('After 7 days')}</SelectItem>
              <SelectItem value="14">{uiText('After 14 days')}</SelectItem>
              <SelectItem value="30">{uiText('After 30 days')}</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

/** PR lifecycle and explicit monitoring tools, saved per computer. */
export function PullRequestPreferences({ showSaveInfo = true }: { showSaveInfo?: boolean }) {
  const uiText = useInterfaceText()

  const { runtimeRegistry, githubEventStreamsSupported } = useSelectedWorkspace(
    selectPullRequestPreferencesWorkspace,
  )
  const retrievalHosts = runtimeRegistry.profiles.flatMap((profile) =>
    profile.connection.runtimeId ? [{ id: profile.connection.runtimeId, name: profile.name }] : [],
  )
  const { value, save, error, busy, connected, disabled } = useRuntimePreferences()
  return (
    <>
      <PreferencesStatus
        error={error}
        loaded={value !== null}
        busy={busy}
        connected={connected}
        showSaveInfo={showSaveInfo}
      />
      <SettingsGroup title={uiText('Code reviews (experimental)')}>
        <SettingRow
          label={uiText('Independent code reviews (experimental)')}
          source={
            <PreferenceLayers
              field="enableCodeReviews"
              label={uiText('Independent code reviews (experimental)')}
            />
          }
          description="Opt in to agent reviews, findings, verification and optional review approval on this computer. Review is never required to commit or push."
        >
          <Toggle
            label={uiText('Independent code reviews (experimental)')}
            checked={value?.enableCodeReviews ?? false}
            disabled={disabled}
            onChange={(enableCodeReviews) => save({ enableCodeReviews })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title={uiText('Pull requests')}>
        <SettingRow
          label={uiText('Automatically link pull requests')}
          source={
            <PreferenceLayers
              field="autoLinkPullRequests"
              label={uiText('Automatically link pull requests')}
            />
          }
          description="Links matching branches and verified PR URLs in messages. Keeps the current checkout."
        >
          <Toggle
            label={uiText('Automatically link pull requests')}
            checked={value?.autoLinkPullRequests ?? true}
            disabled={disabled}
            onChange={(autoLinkPullRequests) => save({ autoLinkPullRequests })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup
        title={uiText('When a pull request closes')}
        description="Applies when the main pull request is merged or closed. Pinned threads and threads with active work stay put."
      >
        <SettingRow
          label={uiText('Settle when the PR closes')}
          source={
            <PreferenceLayers
              field="settleOnPullClose"
              label={uiText('Settle when the PR closes')}
            />
          }
          description="Computer default for threads set to Inherit. Moves the thread to Settled and keeps its history. Archiving below takes priority; queued work stays put."
        >
          <Toggle
            label={uiText('Settle when the PR closes')}
            checked={value?.settleOnPullClose ?? false}
            disabled={disabled}
            onChange={(settleOnPullClose) => save({ settleOnPullClose })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Archive when the PR closes')}
          source={
            <PreferenceLayers
              field="archiveOnPullMerge"
              label={uiText('Archive when the PR closes')}
            />
          }
          description="Moves the thread out of your list. Restore it later from Archived threads."
        >
          <Toggle
            label={uiText('Archive when the PR closes')}
            checked={value?.archiveOnPullMerge ?? false}
            disabled={disabled}
            onChange={(archiveOnPullMerge) => save({ archiveOnPullMerge })}
          />
        </SettingRow>
        <LifecycleLink />
      </SettingsGroup>
      <SettingsGroup
        title={uiText('Shared GitHub and Jira retrieval')}
        description="Paired computers share provider traffic. PRs use this computer's configured accounts unless you choose a preferred retrieval computer. Provider credentials stay on their computer."
      >
        <SettingRow
          label={uiText('Share retrieval with paired computers')}
          source={
            <PreferenceLayers
              field="enableSharedRetrieval"
              label={uiText('Share retrieval with paired computers')}
            />
          }
        >
          <Toggle
            label={uiText('Share retrieval with paired computers')}
            checked={value?.enableSharedRetrieval ?? true}
            disabled={disabled}
            onChange={(enableSharedRetrieval) => save({ enableSharedRetrieval })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Preferred retrieval computer')}
          description="Automatic keeps PRs on this computer. An explicitly selected computer must have the same account and repository access. If it is offline, saved PRs remain visible and actions wait for reconnection."
        >
          <Select
            value={value?.preferredRetrievalHost || 'auto'}
            disabled={disabled || value?.enableSharedRetrieval === false}
            onValueChange={(preferredRetrievalHost) =>
              save({
                preferredRetrievalHost:
                  preferredRetrievalHost === 'auto' ? '' : preferredRetrievalHost,
              })
            }
          >
            <SelectTrigger aria-label={uiText('Preferred retrieval computer')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{uiText('Automatic')}</SelectItem>
              {retrievalHosts.map((profile) => (
                <SelectItem key={profile.id} value={profile.id}>
                  {profile.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup
        title={uiText('Monitoring (experimental)')}
        description="Agents start watches. PR babysitting also starts watches for linked editing PRs. Finished watched threads move to Waiting. Paused queues stay paused; settling or archiving cancels watches."
      >
        <SettingRow
          label={uiText('PR feedback watcher (experimental)')}
          source={
            <PreferenceLayers
              field="enablePullRequestWatching"
              label={uiText('PR feedback watcher (experimental)')}
            />
          }
          description="New comments, reviews and failing checks wake the thread on this computer."
        >
          <Toggle
            label={uiText('PR feedback watcher (experimental)')}
            checked={value?.enablePullRequestWatching ?? false}
            disabled={disabled}
            onChange={(enablePullRequestWatching) => save({ enablePullRequestWatching })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('GitHub Event Streams (experimental)')}
          source={
            <PreferenceLayers
              field="enableGithubEventStreams"
              label={uiText('GitHub Event Streams (experimental)')}
            />
          }
          description={
            githubEventStreamsSupported
              ? 'Refresh watched GitHub.com PRs when events arrive. Requires GitHub preview access. Periodic checks continue.'
              : 'Update this runtime to use GitHub Event Streams. PR watches use periodic checks.'
          }
        >
          <Toggle
            label={uiText('GitHub Event Streams (experimental)')}
            checked={value?.enableGithubEventStreams ?? false}
            disabled={disabled || !githubEventStreamsSupported}
            onChange={(enableGithubEventStreams) => save({ enableGithubEventStreams })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('PR babysitting')}
          source={
            <PreferenceLayers
              field="enablePullRequestBabysitting"
              label={uiText('PR babysitting')}
            />
          }
          description="Maintain the PR for an editing thread: fix CI and review feedback, test and push fixes, and use GitHub Update branch to stay current. Merge approval stays manual. This uses agent tokens. Stop a PR watch to opt out for that thread."
        >
          <Toggle
            label={uiText('PR babysitting')}
            checked={!!value?.enablePullRequestWatching && !!value?.enablePullRequestBabysitting}
            disabled={disabled}
            onChange={(enablePullRequestBabysitting) =>
              save({
                enablePullRequestBabysitting,
                ...(enablePullRequestBabysitting ? { enablePullRequestWatching: true } : {}),
              })
            }
          />
        </SettingRow>
        <SettingRow
          label={uiText('Pipeline watcher (experimental)')}
          source={
            <PreferenceLayers
              field="enablePipelineWatching"
              label={uiText('Pipeline watcher (experimental)')}
            />
          }
          description="Failed runs wake the thread on this computer. Successful runs finish silently."
        >
          <Toggle
            label={uiText('Pipeline watcher (experimental)')}
            checked={value?.enablePipelineWatching ?? false}
            disabled={disabled}
            onChange={(enablePipelineWatching) => save({ enablePipelineWatching })}
          />
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

export function ArtifactPreferences() {
  const uiText = useInterfaceText()

  const { value, save, error, busy, connected, disabled } = useRuntimePreferences()
  return (
    <>
      <PreferencesStatus error={error} loaded={value !== null} busy={busy} connected={connected} />
      <SettingsGroup title={uiText('Artifacts')}>
        <SettingRow
          label={uiText('Enable artifacts')}
          source={<PreferenceLayers field="enableArtifacts" label={uiText('Enable artifacts')} />}
          description="Let agents create documents, diagrams, code and interactive previews inside threads. Shared by desktop and mobile for this computer."
        >
          <Toggle
            label={uiText('Enable artifacts')}
            checked={value?.enableArtifacts ?? false}
            disabled={disabled}
            onChange={(enableArtifacts) => save({ enableArtifacts })}
          />
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup
        title={uiText('Retention')}
        description="Applies to existing artifacts and every saved version, even when artifacts are disabled. Deletion is permanent."
      >
        {(['settledArtifactRetention', 'archivedArtifactRetention'] as const).map((key) => (
          <SettingRow
            key={key}
            label={
              key === 'settledArtifactRetention'
                ? uiText('Artifacts when settled')
                : uiText('Artifacts when archived')
            }
            source={
              <PreferenceLayers
                field={key}
                label={
                  key === 'settledArtifactRetention'
                    ? uiText('Artifacts when settled')
                    : uiText('Artifacts when archived')
                }
              />
            }
            description={
              key === 'settledArtifactRetention'
                ? 'How long to keep artifacts in settled threads.'
                : 'How long to keep artifacts in archived threads.'
            }
          >
            <Select
              disabled={disabled}
              value={value?.[key] ?? 'forever'}
              onValueChange={(policy) => save({ [key]: decode(artifactRetentionSchema, policy) })}
            >
              <SelectTrigger
                aria-label={
                  key === 'settledArtifactRetention'
                    ? uiText('Artifacts when settled')
                    : uiText('Artifacts when archived')
                }
                className="min-w-36"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {artifactRetentionChoices.map((choice) => (
                  <SelectItem key={choice.value} value={choice.value}>
                    {choice.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
        ))}
      </SettingsGroup>
    </>
  )
}

/** Settings → Computers → Activity: how long this computer keeps its history. */
export function ActivityRetention() {
  const uiText = useInterfaceText()

  const { value, save, error, busy, connected, disabled } = useRuntimePreferences()
  const freezeProfilesSupported = useSelectedWorkspaceExact(selectFreezeProfilesSupported)
  return (
    <>
      <PreferencesStatus error={error} loaded={value !== null} busy={busy} connected={connected} />
      <SettingsGroup title={uiText('Retention')}>
        {freezeProfilesSupported && (
          <SettingRow
            label={uiText('Capture repeated freezes')}
            source={
              <PreferenceLayers
                field="enableFreezeProfiles"
                label={uiText('Capture repeated freezes')}
              />
            }
            description="After two busy stalls, sample CPU work for two seconds. Keep up to three summaries in this runtime. At most once per ten minutes. No source paths or user code. Included only when you share diagnostics. Off by default."
          >
            <Toggle
              label={uiText('Capture repeated freezes')}
              checked={value?.enableFreezeProfiles ?? false}
              disabled={disabled}
              onChange={(enableFreezeProfiles) => save({ enableFreezeProfiles })}
            />
          </SettingRow>
        )}
        <SettingRow
          label={uiText('Keep activity history')}
          source={
            <PreferenceLayers
              field="activityRetentionDays"
              label={uiText('Keep activity history')}
            />
          }
          description={`Older requests, tool details and message history are deleted from this computer in the background. Thread conversations themselves are kept. CLI diagnostics and raw provider events expire after ${DIAGNOSTIC_RETENTION_DAYS} days, including when activity history is kept forever. Successful Git and GitHub reads are not recorded.`}
        >
          <Select
            disabled={disabled}
            value={String(value?.activityRetentionDays ?? 90)}
            onValueChange={(days) =>
              save({
                activityRetentionDays: decode(
                  runtimePreferencesSchema.fields.activityRetentionDays,
                  Number(days),
                ),
              })
            }
          >
            <SelectTrigger aria-label={uiText('Keep activity history')} className="min-w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">{uiText('Forever')}</SelectItem>
              <SelectItem value="365">{uiText('For 1 year')}</SelectItem>
              <SelectItem value="90">{uiText('For 90 days')}</SelectItem>
              <SelectItem value="30">{uiText('For 30 days')}</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

/** Settings → Coding → Worktrees: how task branches are named and when checkouts are removed. */
export function WorktreePreferences({
  onSaved,
  showSaveInfo = true,
}: { onSaved?: () => void; showSaveInfo?: boolean } = {}) {
  const uiText = useInterfaceText()

  const { value, save, error, busy, connected, disabled } = useRuntimePreferences(onSaved)
  const { worktreeCowSupported, worktreeCopyOnWriteSupported, worktreeCowStatus } =
    useSelectedWorkspace(selectWorktreeCapabilities)
  const mismatchedProjects = worktreeCowStatus?.mismatchedProjects ?? []
  const cowFilesystemStatus = !worktreeCopyOnWriteSupported
    ? undefined
    : worktreeCowStatus?.supported === true
      ? worktreeCowStatus.method === 'apfs'
        ? uiText('Detected on worktree volume: APFS Copy-on-Write.')
        : worktreeCowStatus.method === 'reflink'
          ? uiText('Detected on worktree volume: Linux reflink Copy-on-Write.')
          : undefined
      : worktreeCowStatus?.supported === false
        ? worktreeCowStatus.reason === 'platform-unsupported'
          ? uiText(
              'Detected on worktree volume: unsupported on this platform. New worktrees use standard Git checkout.',
            )
          : uiText(
              'Detected on worktree volume: reflinks are unsupported on this filesystem. New worktrees use standard Git checkout.',
            )
        : undefined
  return (
    <>
      <PreferencesStatus
        error={error}
        loaded={value !== null}
        busy={busy}
        connected={connected}
        textFields
        showSaveInfo={showSaveInfo}
      />
      <SettingsGroup title={uiText('New worktrees')}>
        <WorktreeRoot
          value={value?.worktreesRoot}
          disabled={disabled}
          onSave={(worktreesRoot) => save({ worktreesRoot })}
        />
        {mismatchedProjects.length > 0 && (
          <p role="status" className="px-1 text-xs text-status-warning">
            Worktree folder is on a different volume from{' '}
            {mismatchedProjects.slice(0, 3).join(', ')}
            {mismatchedProjects.length > 3 ? ` (+${mismatchedProjects.length - 3} more)` : ''}.
            Place it on the same volume to enable instant Copy-on-Write cache cloning.
          </p>
        )}
        <BranchPrefix
          value={value?.branchPrefix}
          disabled={disabled}
          onSave={(branchPrefix) => save({ branchPrefix })}
        />
        <SettingRow
          label={uiText('Copy-on-Write worktrees')}
          source={
            <PreferenceLayers
              field="enableWorktreeCopyOnWrite"
              label={uiText('Copy-on-Write worktrees')}
            />
          }
          description={
            worktreeCopyOnWriteSupported ? (
              <>
                <span>
                  {uiText(
                    'Clone tracked files and dependency caches with filesystem reflinks instead of full copies when possible. Falls back to standard Git checkout if unsupported.',
                  )}
                </span>
                {cowFilesystemStatus && (
                  <span
                    role="status"
                    className={`mt-1 block text-xs ${
                      worktreeCowStatus?.supported === false
                        ? 'text-status-warning'
                        : 'text-muted-foreground'
                    }`}
                  >
                    {cowFilesystemStatus}
                  </span>
                )}
              </>
            ) : (
              uiText(
                "Update this runtime to configure Copy-on-Write worktrees. New worktrees continue using this computer's default checkout.",
              )
            )
          }
        >
          <Toggle
            label={uiText('Copy-on-Write worktrees')}
            checked={value?.enableWorktreeCopyOnWrite ?? true}
            disabled={disabled || !worktreeCopyOnWriteSupported}
            onChange={(enableWorktreeCopyOnWrite) => save({ enableWorktreeCopyOnWrite })}
          />
        </SettingRow>
        {worktreeCowSupported && (
          <SettingRow
            label={uiText('Pre-warm standby worktrees')}
            source={
              <PreferenceLayers
                field="enableStandbyWorktrees"
                label={uiText('Pre-warm standby worktrees')}
              />
            }
            description="Keep one detached standby worktree per active repository and warm Claude, Codex, and Antigravity (ACP) workers ready so new threads start in under 500ms. Disposed automatically on shutdown."
          >
            <Toggle
              label={uiText('Pre-warm standby worktrees')}
              checked={value?.enableStandbyWorktrees ?? true}
              disabled={disabled}
              onChange={(enableStandbyWorktrees) => save({ enableStandbyWorktrees })}
            />
          </SettingRow>
        )}
      </SettingsGroup>
      <SettingsGroup title={uiText('Cleanup')}>
        <SettingRow
          label={uiText('Remove worktrees of archived threads')}
          source={
            <PreferenceLayers
              field="removeArchivedWorktrees"
              label={uiText('Remove worktrees of archived threads')}
            />
          }
          description="Removes clean Dovo checkouts in the background, including ignored local files. Keeps branches and uncommitted changes. Restoring a thread recreates its checkout."
        >
          <Toggle
            label={uiText('Remove worktrees of archived threads')}
            checked={value?.removeArchivedWorktrees ?? false}
            disabled={disabled}
            onChange={(removeArchivedWorktrees) => save({ removeArchivedWorktrees })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Remove worktrees when deleting their last thread')}
          source={
            <PreferenceLayers
              field="removeWorktreesOnThreadDelete"
              label={uiText('Remove worktrees when deleting their last thread')}
            />
          }
          description="Removes clean Dovo checkouts, including ignored local files. Keeps branches and uncommitted changes. You can override this in each delete confirmation."
        >
          <Toggle
            label={uiText('Remove worktrees when deleting their last thread')}
            checked={value?.removeWorktreesOnThreadDelete ?? false}
            disabled={disabled}
            onChange={(removeWorktreesOnThreadDelete) => save({ removeWorktreesOnThreadDelete })}
          />
        </SettingRow>
      </SettingsGroup>
    </>
  )
}

function WorktreeRoot({
  value,
  disabled,
  onSave,
}: {
  value: string | undefined
  disabled: boolean
  onSave: (root: string) => void
}) {
  const uiText = useInterfaceText()

  const [draft, setDraft] = useApplicationState<string | null>(null)
  useEffect(() => {
    if (draft !== null && draft.trim() === value) setDraft(null)
  }, [value, draft, setDraft])
  useSettingsDraft(draft !== null && draft.trim() !== (value ?? ''))
  const commit = () => {
    if (draft !== null && draft.trim() !== value) onSave(draft.trim())
  }
  return (
    <SettingRow
      label={uiText('Worktree folder location')}
      description="Absolute folder on this computer for new worktrees. Leave empty to use the default. Existing checkouts stay in their current locations."
    >
      <Input
        aria-label={uiText('Worktree folder location')}
        value={draft ?? value ?? ''}
        disabled={disabled}
        placeholder="Default worktrees folder"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') setDraft(null)
        }}
      />
    </SettingRow>
  )
}

function PreferencesStatus({
  error,
  loaded,
  busy,
  connected,
  textFields = false,
  showSaveInfo = true,
}: {
  error: string
  loaded: boolean
  busy: boolean
  connected: boolean
  textFields?: boolean
  showSaveInfo?: boolean
}) {
  const uiText = useInterfaceText()

  if (error)
    return (
      <p role="alert" className="text-xs text-destructive">
        {error}
      </p>
    )
  const pending = !connected || !loaded || busy
  if (!pending && !showSaveInfo) return null
  return (
    <p role={pending ? 'status' : undefined} className="text-xs text-muted-foreground">
      {!connected
        ? 'Reconnect this computer to change settings.'
        : !loaded
          ? 'Loading settings…'
          : busy
            ? uiText('Saving…')
            : `Changes save automatically on this computer.${textFields ? ' Text fields save on Enter or when you leave the field.' : ''}`}
    </p>
  )
}

/** Branch prefix: edited as text, saved on Enter or blur, and checked like Git would. */
function BranchPrefix({
  value,
  disabled,
  onSave,
}: {
  value: string | undefined
  disabled: boolean
  onSave: (prefix: string) => void
}) {
  const uiText = useInterfaceText()

  const [draft, setDraft] = useApplicationState<string | null>(null)
  useSettingsDraft(draft !== null && draft !== (value ?? ''))
  const text = draft ?? value ?? ''
  const { prefix: normalized, valid } = normalizeBranchPrefix(text)
  useEffect(() => {
    if (draft !== null && valid && normalized === value) setDraft(null)
  }, [draft, normalized, valid, value, setDraft])
  const commit = () => {
    if (!valid) return
    if (draft === null || normalized === value) return setDraft(null)
    onSave(normalized)
  }
  return (
    <SettingRow
      label={uiText('Branch prefix')}
      source={<PreferenceLayers field="branchPrefix" label={uiText('Branch prefix')} />}
      description={
        <>
          New thread branches start with this, e.g.{' '}
          <code className="font-mono">{normalized || ''}fix-login-1a2b3c4d</code>. Leave empty for
          none. Existing branches keep their names.
          {!valid && (
            <span role="alert" className="mt-1 block text-destructive">
              Use letters, numbers, dots, dashes or underscores, separated by /.
            </span>
          )}
        </>
      }
    >
      <Input
        aria-label={uiText('Branch prefix')}
        aria-invalid={!valid}
        className="h-8 w-40 font-mono text-xs"
        placeholder={uiText('none')}
        value={text}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') setDraft(null)
        }}
      />
    </SettingRow>
  )
}

function ChildAgentLimit({
  value,
  disabled,
  onSave,
}: {
  value: number | undefined
  disabled: boolean
  onSave: (value: number) => void
}) {
  const uiText = useInterfaceText()

  const [draft, setDraft] = useApplicationState<string | null>(null)
  const errorId = useId()
  const limit = Number(draft ?? value ?? 4)
  const valid = Number.isSafeInteger(limit) && limit >= 1
  useEffect(() => {
    if (draft !== null && valid && limit === value) setDraft(null)
  }, [draft, valid, limit, value, setDraft])
  useSettingsDraft(draft !== null && draft !== String(value ?? 4))
  const commit = () => {
    if (draft !== null && valid && limit !== value) onSave(limit)
  }
  return (
    <SettingRow
      label={uiText('Maximum concurrent child agents')}
      source={
        <PreferenceLayers
          field="maxActiveChildAgents"
          label={uiText('Maximum concurrent child agents')}
        />
      }
      description="Per parent thread on this computer. Extra launches are refused until a child finishes. Lowering the limit keeps existing children running. Defaults to 4."
    >
      <div className="space-y-2">
        <Input
          aria-label={uiText('Maximum concurrent child agents')}
          aria-describedby={!valid ? errorId : undefined}
          type="number"
          min={1}
          step={1}
          className="w-24"
          value={draft ?? String(value ?? 4)}
          disabled={disabled}
          aria-invalid={!valid}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') setDraft(null)
          }}
        />
        {!valid && (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            Enter a whole number of at least 1.
          </p>
        )}
      </div>
    </SettingRow>
  )
}

export function StudioToolsPreferences() {
  const uiText = useInterfaceText()

  const studioPeerRegistrationEnabled = useSelectedWorkspaceExact(
    selectStudioPeerRegistrationEnabled,
  )
  const { value, save, error, busy, connected, disabled } = useRuntimePreferences()
  return (
    <>
      <PreferencesStatus error={error} loaded={value !== null} busy={busy} connected={connected} />
      <SettingsGroup
        title={uiText('Studio Tools (experimental)')}
        description="Choose which parts of this computer agents can use. Changes apply immediately to active tools; newly enabled tools appear on the next agent turn. All parts are disabled by default. UI interaction controls live desktop/web sessions on this computer only (localhost)."
      >
        {studioPeerRegistrationEnabled !== undefined && (
          <SettingRow
            label={studioPeerAccessSetting.label}
            source={
              <PreferenceLayers
                field="enableStudioPeerRegistration"
                label={studioPeerAccessSetting.label}
              />
            }
            description={studioPeerAccessSetting.description}
          >
            <Toggle
              label={studioPeerAccessSetting.label}
              checked={value?.enableStudioPeerRegistration ?? studioPeerRegistrationEnabled}
              disabled={disabled}
              onChange={(enableStudioPeerRegistration) => save({ enableStudioPeerRegistration })}
            />
          </SettingRow>
        )}
        {studioToolSettings.map(({ key, label, description }) => (
          <SettingRow
            key={key}
            label={label}
            source={<PreferenceLayers field={key} label={label} />}
            description={description}
          >
            <Toggle
              label={label}
              checked={value?.[key] ?? false}
              disabled={disabled}
              onChange={(enabled) => save({ [key]: enabled })}
            />
          </SettingRow>
        ))}
      </SettingsGroup>
      <SettingsGroup
        title={uiText('Daily workflow ergonomics')}
        description="Reversible controls for cross-device push quietness, terminal OSC 133 command blocks, browser clips, and Bot wake-up pacing."
      >
        <SettingRow
          label={uiText('Mute phone notifications while viewing on desktop')}
          source={
            <PreferenceLayers
              field="mutePhonePushWhenDesktopFocused"
              label={uiText('Mute phone notifications while viewing on desktop')}
            />
          }
          description="Suppresses redundant mobile push alerts for the thread currently focused on a paired desktop/web window."
        >
          <Toggle
            label={uiText('Mute phone notifications while viewing on desktop')}
            checked={value?.mutePhonePushWhenDesktopFocused ?? true}
            disabled={disabled}
            onChange={(mutePhonePushWhenDesktopFocused) =>
              save({ mutePhonePushWhenDesktopFocused })
            }
          />
        </SettingRow>
        <SettingRow
          label={uiText('Smooth cursor glide & dead-time trim on agent browser clips')}
          source={
            <PreferenceLayers
              field="browserClipGlideAndTrim"
              label={uiText('Smooth cursor glide & dead-time trim on agent browser clips')}
            />
          }
          description="Eases the drawn cursor over 300ms and compresses long model-thinking pauses locally."
        >
          <Toggle
            label={uiText('Smooth cursor glide & dead-time trim on agent browser clips')}
            checked={value?.browserClipGlideAndTrim ?? true}
            disabled={disabled}
            onChange={(browserClipGlideAndTrim) => save({ browserClipGlideAndTrim })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Terminal OSC 133 command blocks')}
          source={
            <PreferenceLayers
              field="terminalShellIntegrationBlocks"
              label={uiText('Terminal OSC 133 command blocks')}
            />
          }
          description="Tracks command boundaries for prompt jumping and 1-click Send output to thread."
        >
          <Toggle
            label={uiText('Terminal OSC 133 command blocks')}
            checked={value?.terminalShellIntegrationBlocks ?? true}
            disabled={disabled}
            onChange={(terminalShellIntegrationBlocks) => save({ terminalShellIntegrationBlocks })}
          />
        </SettingRow>
        <SettingRow
          label={uiText('Hold Bot wake-ups while a question or approval card is open')}
          source={
            <PreferenceLayers
              field="holdBotWakesDuringOpenQuestions"
              label={uiText('Hold Bot wake-ups while a question or approval card is open')}
            />
          }
          description="Prevents scheduled Bot routines from interrupting while you are answering a prompt."
        >
          <Toggle
            label={uiText('Hold Bot wake-ups while a question or approval card is open')}
            checked={value?.holdBotWakesDuringOpenQuestions ?? true}
            disabled={disabled}
            onChange={(holdBotWakesDuringOpenQuestions) =>
              save({ holdBotWakesDuringOpenQuestions })
            }
          />
        </SettingRow>
      </SettingsGroup>
      <WorkspacePowerToolsSettings />
    </>
  )
}

export function RemoteDesktopPreferences() {
  const uiText = useInterfaceText()
  const { supported, loaded, reachability } = useSelectedWorkspace(selectRemoteDesktopSupport)
  const host = useStudioHost()
  if (!supported && !loaded)
    return (
      <p
        role="status"
        className="rounded-lg border bg-muted/30 px-4 py-3 text-xs text-muted-foreground"
      >
        {reachability === 'offline'
          ? uiText('Reconnect this computer to use remote desktop.')
          : uiText('Connecting…')}
      </p>
    )
  if (!supported)
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 px-4 py-3 text-xs text-muted-foreground"
      >
        <p>Remote desktop requires a newer runtime. Update this computer to use it.</p>
        <Button variant="outline" size="sm" onClick={() => host.navigate({ viewId: 'runtime' })}>
          Open Devices &amp; runtime
        </Button>
      </div>
    )
  return <SupportedRemoteDesktopPreferences />
}

function SupportedRemoteDesktopPreferences() {
  const uiText = useInterfaceText()

  const { value, save, error, busy, connected, disabled } = useRuntimePreferences()
  return (
    <>
      <PreferencesStatus error={error} loaded={value !== null} busy={busy} connected={connected} />
      <SettingsGroup
        title={uiText('Remote desktop (experimental)')}
        description="Allow paired devices to view this computer’s primary display. Control is enabled separately for each session. Turning this off ends sharing. Requires Cua Driver running in the host desktop session; agent computer use can remain disabled."
      >
        <SettingRow
          label={uiText('Enable remote desktop')}
          source={
            <PreferenceLayers field="enableRemoteDesktop" label={uiText('Enable remote desktop')} />
          }
        >
          <Toggle
            label={uiText('Enable remote desktop')}
            checked={value?.enableRemoteDesktop ?? false}
            disabled={disabled}
            onChange={(enableRemoteDesktop) => save({ enableRemoteDesktop })}
          />
        </SettingRow>
      </SettingsGroup>
    </>
  )
}
