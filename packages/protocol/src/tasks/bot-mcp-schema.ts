import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, strictStruct, urlSchema } from '../shared/schema.js'

const serverName = maxValue(minValue(Schema.String, 1), 80).pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9._-]+$/)),
)
const environmentName = maxValue(minValue(Schema.String, 1), 120).pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_]*$/)),
)

/** Bot-managed MCP server payload. Literal secret values stay outside agent tool arguments;
 * updating an existing Bot-owned server preserves any human-stored envValues/headerValues. */
export const botMcpServerInputSchema = strictStruct({
  name: serverName,
  enabled: Schema.optional(Schema.Boolean),
  transport: Schema.Literals(['stdio', 'http']),
  acpTransport: Schema.optional(Schema.Boolean),
  command: Schema.optional(maxValue(Schema.String, 2000)),
  args: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 4000)), 100)),
  url: Schema.optional(maxValue(Schema.String, 4000)),
  env: Schema.optional(Schema.Record(environmentName, Schema.mutableKey(environmentName))),
  headerEnv: Schema.optional(
    Schema.Record(
      Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9-]+$/))),
      Schema.mutableKey(environmentName),
    ),
  ),
  bearerTokenEnv: Schema.optional(Schema.Union([Schema.Literal(''), environmentName])),
  oauth: Schema.optional(strictStruct({ scope: Schema.optional(maxValue(Schema.String, 1000)) })),
  sourceUrl: Schema.optional(urlSchema()),
  sourceRevision: Schema.optional(maxValue(Schema.String, 200)),
})

export type BotMcpServerInput = Schema.Schema.Type<typeof botMcpServerInputSchema>

export const botMcpToolInputSchema = strictStruct({
  action: Schema.Literals(['list', 'toggle', 'upsert', 'remove']),
  name: Schema.optional(serverName),
  enabled: Schema.optional(Schema.Boolean),
  server: Schema.optional(botMcpServerInputSchema),
})

export type BotMcpToolInput = Schema.Schema.Type<typeof botMcpToolInputSchema>
