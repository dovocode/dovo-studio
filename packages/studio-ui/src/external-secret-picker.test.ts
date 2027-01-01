import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { ExternalSecretReferenceEditor } from './external-secret-picker'

it.each([
  {
    value: { provider: 'keychain', service: 'example', account: 'dev' },
    labels: ['Keychain service', 'Account name'],
  },
  {
    value: { provider: '1password', reference: 'op://Work/Example/field' },
    labels: ['1Password secret reference'],
  },
  {
    value: { provider: 'aws-sm', region: 'us-east-1', secretId: 'example' },
    labels: ['AWS region', 'Secret ID', 'Optional JSON key'],
  },
] as const)('names the $value.provider fields even when filled in', ({ value, labels }) => {
  const html = renderToStaticMarkup(
    createElement(ExternalSecretReferenceEditor, { value, onChange: () => {} }),
  )
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
  expect(html.match(/aria-pressed="false"/g)).toHaveLength(2)
  const inputs = html.match(/<input\b[^>]*>/g) ?? []
  expect(inputs.map((input) => input.match(/aria-label="([^"]+)"/)?.[1])).toEqual(labels)
})
