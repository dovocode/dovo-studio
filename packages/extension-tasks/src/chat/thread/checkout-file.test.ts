import { expect, it, vi } from 'vite-plus/test'
import { findCheckoutFile, matchCheckoutFile } from './checkout-file'

it('finds an absolute link in the checkout by its longest matching path', async () => {
  const search = vi.fn(async () => ['view.tsx', 'src/view.tsx', 'src/bots/view.tsx'])
  expect(await findCheckoutFile('/home/me/.dovo/worktrees/app/src/bots/view.tsx', search)).toBe(
    'src/bots/view.tsx',
  )
  expect(search).toHaveBeenCalledWith('view.tsx')
  expect(matchCheckoutFile('C:\\code\\app\\src\\view.tsx', ['src/view.tsx'])).toBe('src/view.tsx')
})

it('opens a relative link without a search', async () => {
  const search = vi.fn(async () => [])
  expect(await findCheckoutFile('./src/view.tsx', search)).toBe('src/view.tsx')
  expect(search).not.toHaveBeenCalled()
})

it('reports a file outside the checkout', async () => {
  expect(await findCheckoutFile('/etc/hosts', async () => ['src/hosts.ts'])).toBeUndefined()
  expect(await findCheckoutFile('../other/a.ts', async () => [])).toBeUndefined()
})
