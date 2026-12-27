import { describe, expect, it } from 'vite-plus/test'
import {
  allowsPersistentGrant,
  applyDictationVocabularyAndCleanup,
  assignGitGraphLanes,
  buildContextBreakdown,
  canAcceptGuestProposal,
  canGrantCoverAction,
  checkModelFit,
  classifyApprovalActionKind,
  classifyApprovalFromDetail,
  decodeWithIdTable,
  detectMcpBotProtection,
  encodeWithIdTable,
  formatHumanReadableApproval,
  isThreadHiddenByRecordingMode,
  makePastedTextAttachmentMeta,
  matchComposerReferenceAtCursor,
  normalizeCustomHttpQuotaPayload,
  parseClearSessionCommand,
  parsePrDeepLink,
  parseSideCommand,
  resolveAutoDictationRelease,
  resolveGhqClonePath,
  sanitizeMcpToolSchema,
  scrubFeedbackTraceEntries,
  shouldConvertPasteToAttachment,
  validateWorkflowQuestionAnswer,
} from '../index.js'

describe('Round 2 S/A/B/C protocol engines', () => {
  it('classifies semantic approval action kinds and prevents ordinary grants covering high-risk actions', () => {
    expect(classifyApprovalActionKind({ toolName: 'stripe_create_payment' })).toBe('payment')
    expect(
      classifyApprovalActionKind({
        toolName: 'browser_click',
        buttonLabel: 'Place order & pay',
      }),
    ).toBe('payment')
    expect(
      classifyApprovalActionKind({
        toolName: 'http_request',
        argFieldNames: ['api_key', 'url'],
      }),
    ).toBe('credentials')
    expect(
      classifyApprovalActionKind({
        toolName: 'http_request',
        httpMethod: 'DELETE',
        urlPath: '/api/users/42',
      }),
    ).toBe('delete')
    expect(classifyApprovalActionKind({ toolName: 'gmail_send_email' })).toBe('external-send')
    expect(classifyApprovalActionKind({ toolName: 'read_file', argFieldNames: ['path'] })).toBe(
      'ordinary',
    )
    expect(
      classifyApprovalActionKind({ toolName: 'run_shell', command: 'rm -rf /tmp/scratch' }),
    ).toBe('delete')
    expect(
      classifyApprovalActionKind({ toolName: 'run_shell', command: 'rm -fr build && ls' }),
    ).toBe('delete')
    expect(
      classifyApprovalActionKind({
        toolName: 'run_shell',
        command: 'git push --force origin main',
      }),
    ).toBe('delete')
    expect(
      classifyApprovalActionKind({ toolName: 'run_shell', command: 'git reset --hard HEAD~1' }),
    ).toBe('delete')
    expect(
      classifyApprovalFromDetail(
        'Run shell command',
        JSON.stringify({ command: 'rm -rf dist/output' }),
      ),
    ).toBe('delete')
    expect(classifyApprovalFromDetail('Run shell command', 'rm -rf ./tmp-cache')).toBe('delete')
    expect(
      classifyApprovalFromDetail('Run shell command', JSON.stringify({ command: 'git status' })),
    ).toBe('ordinary')

    expect(canGrantCoverAction('ordinary', 'ordinary')).toBe(true)
    expect(canGrantCoverAction('ordinary', 'payment')).toBe(false)
    expect(canGrantCoverAction('ordinary', 'credentials')).toBe(false)
    expect(canGrantCoverAction('ordinary', 'delete')).toBe(false)
    expect(canGrantCoverAction('ordinary', 'external-send')).toBe(false)
    expect(allowsPersistentGrant('ordinary')).toBe(true)
    expect(allowsPersistentGrant('payment')).toBe(false)

    const formatted = formatHumanReadableApproval('mcp__billing__charge_card', {
      amountUsd: 49,
      apiToken: 'sk-super-secret',
    })
    expect(formatted.actionKind).toBe('payment')
    expect(formatted.rows.find((r) => r.label === 'Api token')?.value).toContain('redacted')
  })

  it('parses /clear and /side commands cleanly', () => {
    expect(parseClearSessionCommand('/clear')).toEqual({ matched: true })
    expect(parseClearSessionCommand('/clear start fresh on tests')).toEqual({
      matched: true,
      followUpPrompt: 'start fresh on tests',
    })
    expect(parseClearSessionCommand('clear the cache')).toEqual({ matched: false })

    expect(parseSideCommand('/side what is this regex doing?')).toEqual({
      matched: true,
      prompt: 'what is this regex doing?',
    })
    expect(parseSideCommand('hello')).toEqual({ matched: false })
  })

  it('breaks circular MCP JSON Schema $refs and detects Cloudflare/WAF challenges', () => {
    const cyclic = {
      $defs: {
        Node: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            child: { $ref: '#/$defs/Node' },
          },
        },
      },
      type: 'object',
      properties: {
        root: { $ref: '#/$defs/Node' },
      },
    }
    const { schema, report } = sanitizeMcpToolSchema(cyclic)
    expect(report.cyclesBroken).toBeGreaterThan(0)
    expect('$defs' in schema).toBe(false)
    expect(() => JSON.stringify(schema)).not.toThrow()

    const cf = detectMcpBotProtection({
      status: 403,
      headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' },
      body: '<!doctype html><title>Just a moment...</title>',
    })
    expect(cf.blocked).toBe(true)
    expect(cf.provider).toBe('cloudflare')

    const ok = detectMcpBotProtection({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: '{"jsonrpc":"2.0"}',
    })
    expect(ok.blocked).toBe(false)
  })

  it('converts long pastes into removable text attachments', () => {
    expect(shouldConvertPasteToAttachment('short text')).toBe(false)
    const longText = 'error line\n'.repeat(100)
    expect(shouldConvertPasteToAttachment(longText)).toBe(true)
    const meta = makePastedTextAttachmentMeta(longText, 2)
    expect(meta.fileName).toBe('pasted-text-2.txt')
    expect(meta.lineCount).toBeGreaterThanOrEqual(100)
  })

  it('computes per-category context breakdown and model-fit pre-check', () => {
    const breakdown = buildContextBreakdown({
      systemTokens: 2000,
      mcpToolSchemaTokens: 6000,
      fileTokens: 12000,
      historyTokens: 20000,
      contextLimit: 100000,
    })
    expect(breakdown.totalTokens).toBe(40000)
    expect(breakdown.utilizationPercent).toBe(40)
    expect(breakdown.categories.find((c) => c.id === 'mcpToolSchemas')?.tokens).toBe(6000)

    expect(checkModelFit({ totalTokens: 40000, modelContextLimit: 128000 }).recommendation).toBe(
      'ok',
    )
    expect(checkModelFit({ totalTokens: 120000, modelContextLimit: 128000 }).recommendation).toBe(
      'compact-recommended',
    )
    const overflow = checkModelFit({ totalTokens: 150000, modelContextLimit: 128000 })
    expect(overflow.fits).toBe(false)
    expect(overflow.recommendation).toBe('overflow-recovery-required')
    expect(overflow.overflowTokens).toBe(22000)
  })

  it('assigns deterministic git graph lanes', () => {
    const commits = assignGitGraphLanes([
      {
        hash: 'aaa111',
        shortHash: 'aaa1',
        parents: ['bbb222', 'ccc333'],
        refs: ['HEAD -> main'],
        subject: 'Merge feat',
        authorName: 'Dominic',
        authorDate: '2026-12-10T10:00:00Z',
      },
      {
        hash: 'bbb222',
        shortHash: 'bbb2',
        parents: ['ddd444'],
        refs: [],
        subject: 'Main commit',
        authorName: 'Dominic',
        authorDate: '2026-12-10T09:00:00Z',
      },
      {
        hash: 'ccc333',
        shortHash: 'ccc3',
        parents: ['ddd444'],
        refs: ['feat'],
        subject: 'Feature commit',
        authorName: 'Dominic',
        authorDate: '2026-12-10T08:00:00Z',
      },
    ])
    expect(commits[0]?.lane).toBe(0)
    expect(commits[1]?.lane).toBe(0)
    expect(commits[2]?.lane).toBe(1)
  })

  it('applies dictation vocabulary, strips fillers, and resolves auto hold vs tap mode', () => {
    const cleaned = applyDictationVocabularyAndCleanup(
      'Um, please check uh dovo studio and nest js',
      {
        stripFillers: true,
        vocabulary: [
          { spoken: 'dovo studio', written: 'Dovo Studio' },
          { spoken: 'nest js', written: 'NestJS' },
        ],
      },
    )
    expect(cleaned).toBe('please check Dovo Studio and NestJS')
    expect(resolveAutoDictationRelease({ mode: 'auto', heldDurationMs: 500 })).toBe(
      'stop-and-transcribe',
    )
    expect(resolveAutoDictationRelease({ mode: 'auto', heldDurationMs: 180 })).toBe(
      'keep-listening-toggle',
    )
  })

  it('validates workflow questions, thread recording privacy, and guest share limits', () => {
    expect(
      validateWorkflowQuestionAnswer({
        metadata: { kind: 'approval', requireReason: true },
        reason: '   ',
      }).valid,
    ).toBe(false)
    expect(
      validateWorkflowQuestionAnswer({
        metadata: {
          kind: 'choice',
          choices: [{ id: 'ship', label: 'Ship it' }],
        },
        selectedChoiceId: 'ship',
      }).valid,
    ).toBe(true)

    expect(
      isThreadHiddenByRecordingMode(['Private', 'backend'], {
        recordingMode: true,
        hiddenTags: ['private'],
      }),
    ).toBe(true)
    expect(
      isThreadHiddenByRecordingMode(['private'], {
        recordingMode: false,
        hiddenTags: ['private'],
      }),
    ).toBe(false)

    const future = new Date(Date.now() + 60_000).toISOString()
    expect(
      canAcceptGuestProposal({
        share: { allowProposals: true, expiresAt: future },
        pendingMessagesCount: 2,
      }).allowed,
    ).toBe(true)
    expect(
      canAcceptGuestProposal({
        share: { allowProposals: true, expiresAt: future },
        pendingMessagesCount: 3,
      }).allowed,
    ).toBe(false)
  })

  it('round-trips wire ID-table encoding, ghq clone layout, custom HTTP quota, feedback scrubbing, and PR deep links', () => {
    const repeatedId = 'task_12345678-1234-1234-1234-1234567890ab'
    const payload = {
      items: [
        { taskId: repeatedId, owner: repeatedId },
        { taskId: repeatedId, short: 'ok' },
      ],
    }
    const encoded = encodeWithIdTable(payload)
    expect(encoded.table).toContain(repeatedId)
    expect(decodeWithIdTable(encoded)).toEqual(payload)

    expect(resolveGhqClonePath('/home/dev/src', 'git@github.com:pingdotgg/t3code.git')).toEqual({
      host: 'github.com',
      ownerPath: 'pingdotgg',
      repoName: 't3code',
      relativePath: 'github.com/pingdotgg/t3code',
      fullPath: '/home/dev/src/github.com/pingdotgg/t3code',
    })
    expect(
      resolveGhqClonePath('/home/dev/src', 'http://git.lan.local/team/sub/repo.git')?.relativePath,
    ).toBe('git.lan.local/team/sub/repo')

    const quota = normalizeCustomHttpQuotaPayload(
      { id: 'lan-quota', label: 'LAN Proxy' },
      { used: 45, limit: 100, remaining_usd: 12.5 },
      '2026-12-11T00:00:00Z',
    )
    expect(quota.ok).toBe(true)
    expect(quota.usedPercent).toBe(45)
    expect(quota.remainingUsd).toBe(12.5)

    const scrubbed = scrubFeedbackTraceEntries(
      [
        {
          role: 'tool',
          toolName: 'bash',
          summary:
            'Read /Users/alice/secret.txt for alice@example.com with sk-1234567890abcdef1234567890',
        },
      ],
      ['sk-1234567890abcdef1234567890'],
    )
    expect(scrubbed.entries[0]?.summary).not.toContain('alice')
    expect(scrubbed.entries[0]?.summary).not.toContain('sk-123456')
    expect(scrubbed.redactionsApplied).toBeGreaterThanOrEqual(2)

    expect(matchComposerReferenceAtCursor('Check #12', 9)).toEqual({
      trigger: 'pr_or_issue',
      symbol: '#',
      query: '12',
      startIndex: 6,
      endIndex: 9,
    })
    expect(matchComposerReferenceAtCursor('See !45', 7)?.trigger).toBe('gitlab_mr')
    expect(
      parsePrDeepLink('https://github.com/acme/web/pull/42/files#diff-abcdef12R88'),
    ).toMatchObject({
      forge: 'github',
      pullNumber: 42,
      section: 'diff-line',
      lineSide: 'R',
      lineNumber: 88,
    })
    expect(
      parsePrDeepLink('https://gitlab.com/acme/web/-/merge_requests/19#note_991'),
    ).toMatchObject({
      forge: 'gitlab',
      pullNumber: 19,
      section: 'comment',
      commentId: '991',
    })
  })
})
