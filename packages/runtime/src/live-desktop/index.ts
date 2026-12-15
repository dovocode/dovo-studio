export {
  foldEuropeanText,
  normalizeUiToken,
  levenshteinDistance,
  uiLabelSimilarity,
} from './text-normalize.js'
export { PotionInt8Embedder, cosineSimilarity, type TextEmbedder } from './potion-embedder.js'
export {
  groundInAccessibilityTree,
  resolveGroundingCascade,
  resolveSwitchAppOrAxFallback,
  type OcrLine,
  type GroundingBackends,
  type GroundingRequest,
} from './grounding.js'
export {
  detectEuropeanRisk,
  isLeadingAnnotateCommand,
  applyLiveDesktopSafetyMiddleware,
  type SafetyDecisionReason,
  type SafetyMiddlewareResult,
} from './safety-middleware.js'
export {
  LIVE_DESKTOP_OPENAI_TOOLS,
  createCactusNeedleRouter,
  createLocalOpenAiReflexRouter,
  createMaiUiGroundingBackend,
  mirageOcrBackend,
  runLiveDesktopReflexTurn,
  type ReflexRouterBackend,
  type LiveDesktopTurnInput,
  type LiveDesktopTurnOutput,
} from './reflex-router.js'
export {
  LIVE_DESKTOP_PACKS,
  LiveDesktopPackManager,
  type LiveDesktopPackFile,
  type LiveDesktopPackSpec,
} from './packs.js'
