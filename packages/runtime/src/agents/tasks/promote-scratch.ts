import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

/** Promote a scratch/general thread into a real registered project/repository while
 * preserving all messages, drafts, attachments, and session history. */
export function promoteScratchThreadToProject(
  s: Services,
  input: {
    taskId: string
    repositoryId?: string
    projectPath?: string
    projectName?: string
  },
): { ok: boolean; taskId: string; repositoryId: string; createdRepository: boolean } {
  const workspace = s.store.get()
  const task = workspace.tasks.find((t) => t.id === input.taskId)
  if (!task) throw new HttpError(404, 'Thread not found.')
  if (task.repositoryId !== SCRATCH_PROJECT_ID) {
    throw new HttpError(409, 'Only scratch/general threads can be promoted to a project.')
  }

  let targetRepoId = input.repositoryId
  let createdRepository = false

  if (targetRepoId) {
    const existing = workspace.repositories.find((r) => r.id === targetRepoId)
    if (!existing) throw new HttpError(404, 'Target project not found.')
  } else if (input.projectPath?.trim()) {
    const absPath = resolve(input.projectPath.trim())
    if (!statSync(absPath, { throwIfNoEntry: false })?.isDirectory()) {
      throw new HttpError(400, `Project folder does not exist: ${absPath}`)
    }
    const existingByPath = workspace.repositories.find((r) => resolve(r.path) === absPath)
    if (existingByPath) {
      targetRepoId = existingByPath.id
    } else {
      targetRepoId = randomUUID()
      createdRepository = true
      const name = input.projectName?.trim() || basename(absPath) || 'Project'
      s.store.update((current) => ({
        ...current,
        repositories: [
          ...current.repositories,
          {
            id: targetRepoId!,
            name,
            path: absPath,
            ...(statSync(resolve(absPath, '.git'), { throwIfNoEntry: false })
              ? { branch: 'main' }
              : { kind: 'folder' as const, branch: '' }),
          },
        ],
      }))
    }
  } else {
    throw new HttpError(400, 'Provide either repositoryId or projectPath to promote this thread.')
  }

  const now = new Date().toISOString()
  s.store.updateTaskHistory(input.taskId, (current) => ({
    ...current,
    repositoryId: targetRepoId!,
    updatedAt: now,
    messages: [
      ...current.messages,
      {
        id: randomUUID(),
        role: 'assistant' as const,
        text: `Promoted this scratch thread to project ${targetRepoId}. Full conversation history and drafts were preserved.`,
        createdAt: now,
      },
    ],
  }))

  s.activity.add('task', input.taskId, 'Promoted scratch thread to project', {
    repositoryId: targetRepoId,
    createdRepository,
  })
  return {
    ok: true,
    taskId: input.taskId,
    repositoryId: targetRepoId,
    createdRepository,
  }
}
