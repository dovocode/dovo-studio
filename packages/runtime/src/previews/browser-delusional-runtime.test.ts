import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { BrowserDelusionalRuntime } from './browser-delusional-runtime'

describe('BrowserDelusionalRuntime', () => {
  it('enforces private-tab exclusion, controller-lease fencing, and response forking', () => {
    const rt = new BrowserDelusionalRuntime()
    expect(rt.enableRewind('priv-1', true).enabled).toBe(false)
    expect(() => rt.handoffSession('priv-1', 'iphone', true)).toThrow(/Private tabs/)
    expect(() =>
      rt.upsertRegionBinding({
        id: 'b-priv',
        url: 'https://bank.local',
        profileId: 'private',
        isPrivate: true,
        selector: '.bal',
        anchorText: 'Balance',
        status: 'active',
      }),
    ).toThrow(/Private browser profiles/)

    const l1 = rt.handoffSession('sess-1', 'desktop-1')
    const l2 = rt.handoffSession('sess-1', 'iphone-1')
    expect(() => rt.assertInputLease('sess-1', 'desktop-1', l1.generation)).toThrow(
      /Stale browser controller/,
    )
    expect(() => rt.assertInputLease('sess-1', 'iphone-1', l2.generation)).not.toThrow()

    rt.createForkScenario('checkout', '/api/quote', [
      { tabId: 'a', routePattern: '/api/quote', status: 200, bodyJson: '{"ok":true}' },
      {
        tabId: 'b',
        routePattern: '/api/quote',
        status: 409,
        bodyJson: '{"error":"price_changed"}',
      },
    ])
    rt.holdForkTab('checkout', 'a')
    rt.holdForkTab('checkout', 'b')
    expect(rt.releaseForkTab('checkout', 'a').delivered?.status).toBe(200)
    expect(rt.releaseForkTab('checkout', 'b').delivered?.status).toBe(409)
  })

  it('locates exact source file:line for live-page inline text edits', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dovo-live-edit-'))
    try {
      await writeFile(
        join(dir, 'Toolbar.tsx'),
        'export const Btn = () => <button>Save</button>\n',
        'utf8',
      )
      const rt = new BrowserDelusionalRuntime()
      const res = await rt.locateLiveEditSource({
        repoCwd: dir,
        url: 'http://localhost:5173',
        selector: 'button',
        beforeText: 'Save',
        afterText: 'Save draft',
      })
      expect(res.exactMatch).toBe(true)
      expect(res.candidates[0]).toEqual({ file: 'Toolbar.tsx', line: 1 })
      expect(res.draft).toContain('`Toolbar.tsx:1`')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
