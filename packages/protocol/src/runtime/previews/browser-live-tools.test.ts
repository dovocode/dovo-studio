import { describe, expect, it } from 'vite-plus/test'
import {
  TabRewindBuffer,
  TwoWaySourceMapIndex,
  buildLivePageTextEditDraft,
  canDispatchBrowserInput,
  createBrowserLease,
  createResponseForkScenario,
  evaluateRegionReading,
  findFirstRevisionDivergence,
  handoffBrowserLease,
  holdForkedResponse,
  releaseForkedResponse,
} from './browser-live-tools.js'

describe('Browser Rounds 1 & 2 Protocol Core', () => {
  it('excludes private tabs from TabRewindBuffer and correlates drawn frames with errors', () => {
    const priv = new TabRewindBuffer('tab-priv', true)
    expect(
      priv.recordFrame({
        seq: 1,
        drawnAt: 1000,
        drawnByViewer: true,
        byteLength: 100,
        dataUrl: 'data:image/jpeg;base64,xx',
        url: 'http://localhost:3000',
      }),
    ).toBe(false)

    const buf = new TabRewindBuffer('tab-1', false, 1024)
    buf.recordFrame({
      seq: 1,
      drawnAt: 1000,
      drawnByViewer: true,
      byteLength: 400,
      dataUrl: 'data:image/jpeg;base64,aa',
      url: 'http://localhost:3000',
    })
    buf.recordEvent({ at: 1200, kind: 'network', summary: 'POST /api/save -> 500', status: 500 })
    const hit = buf.inspectAt(1)
    expect(hit.frame?.seq).toBe(1)
    expect(hit.correlatedEvents).toHaveLength(1)
  })

  it('fences late keystrokes after Continue-on-Phone handoff', () => {
    const lease1 = createBrowserLease('sess-1', 'desktop-1')
    expect(canDispatchBrowserInput(lease1, 'desktop-1', 1)).toBe(true)

    const lease2 = handoffBrowserLease(lease1, 'iphone-1')
    expect(lease2.generation).toBe(2)
    expect(lease2.spectators).toEqual(['desktop-1'])
    expect(canDispatchBrowserInput(lease2, 'desktop-1', 1)).toBe(false)
    expect(canDispatchBrowserInput(lease2, 'iphone-1', 2)).toBe(true)
  })

  it('detects the first divergent validation step in Compare with Base', () => {
    const diff = findFirstRevisionDivergence(
      [
        {
          stepIndex: 0,
          action: 'fill',
          selector: '#zip',
          value: '1234AB',
          validationMessage: '',
          disabled: false,
        },
        {
          stepIndex: 1,
          action: 'blur',
          selector: '#zip',
          value: '1234AB',
          validationMessage: '',
          disabled: false,
        },
      ],
      [
        {
          stepIndex: 0,
          action: 'fill',
          selector: '#zip',
          value: '1234AB',
          validationMessage: '',
          disabled: false,
        },
        {
          stepIndex: 1,
          action: 'blur',
          selector: '#zip',
          value: '1234AB',
          validationMessage: 'Invalid postal code',
          disabled: false,
        },
      ],
    )
    expect(diff.diverged).toBe(true)
    expect(diff.stepIndex).toBe(1)
    expect(diff.field).toBe('validationMessage')
  })

  it('forks one route into 200 vs 409 across two disposable tabs with zero upstream writes', () => {
    let scenario = createResponseForkScenario('sc-1', '/api/quote', [
      { tabId: 'tab-a', routePattern: '/api/quote', status: 200, bodyJson: '{"ok":true}' },
      {
        tabId: 'tab-b',
        routePattern: '/api/quote',
        status: 409,
        bodyJson: '{"error":"price_changed"}',
      },
    ])
    scenario = holdForkedResponse(holdForkedResponse(scenario, 'tab-a'), 'tab-b')
    const rA = releaseForkedResponse(scenario, 'tab-a')
    const rB = releaseForkedResponse(rA.scenario, 'tab-b')
    expect(rA.delivered?.status).toBe(200)
    expect(rB.delivered?.status).toBe(409)
    expect(rB.scenario.upstreamWritesBlocked).toBe(true)
  })

  it('evaluates signed-in browser region triggers, expires stale JSX source maps, and formats live edit drafts', () => {
    const binding = {
      id: 'b1',
      url: 'https://deploy.internal',
      profileId: 'default',
      isPrivate: false,
      selector: '.status',
      anchorText: 'Deploy:',
      lastText: 'Deploy: Passing',
      status: 'active' as const,
      triggerContains: 'Failing',
    }
    const fired = evaluateRegionReading(binding, 'Deploy: Failing')
    expect(fired.triggered).toBe(true)
    const moved = evaluateRegionReading(binding, null)
    expect(moved.binding.status).toBe('moved')

    const map = new TwoWaySourceMapIndex()
    map.loadManifest('build-1', [
      {
        callSiteId: 'jsx-42',
        file: 'src/Toolbar.tsx',
        line: 42,
        column: 6,
        buildRevision: 'build-1',
      },
    ])
    expect(map.resolveFromDom('jsx-42', 'build-1')?.line).toBe(42)
    expect(map.resolveFromDom('jsx-42', 'build-old')).toBeUndefined()
    expect(map.findCallSitesForFile('src/Toolbar.tsx')).toHaveLength(1)

    const draft = buildLivePageTextEditDraft({
      url: 'http://localhost:5173',
      selector: 'button.save',
      beforeText: 'Save',
      afterText: 'Save draft',
      candidates: [{ file: 'src/Toolbar.tsx', line: 42 }],
    })
    expect(draft).toContain('`src/Toolbar.tsx:42`')
    expect(draft).toContain('Save draft')
  })
})
