import { expect, it } from 'vite-plus/test'
import {
  archiveTimeline,
  maxThreadArchiveBytes,
  threadArchiveIssue,
  threadArchiveName,
} from './thread-archive'

it('accepts an archive and explains why another file does not open', () => {
  expect(threadArchiveIssue({ name: 'Fix-login.dovo-thread.gz', size: 900 })).toBeNull()
  expect(threadArchiveIssue({ name: 'notes.gz', size: 900 })).toContain('.dovo-thread.gz')
  expect(threadArchiveIssue({ name: 'a.dovo-thread.gz', size: 0 })).toContain('empty')
  expect(
    threadArchiveIssue({ name: 'a.dovo-thread.gz', size: maxThreadArchiveBytes + 1 }),
  ).toContain('32 MiB')
})

it('names the file after the thread and never escapes the folder', () => {
  expect(threadArchiveName('Fix login: café', 'id.dovo-thread.gz')).toBe(
    'Fix-login-cafe.dovo-thread.gz',
  )
  expect(threadArchiveName('../../etc/passwd', 'id.dovo-thread.gz')).toBe(
    'etcpasswd.dovo-thread.gz',
  )
  expect(threadArchiveName('🚀', 'id.dovo-thread.gz')).toBe('id.dovo-thread.gz')
})

it('puts each tool call between the messages around it', () => {
  const at = (minute: number) => `2026-01-01T10:0${minute}:00.000Z`
  const items = archiveTimeline({
    version: 1,
    task: {
      id: 'fix',
      title: 'Fix',
      messages: [
        { role: 'user', text: 'Fix it', createdAt: at(0) },
        { role: 'assistant', text: 'Done', createdAt: at(2) },
      ],
    },
    tools: [
      { time: at(3), summary: 'Commit', payload: 'ok' },
      { time: at(1), summary: 'Run tests', payload: { exitCode: 0 } },
    ],
  })
  expect(items.map((item) => (item.kind === 'tool' ? item.summary : item.text))).toEqual([
    'Fix it',
    'Run tests',
    'Done',
    'Commit',
  ])
  expect(items[1]).toMatchObject({ detail: '{\n  "exitCode": 0\n}' })
})

it('keeps messages of an old archive without times in their order', () => {
  const items = archiveTimeline({
    version: 1,
    task: { id: 'a', title: 'A', messages: [{ role: 'user', text: 'One' }] },
    tools: [{ time: '2026', summary: 'Tool', payload: null }],
  })
  expect(items.map(({ kind }) => kind)).toEqual(['message', 'tool'])
})
