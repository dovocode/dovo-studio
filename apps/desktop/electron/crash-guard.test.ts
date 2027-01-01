import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { installDesktopCrashGuard, readDesktopCrashHistory } from './crash-guard.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('desktop crash guard', () => {
  it('records uncaughtException, unhandledRejection, and non-clean child-process-gone events', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-desktop-crash-'))
    tempDirs.push(dir)
    const proc = new EventEmitter()
    const appEvents = new EventEmitter()
    const logger = { error: vi.fn() }

    const dispose = installDesktopCrashGuard({
      app: {
        getPath: () => dir,
        on: (event, listener) => {
          appEvents.on(event, listener)
        },
      },
      proc: proc as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
      logger,
    })

    try {
      proc.emit('uncaughtException', new Error('Socket failed with token=secret_abc123'))
      proc.emit('unhandledRejection', new Error('Race timed out'))
      appEvents.emit('child-process-gone', {}, { type: 'GPU', reason: 'clean-exit', exitCode: 0 })
      appEvents.emit(
        'child-process-gone',
        {},
        { type: 'GPU', reason: 'crashed', exitCode: 139, serviceName: 'viz' },
      )

      const history = readDesktopCrashHistory(dir)
      expect(history).toHaveLength(3)
      expect(history[0]).toMatchObject({
        kind: 'child-process-gone',
        detail: { type: 'GPU', reason: 'crashed', exitCode: 139, serviceName: 'viz' },
      })
      expect(history[1]?.kind).toBe('unhandledRejection')
      expect(history[2]?.kind).toBe('uncaughtException')
      expect(logger.error).toHaveBeenCalledTimes(3)
    } finally {
      dispose()
    }
  })
})
