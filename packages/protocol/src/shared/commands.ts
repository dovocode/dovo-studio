import { mutableArray, mutableStruct } from './schema.js'
import { maxValue, refine, minValue } from './schema.js'
import { Schema, Effect } from 'effect'
const executable = refine(
  maxValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 4096),
  (value) => !/[\0\r\n]/.test(value),
  'Enter one executable name or path',
)
export const commandsSchema = mutableStruct({
  shell: executable.pipe(Schema.withDecodingDefaultType(Effect.sync(() => ''))),
  shellArgs: maxValue(
    mutableArray(refine(maxValue(Schema.String, 4096), (value) => !value.includes('\0'))),
    30,
  ).pipe(Schema.withDecodingDefaultType(Effect.sync(() => ['-l']))),
  git: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'git'))),
  gh: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'gh'))),
  az: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'az'))),
  tea: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'tea'))),
  bb: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'bb'))),
  fj: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'fj'))),
  acli: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'acli'))),
  codex: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'codex'))),
  pi: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'pi'))),
  vibe: minValue(executable, 1).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'vibe-app-server')),
  ),
  claude: executable.pipe(Schema.withDecodingDefaultType(Effect.sync(() => ''))),
  hermes: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'hermes'))),
  copilot: minValue(executable, 1).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => 'copilot')),
  ),
  grok: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'grok'))),
  muse: minValue(executable, 1).pipe(Schema.withDecodingDefaultType(Effect.sync(() => 'muse'))),
  acp: executable.pipe(Schema.withDecodingDefaultType(Effect.sync(() => ''))),
  cua: executable.pipe(Schema.withDecodingDefaultType(Effect.sync(() => ''))),
  cuaEnabled: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
})
export type CommandSettings = Schema.Schema.Type<typeof commandsSchema>
export const cuaCheckRequest = mutableStruct({ path: executable })
export const cuaHistoryStateSchema = mutableStruct({
  admitted: Schema.Boolean,
  enabled: Schema.Boolean,
  encrypted: Schema.Boolean,
  health: Schema.String,
  paused: Schema.Boolean,
  supported: Schema.Boolean,
})
export const cuaHealthCheckItemSchema = mutableStruct({
  name: Schema.String,
  status: Schema.Literals(['pass', 'fail', 'skip']),
  message: Schema.String,
  hint: Schema.optional(Schema.NullOr(Schema.String)),
})
export const cuaHealthReportSchema = mutableStruct({
  schema_version: Schema.String,
  platform: Schema.String,
  driver_version: Schema.String,
  overall: Schema.Literals(['ok', 'degraded', 'failed']),
  checks: mutableArray(cuaHealthCheckItemSchema),
})
export const cuaUpdateInfoSchema = mutableStruct({
  current_version: Schema.String,
  latest_version: Schema.NullOr(Schema.String),
  update_available: Schema.Boolean,
  current_channel: Schema.optional(Schema.String),
  selected_channel: Schema.optional(Schema.String),
  release_notes_url: Schema.optional(Schema.NullOr(Schema.String)),
  error: Schema.optional(Schema.NullOr(Schema.String)),
})
export const cuaChannelSchema = mutableStruct({
  current_channel: Schema.String,
  selected_channel: Schema.String,
  current_version: Schema.optional(Schema.String),
})
export const cuaExtensionSchema = mutableStruct({
  id: Schema.String,
  display_name: Schema.String,
  description: Schema.optional(Schema.String),
  installed: Schema.Boolean,
  active_version: Schema.NullOr(Schema.String),
  healthy: Schema.Boolean,
  detail: Schema.optional(Schema.String),
})
export const cuaEmbeddedHostSchema = mutableStruct({
  state: Schema.Literals(['stopped', 'starting', 'running', 'failed']),
  pid: Schema.NullOr(Schema.Number),
  generation: Schema.NullOr(Schema.String),
  socketPath: Schema.NullOr(Schema.String),
  permissionsSupported: Schema.Boolean,
  permissionsGranted: Schema.Boolean,
  accessibility: Schema.Boolean,
  screenRecording: Schema.Boolean,
  lastError: Schema.NullOr(Schema.String),
})
export const cuaCheckResponse = mutableStruct({
  path: Schema.NullOr(Schema.String),
  available: Schema.Boolean,
  bundled: Schema.Boolean.pipe(Schema.withDecodingDefaultType(Effect.sync(() => false))),
  version: Schema.NullOr(Schema.String),
  detail: Schema.String,
  daemon: Schema.NullOr(Schema.String),
  permissions: Schema.NullOr(Schema.String),
  platform: Schema.String,
  embeddedHost: Schema.NullOr(cuaEmbeddedHostSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  historyState: Schema.NullOr(cuaHistoryStateSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  history: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  skills: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  healthReport: Schema.NullOr(cuaHealthReportSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  updateInfo: Schema.NullOr(cuaUpdateInfoSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  channel: Schema.NullOr(cuaChannelSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  extensions: Schema.NullOr(mutableArray(cuaExtensionSchema)).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  cursorThemes: Schema.NullOr(mutableArray(Schema.String)).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
  mcpArgs: Schema.NullOr(mutableArray(Schema.String)).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => null)),
  ),
})
export type CuaCheck = Schema.Schema.Type<typeof cuaCheckResponse>
export const commandSettingsResponse = mutableStruct({
  settings: commandsSchema,
  defaultShell: Schema.String,
})
export const terminalShellsResponseSchema = mutableStruct({
  shells: mutableArray(
    mutableStruct({
      id: Schema.String,
      label: Schema.String,
      path: Schema.String,
      args: mutableArray(Schema.String),
    }),
  ),
})
export type TerminalShell = Schema.Schema.Type<
  typeof terminalShellsResponseSchema
>['shells'][number]
export const commandFields = [
  {
    id: 'shell',
    label: 'Terminal shell',
    placeholder: 'Automatic: zsh / bash',
  },
  {
    id: 'git',
    label: 'Git executable',
    placeholder: 'git',
  },
  {
    id: 'gh',
    label: 'GitHub CLI executable',
    placeholder: 'gh',
  },
  {
    id: 'az',
    label: 'Azure CLI executable',
    placeholder: 'az',
  },
  {
    id: 'tea',
    label: 'Gitea / Forgejo CLI executable',
    placeholder: 'tea',
  },
  {
    id: 'bb',
    label: 'Bitbucket CLI executable (gildas)',
    placeholder: 'bb',
  },
  {
    id: 'fj',
    label: 'Forgejo CLI executable',
    placeholder: 'fj',
  },
  {
    id: 'acli',
    label: 'Atlassian CLI executable',
    placeholder: 'acli',
  },
  {
    id: 'codex',
    label: 'Codex executable',
    placeholder: 'codex',
  },
  { id: 'pi', label: 'Pi executable', placeholder: 'pi' },
  { id: 'vibe', label: 'Mistral Vibe app-server executable', placeholder: 'vibe-app-server' },
  {
    id: 'claude',
    label: 'Claude executable',
    placeholder: 'Bundled SDK default',
  },
  {
    id: 'hermes',
    label: 'Hermes executable',
    placeholder: 'hermes',
  },
  { id: 'copilot', label: 'Copilot executable', placeholder: 'copilot' },
  { id: 'grok', label: 'Grok Build executable', placeholder: 'grok' },
  { id: 'muse', label: 'Muse executable', placeholder: 'muse' },
  { id: 'cua', label: 'Cua Driver executable', placeholder: 'Automatic: cua-driver' },
  {
    id: 'acp',
    label: 'ACP executable',
    placeholder: 'Set on each agent or enter a default',
  },
] as const

/** Commands exposed by Studio; callers cannot supply arbitrary CLI arguments. */
export const cuaActions = [
  { id: 'start', label: 'Start CuaDriver', group: 'setup' },
  { id: 'stop', label: 'Stop daemon', group: 'setup' },
  { id: 'permissions', label: 'Request macOS permissions', group: 'setup' },
  { id: 'health', label: 'Run health report', group: 'setup' },
  { id: 'doctor', label: 'Run diagnostics', group: 'setup' },
  { id: 'test-desktop', label: 'Test desktop access', group: 'setup' },
  { id: 'sessions', label: 'List active sessions', group: 'setup' },
  { id: 'check-update', label: 'Check for updates', group: 'setup' },
  { id: 'update', label: 'Update Cua Driver', group: 'setup' },
  { id: 'channel-stable', label: 'Use stable channel', group: 'setup' },
  { id: 'channel-nightly', label: 'Use nightly channel', group: 'setup' },
  { id: 'extensions', label: 'Check extensions', group: 'setup' },
  { id: 'extension-install-perception', label: 'Install Cua Perception', group: 'extensions' },
  { id: 'extension-remove-perception', label: 'Remove Cua Perception', group: 'extensions' },
  { id: 'autostart-enable', label: 'Enable logon autostart', group: 'setup' },
  { id: 'autostart-disable', label: 'Disable logon autostart', group: 'setup' },
  { id: 'skills-install', label: 'Install agent skills', group: 'skills' },
  { id: 'skills-update', label: 'Update agent skills', group: 'skills' },
  { id: 'history-enable', label: 'Enable Computer History', group: 'history' },
  { id: 'history-disable', label: 'Disable Computer History', group: 'history' },
  { id: 'history-pause', label: 'Pause history', group: 'history' },
  { id: 'history-resume', label: 'Resume history', group: 'history' },
  { id: 'history-list', label: 'View recent history', group: 'history' },
  { id: 'history-delete', label: 'Delete recorded history', group: 'history' },
] as const
export type CuaAction = (typeof cuaActions)[number]['id']
export const cuaActionRequest = mutableStruct({
  path: executable,
  action: Schema.Literals([...cuaActions.map((action) => action.id)]),
})
export const cuaActionResponse = mutableStruct({ output: Schema.String, check: cuaCheckResponse })

export function cuaInstallHelp(platform: string) {
  if (platform === 'win32')
    return {
      prerequisites: 'Windows 10/11. Run PowerShell in the interactive desktop session to control.',
      commands: 'irm https://cua.ai/driver/install.ps1 | iex\ncua-driver autostart kick',
    }
  if (platform === 'darwin')
    return {
      prerequisites: 'macOS 14 or later. Run these commands in Terminal on this Mac.',
      commands:
        '/bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"\nopen -n -g -a CuaDriver --args serve\ncua-driver permissions grant',
    }
  return {
    prerequisites:
      'An x86_64 Linux desktop with X11 or XWayland and AT-SPI 2. Run inside the desktop session; WSL does not control the Windows desktop.',
    commands: '/bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"\ncua-driver serve',
  }
}

export function cuaActionDisabled(action: CuaAction, check: CuaCheck) {
  if (action === 'extension-install-perception') {
    return check.extensions?.some((ext) => ext.id === 'cua-perception' && ext.installed) === true
  }
  if (action === 'extension-remove-perception') {
    return check.extensions?.some((ext) => ext.id === 'cua-perception' && ext.installed) !== true
  }
  if (!action.startsWith('history-')) return false
  const state = check.historyState
  if (!state) return false // Older drivers expose text diagnostics; let the command report support.
  if (!state.supported) return true
  if (action === 'history-enable') return state.enabled
  if (action === 'history-disable') return !state.enabled
  if (action === 'history-pause') return !state.enabled || state.paused
  if (action === 'history-resume') return !state.enabled || !state.paused
  return false
}

export function cuaHistorySummary(check: CuaCheck) {
  const state = check.historyState
  if (!state) return check.history ?? 'History status is unavailable.'
  if (!state.supported) return 'Computer History is not supported by this driver build.'
  const mode = !state.enabled ? 'Disabled' : state.paused ? 'Paused' : 'Recording'
  return `${mode} · ${state.encrypted ? 'Encrypted' : 'Not encrypted'} · ${state.health}`
}
