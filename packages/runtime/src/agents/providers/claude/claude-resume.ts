import { open, readdir, lstat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Agent, NativeSkill } from '@dovo/protocol'
import type { AgentRun } from '../../execution/types.js'

const config = (agent: Agent) =>
  agent.env?.CLAUDE_CONFIG_DIR || join(agent.env?.HOME || homedir(), '.claude')

export function claudeReply(prompt: string) {
  return prompt.replace(/^([ \t]*>+[ \t]*)\/(?=[\w.-])/gm, '$1\\/')
}

export async function claudeSkills(agent: Agent, cwd: string, signal: AbortSignal) {
  const skills = new Map<string, NativeSkill>()
  for (const root of [
    join(cwd, '.claude', 'skills'),
    join(config(agent), 'skills'),
    join(config(agent), 'skills', 'claude.ai'),
  ]) {
    for (const entry of (await readdir(root, { withFileTypes: true }).catch(() => [])).slice(
      0,
      200,
    )) {
      signal.throwIfAborted()
      if (!entry.isDirectory()) continue
      const file = join(root, entry.name, 'SKILL.md')
      const info = await lstat(file).catch(() => undefined)
      if (!info?.isFile() || info.size > 1024 * 1024) continue
      const text = await readFile(file, { encoding: 'utf8', signal }).catch(() => '')
      if (!text) continue
      const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
      const name = (/^name:\s*(.+)$/m.exec(header)?.[1] ?? entry.name)
        .trim()
        .replace(/^["']|["']$/g, '')
        .replace(/^claude\.ai[:/]/i, '')
      const key = name.normalize('NFC').toLowerCase()
      if (!skills.has(key))
        skills.set(key, { name, description: /^description:\s*(.+)$/m.exec(header)?.[1] })
    }
  }
  return [...skills.values()]
}

/** Only replay complete boundaries written after Studio last finished this session. */
export async function resumeClaudeCompactions(run: AgentRun) {
  if (
    !run.sessionId ||
    !run.resumeAfter ||
    run.sandbox ||
    run.forkSession ||
    !/^[\w-]+$/.test(run.sessionId)
  )
    return
  const file = join(
    config(run.agent),
    'projects',
    run.cwd.replace(/[^a-zA-Z0-9]/g, '-'),
    run.sessionId + '.jsonl',
  )
  const handle = await open(file, 'r').catch(() => undefined)
  if (!handle) return
  try {
    const { size } = await handle.stat()
    const buffer = Buffer.alloc(Math.min(size, 4 * 1024 * 1024))
    await handle.read(buffer, 0, buffer.length, size - buffer.length)
    for (const line of buffer.toString().split('\n')) {
      if (!line.includes('compact_boundary')) continue
      let row
      try {
        row = JSON.parse(line)
      } catch {
        continue
      }
      if (
        row?.type === 'system' &&
        row.subtype === 'compact_boundary' &&
        row.sessionId === run.sessionId &&
        Date.parse(row.timestamp) > Date.parse(run.resumeAfter)
      )
        run.onEvent?.('system', {
          type: 'system',
          subtype: 'compact_boundary',
          compact_metadata: row.compactMetadata ?? row.compact_metadata,
          session_id: run.sessionId,
        })
    }
  } finally {
    await handle.close()
  }
}
