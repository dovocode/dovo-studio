import { randomUUID } from 'node:crypto'
import { planModeIssue, resolveTaskAgent } from '@dovo/protocol'
import { z } from 'zod'
import type { Services } from '../../services.js'
import { HttpError } from '../../errors.js'
import {
  desktopFiles,
  desktopClipboard,
  desktopVolume,
  selectedDesktopPackages,
} from '../../computer-use/bot-desktop.js'

const resolution = z.enum(['1280x800', '1440x900', '1920x1080'])
const botId = z.string().min(1).max(200)
export async function desktopControl(s: Services, path: string, value: unknown) {
  const owner = { runtimeId: s.runtimeId, ...z.object({ botId }).parse(value) }
  const task = s.store.task(owner.botId)
  const bot = task.bot
  if (!bot || task.replica) throw new HttpError(404, 'Bot not found.')
  if (path === '/api/bots/orchestrator/preflight') {
    const agent = resolveTaskAgent(task, s.store.get().agents)
    const issue = agent ? planModeIssue(agent) : 'Choose a harness.'
    const warnings: { code: string; message: string; fixable?: boolean }[] = []
    if (issue) warnings.push({ code: 'read-only', message: issue, fixable: true })
    if (agent) {
      const resources = s.store.taskResources(task, agent)
      for (const code of ['mcpServers', 'skills', 'plugins', 'hooks'] as const) {
        if (resources[code]?.some((item) => item.enabled))
          warnings.push({ code, message: code + ' will pause during read-only orchestration.' })
      }
    }
    if (bot.desktop)
      warnings.push({
        code: 'desktop',
        message: 'The dedicated desktop will pause during orchestration.',
      })
    return { ok: true, compatible: !issue, warnings }
  }
  if (!bot.desktop || task.archivedAt)
    throw new HttpError(403, 'Enable the dedicated Bot computer first.')
  const desktops = s.computerUseBroker.botDesktops
  const disconnect = async () => {
    if (s.remoteDesktop.status()?.botId === task.id) await s.remoteDesktop.stop()
  }
  switch (path) {
    case '/api/bots/desktop/status':
      return desktops.details(owner)
    case '/api/bots/desktop/lifecycle': {
      const input = z
        .strictObject({
          botId,
          action: z.enum([
            'start',
            'stop',
            'restart',
            'extend-idle',
            'refresh-image',
            'reset-chrome',
          ]),
          resolution: resolution.optional(),
          extraMinutes: z.int().min(1).max(1440).optional(),
        })
        .parse(value)
      const logs = await desktops.manage(owner, input.action, disconnect, input)
      if (input.resolution && ['start', 'restart', 'refresh-image'].includes(input.action))
        s.store.updateTask(task.id, (t) => ({
          ...t,
          bot: t.bot && {
            ...t.bot,
            desktopResolution: input.resolution,
            revision: randomUUID(),
            updatedAt: new Date().toISOString(),
          },
        }))
      const status = await desktops.details(owner)
      return input.action === 'refresh-image' ? { ok: true, logs, status } : status
    }
    case '/api/bots/desktop/apps': {
      const input = z
        .strictObject({
          botId,
          action: z.enum(['list', 'apply', 'clear']),
          packages: z
            .array(z.string().regex(/^[a-z0-9][a-z0-9.+-]{0,126}[a-z0-9]$/))
            .max(20)
            .optional(),
        })
        .parse(value)
      if (input.action === 'list')
        return {
          ok: true,
          selectedApps: await selectedDesktopPackages(
            owner,
            AbortSignal.timeout(1200000),
            () => {},
          ),
        }
      const log = await desktops.manage(owner, input.action, disconnect, input)
      return {
        ok: true,
        selectedApps: (await desktops.details(owner)).selectedApps,
        applied: input.action === 'apply',
        log: log.join('\n'),
      }
    }
    case '/api/bots/desktop/files':
      return desktopFiles(
        desktops.runningId(owner),
        z
          .strictObject({
            botId,
            action: z.enum(['list', 'upload', 'delete']),
            name: z.string().optional(),
            dataBase64: z.string().optional(),
          })
          .parse(value),
      )
    case '/api/bots/desktop/clipboard':
      return desktopClipboard(
        desktops.runningId(owner),
        z
          .strictObject({ botId, action: z.enum(['send', 'read']), text: z.string().optional() })
          .parse(value),
      )
    case '/api/bots/desktop/export':
      return desktopVolume(owner, 'export')
    default:
      throw new HttpError(404, 'Unknown desktop action.')
  }
}
