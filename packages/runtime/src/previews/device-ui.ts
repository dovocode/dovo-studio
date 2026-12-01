import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { Schema } from 'effect'
import { decode, mutableStruct, type PreviewDevice, type previewActionSchema } from '@dovo/protocol'
import { HttpError } from '../errors.js'

const exec = promisify(execFile)
const attributesSchema = mutableStruct({
  text: Schema.optional(Schema.String),
  accessibilityText: Schema.optional(Schema.String),
  resourceId: Schema.optional(Schema.String),
  enabled: Schema.optional(Schema.String),
  password: Schema.optional(Schema.String),
  visible: Schema.optional(Schema.String),
})
const nodeSchema = mutableStruct({
  attributes: Schema.optional(attributesSchema),
  children: Schema.optional(Schema.Array(Schema.Unknown)),
})

export function deviceUiNodes(raw: unknown) {
  const nodes: { label?: string; identifier?: string; enabled: boolean }[] = []
  const visit = (value: unknown, depth: number) => {
    if (depth > 40 || nodes.length >= 100) return
    const { attributes, children } = decode(nodeSchema, value)
    if (attributes?.password === 'true' || attributes?.visible === 'false') return
    const label = (attributes?.accessibilityText || attributes?.text)?.slice(0, 250)
    const identifier = attributes?.resourceId?.slice(0, 250)
    if (label || identifier)
      nodes.push({ label, identifier, enabled: attributes?.enabled !== 'false' })
    children?.forEach((child) => visit(child, depth + 1))
  }
  visit(raw, 0)
  return nodes
}

export async function deviceUi(
  device: PreviewDevice,
  input: typeof previewActionSchema.Type,
  authorize: () => void,
  signal?: AbortSignal,
) {
  if (device.kind === 'physical' || device.state !== 'booted')
    throw new HttpError(
      409,
      'Choose a running simulator or emulator with Maestro to inspect native controls.',
    )
  const serial = device.platform === 'ios' ? device.id.slice(4) : device.runtime
  const run = async (args: string[]) => {
    authorize()
    const result = await exec('maestro', ['--device', serial, ...args], {
      signal,
      timeout: 45000,
      maxBuffer: 1024 * 1024,
    })
    authorize()
    return result.stdout.trim()
  }
  const nodes = async () => deviceUiNodes(JSON.parse(await run(['hierarchy', '--no-ansi'])))
  if (input.action === 'ui_snapshot') return { ok: true as const, nodes: await nodes() }
  if (!input.label || !input.bundleId)
    throw new HttpError(400, 'Choose a label or identifier and an app bundle ID.')
  // Maestro selectors are regular expressions. Keep user-supplied labels literal and exact.
  const literal = `^${input.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`
  const selector = input.byId ? { id: literal } : { text: literal }
  if (input.action === 'ui_tap') {
    const matches = (await nodes()).filter(
      (node) => node.enabled && (input.byId ? node.identifier : node.label) === input.label,
    )
    if (matches.length !== 1)
      throw new HttpError(
        409,
        'Choose one enabled control from a fresh native snapshot. Use its identifier if labels overlap.',
      )
  }
  const directory = await mkdtemp(join(tmpdir(), 'dovo-device-ui-'))
  try {
    const flow =
      input.action === 'ui_tap'
        ? { tapOn: selector }
        : {
            extendedWaitUntil: { visible: selector, timeout: input.timeoutMs ?? 10000 },
          }
    const file = join(directory, 'action.yaml')
    await writeFile(file, `appId: ${input.bundleId}\n---\n- ${JSON.stringify(flow)}\n`, {
      mode: 0o600,
    })
    await run(['test', '--no-ansi', '--debug-output', directory, file])
    return { ok: true as const, nodes: await nodes() }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
