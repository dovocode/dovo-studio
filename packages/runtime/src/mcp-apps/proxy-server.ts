import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { decode, mcpServerSchema } from '@dovo/protocol'

export function proxyServer(name: string, url: string, token: string) {
  const adjacent = new URL('./proxy.js', import.meta.url)
  const script = existsSync(adjacent)
    ? adjacent
    : new URL('../../dist/mcp-apps/proxy.js', import.meta.url)
  return decode(mcpServerSchema, {
    name,
    enabled: true,
    transport: 'stdio',
    command: process.execPath,
    args: [fileURLToPath(script)],
    envValues: {
      ELECTRON_RUN_AS_NODE: '1',
      DOVO_MCP_BRIDGE_TOKEN: token,
      DOVO_MCP_BRIDGE_URL: url,
    },
  })
}
