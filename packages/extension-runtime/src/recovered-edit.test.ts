import { expect, it } from 'vite-plus/test'
import { describeRecoveredEdit } from './recovered-edit'

const saved = { id: 'edit', createdAt: '2026-10-13T00:00:00Z' }

it('shows each edited field next to the value the computer kept', () => {
  expect(
    describeRecoveredEdit({
      ...saved,
      patch: {
        collection: 'agents',
        id: 'agent',
        changes: {
          name: { before: 'Before', after: 'Recovered local name' },
          modelSelection: { before: null, after: { model: 'fast' } },
          enabled: { before: true, after: false },
        },
      },
      host: { name: 'Runtime name', enabled: true },
    }),
  ).toEqual({
    record: 'Agent',
    fields: [
      { label: 'Name', edited: 'Recovered local name', kept: 'Runtime name' },
      { label: 'Model selection', edited: '{\n  "model": "fast"\n}', kept: 'Not set' },
      { label: 'Enabled', edited: 'Off', kept: 'On' },
    ],
  })
})

it('does not invent a kept value when the computer no longer has the record', () => {
  expect(
    describeRecoveredEdit({
      ...saved,
      patch: {
        collection: 'tasks',
        id: 'task',
        changes: { title: { before: 'Task', after: 'Local title' } },
      },
      host: null,
    }).fields,
  ).toEqual([{ label: 'Title', edited: 'Local title' }])
})

it('lists the fields of a record that could not be created', () => {
  expect(
    describeRecoveredEdit({
      ...saved,
      patch: {
        collection: 'automations',
        id: 'flow',
        changes: {},
        create: { name: 'Nightly check' },
      },
      host: null,
    }),
  ).toEqual({ record: 'Automation', fields: [{ label: 'Name', edited: 'Nightly check' }] })
})
