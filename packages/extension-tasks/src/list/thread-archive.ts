import { Schema } from 'effect'

export const threadArchiveExportSchema = Schema.Struct({
  ok: Schema.Boolean,
  filename: Schema.String,
  encoding: Schema.Literal('gzip-base64'),
  dataBase64: Schema.String,
  uncompressedBytes: Schema.Number,
  compressedBytes: Schema.Number,
})

export const threadArchiveSchema = Schema.Struct({
  version: Schema.Literal(1),
  task: Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    messages: Schema.Array(
      Schema.Struct({
        role: Schema.String,
        text: Schema.String,
        createdAt: Schema.optional(Schema.String),
      }),
    ),
  }),
  tools: Schema.Array(
    Schema.Struct({ time: Schema.String, summary: Schema.String, payload: Schema.Unknown }),
  ),
})
export type ThreadArchive = typeof threadArchiveSchema.Type
export const threadArchiveInspectSchema = Schema.Struct({
  ok: Schema.Boolean,
  archive: threadArchiveSchema,
})

export const threadArchiveSuffix = '.dovo-thread.gz'
export const maxThreadArchiveBytes = 32 * 1024 * 1024

export function threadArchiveIssue(file: { name: string; size: number }) {
  if (!file.name.toLowerCase().endsWith(threadArchiveSuffix))
    return 'Choose a .dovo-thread.gz file.'
  if (!file.size) return 'This file is empty.'
  if (file.size > maxThreadArchiveBytes) return 'This archive is larger than 32 MiB.'
  return null
}

/** The thread title as a file name, so exported archives are easy to tell apart. */
export function threadArchiveName(title: string, fallback: string) {
  const name = title
    .normalize('NFKD')
    .replace(/[^\w\s.-]/g, '')
    .trim()
    .replace(/[\s.]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return name ? name + threadArchiveSuffix : fallback
}

export type ArchiveItem =
  | { kind: 'message'; role: string; text: string; time?: string }
  | { kind: 'tool'; summary: string; detail: string; time: string }

const detail = (payload: unknown) =>
  typeof payload === 'string' ? payload : (JSON.stringify(payload, null, 2) ?? '')

/** Messages in conversation order, with each tool call at the time it ran. */
export function archiveTimeline({ task, tools }: ThreadArchive): ArchiveItem[] {
  const pending = [...tools].sort((a, b) => a.time.localeCompare(b.time))
  const items: ArchiveItem[] = []
  for (const { role, text, createdAt } of task.messages) {
    while (createdAt && pending[0] && pending[0].time < createdAt)
      items.push(tool(pending.shift()!))
    items.push({ kind: 'message', role, text, time: createdAt })
  }
  return [...items, ...pending.map(tool)]
}
const tool = ({ time, summary, payload }: ThreadArchive['tools'][number]): ArchiveItem => ({
  kind: 'tool',
  summary,
  detail: detail(payload),
  time,
})
