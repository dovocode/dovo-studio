import { readFileSync } from 'node:fs'
import { parse, type parseExpression } from '@babel/parser'
import { expect, it } from 'vite-plus/test'

it('keeps literal text, including explicit spaces, out of native reviewer Views', () => {
  const source = readFileSync(new URL('./code-review.tsx', import.meta.url), 'utf8')
  const tree = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] })
  const raw: string[] = []
  function visit(node: unknown) {
    if (!node || typeof node !== 'object') return
    const element = node as ReturnType<typeof parseExpression>
    if (element.type === 'JSXElement') {
      const tag = element.openingElement.name
      if (tag.type === 'JSXIdentifier' && tag.name === 'View') {
        for (const child of element.children) {
          if (child.type === 'JSXText' && child.value.trim()) raw.push(child.value)
          if (child.type === 'JSXExpressionContainer' && child.expression.type === 'StringLiteral')
            raw.push(child.expression.value)
        }
      }
    }
    Object.values(node).forEach(visit)
  }
  visit(tree)
  expect(raw).toEqual([])
})
