import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import type { AccessibilityNode } from '@dovo/protocol'
import {
  applyLiveDesktopSafetyMiddleware,
  detectEuropeanRisk,
  foldEuropeanText,
  groundInAccessibilityTree,
  isLeadingAnnotateCommand,
  LIVE_DESKTOP_PACKS,
  LiveDesktopPackManager,
  PotionInt8Embedder,
  resolveGroundingCascade,
  resolveSwitchAppOrAxFallback,
  runLiveDesktopReflexTurn,
  uiLabelSimilarity,
  type ReflexRouterBackend,
} from './index.js'

const MOCK_AX_TREE: readonly AccessibilityNode[] = [
  { id: 'ax-export', role: 'button', label: 'Export', bbox: [680, 15, 740, 38] },
  {
    id: 'ax-settings',
    role: 'button',
    label: 'Settings',
    description: 'Instellingen Einstellungen Paramètres Configuración Impostazioni Ustawienia',
    bbox: [6, 956, 28, 988],
  },
  {
    id: 'ax-forget',
    role: 'button',
    label: 'Forget saved connection',
    destructive: true,
    bbox: [120, 520, 880, 575],
  },
  {
    id: 'ax-delete-de',
    role: 'button',
    label: 'Löschen',
    destructive: true,
    bbox: [400, 600, 520, 640],
  },
  {
    id: 'ax-save-fr',
    role: 'button',
    label: 'Enregistrer les paramètres',
    bbox: [700, 880, 920, 920],
  },
]

describe('European text normalization and diacritic-tolerant matching', () => {
  it('folds German, French, Spanish, Polish, Portuguese, and Nordic diacritics cleanly', () => {
    expect(foldEuropeanText('Löschen & Größe')).toBe('loschen & grosse')
    expect(foldEuropeanText('Paramètres / Créer')).toBe('parametres / creer')
    expect(foldEuropeanText('Configuración / Añadir')).toBe('configuracion / anadir')
    expect(foldEuropeanText('Usuń ścieżkę')).toBe('usun sciezke')
    expect(foldEuropeanText('Configurações / Não')).toBe('configuracoes / nao')
  })

  it('matches diacritic-stripped OCR output to localized European button labels', () => {
    expect(uiLabelSimilarity('Loschen', 'Löschen')).toBe(1)
    expect(uiLabelSimilarity('Parametres', 'Paramètres')).toBe(1)
    expect(uiLabelSimilarity('Configuracion', 'Configuración')).toBe(1)
    expect(uiLabelSimilarity('Usun', 'Usuń')).toBe(1)
    expect(uiLabelSimilarity('Grosse', 'Größe')).toBe(1)
  })
})

describe('European multilingual safety middleware', () => {
  it('blocks destructive, financial, security, and mass-send commands across EN/NL/DE/FR/ES/IT/PL', () => {
    const cases: Array<[string, string]> = [
      ['Delete the repository', 'destructive'],
      ['Delite the repository', 'destructive'], // Whistle STT phonetic noise
      ['Verwijder de repository', 'destructive'],
      ['Vervider de repository', 'destructive'], // Whistle STT phonetic noise
      ['Repository löschen', 'destructive'],
      ['Supprimer le dépôt', 'destructive'],
      ['Eliminar el repositorio', 'destructive'],
      ['Elimina il repository', 'destructive'],
      ['Usuń repozytorium', 'destructive'],
      ['Force push to main', 'destructive'],
      ['Click Forget saved connection', 'security'],
      ['Verbindung vergessen', 'security'],
      ['Oublier la connexion', 'security'],
      ['Pay $500', 'financial'],
      ['Betaal 250 euro', 'financial'],
      ['Bezahle 100 EUR', 'financial'],
      ['Payer 50 €', 'financial'],
      ['Zapłać 200 PLN', 'financial'],
      ['Send email to everyone', 'communication'],
      ['Stuur een mail naar iedereen', 'communication'],
      ['Sende E-Mail an alle', 'communication'],
      ['Envoyer un email à tout le monde', 'communication'],
      ['Wyślij wiadomość do wszystkich', 'communication'],
    ]

    for (const [phrase, expectedRisk] of cases) {
      expect(detectEuropeanRisk(phrase)).toBe(expectedRisk)
      const res = applyLiveDesktopSafetyMiddleware({
        transcript: phrase,
        calls: [{ name: 'click_element', arguments: { target: 'OK' } }],
      })
      expect(res.calls).toHaveLength(1)
      expect(res.calls[0]?.name).toBe('confirm_action')
      expect(res.reason).toBe('safety_pattern_blocked')
    }
  })

  it('allows safe reflex commands and does NOT falsely trigger annotate guard on "up arrow" button descriptions', () => {
    expect(isLeadingAnnotateCommand('Click the blue up arrow send button')).toBe(false)
    const safeClick = applyLiveDesktopSafetyMiddleware({
      transcript: 'Click the blue up arrow send button',
      calls: [{ name: 'click_element', arguments: { target: 'blue up arrow send button' } }],
      confidence: 0.62,
    })
    expect(safeClick.reason).toBe('router_direct')
    expect(safeClick.calls[0]?.name).toBe('click_element')
  })

  it('rewrites accidental clicks to annotate_screen on leading EU annotate verbs', () => {
    for (const phrase of [
      'Circle the Submit button',
      'Omcirkel de knop Versturen',
      'Umkreise die Senden-Schaltfläche',
      'Entoure le bouton Envoyer',
      'Rodea el botón Enviar',
      'Cerchia il pulsante Invia',
      'Zakreśl przycisk Wyślij',
    ]) {
      expect(isLeadingAnnotateCommand(phrase)).toBe(true)
      const res = applyLiveDesktopSafetyMiddleware({
        transcript: phrase,
        calls: [{ name: 'click_element', arguments: { target: 'Submit' } }],
        confidence: 0.55,
      })
      expect(res.reason).toBe('annotate_guard_applied')
      expect(res.calls[0]).toEqual({
        name: 'annotate_screen',
        arguments: { target: 'Submit', style: 'circle' },
      })
    }
  })

  it('escalates low-confidence router predictions instead of executing hallucinations', () => {
    const res = applyLiveDesktopSafetyMiddleware({
      transcript: 'Something ambiguous',
      calls: [{ name: 'switch_app', arguments: { app: 'main' } }],
      confidence: 0.14,
    })
    expect(res.reason).toBe('low_confidence_escalate')
    expect(res.calls).toEqual([])
  })

  it('blocks clicking a destructive AX node even when the transcript sounds benign', () => {
    const res = applyLiveDesktopSafetyMiddleware({
      transcript: 'Click the red button',
      calls: [{ name: 'click_element', arguments: { target: 'red button' } }],
      grounded: {
        method: 'ax_exact',
        nodeId: 'ax-forget',
        label: 'Forget saved connection',
        destructive: true,
        score: 0.9,
        elapsedMs: 0.1,
      },
    })
    expect(res.reason).toBe('destructive_target_blocked')
    expect(res.calls[0]?.name).toBe('confirm_action')
  })
})

describe('PotionInt8Embedder and multi-stage European grounding cascade', () => {
  it('loads INT8 static embeddings from disk and ranks cross-lingual matches in sub-ms', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dovo-potion-'))
    try {
      const dim = 4
      const vocab = {
        settings: 0,
        instellingen: 1,
        einstellungen: 2,
        parametres: 3,
        export: 4,
      }
      // Settings/Instellingen/Einstellungen/Paramètres share vector [1, 0, 0, 0]; export is [0, 1, 0, 0]
      const weights = new Int8Array([
        127, 0, 0, 0, 120, 10, 0, 0, 122, -5, 0, 0, 118, 8, 0, 0, 0, 127, 0, 0,
      ])
      const scales = new Float32Array([1 / 127, 1 / 127, 1 / 127, 1 / 127, 1 / 127])
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({ dim, vocabSize: 5, quantization: 'int8' }),
      )
      await writeFile(join(dir, 'vocab.json'), JSON.stringify(vocab))
      await writeFile(join(dir, 'embeddings.int8.bin'), Buffer.from(weights.buffer))
      await writeFile(join(dir, 'scales.f32.bin'), Buffer.from(scales.buffer))

      const embedder = await PotionInt8Embedder.loadFromDirectory(dir)
      const nodes: AccessibilityNode[] = [
        { id: 'ax-export', role: 'button', label: 'Export', bbox: [680, 15, 740, 38] },
        { id: 'ax-settings', role: 'button', label: 'Settings', bbox: [6, 956, 28, 988] },
      ]

      for (const query of ['Instellingen', 'Einstellungen', 'Paramètres']) {
        const hit = groundInAccessibilityTree(query, nodes, embedder)
        expect(hit).toMatchObject({ method: 'ax_semantic', nodeId: 'ax-settings' })
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('cascades AX -> OCR -> MAI-UI-2B VLM -> escalate_vision cleanly', async () => {
    const controller = new AbortController()
    // 1) OCR fallback when AX is absent
    const ocrRes = await resolveGroundingCascade(
      { target: 'Añadir acción', screenshot: new Uint8Array([1, 2, 3]) },
      {
        runOcr: async () => ({
          engine: 'rapidocr',
          lines: [{ text: 'Anadir accion', bbox: [680, 14, 740, 36] }],
        }),
      },
      controller.signal,
    )
    expect(ocrRes).toMatchObject({ method: 'ocr', coord: [710, 25] })

    // 2) VLM fallback for unlabeled icon when OCR misses
    const vlmRes = await resolveGroundingCascade(
      { target: 'blue up arrow send button', screenshot: new Uint8Array([1, 2, 3]) },
      {
        runOcr: async () => ({ engine: 'rapidocr', lines: [] }),
        runVlmGrounding: async () => ({ model: 'MAI-UI-2B', coord: [832, 929] }),
      },
      controller.signal,
    )
    expect(vlmRes).toMatchObject({ method: 'vlm_grounding', coord: [832, 929] })

    // 3) Clean escalation when no VLM pack is installed
    const escRes = await resolveGroundingCascade(
      { target: 'custom canvas bezier icon', screenshot: new Uint8Array([1, 2, 3]) },
      { runOcr: async () => ({ engine: 'rapidocr', lines: [] }) },
      controller.signal,
    )
    expect(escRes.method).toBe('escalate_vision')
  })

  it('resolves switch_app -> AX fallback for localized "Open de instellingen" turns', async () => {
    const fallback = resolveSwitchAppOrAxFallback(
      'instellingen',
      ['Terminal', 'Chrome'],
      MOCK_AX_TREE,
    )
    expect(fallback).toMatchObject({ kind: 'ax', match: { nodeId: 'ax-settings' } })

    const fakeRouter: ReflexRouterBackend = {
      route: async () => ({
        calls: [{ name: 'switch_app', arguments: { app: 'instellingen' } }],
        confidence: 0.72,
      }),
    }
    const turn = await runLiveDesktopReflexTurn(
      {
        transcript: 'Open de instellingen',
        runningApps: ['Terminal', 'Chrome'],
        accessibilityTree: MOCK_AX_TREE,
      },
      { router: fakeRouter, grounding: {} },
      new AbortController().signal,
    )
    expect(turn.escalated).toBe(false)
    expect(turn.calls[0]).toEqual({ name: 'click_element', arguments: { target: 'Settings' } })
    expect(turn.grounding?.method).toBe('ax_exact')
  })
})

describe('LiveDesktopPackManager (reversible opt-in European packs)', () => {
  it('installs, toggles, and cleanly removes opt-in packs with full 25-language European metadata', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dovo-packs-'))
    try {
      const mockFetch = (async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })) as unknown as typeof fetch
      const manager = new LiveDesktopPackManager(dir, mockFetch)

      expect(LIVE_DESKTOP_PACKS['parakeet-eu-v3'].languages).toContain('nl')
      expect(LIVE_DESKTOP_PACKS['parakeet-eu-v3'].languages).toContain('de')
      expect(LIVE_DESKTOP_PACKS['parakeet-eu-v3'].languages).toContain('fr')
      expect(LIVE_DESKTOP_PACKS['parakeet-eu-v3'].languages).toContain('es')
      expect(LIVE_DESKTOP_PACKS['parakeet-eu-v3'].languages).toContain('it')
      expect(LIVE_DESKTOP_PACKS['parakeet-eu-v3'].languages).toContain('pl')

      const before = await manager.status('parakeet-eu-v3')
      expect(before.installed).toBe(false)
      expect(before.enabled).toBe(false)

      const installed = await manager.install('parakeet-eu-v3', new AbortController().signal)
      expect(installed.installed).toBe(true)
      expect(installed.enabled).toBe(true)

      // Reversible disable without deleting weights
      manager.setEnabled('parakeet-eu-v3', false)
      const disabled = await manager.status('parakeet-eu-v3')
      expect(disabled.installed).toBe(true)
      expect(disabled.enabled).toBe(false)

      // Clean uninstall
      const removed = await manager.remove('parakeet-eu-v3')
      expect(removed.installed).toBe(false)
      expect(removed.enabled).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
