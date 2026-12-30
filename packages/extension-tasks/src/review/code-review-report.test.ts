import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { CodeReview, TaskReviewReport } from '@dovo/protocol'
import { createTask } from '@dovo/studio-core'
import { CodeReviewReport } from './code-review-report'
import type { ReviewTab } from './review-tabs-model'

const store = vi.hoisted(() => ({
  snapshot: {} as Record<string, unknown>,
  /** What each enabled button runs, by its text. */
  buttons: [] as { text: string; run: () => void }[],
}))

vi.mock('@dovo/studio-core', async (original) => ({
  ...(await original<typeof import('@dovo/studio-core')>()),
  useWorkspace: () => ({
    connected: true,
    snapshot: store.snapshot,
    workspace: {
      agents: [{ id: 'codex', name: 'Codex reviewer', provider: 'codex', model: 'fast' }],
    },
  }),
}))
vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key])),
}))
vi.mock('@dovo/studio-core/use-fleet', () => ({
  useFleetClient: () => ({ connected: true, snapshot: store.snapshot, uiText: String }),
  useFleetRead: () => ({ unavailable: '', error: '', loading: true, reload: () => {} }),
}))
// Menus render their content only in a browser, so this stand-in marks what is behind the arrow.
vi.mock('@dovo/studio-ui', async (original) => {
  const Pass = ({ children }: { children?: ReactNode }) => children
  const Item = ({ children }: { children?: ReactNode }) => createElement('li', null, children)
  const ui = await original<typeof import('@dovo/studio-ui')>()
  return {
    ...ui,
    Button: (props: Parameters<typeof ui.Button>[0]) => {
      if (typeof props.children === 'string' && !props.disabled)
        store.buttons.push({ text: props.children, run: props.onClick as () => void })
      return createElement(ui.Button, props)
    },
    DropdownMenu: { Root: Pass, Trigger: Pass, Sub: Pass },
    MenuContent: ({ children }: { children?: ReactNode }) => createElement('menu', null, children),
    MenuSubContent: Pass,
    MenuSubTrigger: Item,
    MenuItem: Item,
    MenuCheckboxItem: Item,
  }
})

const file = { path: 'a.ts', before: 'old', after: 'new' }
const task = {
  ...createTask({ title: 'Login', objective: '', agentId: '', repositoryId: 'repo' }),
  id: 'thread-1',
  files: [file] as never,
}
const reviewOf = (changes: Partial<CodeReview>) =>
  ({
    id: 'review-1',
    status: 'completed',
    findings: [],
    notVerified: [],
    reviewer: 'Codex',
    createdAt: '2026-12-29T10:00:00.000Z',
    baseline: 'base',
    ...changes,
  }) as unknown as CodeReview
const render = (
  report: Partial<TaskReviewReport> | null,
  { tab = 'diff', panel = false }: { tab?: ReviewTab; panel?: boolean } = {},
) => {
  store.buttons.length = 0
  return renderToStaticMarkup(
    createElement(CodeReviewReport, {
      presentation: panel ? 'panel' : 'controls',
      task,
      review: {
        report: report && {
          reviews: [],
          commands: [],
          current: true,
          evidenceLimited: false,
          approved: false,
          ...report,
        },
        busy: false,
        error: '',
        refresh: () => undefined,
        run: async (action, input) => {
          sent.push([action, input])
          return true
        },
      },
      tab,
      onTab: (next) => sent.push(['tab', next]),
      onOpen: () => {},
      onSince: () => {},
      tools: {
        revision: '1',
        paths: ['a.ts'],
        selected: 'a.ts',
        onOpenFile: () => {},
        onReference: (text) => sent.push(['message', text]),
      },
    }),
  )
}
const sent: [string, unknown][] = []
const press = (text: string) => {
  const button = store.buttons.find((entry) => entry.text === text)
  if (!button) throw new Error(`No enabled button named ${text}`)
  button.run()
}
const summary = (changes: object) => ({
  recordedFailuresCount: 0,
  activeRulesCount: 0,
  proofStatus: 'not_run' as const,
  ...changes,
})
const everything = {
  codeReviewsEnabled: true,
  frontierWorkflowsSupported: true,
  signedProofLedgerSupported: true,
  proofIdentityResolutionSupported: true,
  counterfactualSovereigntySupported: true,
}
const beforeMenu = (html: string) => html.slice(0, html.indexOf('<menu'))
const inMenu = (html: string) => html.slice(html.indexOf('<menu'), html.indexOf('</menu>'))

beforeEach(() => {
  store.snapshot = everything
  sent.length = 0
})

describe('review row', () => {
  it('shows three plain tabs and one action, with every other choice behind the arrow', () => {
    const html = render({})
    expect(html.match(/role="tab"/g)).toHaveLength(3)
    expect(html).toContain('>Diff</button>')
    expect(html).toContain('>Findings</button>')
    expect(html).toContain('>Checks</button>')
    expect(html.match(/>Run review</g)).toHaveLength(1)
    for (const choice of ['Reviewer: Thread model', 'Compare approaches', 'Invite reviewer']) {
      expect(beforeMenu(html)).not.toContain(choice)
      expect(inMenu(html)).toContain(choice)
    }
    for (const absent of ['Stop review', 'Approve', 'Independent review', 'Verification'])
      expect(html).not.toContain(absent)
  })

  it('counts findings and recorded failures only when there are some', () => {
    const html = render({
      reviews: [
        reviewOf({
          findings: [{ path: 'a.ts', title: 'Lost update', status: 'open' }] as never,
        }),
      ],
      summary: summary({ recordedFailuresCount: 2 }),
    })
    expect(html).toMatch(/>Findings<span[^>]*>3<\/span>/)
  })

  it('replaces the action with Stop while a review runs', () => {
    const html = render({ reviews: [reviewOf({ status: 'running' })] })
    expect(html).toContain('Stop review')
    expect(html).not.toContain('Run review')
    expect(html).not.toContain('Approve')
  })

  it('offers approval after a completed review, and its undo after that', () => {
    expect(render({ reviews: [reviewOf({})] })).toContain('>Approve</button>')
    const approval = { baseline: 'base', approvedAt: '2026-12-29T11:00:00.000Z' }
    expect(render({ reviews: [reviewOf({ approval: approval as never })] })).toContain(
      'Approved · Undo',
    )
  })

  it('keeps the other tools when code reviews are off, and shows nothing without any tool', () => {
    store.snapshot = { frontierWorkflowsSupported: true }
    const html = render(null)
    expect(html).toContain('Invite reviewer')
    expect(html).not.toContain('Run review')
    expect(html).not.toContain('>Checks')
    store.snapshot = {}
    expect(render(null)).toBe('')
  })
})

describe('findings', () => {
  it('opens recorded failures by itself only when a check failed', () => {
    const quiet = render({ summary: summary({}) }, { tab: 'findings', panel: true })
    expect(quiet).toContain('Check recorded failures')
    expect(quiet).not.toContain('<details')
    const failed = render(
      { summary: summary({ recordedFailuresCount: 2 }) },
      { tab: 'findings', panel: true },
    )
    expect(failed).toMatch(/<details open=""/)
    expect(failed).toContain('Recorded failures (2)')
  })
})

describe('checks', () => {
  const checks = (changes: object) =>
    render({ summary: summary(changes) }, { tab: 'verification', panel: true })

  it('names the state of the commit proof and offers what can change it', () => {
    const stale = checks({ proofStatus: 'stale', proofCommitSha: 'abcdef1234567890' })
    expect(stale).toContain('>Stale<')
    expect(stale).toContain('abcdef12')
    expect(stale).toContain('Files changed after this commit was signed.')
    expect(stale).toContain('>Verify</button>')
    expect(stale).not.toContain('>Sign</button>')
    expect(checks({ proofStatus: 'verified' })).toContain('>Verified<')
    expect(checks({ proofStatus: 'verified' })).not.toContain('>Sign</button>')
    expect(checks({ proofStatus: 'not_run' })).toContain('>Sign</button>')
  })

  it('does not offer to sign on a computer that cannot resolve the commit', () => {
    store.snapshot = { ...everything, proofIdentityResolutionSupported: undefined }
    const html = checks({})
    expect(html).toContain('Update this computer to verify or sign a commit here.')
    expect(html).not.toContain('>Sign</button>')
  })

  it('opens the rules only while one is active', () => {
    expect(checks({ activeRulesCount: 0 })).not.toMatch(/<details open=""/)
    const active = checks({ activeRulesCount: 2 })
    expect(active).toMatch(/<details open=""/)
    expect(active).toContain('Rules (2)')
  })
})

describe('review readiness', () => {
  const failed = {
    id: 'command-1',
    command: 'pnpm test',
    output: 'Save test failed',
    time: '2026-12-29T10:00:00.000Z',
    source: 'author' as const,
    status: 'failed' as const,
  }
  const finding = (id: string, status: string) => ({ id, path: 'a.ts', title: id, status })
  const banner = (report: Partial<TaskReviewReport> | null) => {
    const html = render(report, { tab: 'verification', panel: true })
    return /<section aria-label="Review readiness".*?<\/section>/.exec(html)?.[0] ?? ''
  }

  it('replaces the general notes with one state and one step', () => {
    const html = render({}, { tab: 'verification', panel: true })
    expect(html).not.toContain('Recorded command results.')
    expect(html).not.toContain('No command evidence recorded.')
    const shown = banner({})
    expect(shown).toContain('Not reviewed yet')
    expect(shown.match(/<button/g)).toHaveLength(1)
    press('Run review')
    expect(sent).toEqual([
      ['tab', 'findings'],
      ['start', expect.objectContaining({ scope: 'working' })],
    ])
  })

  it('claims nothing before the first report arrives', () => {
    expect(banner(null)).toBe('')
  })

  it('writes a message about each check that still fails', () => {
    const shown = banner({
      commands: [
        failed,
        { ...failed, id: 'command-2', command: 'pnpm lint' },
        {
          ...failed,
          id: 'command-3',
          command: 'pnpm lint',
          status: 'passed',
          time: '2026-12-29T11:00:00.000Z',
        },
      ],
    })
    expect(shown).toContain('1 check failed')
    press('Ask author to fix')
    expect(sent).toEqual([
      ['message', 'Fix the cause of each failed check, then run it again:\n- `pnpm test`'],
    ])
  })

  it('asks for each fix once, and then for a new review', () => {
    const report = (...statuses: string[]) => ({
      reviews: [
        reviewOf({
          findings: statuses.map((status, index) => finding(`f${index}`, status)) as never,
        }),
      ],
    })
    expect(banner(report('open', 'addressed'))).toContain('1 open finding')
    press('Ask author to fix')
    expect(sent).toEqual([
      ['fix', expect.objectContaining({ reviewId: 'review-1', findingIds: ['f0'] })],
    ])
    sent.length = 0
    expect(banner(report('addressed'))).toContain('1 fix needs re-review')
    press('Run review')
    expect(sent.map(([action]) => action)).toEqual(['tab', 'start'])
  })

  it('opens the findings for a recorded failure', () => {
    expect(banner({ summary: summary({ recordedFailuresCount: 1 }) })).toContain(
      '1 recorded failure',
    )
    press('View findings')
    expect(sent).toEqual([['tab', 'findings']])
  })

  it('approves a finished review, and then offers to sign where the computer can', () => {
    expect(banner({ reviews: [reviewOf({})] })).toContain('Ready to approve')
    press('Approve')
    expect(sent).toEqual([['approve', { reviewId: 'review-1', approved: true }]])
    const approved = {
      reviews: [
        reviewOf({
          approval: { baseline: 'base', approvedAt: '2026-12-29T11:00:00.000Z' } as never,
        }),
      ],
    }
    expect(banner(approved)).toContain('>Sign proof</button>')
    store.snapshot = { ...everything, proofIdentityResolutionSupported: undefined }
    expect(banner(approved)).not.toContain('<button')
  })

  it('offers past fixes only for a failed check on a computer that can search them', () => {
    const checks = (snapshot: object) => {
      store.snapshot = { ...everything, ...snapshot }
      return render(
        {
          commands: [
            failed,
            { ...failed, id: 'command-2', command: 'pnpm lint', status: 'passed' },
          ],
        },
        { tab: 'verification', panel: true },
      )
    }
    expect(checks({ tacticCommonsSupported: true }).match(/>Search past fixes</g)).toHaveLength(1)
    expect(checks({})).not.toContain('Search past fixes')
  })
})
