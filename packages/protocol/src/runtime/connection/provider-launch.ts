import { Schema } from 'effect'
import { mutableStruct } from '../../shared/schema.js'

/** Where the command name led. `profile` means that the settings contain a full path. */
export const executableSourceSchema = Schema.Literals([
  'profile',
  'mise',
  'asdf',
  'volta',
  'homebrew',
  'user-bin',
  'path',
])

/** The executable that a turn with this profile starts. It never holds arguments, secrets or
 * environment values. */
export const providerLaunchSchema = mutableStruct({
  computer: Schema.String,
  command: Schema.String,
  /** Absent when no executable file matches the command. */
  executable: Schema.optional(Schema.String),
  source: Schema.optional(executableSourceSchema),
  version: Schema.optional(Schema.String),
  /** Last confirmed answer from this provider since the computer's Studio service started. */
  lastConnected: Schema.optional(
    mutableStruct({
      at: Schema.String,
      by: Schema.Literals(['check', 'turn']),
      executable: Schema.String,
    }),
  ),
})
export type ProviderLaunch = Schema.Schema.Type<typeof providerLaunchSchema>
export type ExecutableSource = Schema.Schema.Type<typeof executableSourceSchema>

const sourceLabels: Record<ExecutableSource, string> = {
  profile: 'Full path in the profile or command settings',
  mise: 'mise shim',
  asdf: 'asdf shim',
  volta: 'Volta',
  homebrew: 'Homebrew',
  'user-bin': 'Your ~/.local/bin folder',
  path: 'PATH search',
}
export const executableSourceLabel = (source: ExecutableSource) => sourceLabels[source]

/** The last confirmed session used another file than the next turn will start. */
export const launchChangedSinceConnection = (launch: ProviderLaunch) =>
  !!launch.lastConnected && launch.lastConnected.executable !== launch.executable
