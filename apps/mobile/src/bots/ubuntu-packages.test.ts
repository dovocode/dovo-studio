import { expect, it } from 'vite-plus/test'
import { addUbuntuPackages, samePackages } from './ubuntu-packages'

it('adds several packages once and keeps the selection', () => {
  expect(addUbuntuPackages(['gimp'], 'Inkscape, gimp  libreoffice-calc')).toEqual({
    ok: true,
    packages: ['gimp', 'inkscape', 'libreoffice-calc'],
  })
})

it('rejects names that the Bot computer refuses, and a list that is too long', () => {
  expect(addUbuntuPackages([], ' ')).toEqual({ ok: false, reason: 'empty' })
  expect(addUbuntuPackages([], 'gimp ;rm')).toEqual({ ok: false, reason: 'invalid', name: ';rm' })
  expect(addUbuntuPackages([], '--install')).toMatchObject({ reason: 'invalid' })
  const full = Array.from({ length: 20 }, (_, index) => `app-${index}`)
  expect(addUbuntuPackages(full, 'app-3')).toMatchObject({ ok: true })
  expect(addUbuntuPackages(full, 'gimp')).toEqual({ ok: false, reason: 'full' })
})

it('compares selections without order', () => {
  expect(samePackages(['a1', 'b1'], ['b1', 'a1'])).toBe(true)
  expect(samePackages(['a1'], ['a1', 'b1'])).toBe(false)
})
