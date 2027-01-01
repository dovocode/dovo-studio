import { createHash } from 'node:crypto'
import { isAbsolute, relative, sep } from 'node:path'
import { nextQueuedMessage, type Task, type TaskMetadata } from '@dovo/protocol'

export const hasAgentInput = (task: Pick<TaskMetadata, 'queue' | 'subagentInbox'>) =>
  !!nextQueuedMessage(task) || !!task.subagentInbox?.length

export const sideThreadContextHash = (messages: Task['messages']) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        messages.map((message) => ({
          id: message.id,
          role: message.role,
          text: message.text,
          file: message.file,
          attachments: message.attachments?.map((attachment) => attachment.id),
        })),
      ),
    )
    .digest('hex')

export const mentionChildId = (
  taskId: string,
  messageId: string,
  target: { runtimeId: string; botId: string },
) =>
  `mention-${createHash('sha256')
    .update(JSON.stringify([taskId, messageId, target.runtimeId, target.botId]))
    .digest('hex')}`

export const delegatedAnswer = (task: Task) => {
  const lastUser = task.messages.map((message) => message.role).lastIndexOf('user')
  if (
    task.delegation?.resultVersion &&
    task.messages[lastUser]?.id !== task.delegation.resultVersion
  )
    return ''
  return task.messages
    .slice(lastUser + 1)
    .filter((message) => message.role === 'assistant')
    .map((message) => message.text)
    .join('\n\n')
}

/** Nested terminal working directories still share their ancestor checkout's admission. */
export function checkoutPathsOverlap(first: string, second: string) {
  const contains = (root: string, path: string) => {
    const rest = relative(root, path)
    return rest === '' || (rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest))
  }
  return contains(first, second) || contains(second, first)
}
