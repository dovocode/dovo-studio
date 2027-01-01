import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

it.each([false, true])('resolves the tooltip description with open=%s', (open) => {
  const html = renderToStaticMarkup(
    createElement(Tooltip, {
      open,
      children: [
        createElement(
          TooltipTrigger,
          { key: 'trigger', asChild: true },
          createElement('button', null, 'Save'),
        ),
        createElement(TooltipContent, { key: 'content' }, 'Save changes'),
      ],
    }),
  )
  const description = html.match(/aria-describedby="([^"]+)"/)?.[1]
  expect(description).toBeTruthy()
  expect(html).toContain(`id="${description}"`)
  expect(html).toContain('Save changes')
  expect(html.includes('hidden=""')).toBe(!open)
})
