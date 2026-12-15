import type {
  AccessibilityNode,
  GroundingResult,
  NormalizedBbox,
  NormalizedPoint,
} from '@dovo/protocol'
import { cosineSimilarity, type TextEmbedder } from './potion-embedder.js'
import { uiLabelSimilarity } from './text-normalize.js'

export interface OcrLine {
  readonly text: string
  readonly bbox: NormalizedBbox
  readonly score?: number | null
}

export interface GroundingBackends {
  /** Fast multilingual static embedder (e.g. `potion-multilingual-128M` INT8). */
  readonly embedder?: TextEmbedder
  /** Non-AX OCR fallback (RapidOCR PP-OCRv4/Latin ONNX or warm Mirage OCR). */
  readonly runOcr?: (
    image: Uint8Array,
    signal: AbortSignal,
  ) => Promise<{ engine: 'rapidocr' | 'mirage'; lines: readonly OcrLine[] }>
  /** Optional local VLM grounding (e.g. `MAI-UI-2B` at 640px) for unlabeled canvas icons. */
  readonly runVlmGrounding?: (
    image: Uint8Array,
    targetDescription: string,
    signal: AbortSignal,
  ) => Promise<{ model: string; coord: NormalizedPoint } | null>
}

export interface GroundingRequest {
  readonly target: string
  readonly accessibilityTree?: readonly AccessibilityNode[]
  readonly screenshot?: Uint8Array
  readonly exactThreshold?: number
  readonly semanticThreshold?: number
  readonly ocrThreshold?: number
}

function bboxCenter(bbox: NormalizedBbox): NormalizedPoint {
  return [Math.round((bbox[0] + bbox[2]) / 2), Math.round((bbox[1] + bbox[3]) / 2)]
}

/**
 * Pure Accessibility Tree matching stage:
 * 1) Diacritic-folded exact / fuzzy label match (handles EN/NL/DE/FR/ES/IT/PL UI labels).
 * 2) Semantic cross-lingual match via `TextEmbedder` (`potion-multilingual-128M` INT8).
 */
export function groundInAccessibilityTree(
  target: string,
  nodes: readonly AccessibilityNode[],
  embedder?: TextEmbedder,
  options?: { exactThreshold?: number; semanticThreshold?: number },
): Extract<GroundingResult, { method: 'ax_exact' | 'ax_semantic' }> | null {
  if (!nodes.length || !target.trim()) return null
  const exactThreshold = options?.exactThreshold ?? 0.78
  const semanticThreshold = options?.semanticThreshold ?? 0.42
  const started = performance.now()

  // Stage 1: Exact / diacritic-folded fuzzy match against visible label & description.
  let bestExact: { node: AccessibilityNode; score: number } | undefined
  for (const node of nodes) {
    const labelScore = uiLabelSimilarity(target, node.label)
    const descScore = node.description ? uiLabelSimilarity(target, node.description) * 0.92 : 0
    const score = Math.max(labelScore, descScore)
    if (!bestExact || score > bestExact.score) bestExact = { node, score }
  }
  if (bestExact && bestExact.score >= exactThreshold) {
    return {
      method: 'ax_exact',
      nodeId: bestExact.node.id,
      label: bestExact.node.label,
      ...(bestExact.node.bbox ? { coord: bboxCenter(bestExact.node.bbox) } : {}),
      ...(bestExact.node.destructive ? { destructive: true } : {}),
      score: Number(bestExact.score.toFixed(3)),
      elapsedMs: Number((performance.now() - started).toFixed(3)),
    }
  }

  // Stage 2: Multilingual semantic match (`potion-multilingual-128M` INT8).
  if (embedder) {
    const queryVec = embedder.embed(target)
    let bestSem: { node: AccessibilityNode; score: number } | undefined
    for (const node of nodes) {
      const doc = node.description ? `${node.label} (${node.description})` : node.label
      const sim = cosineSimilarity(queryVec, embedder.embed(doc))
      if (!bestSem || sim > bestSem.score) bestSem = { node, score: sim }
    }
    if (bestSem && bestSem.score >= semanticThreshold) {
      return {
        method: 'ax_semantic',
        nodeId: bestSem.node.id,
        label: bestSem.node.label,
        ...(bestSem.node.bbox ? { coord: bboxCenter(bestSem.node.bbox) } : {}),
        ...(bestSem.node.destructive ? { destructive: true } : {}),
        score: Number(bestSem.score.toFixed(3)),
        elapsedMs: Number((performance.now() - started).toFixed(3)),
      }
    }
  }

  return null
}

/**
 * Full Multi-Stage Grounding Cascade:
 *   AX exact/fuzzy -> AX multilingual semantic -> RapidOCR / Mirage OCR -> MAI-UI-2B VLM -> escalate_vision
 */
export async function resolveGroundingCascade(
  request: GroundingRequest,
  backends: GroundingBackends,
  signal: AbortSignal,
): Promise<GroundingResult> {
  signal.throwIfAborted()
  const started = performance.now()

  // Stages 1 & 2: OS Accessibility Tree (exact + multilingual Potion INT8 semantic match)
  if (request.accessibilityTree?.length) {
    const axMatch = groundInAccessibilityTree(
      request.target,
      request.accessibilityTree,
      backends.embedder,
      {
        ...(request.exactThreshold !== undefined ? { exactThreshold: request.exactThreshold } : {}),
        ...(request.semanticThreshold !== undefined
          ? { semanticThreshold: request.semanticThreshold }
          : {}),
      },
    )
    if (axMatch) return axMatch
  }

  // Stage 3: OCR fallback (RapidOCR PP-OCRv4/Latin ONNX or warm Mirage OCR)
  const ocrThreshold = request.ocrThreshold ?? 0.72
  if (request.screenshot && backends.runOcr) {
    const ocrStarted = performance.now()
    const { engine, lines } = await backends.runOcr(request.screenshot, signal)
    signal.throwIfAborted()
    let bestOcr: { line: OcrLine; score: number } | undefined
    for (const line of lines) {
      const score = uiLabelSimilarity(request.target, line.text)
      if (!bestOcr || score > bestOcr.score) bestOcr = { line, score }
    }
    if (bestOcr && bestOcr.score >= ocrThreshold) {
      return {
        method: 'ocr',
        engine,
        text: bestOcr.line.text,
        coord: bboxCenter(bestOcr.line.bbox),
        bbox: bestOcr.line.bbox,
        score: Number(bestOcr.score.toFixed(3)),
        elapsedMs: Math.round(performance.now() - ocrStarted),
      }
    }
  }

  // Stage 4: Optional local GUI grounding VLM (`MAI-UI-2B` at 640px) for unlabeled canvas icons
  if (request.screenshot && backends.runVlmGrounding) {
    const vlmStarted = performance.now()
    const grounded = await backends.runVlmGrounding(request.screenshot, request.target, signal)
    signal.throwIfAborted()
    if (grounded) {
      return {
        method: 'vlm_grounding',
        model: grounded.model,
        coord: grounded.coord,
        elapsedMs: Math.round(performance.now() - vlmStarted),
      }
    }
  }

  // Stage 5: Clean escalation to the user's active multimodal harness
  return {
    method: 'escalate_vision',
    reason: `No local AX, OCR, or VLM match for target "${request.target}". Escalating to active harness.`,
    elapsedMs: Math.round(performance.now() - started),
  }
}

/**
 * When a reflex router emits `switch_app(app)` for localized controls like
 * `"Open de instellingen"` / `"Einstellungen öffnen"` / `"Ouvrir les paramètres"`
 * and no running desktop app matches `app`, fall back to AX-tree grounding.
 */
export function resolveSwitchAppOrAxFallback(
  appName: string,
  runningApps: readonly string[],
  accessibilityTree: readonly AccessibilityNode[],
  embedder?: TextEmbedder,
):
  | { kind: 'app'; app: string }
  | { kind: 'ax'; match: Extract<GroundingResult, { method: 'ax_exact' | 'ax_semantic' }> }
  | null {
  const bestApp = runningApps
    .map((app) => ({ app, score: uiLabelSimilarity(appName, app) }))
    .sort((a, b) => b.score - a.score)[0]
  if (bestApp && bestApp.score >= 0.78) {
    return { kind: 'app', app: bestApp.app }
  }
  const axMatch = groundInAccessibilityTree(appName, accessibilityTree, embedder)
  if (axMatch) return { kind: 'ax', match: axMatch }
  return null
}
