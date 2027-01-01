import {
  runtimeRecoveryScope,
  randomUUID,
  type RuntimeConnection,
  type Workspace,
} from '@dovo/protocol'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

/** A write-ahead record, retired only after the workspace outbox reaches the runtime. */
export function composerRecoveryKey(
  connection: RuntimeConnection | null,
  taskId: string,
  startupRuntimeId?: string | null,
) {
  // A fresh composer can open before discovery learns the runtime's intrinsic ID.
  const owner =
    connection && startupRuntimeId !== undefined
      ? { ...connection, runtimeId: startupRuntimeId ?? undefined }
      : connection
  return `dovo.composer-recovery.v1.${runtimeRecoveryScope(owner)}.${encodeURIComponent(taskId)}`
}
type StartupRecovery = { repositoryId: string; editedAt: number }
const COMPOSER_RECOVERY_PREFIX = 'dovo.composer-recovery.v1.'
const MAX_EMPTY_RETIRED_RECORDS = 32
const EMPTY_RETIRED_TTL_MS = 24 * 60 * 60 * 1000

function record(key: string): {
  text: string | null
  id: string
  backup?: string
  retiredAt?: number
  sent?: boolean
  startup?: StartupRecovery
} | null {
  const raw = localStorage.getItem(key)
  if (raw === null) return null
  const value: unknown = JSON.parse(raw)
  if (
    !value ||
    typeof value !== 'object' ||
    !('text' in value) ||
    (value.text !== null && typeof value.text !== 'string') ||
    !('id' in value) ||
    typeof value.id !== 'string'
  )
    throw new Error('Saved composer recovery data is invalid. It was preserved.')
  if ('backup' in value && typeof value.backup !== 'string')
    throw new Error('Saved composer recovery data is invalid. It was preserved.')
  const startup = 'startup' in value ? value.startup : undefined
  const retiredAt =
    'retiredAt' in value && typeof value.retiredAt === 'number' && Number.isFinite(value.retiredAt)
      ? value.retiredAt
      : undefined
  return {
    text: value.text,
    id: value.id,
    sent: 'sent' in value && value.sent === true,
    ...('backup' in value && typeof value.backup === 'string' ? { backup: value.backup } : {}),
    ...(retiredAt !== undefined ? { retiredAt } : {}),
    startup:
      startup &&
      typeof startup === 'object' &&
      'repositoryId' in startup &&
      typeof startup.repositoryId === 'string' &&
      'editedAt' in startup &&
      typeof startup.editedAt === 'number' &&
      Number.isFinite(startup.editedAt)
        ? { repositoryId: startup.repositoryId, editedAt: startup.editedAt }
        : undefined,
  }
}

function pruneEmptyRetiredRecords(keepKey?: string, now = Date.now(), aggressive = false) {
  if (typeof localStorage === 'undefined' || typeof localStorage.length !== 'number') return
  const removable: Array<{ key: string; retiredAt: number }> = []
  for (let index = 0; index < localStorage.length; index++) {
    let key: string | null = null
    try {
      key = localStorage.key(index)
    } catch {
      return
    }
    if (!key?.startsWith(COMPOSER_RECOVERY_PREFIX) || key === keepKey) continue
    try {
      const item = record(key)
      if (!item || item.text !== null || item.backup) continue
      const retiredAt = item.retiredAt ?? item.startup?.editedAt ?? 0
      if (aggressive || (retiredAt > 0 && now - retiredAt >= EMPTY_RETIRED_TTL_MS)) {
        localStorage.removeItem(key)
        index--
        continue
      }
      removable.push({ key, retiredAt })
    } catch {
      // Preserve damaged records so recovery errors stay visible.
    }
  }
  const keepBudget = keepKey ? MAX_EMPTY_RETIRED_RECORDS - 1 : MAX_EMPTY_RETIRED_RECORDS
  if (removable.length <= keepBudget) return
  removable.sort((a, b) => a.retiredAt - b.retiredAt)
  for (const entry of removable.slice(0, removable.length - keepBudget)) {
    try {
      localStorage.removeItem(entry.key)
    } catch {
      return
    }
  }
}

/** Write a recovery record, reclaiming empty retired tombstones once if quota is full. */
function writeRecoveryItem(key: string, value: string, keepKey?: string) {
  try {
    localStorage.setItem(key, value)
  } catch (firstError) {
    try {
      pruneEmptyRetiredRecords(keepKey, Date.now(), true)
    } catch {
      // Fall through to retry or rethrow the original write failure.
    }
    try {
      localStorage.setItem(key, value)
    } catch {
      throw firstError
    }
  }
}

/** An unsaved startup task has no workspace row by which to find its recovery record. */
export function recoverStartupComposer(
  connection: RuntimeConnection | null,
  runtimeId: string | null,
  workspace: Pick<Workspace, 'tasks' | 'repositories'>,
) {
  let latest: (StartupRecovery & { taskId: string }) | undefined
  const prefix = composerRecoveryKey(connection, '', runtimeId)
  const existing = new Set(workspace.tasks.map((task) => task.id))
  const repositories = new Set(workspace.repositories.map((repository) => repository.id))
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index)
    if (!key?.startsWith(prefix)) continue
    try {
      const taskId = decodeURIComponent(key.slice(prefix.length))
      if (!taskId || existing.has(taskId)) continue
      const item = record(key)
      if (
        item?.text?.trim() &&
        item.startup &&
        repositories.has(item.startup.repositoryId) &&
        (!latest || item.startup.editedAt > latest.editedAt)
      )
        latest = { taskId, ...item.startup }
    } catch {
      // A damaged record stays available for recovery without preventing other drafts from opening.
    }
  }
  return latest
}

export function createComposerRecovery(key: string, startupRepositoryId?: string) {
  const initial = record(key)
  const repositoryId = startupRepositoryId ?? initial?.startup?.repositoryId
  let owned = initial?.id ?? null
  return {
    text: initial?.text ?? null,
    backup: initial?.backup ?? '',
    startup: initial?.startup !== undefined,
    protect(this: void, text: string, expected?: string) {
      // A remounted composer may have edited even the same text. Compare record identity.
      if (expected !== undefined && (record(key)?.id ?? null) !== owned) return false
      const id = randomUUID()
      const startup =
        repositoryId === undefined ? undefined : { repositoryId, editedAt: Date.now() }
      writeRecoveryItem(key, JSON.stringify({ text, id, startup }), key)
      owned = id
      return true
    },
    discardBackup(this: void) {
      const current = record(key)
      if (current?.id === owned && current.text === null) {
        const now = Date.now()
        writeRecoveryItem(
          key,
          JSON.stringify({ text: null, id: owned, backup: '', retiredAt: now, sent: current.sent }),
          key,
        )
        pruneEmptyRetiredRecords(key, now)
      }
    },
    consumed(this: void) {
      const current = record(key)
      return current?.id === owned && current.sent === true
    },
    checkpoint(this: void) {
      return owned
    },
    retire(this: void, checkpoint: string | null, submitted?: string) {
      // Keep a bounded revision marker after sync, so a stale acknowledgement cannot clear
      // identical text written by a newer composer. Synced text is no longer replayed.
      const current = record(key)
      if (checkpoint === null || current?.id !== checkpoint) return false
      const text = current.text ?? current.backup ?? ''
      if (submitted !== undefined && text.trim() !== submitted.trim()) return false
      const backup = submitted === undefined ? text : ''
      const now = Date.now()
      writeRecoveryItem(
        key,
        JSON.stringify({
          text: null,
          id: checkpoint,
          ...((submitted !== undefined || current.sent) && { sent: true }),
          backup,
          ...(backup === '' ? { retiredAt: now } : {}),
          startup: current.startup,
        }),
        key,
      )
      if (backup === '') pruneEmptyRetiredRecords(key, now)
      return true
    },
  }
}

/** Caret records must include the thread without exposing a credential-bearing scope string. */
export function composerCaretRecoveryKey(scope: string | undefined, taskId: string) {
  return `dovo.composer-caret.v1.${bytesToHex(sha256(utf8ToBytes(JSON.stringify([scope ?? '', taskId]))))}`
}
