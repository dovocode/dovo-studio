import { Schema } from 'effect'
import { mutableStruct, mutableArray, minValue, maxValue } from '../../shared/schema.js'
const text = (maximum = 200) => maxValue(minValue(Schema.String, 1), maximum)
const port = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
)
export const deviceHostTransportSchema = Schema.Literals(['ssh', 'direct'])
export type DeviceHostTransport = Schema.Schema.Type<typeof deviceHostTransportSchema>
export const deviceHostSshHostSchema = text(255).pipe(
  Schema.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9.:%_-]*$/)),
)
export const deviceHostSshUserSchema = text(100).pipe(
  Schema.check(Schema.isPattern(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/)),
)
export const deviceHostSshPortSchema = port
const fields = {
  id: text(80).pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/))),
  name: text(),
  transport: Schema.optional(deviceHostTransportSchema),
  sshHost: Schema.optional(deviceHostSshHostSchema),
  sshUser: Schema.optional(deviceHostSshUserSchema),
  sshPort: Schema.optional(deviceHostSshPortSchema),
  identityFile: Schema.optional(
    text(4096).pipe(
      Schema.check(
        Schema.makeFilter((value) =>
          value
            .split('')
            .every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127),
        ),
      ),
    ),
  ),
  runtimeAddress: text(4096).pipe(
    Schema.check(
      Schema.makeFilter((value) => {
        try {
          const url = new URL(value)
          return (
            ['http:', 'https:'].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash &&
            url.pathname === '/'
          )
        } catch {
          return false
        }
      }),
    ),
  ),
  agentAccess: Schema.Boolean,
}
const requireTransportFields = Schema.makeFilter(
  (value: {
    transport?: DeviceHostTransport
    sshHost?: string
    sshUser?: string
    sshPort?: number
  }) =>
    value.transport === 'direct' ||
    (Boolean(value.sshHost) && Boolean(value.sshUser) && value.sshPort !== undefined),
  { message: 'SSH device hosts require sshHost, sshUser, and sshPort.' },
)
export function deviceHostTransport(
  host: Pick<{ transport?: DeviceHostTransport }, 'transport'>,
): DeviceHostTransport {
  return host.transport ?? 'ssh'
}
export const deviceHostSchema = mutableStruct({
  ...fields,
  token: Schema.optional(maxValue(Schema.String, 4096)),
}).pipe(Schema.check(requireTransportFields))
export type DeviceHost = Schema.Schema.Type<typeof deviceHostSchema>
export const publicDeviceHostSchema = mutableStruct({ ...fields, hasToken: Schema.Boolean }).pipe(
  Schema.check(requireTransportFields),
)
export type PublicDeviceHost = Schema.Schema.Type<typeof publicDeviceHostSchema>
export const deviceHostSettingsSchema = mutableStruct({
  enabled: Schema.optional(Schema.Boolean),
  revision: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
    ),
  ),
  hosts: maxValue(mutableArray(deviceHostSchema), 20),
  defaultHostId: Schema.optional(fields.id),
})
export const deviceHostSettingsResultSchema = mutableStruct({
  enabled: Schema.optional(Schema.Boolean),
  revision: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
    ),
  ),
  hosts: mutableArray(publicDeviceHostSchema),
  defaultHostId: Schema.optional(fields.id),
})
export type DeviceHostSettings = Schema.Schema.Type<typeof deviceHostSettingsSchema>
export const deviceHostTestResultSchema = mutableStruct({
  ok: Schema.Boolean,
  rttMs: Schema.optional(Schema.Number),
  runtimeVersion: Schema.optional(Schema.String),
  sdks: Schema.optional(mutableArray(Schema.String)),
  checks: mutableArray(
    mutableStruct({ name: Schema.String, ok: Schema.Boolean, message: Schema.String }),
  ),
})
export type DeviceHostTestResult = Schema.Schema.Type<typeof deviceHostTestResultSchema>
export const sshConfigHostSchema = mutableStruct({
  alias: text(255),
  hostName: text(255),
  user: Schema.optional(text(100)),
  port: Schema.optional(port),
  identityFile: Schema.optional(text(4096)),
})
export type SshConfigHost = Schema.Schema.Type<typeof sshConfigHostSchema>
export const sshConfigImportResultSchema = mutableStruct({
  hosts: mutableArray(sshConfigHostSchema),
  path: Schema.optional(Schema.String),
})
export type SshConfigImportResult = Schema.Schema.Type<typeof sshConfigImportResultSchema>
export const deviceHostInstallSchema = mutableStruct({
  taskId: text(),
  id: text(500),
  hostId: Schema.optional(fields.id),
  artifactPath: text(4096),
})
const deviceDeployId = text(80).pipe(Schema.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)))
export const deviceDeployTargetSchema = mutableStruct({
  id: text(500),
  revision: Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-f0-9]{40}$/))),
  buildNumber: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 2_100_000_000 })),
  ),
})
const deviceDeployScope = { taskId: text(), requestId: deviceDeployId }
export const deviceDeployCommandSchema = Schema.Union([
  mutableStruct({
    ...deviceDeployScope,
    action: Schema.Literal('start'),
    ...deviceDeployTargetSchema.fields,
  }),
  mutableStruct({
    ...deviceDeployScope,
    action: Schema.Literal('status'),
    waitMs: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isInt()),
        Schema.check(Schema.isBetween({ minimum: 0, maximum: 30000 })),
      ),
    ),
  }),
  mutableStruct({ ...deviceDeployScope, action: Schema.Literal('cancel') }),
  mutableStruct({ ...deviceDeployScope, action: Schema.Literal('resume') }),
  mutableStruct({
    ...deviceDeployScope,
    action: Schema.Literal('launch-installed'),
    ...deviceDeployTargetSchema.fields,
  }),
])
export const deviceDeployResultSchema = mutableStruct({
  built: Schema.optional(Schema.Boolean),
  installedBuild: Schema.optional(Schema.String),
  verification: Schema.optional(Schema.Literals(['matched', 'replaced', 'unknown'])),
  installed: Schema.Boolean,
  launched: Schema.Boolean,
  message: Schema.String,
  blocker: Schema.optional(Schema.Literals(['locked', 'unavailable', 'unknown'])),
})
export type DeviceDeployTarget = Schema.Schema.Type<typeof deviceDeployTargetSchema>
export type DeviceDeployCommand = Schema.Schema.Type<typeof deviceDeployCommandSchema>
export type DeviceDeployResult = Schema.Schema.Type<typeof deviceDeployResultSchema>
export const iosDeployRepoCandidateSchema = mutableStruct({
  path: Schema.String,
  name: Schema.String,
  origin: Schema.String,
})
export const iosDeployTeamCandidateSchema = mutableStruct({
  teamId: Schema.String,
  name: Schema.String,
  hasSigningIdentity: Schema.Boolean,
  hasDovoProfile: Schema.Boolean,
})
export const iosDeployConfigResultSchema = mutableStruct({
  supported: Schema.Boolean,
  configured: Schema.Boolean,
  repository: Schema.optional(Schema.String),
  teamId: Schema.optional(Schema.String),
  envFileConfigured: Schema.Boolean,
  detectedRepositories: mutableArray(iosDeployRepoCandidateSchema),
  detectedTeams: mutableArray(iosDeployTeamCandidateSchema),
})
export const iosDeployConfigUpdateSchema = mutableStruct({
  repository: maxValue(Schema.String, 4096),
  teamId: maxValue(Schema.String, 32),
})
export type IosDeployRepoCandidate = Schema.Schema.Type<typeof iosDeployRepoCandidateSchema>
export type IosDeployTeamCandidate = Schema.Schema.Type<typeof iosDeployTeamCandidateSchema>
export type IosDeployConfigResult = Schema.Schema.Type<typeof iosDeployConfigResultSchema>
export type IosDeployConfigUpdate = Schema.Schema.Type<typeof iosDeployConfigUpdateSchema>
export const deviceHostForwardSchema = mutableStruct({
  taskId: text(),
  hostId: fields.id,
  localPort: port,
  remotePort: port,
  exposeToNetwork: Schema.optional(Schema.Boolean),
  durationSeconds: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 3600 })),
    ),
  ),
})

export const deviceHostForwardResultSchema = mutableStruct({
  ok: Schema.Literal(true),
  id: Schema.String,
  url: Schema.String,
  expiresAt: Schema.String,
})

export const deviceHostForwardsResultSchema = mutableStruct({
  forwards: mutableArray(
    mutableStruct({
      ...deviceHostForwardResultSchema.fields,
      hostId: fields.id,
      localPort: port,
      remotePort: port,
      exposeToNetwork: Schema.Boolean,
    }),
  ),
})
