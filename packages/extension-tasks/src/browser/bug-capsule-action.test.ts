import { expect, it } from 'vite-plus/test'
import { bugReportSource } from './bug-capsule-action'

const local = 'http://localhost:3000/pay'
const site = 'https://portal.example/pay'

it('captures a capsule only for a local page with a thread', () => {
  expect(bugReportSource({ taskId: 'task-1', url: local, canDescribe: true })).toBe('capsule')
  expect(bugReportSource({ taskId: 'task-1', url: site, canDescribe: true })).toBe('page')
})

it('reports the open tab when no thread owns the page', () => {
  expect(bugReportSource({ url: local, canDescribe: true })).toBe('page')
  expect(bugReportSource({ url: site, canDescribe: false })).toBe('choose-thread')
})

it('lets the computer explain why it cannot capture a page in a thread', () => {
  expect(bugReportSource({ taskId: 'task-1', url: site, canDescribe: false })).toBe('capsule')
})
