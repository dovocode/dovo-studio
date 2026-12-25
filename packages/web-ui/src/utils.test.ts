import { expect, it } from 'vite-plus/test'
import { cn } from './utils.js'

it('keeps a type scale size beside a text color', () => {
  expect(cn('text-micro', 'text-muted-foreground')).toBe('text-micro text-muted-foreground')
})
it('lets the last size win', () => {
  expect(cn('text-micro text-muted-foreground', 'text-control')).toBe(
    'text-muted-foreground text-control',
  )
  expect(cn('text-xs', 'text-micro')).toBe('text-micro')
})
