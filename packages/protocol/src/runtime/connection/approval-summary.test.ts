import { describe, expect, it } from 'vite-plus/test'
import { approvalRequestText } from '../../tasks/input-request-text.js'
import { approvalDetails } from './approval-details.js'
import { approvalSummary } from './approval-summary.js'

const approval = (
  title: string,
  detail: unknown,
  rememberRule: 'web' | 'command' | null = null,
) => ({
  title,
  detail: typeof detail === 'string' ? detail : JSON.stringify(detail),
  rememberRule,
})

describe('approvalSummary', () => {
  it.each([
    [
      'a GET request',
      approval('WebFetch', { url: 'https://docs.example.com/a', prompt: 'Read the setup' }, 'web'),
      {
        kind: 'fetch-page',
        heading: 'Fetch page',
        host: 'docs.example.com',
        reason: 'Read the setup',
      },
    ],
    [
      'an ACP fetch',
      approval('Fetching', { kind: 'fetch', rawInput: { url: 'http://10.0.0.4:8080/a' } }, 'web'),
      { kind: 'fetch-page', heading: 'Fetch page', host: '10.0.0.4:8080' },
    ],
    [
      'a browser visit',
      approval('browser_navigate', { url: 'https://example.com' }),
      { kind: 'open-site', heading: 'Open site', host: 'example.com' },
    ],
    [
      'a Codex network request',
      approval('Web request', {
        networkApprovalContext: { host: 'registry.npmjs.org', protocol: 'https' },
        reason: 'Install packages',
      }),
      {
        kind: 'open-site',
        heading: 'Open site',
        host: 'registry.npmjs.org',
        reason: 'Install packages',
      },
    ],
    [
      'a terminal command that names a site',
      approval('Bash', { command: 'curl https://example.com', description: 'Check the site' }),
      { kind: 'run-command', heading: 'Run command', reason: 'Check the site' },
    ],
    [
      'an unknown custom tool',
      approval('crm_sync', { url: 'https://crm.example.com', mode: 'push' }),
      { kind: 'other', heading: 'crm_sync' },
    ],
    [
      'a custom tool with a command argument',
      approval('Use run on deployer', {
        mcpRequest: { server: 'deployer', tool: 'run' },
        rawInput: { command: 'ship' },
      }),
      { kind: 'other', heading: 'Use run on deployer' },
    ],
    [
      'a POST request',
      approval('Fetch', { url: 'https://example.com', method: 'POST' }, 'web'),
      { kind: 'other', heading: 'Fetch' },
    ],
    [
      'an address that is not a website',
      approval('Fetch', { url: 'file:///etc/passwd' }),
      { kind: 'other', heading: 'Fetch' },
    ],
  ])('describes %s', (_name, request, expected) => {
    expect(approvalSummary(request)).toEqual(expected)
  })

  it('exposes no private value from a web address on any surface', () => {
    const url = 'https://me:hunter2@example.com/find?q=patient+name&token=s3cret&flag#frag-9'
    const requests = [
      approval('WebFetch', { url }, 'web'),
      approval(`Fetch ${url}`, { kind: 'fetch', rawInput: { urls: [url], deep: { link: url } } }),
      approval('webfetch', url),
      approval('WebFetch', `{"url":"${url.replaceAll('/', '\\/')}"}`),
    ]
    for (const request of requests) {
      const shown = JSON.stringify([
        approvalSummary(request),
        approvalDetails(request.detail),
        approvalRequestText(request),
      ])
      for (const secret of ['hunter2', 'patient', 's3cret', 'frag-9'])
        expect(shown).not.toContain(secret)
      expect(shown).toContain('example.com')
    }
    expect(approvalDetails(requests[0]!.detail).fields[0]?.text).toBe(
      'https://[hidden]@example.com/find?q=[hidden, 12 characters]&token=[hidden, 6 characters]&[hidden, 4 characters]#[hidden, 6 characters]',
    )
  })

  it('keeps an exact command, because hiding part of it would hide what runs', () => {
    const command = 'curl "https://example.com/?token=abc"'
    expect(approvalDetails(JSON.stringify({ command })).fields[0]?.text).toBe(command)
  })
})
