import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { executeStudioUI } from './studio-tools-ui'

function makeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
  }
}

const fakeDocument = { defaultView: {} } as unknown as Document

beforeEach(() => {
  vi.stubGlobal('localStorage', makeStorage())
})

it('lets an agent read, save, activate, switch, and delete custom skins via studio_ui', () => {
  const initial = executeStudioUI(fakeDocument, { action: 'skin-read', sessionId: 'ui-1' }) as {
    skin: string
    builtins: Array<{ id: string }>
    customSkins: unknown[]
    schema: { badgeIcon: string[]; fonts: unknown; svg: unknown }
    svgTemplates: Array<{ id: string; slot: string }>
  }
  expect(initial.skin).toBe('none')
  expect(initial.builtins.map((item) => item.id)).toContain('synthwave')
  expect(initial.builtins.map((item) => item.id)).toContain('blueprint')
  expect(initial.customSkins).toEqual([])
  expect(initial.schema.badgeIcon).toContain('sparkles')
  expect(initial.schema.fonts).toBeDefined()
  expect(initial.schema.svg).toBeDefined()
  expect(initial.svgTemplates.some((item) => item.slot === 'brandIcon')).toBe(true)

  const saved = executeStudioUI(fakeDocument, {
    action: 'skin-save',
    sessionId: 'ui-1',
    activate: true,
    effects: 'lively',
    skin: {
      name: 'Synthwave Neon',
      description: 'Electric magenta-cyan skyline with crisp scanlines.',
      badgeIcon: 'zap',
      typography: 'mono',
      chromeStyle: 'neon',
      backdrop: 'scanlines',
      composerTop: 'custom-svg',
      windowBottom: 'synth-grid',
      particles: { kind: 'diamonds', direction: 'float', density: 1.2 },
      surfaces: { radius: 'crisp', borderStyle: 'solid', brandText: 'NEON' },
      fonts: { heading: 'Georgia', headingUppercase: true },
      svg: {
        brandIcon:
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="var(--skin-custom-accent)"/></svg>',
        composerTop:
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 16"><line x1="0" y1="8" x2="400" y2="8" stroke="var(--skin-custom-accent)" stroke-width="2"/></svg>',
      },
      effectsLabel: 'Neon glow',
      dark: {
        accent: '#f43f5e',
        secondary: '#22d3ee',
        surfaceTint: '#251033',
        border: '#9d174d',
        particle: '#67e8f9',
        rim: '#fda4af',
        background: '#0d061b',
      },
      light: {
        accent: '#e11d48',
        secondary: '#0891b2',
        surfaceTint: '#fff1f2',
        border: '#f9a8d4',
        particle: '#06b6d4',
        rim: '#ffffff',
      },
    },
  }) as {
    skin: string
    effects: string
    customSkins: Array<{ id: string; createdBy?: string; svg?: { brandIcon?: string } }>
  }
  expect(saved.skin).toBe('custom-synthwave-neon')
  expect(saved.effects).toBe('lively')
  expect(saved.customSkins).toHaveLength(1)
  expect(saved.customSkins[0]?.createdBy).toBe('agent')
  expect(saved.customSkins[0]?.svg?.brandIcon).toContain('<svg ')

  const switched = executeStudioUI(fakeDocument, {
    action: 'skin-set',
    sessionId: 'ui-1',
    skin: 'winter',
    effects: 'gentle',
    audio: true,
    audioVolume: 0.75,
  }) as { skin: string; effects: string; audio: boolean; audioVolume: number }
  expect(switched.skin).toBe('winter')
  expect(switched.effects).toBe('gentle')
  expect(switched.audio).toBe(true)
  expect(switched.audioVolume).toBe(0.75)

  const reactivated = executeStudioUI(fakeDocument, {
    action: 'skin-set',
    sessionId: 'ui-1',
    skin: 'custom-synthwave-neon',
  }) as { skin: string }
  expect(reactivated.skin).toBe('custom-synthwave-neon')

  const deleted = executeStudioUI(fakeDocument, {
    action: 'skin-delete',
    sessionId: 'ui-1',
    skinId: 'custom-synthwave-neon',
  }) as { skin: string; customSkins: unknown[] }
  expect(deleted.skin).toBe('none')
  expect(deleted.customSkins).toEqual([])
})
