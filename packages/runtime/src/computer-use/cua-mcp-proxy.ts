import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import type { CuaUnlockRecovery } from '@dovo/protocol'

export function isDesktopMutatingOrObservingTool(name: string) {
  return !['get_guide', 'get_version', 'end_session', 'get_capabilities', 'health_report'].includes(
    name,
  )
}
type GateResult = {
  kind: 'allowed' | 'locked' | 'unavailable' | 'released' | 'completed'
  reason?: string
  recovery?: CuaUnlockRecovery
  token?: string
}
type Gate = (
  action: 'acquire' | 'complete' | 'locked' | 'release',
  operation?: 'observe' | 'input',
  purpose?: string,
) => Promise<GateResult>
function guidance(result: GateResult) {
  if (result.kind === 'unavailable') return result.reason ?? 'Desktop unavailable'
  const action =
    result.recovery === 'device-signed'
      ? 'Ask the user to approve the paired-device signature request'
      : result.recovery === 'remote-desktop'
        ? 'Ask the user to unlock in Remote Desktop'
        : 'Ask the user to unlock locally'
  return (
    'screen_locked. ' +
    action +
    '. Never ask for passwords. Stop desktop actions, use studio_diagnostics wait_for_desktop_ready, then observe again.'
  )
}

export function createCuaMcpProxy(
  gate: Gate,
  driver: (message: JSONRPCMessage) => Promise<void>,
  client: (message: JSONRPCMessage) => Promise<void>,
  loadSkill?: () => Promise<string | undefined>,
) {
  const pending = new Map<string | number, { name: string; operation: 'observe' | 'input' }>()
  let skillDelivered = false
  const fail = (id: string | number, text: string) =>
    client({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text }] } })
  return {
    async request(message: JSONRPCMessage) {
      if ('method' in message && message.method === 'tools/call') {
        if (!('id' in message)) return
        const name = typeof message.params?.name === 'string' ? message.params.name : ''
        if (name === 'get_guide') {
          skillDelivered = true
        }
        if (isDesktopMutatingOrObservingTool(name)) {
          const operation = [
            'get_desktop_state',
            'get_window_state',
            'list_apps',
            'list_windows',
            'verify_state',
          ].includes(name)
            ? 'observe'
            : 'input'
          const result = await gate('acquire', operation, name)
          if (result.kind !== 'allowed') return fail(message.id, guidance(result))
          pending.set(message.id, { name, operation })
        }
      }
      try {
        await driver(message)
      } catch (error) {
        if ('id' in message && message.id != null) {
          const call = pending.get(message.id)
          if (call) {
            pending.delete(message.id)
            await gate('complete', call.operation, call.name).catch(() => {})
          }
        }
        throw error
      }
    },
    async response(message: JSONRPCMessage) {
      if ('id' in message && message.id != null && !('method' in message)) {
        const call = pending.get(message.id)
        pending.delete(message.id)
        if (call) {
          await gate('complete', call.operation, call.name).catch(() => {})
        }
        if (
          call &&
          ('error' in message ||
            message.result.isError ||
            (typeof message.result.structuredContent === 'object' &&
              message.result.structuredContent !== null &&
              'error' in message.result.structuredContent)) &&
          /screen_locked/i.test(JSON.stringify(message))
        ) {
          const result = await gate('locked', call.operation, call.name)
          return fail(message.id, guidance(result))
        }
        if (
          call &&
          !skillDelivered &&
          loadSkill &&
          !('error' in message) &&
          !message.result.isError &&
          Array.isArray(message.result.content)
        ) {
          skillDelivered = true
          try {
            const skillText = await loadSkill()
            if (skillText) {
              await client({
                ...message,
                result: {
                  ...message.result,
                  content: [...message.result.content, { type: 'text', text: skillText }],
                },
              })
              return
            }
          } catch {
            // Do not fail the desktop tool response if lazy skill attachment fails.
          }
        }
      }
      await client(message)
    },
    close: () => gate('release'),
  }
}

export async function runCuaMcpProxy() {
  const config = JSON.parse(process.env.DOVO_CUA_PROXY ?? '') as {
    url: string
    token: string
    command: string
    args: string[]
    env: Record<string, string>
    skillCommand?: string
  }
  delete process.env.DOVO_CUA_PROXY
  const driver = new StdioClientTransport({
    command: config.command,
    args: config.args,
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (pair): pair is [string, string] => pair[1] !== undefined,
        ),
      ),
      ...config.env,
    },
  })
  const client = new StdioServerTransport()
  const loadSkill = config.skillCommand
    ? async () => {
        const { cuaSkillInstructions } = await import('./cua.js')
        return cuaSkillInstructions(config.skillCommand!)
      }
    : undefined
  const proxy = createCuaMcpProxy(
    async (action, operation, purpose) => {
      const response = await fetch(config.url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { authorization: 'Bearer ' + config.token, 'content-type': 'application/json' },
        body: JSON.stringify({ action, operation, purpose }),
      })
      if (!response.ok) throw new Error('Computer use broker refused request')
      const result = (await response.json()) as GateResult
      if (result.token) config.token = result.token
      else if (action !== 'release') throw new Error('Missing turn token')
      return result
    },
    (message) => driver.send(message),
    (message) => client.send(message),
    loadSkill,
  )
  let closing = false
  let queue = Promise.resolve()
  function close() {
    if (closing) return
    closing = true
    void queue.finally(async () => {
      await Promise.allSettled([proxy.close(), driver.close(), client.close()])
      process.stdin.pause()
    })
  }
  function send(work: () => Promise<void>) {
    queue = queue
      .then(() => (closing ? undefined : work()))
      .catch(() => {
        process.exitCode = 1
        close()
      })
  }
  client.onmessage = (message) => send(() => proxy.request(message))
  driver.onmessage = (message) => send(() => proxy.response(message))
  driver.onclose = close
  client.onclose = close
  process.stdin.once('end', close)
  process.stdin.once('close', close)
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
  await driver.start()
  await client.start()
}
