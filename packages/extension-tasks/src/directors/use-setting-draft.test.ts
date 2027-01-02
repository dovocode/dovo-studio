import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { followOwnWrite, useSettingDraft } from './use-setting-draft'

type Form = { readonly instructions: string; readonly rules: string }
const empty: Form = { instructions: '', rules: '' }

/** Each call is one render, so passing a newer revision is what a snapshot refresh does. */
function render(id: string, revision: string | undefined, saved: Form = empty) {
  let draft: ReturnType<typeof useSettingDraft<Form, string>> | undefined
  const Probe = () => {
    draft = useSettingDraft(id, saved, revision)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return draft!
}

it('names the latest revision while nothing is edited', () => {
  expect(render('clean', 'rev-1').expectedRevision).toBe('rev-1')
  const refreshed = render('clean', 'rev-2', { ...empty, rules: 'Run tests' })
  expect(refreshed).toMatchObject({
    expectedRevision: 'rev-2',
    dirty: false,
    value: { rules: 'Run tests' },
  })
})

it('keeps the revision an edit started from when the settings refresh', () => {
  render('stale', 'rev-1').change({ instructions: 'My plan' })
  const theirs = { instructions: 'Their plan', rules: 'Their rules' }
  expect(render('stale', 'rev-2', theirs)).toMatchObject({
    expectedRevision: 'rev-1',
    dirty: true,
    conflict: false,
    // Only the edited field is mine. The other field shows what is saved now.
    value: { instructions: 'My plan', rules: 'Their rules' },
  })
  render('stale', 'rev-2', theirs).change({ instructions: 'My longer plan' })
  expect(render('stale', 'rev-3', theirs).expectedRevision).toBe('rev-1')
})

it('overwrites a newer version only after a refused save put it on screen', () => {
  render('refused', 'rev-1').change({ rules: 'Mine' })
  render('refused', 'rev-1').reject()
  // The newer settings have not arrived yet, so there is nothing to choose from.
  expect(render('refused', 'rev-1')).toMatchObject({ conflict: false, expectedRevision: 'rev-1' })
  expect(render('refused', 'rev-2', { ...empty, rules: 'Theirs' })).toMatchObject({
    conflict: true,
    expectedRevision: 'rev-2',
    value: { rules: 'Mine' },
  })
  render('refused', 'rev-2').reset()
  expect(render('refused', 'rev-2', { ...empty, rules: 'Theirs' })).toMatchObject({
    conflict: false,
    edited: false,
    value: { rules: 'Theirs' },
  })
})

it('follows a write of its own and leaves an older edit behind', () => {
  render('current', 'rev-b').change({ rules: 'Current' })
  render('older', 'rev-a').change({ rules: 'Older' })
  followOwnWrite('rev-b', 'rev-c')
  expect(render('current', 'rev-c').expectedRevision).toBe('rev-c')
  expect(render('older', 'rev-c').expectedRevision).toBe('rev-a')
})
