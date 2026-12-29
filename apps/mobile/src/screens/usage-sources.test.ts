import { expect, it } from 'vite-plus/test'
import { addUsageSource } from './usage-sources'

const draft = {
  id: 'one',
  label: ' Team proxy ',
  url: ' http://100.64.0.2:4000/quota ',
  secretName: '',
}
const saved = { id: 'one', label: 'Team proxy', url: 'http://100.64.0.2:4000/quota', enabled: true }

it('accepts an HTTP address on a VPN and stores only the name of the secret', () => {
  expect(addUsageSource([], draft)).toEqual({ sources: [saved] })
  expect(addUsageSource([], { ...draft, secretName: 'TEAM_QUOTA' })).toEqual({
    sources: [{ ...saved, authHeaderSecretRef: 'TEAM_QUOTA' }],
  })
})

it('explains why a source cannot be added', () => {
  expect(addUsageSource([], { ...draft, label: ' ' })).toEqual({ problem: 'name' })
  expect(addUsageSource([], { ...draft, url: 'file:///etc/passwd' })).toEqual({
    problem: 'address',
  })
  expect(addUsageSource([], { ...draft, url: 'quota' })).toEqual({ problem: 'address' })
  expect(addUsageSource([saved], { ...draft, id: 'two' })).toEqual({ problem: 'duplicate' })
  const full = Array.from({ length: 16 }, (_, index) => ({ ...saved, url: `http://a/${index}` }))
  expect(addUsageSource(full, draft)).toEqual({ problem: 'full' })
})
