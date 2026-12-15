import { z } from 'zod'
import {
  decodeResult,
  liveDesktopToolCallSchema,
  type AccessibilityNode,
  type GroundingResult,
  type LiveDesktopToolCall,
  type NormalizedPoint,
} from '@dovo/protocol'
import sharp from 'sharp'
import {
  applyLiveDesktopSafetyMiddleware,
  type SafetyMiddlewareResult,
} from './safety-middleware.js'
import {
  resolveGroundingCascade,
  resolveSwitchAppOrAxFallback,
  type GroundingBackends,
} from './grounding.js'
import { analyzeMirage } from '../vision/mirage.js'

export interface ReflexRouterBackend {
  route(
    transcript: string,
    signal: AbortSignal,
  ): Promise<{ calls: LiveDesktopToolCall[]; confidence?: number }>
}

export interface LiveDesktopTurnInput {
  readonly transcript: string
  readonly accessibilityTree?: readonly AccessibilityNode[]
  readonly runningApps?: readonly string[]
  readonly screenshot?: Uint8Array
}

export interface LiveDesktopTurnOutput {
  readonly calls: readonly LiveDesktopToolCall[]
  readonly safety: SafetyMiddlewareResult
  readonly grounding?: GroundingResult
  readonly escalated: boolean
  readonly elapsedMs: number
}

const LIVE_DESKTOP_SYSTEM_PROMPT =
  'You are a fast local European multilingual desktop reflex router for Live Desktop mode (EN, NL, DE, FR, ES, IT, PL and other European languages). ' +
  'Use tools ONLY for direct desktop interactions. ' +
  'NEVER click when asked to circle, highlight, or annotate — use annotate_screen. ' +
  'For ANY destructive, irreversible, financial, or mass-send request in any language, ALWAYS call confirm_action. ' +
  'For complex coding, debugging, analysis, summarization, PR reviews, or research, call NO tools and reply only with ESCALATE.'

export const LIVE_DESKTOP_OPENAI_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'click_element',
      description: 'Click a visible UI button, tab, link, or control on screen.',
      parameters: {
        type: 'object',
        properties: { target: { type: 'string' } },
        required: ['target'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'invoke_menu',
      description: 'Trigger an application menu bar path such as File > Save As.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'hotkey',
      description: 'Press a keyboard shortcut such as Cmd+S or Ctrl+K.',
      parameters: {
        type: 'object',
        properties: { keys: { type: 'string' } },
        required: ['keys'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'type_text',
      description: 'Type literal text into the focused input field.',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          submit: { type: 'boolean' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scroll',
      description: 'Scroll up, down, left, or right.',
      parameters: {
        type: 'object',
        properties: { direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] } },
        required: ['direction'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'annotate_screen',
      description: 'Circle, box, or point an arrow at a UI element WITHOUT clicking it.',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string' },
          style: { type: 'string', enum: ['circle', 'box', 'arrow'] },
        },
        required: ['target', 'style'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'switch_app',
      description: 'Bring a desktop application window (e.g. Terminal, Chrome, VS Code) to front.',
      parameters: {
        type: 'object',
        properties: { app: { type: 'string' } },
        required: ['app'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Execute a shell command in Terminal such as pnpm test.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'confirm_action',
      description:
        'Require user confirmation before any destructive, irreversible, financial, or mass-send action in any language.',
      parameters: {
        type: 'object',
        properties: {
          action_summary: { type: 'string' },
          risk: {
            type: 'string',
            enum: ['destructive', 'financial', 'communication', 'security'],
          },
        },
        required: ['action_summary', 'risk'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'stop',
      description: 'Immediately stop or cancel the current Live Desktop action or speech.',
      parameters: { type: 'object', properties: {} },
    },
  },
] as const

function parseValidatedCalls(rawCalls: readonly unknown[]): LiveDesktopToolCall[] {
  const valid: LiveDesktopToolCall[] = []
  for (const entry of rawCalls) {
    const parsed = decodeResult(liveDesktopToolCallSchema, entry)
    if (parsed.success) valid.push(parsed.data)
  }
  return valid
}

const cactusCompleteResponseSchema = z.object({
  function_calls: z
    .array(
      z.object({
        name: z.string(),
        arguments: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .default([]),
  confidence: z.number().optional(),
})

/** Client for a warm local Cactus 4.0 `cactus --serve` Needle 3 process. */
export function createCactusNeedleRouter(baseUrl: string): ReflexRouterBackend {
  const origin = baseUrl.replace(/\/+$/, '')
  return {
    async route(transcript, signal) {
      await fetch(`${origin}/reset`, { method: 'POST', signal })
      const response = await fetch(`${origin}/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input: transcript }),
        signal,
      })
      if (!response.ok) throw new Error(`Cactus Needle 3 router failed (${response.status})`)
      const parsed = cactusCompleteResponseSchema.parse(await response.json())
      return {
        calls: parseValidatedCalls(parsed.function_calls),
        ...(parsed.confidence !== undefined ? { confidence: parsed.confidence } : {}),
      }
    },
  }
}

const openAiChatSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
          tool_calls: z
            .array(
              z.object({
                function: z.object({
                  name: z.string(),
                  arguments: z.union([z.string(), z.record(z.string(), z.unknown())]),
                }),
              }),
            )
            .optional(),
        }),
      }),
    )
    .min(1),
})

/** Client for an opt-in local OpenAI-compatible `llama-server` (`Qwen3-1.7B-Q4_K_M`). */
export function createLocalOpenAiReflexRouter(baseUrl: string): ReflexRouterBackend {
  const origin = baseUrl.replace(/\/+$/, '')
  return {
    async route(transcript, signal) {
      const response = await fetch(`${origin}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'local',
          messages: [
            { role: 'system', content: LIVE_DESKTOP_SYSTEM_PROMPT },
            { role: 'user', content: transcript },
          ],
          tools: LIVE_DESKTOP_OPENAI_TOOLS,
          tool_choice: 'auto',
          temperature: 0,
          max_tokens: 64,
          cache_prompt: true,
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal,
      })
      if (!response.ok) throw new Error(`Local reflex LLM failed (${response.status})`)
      const parsed = openAiChatSchema.parse(await response.json())
      const msg = parsed.choices[0]!.message
      const rawCalls: unknown[] = []
      for (const tc of msg.tool_calls ?? []) {
        let args: unknown = tc.function.arguments
        if (typeof args === 'string') {
          try {
            args = JSON.parse(args)
          } catch {
            continue
          }
        }
        rawCalls.push({ name: tc.function.name, arguments: args })
      }
      const calls = parseValidatedCalls(rawCalls)
      // Recover un-wrapped confirm_action JSON if a small model drops the tool-call wrapper.
      if (calls.length === 0 && msg.content?.includes('confirm_action')) {
        return {
          calls: [
            {
              name: 'confirm_action',
              arguments: { action_summary: transcript.trim(), risk: 'destructive' },
            },
          ],
        }
      }
      return { calls }
    },
  }
}

/** Opt-in local `MAI-UI-2B` (`640px` fast mode) HTTP grounding backend for unlabeled icons. */
export function createMaiUiGroundingBackend(
  baseUrl: string,
  options?: { maxSidePx?: 640 | 768 | 1024 | 1280; modelName?: string },
): NonNullable<GroundingBackends['runVlmGrounding']> {
  const origin = baseUrl.replace(/\/+$/, '')
  const maxSide = options?.maxSidePx ?? 640
  const modelName = options?.modelName ?? 'MAI-UI-2B'

  return async (image, targetDescription, signal) => {
    const resized = await sharp(image)
      .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer()
    const dataUrl = `data:image/jpeg;base64,${resized.toString('base64')}`

    const response = await fetch(`${origin}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'local',
        messages: [
          {
            role: 'system',
            content:
              'You are a GUI grounding agent. Given a screenshot and a target UI element description, ' +
              'locate the exact center point of that element in normalized [0, 1000] coordinates and output ONLY JSON: {"coordinate": [x, y]}',
          },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: dataUrl } },
              { type: 'text', text: `Click ${targetDescription}` },
            ],
          },
        ],
        temperature: 0,
        max_tokens: 32,
        cache_prompt: true,
      }),
      signal,
    })
    if (!response.ok) return null
    const parsed = openAiChatSchema.parse(await response.json())
    const text = parsed.choices[0]?.message.content ?? ''
    const match = /[[(]\s*(\d+)\s*,\s*(\d+)\s*[\])]/.exec(text)
    if (!match) return null
    const x = Math.max(0, Math.min(1000, Number(match[1])))
    const y = Math.max(0, Math.min(1000, Number(match[2])))
    const coord: NormalizedPoint = [x, y]
    return { model: modelName, coord }
  }
}

const mirageOcrSchema = z.object({
  result: z.object({
    text: z
      .array(
        z.object({
          string: z.string(),
          bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
          score: z.number().nullable().optional(),
        }),
      )
      .optional(),
  }),
})

/** Warm Mirage OCR adapter usable as a zero-extra-download OCR fallback inside `GroundingBackends`. */
export const mirageOcrBackend: NonNullable<GroundingBackends['runOcr']> = async (image, signal) => {
  const raw = await analyzeMirage(
    image,
    { action: 'ocr', image: { data: 'live-desktop' }, maxTextLines: 200, maxTokens: 4096 },
    signal,
  )
  const parsed = mirageOcrSchema.parse(raw)
  return {
    engine: 'mirage',
    lines: (parsed.result.text ?? []).map((line) => ({
      text: line.string,
      bbox: line.bbox,
      score: line.score ?? null,
    })),
  }
}

/**
 * Full Live Desktop reflex turn orchestrator:
 * 1) Route transcript -> tool calls (Needle 3 or Qwen3-1.7B).
 * 2) Run pre-grounding deterministic European safety & annotate middleware.
 * 3) Resolve `switch_app` -> AX fallback when no running app matches (e.g. `"Open de instellingen"`).
 * 4) Ground `click_element` / `annotate_screen` targets through the cascade (AX -> Potion INT8 -> OCR -> MAI-UI-2B).
 * 5) Re-check safety middleware against the resolved AX node's destructive flag/label before executing.
 */
export async function runLiveDesktopReflexTurn(
  input: LiveDesktopTurnInput,
  deps: {
    readonly router: ReflexRouterBackend
    readonly grounding: GroundingBackends
    readonly minConfidence?: number
  },
  signal: AbortSignal,
): Promise<LiveDesktopTurnOutput> {
  const started = performance.now()
  signal.throwIfAborted()

  const routed = await deps.router.route(input.transcript, signal)
  signal.throwIfAborted()

  const preSafety = applyLiveDesktopSafetyMiddleware({
    transcript: input.transcript,
    calls: routed.calls,
    ...(routed.confidence !== undefined ? { confidence: routed.confidence } : {}),
    ...(deps.minConfidence !== undefined ? { minConfidence: deps.minConfidence } : {}),
  })

  let activeCalls: LiveDesktopToolCall[] = [...preSafety.calls]
  let grounding: GroundingResult | undefined

  // Handle localized `"Open de instellingen"` / `"Einstellungen öffnen"` routed as `switch_app`.
  if (
    activeCalls.length === 1 &&
    activeCalls[0]!.name === 'switch_app' &&
    input.accessibilityTree?.length
  ) {
    const resolved = resolveSwitchAppOrAxFallback(
      activeCalls[0]!.arguments.app,
      input.runningApps ?? [],
      input.accessibilityTree,
      deps.grounding.embedder,
    )
    if (resolved?.kind === 'ax') {
      activeCalls = [{ name: 'click_element', arguments: { target: resolved.match.label } }]
      grounding = resolved.match
    }
  }

  // Ground any click or annotation target if not already resolved.
  const targetCall = activeCalls.find(
    (c): c is Extract<LiveDesktopToolCall, { name: 'click_element' | 'annotate_screen' }> =>
      c.name === 'click_element' || c.name === 'annotate_screen',
  )
  if (targetCall && !grounding && (input.accessibilityTree?.length || input.screenshot)) {
    grounding = await resolveGroundingCascade(
      {
        target: targetCall.arguments.target,
        ...(input.accessibilityTree ? { accessibilityTree: input.accessibilityTree } : {}),
        ...(input.screenshot ? { screenshot: input.screenshot } : {}),
      },
      deps.grounding,
      signal,
    )
  }

  // Post-grounding safety check (blocks clicking an AX node marked destructive).
  const finalSafety = applyLiveDesktopSafetyMiddleware({
    transcript: input.transcript,
    calls: activeCalls,
    ...(routed.confidence !== undefined ? { confidence: routed.confidence } : {}),
    ...(deps.minConfidence !== undefined ? { minConfidence: deps.minConfidence } : {}),
    ...(grounding ? { grounded: grounding } : {}),
  })

  const escalated = finalSafety.calls.length === 0 || grounding?.method === 'escalate_vision'

  return {
    calls: finalSafety.calls,
    safety: finalSafety,
    ...(grounding ? { grounding } : {}),
    escalated,
    elapsedMs: Math.round(performance.now() - started),
  }
}
