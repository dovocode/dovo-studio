import { vi } from 'vite-plus/test'

export const driver = { callTool: vi.fn() }

export class Client {
  async connect() {}
  async close() {}
  callTool = driver.callTool
}
