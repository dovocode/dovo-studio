import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  computeBotSuggestionFingerprint,
  evaluateLookAroundCommand,
  isSuggestionSuppressed,
  LOOK_AROUND_REFUSAL_MESSAGE,
} from './bot-look-around.js'

type LeanCase =
  | { case: 'cmd'; class: string; expectedAllowed: boolean }
  | {
      case: 'suppress'
      status: 'open' | 'accepted' | 'dismissed'
      nowMs: number
      untilMs: number
      expectedSuppressed: boolean
    }

const CMD_SAMPLES: Record<string, string> = {
  gitRead: 'git log -n 10 --oneline',
  gitWrite: 'git checkout -b hack',
  ghRead: 'gh pr checks 42',
  ghWrite: 'gh pr merge 42',
  shellMeta: 'git status; rm -rf /tmp/x',
  forbiddenFlag: 'git diff --output=/tmp/pwn',
  unknownBin: 'curl https://evil.example',
}

describe('BotLookAround formal verification & adversarial command gate', () => {
  it('matches every Lean golden case in verification/bot-look-around-cases.jsonl', () => {
    const file = resolve(
      import.meta.dirname,
      '../../../../verification/bot-look-around-cases.jsonl',
    )
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanCase)

    for (const c of cases) {
      if (c.case === 'cmd') {
        expect(evaluateLookAroundCommand(CMD_SAMPLES[c.class]!).allowed).toBe(c.expectedAllowed)
      } else {
        expect(
          isSuggestionSuppressed(
            { status: c.status, suppressedUntil: new Date(c.untilMs).toISOString() },
            c.nowMs,
          ),
        ).toBe(c.expectedSuppressed)
      }
    }
  })

  it('refuses shell escapes, pipes, redirections, env prefixes, and mutation flags while permitting reads', () => {
    const refused = [
      '',
      'git status && echo hi',
      'git log || touch x',
      'git diff | tee out.txt',
      'git status > out.txt',
      'git status >> out.txt',
      'git log $(whoami)',
      'git log `whoami`',
      'GIT_SSH_COMMAND=evil git status',
      'git -c core.pager=sh log',
      'git log -c core.pager=sh',
      'git branch -D main',
      'git push origin main',
      'git commit -m test',
      'gh pr comment 1 --body hi',
      'gh issue create --title x',
      'find . -exec rm {} ;',
      'find . -delete',
      'rm -rf .',
      'sed -i s/a/b/ file.txt',
      'sh -c "git status"',
    ]
    for (const cmd of refused) {
      const res = evaluateLookAroundCommand(cmd)
      expect(res.allowed, cmd).toBe(false)
      if (!res.allowed) expect(res.refusal).toBe(LOOK_AROUND_REFUSAL_MESSAGE)
    }

    const allowed = [
      'git status --short',
      'git log -n 5 --oneline',
      'git diff main..HEAD',
      'git show HEAD~1',
      'gh pr list --state open',
      'gh run view 12345',
      'rg TODO packages/',
      'ls -la packages/',
      'find packages -maxdepth 2 -name "*.ts"',
    ]
    for (const cmd of allowed) {
      expect(evaluateLookAroundCommand(cmd).allowed, cmd).toBe(true)
    }

    expect(
      computeBotSuggestionFingerprint(
        'bot-1',
        'PR #42 failing CI',
        'https://github.com/o/r/pull/42/',
      ),
    ).toBe(
      computeBotSuggestionFingerprint('bot-1', 'Different title', 'https://github.com/o/r/pull/42'),
    )
  })
})
