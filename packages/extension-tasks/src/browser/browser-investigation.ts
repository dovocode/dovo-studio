import type { BrowserHealth } from '@dovo/protocol'

export function investigationDraft(url: string, health: BrowserHealth) {
  const page = new URL(url)
  if (!['http:', 'https:'].includes(page.protocol))
    throw new Error('Choose a web page to investigate.')
  return [
    'Investigate this page and try to reproduce the issue. Ask for the missing steps if needed. Propose a regression test and report what you verified.',
    '',
    'Site: ' + page.origin,
    'Chromium ' + health.chromium + ' · ' + health.width + ' × ' + health.height + ' px',
    'Console: ' + health.errors + ' errors, ' + health.warnings + ' warnings',
    'Failed network requests: ' + health.failedRequests,
    'HTTP errors: ' +
      (health.httpErrors.map(({ status, count }) => status + ' × ' + count).join(', ') ||
        'none recorded'),
    '',
    ...(health.timeline?.length
      ? [
          'Recent errors by second since tracking started (up to 20 active seconds):',
          ...health.timeline.map(
            (row) =>
              '+' +
              row.second +
              's · ' +
              row.errors +
              ' console · ' +
              row.failedRequests +
              ' network · ' +
              row.httpErrors +
              ' HTTP',
          ),
          '',
        ]
      : []),
    'Steps to reproduce:',
    'Expected result:',
    'Actual result:',
  ].join('\n')
}
