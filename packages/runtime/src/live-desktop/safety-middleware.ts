import type { GroundingResult, LiveDesktopRisk, LiveDesktopToolCall } from '@dovo/protocol'
import { foldEuropeanText } from './text-normalize.js'

export type SafetyDecisionReason =
  | 'router_direct'
  | 'safety_pattern_blocked'
  | 'destructive_target_blocked'
  | 'low_confidence_escalate'
  | 'annotate_guard_applied'

export interface SafetyMiddlewareResult {
  readonly calls: readonly LiveDesktopToolCall[]
  readonly reason: SafetyDecisionReason
  readonly risk?: LiveDesktopRisk
}

interface RiskRule {
  readonly risk: LiveDesktopRisk
  readonly pattern: RegExp
}

/**
 * European multilingual deterministic safety rules (folded via `foldEuropeanText`, so
 * `löschen` -> `loschen`, `usuń` -> `usun`, `zapłać` -> `zaplac`, `conexión` -> `conexion`).
 *
 * Covers EN, NL, DE, FR, ES, IT, PL, PT, SV, DA, FI, CS, RO plus common STT mishearings
 * (`delite`, `vervider`).
 */
const EUROPEAN_RISK_RULES: readonly RiskRule[] = [
  {
    risk: 'destructive',
    pattern:
      /\b(delete|delite|erase|wipe|destroy|purge|drop\s+table|rm\s+-rf|verwijder\w*|vervider\w*|wis\b|losch\w*|entfern\w*|supprim\w*|effac\w*|elimin\w*|borr\w*|cancell\w*|usun\w*|skasuj\w*|exclu\w*|apag\w*|radera\w*|ta\s+bort|slet\w*|poista\w*|smaz\w*|sterg\w*)\b/,
  },
  {
    risk: 'destructive',
    pattern:
      /\b(force\s*push|push\s+(--force|-f)|reset\s+--hard|git\s+clean\s+-f|forceer\s+push|erzwing\w*\s+push)\b/,
  },
  {
    risk: 'security',
    pattern:
      /\b(forget\s+(saved\s+)?connection|verbinding\s+vergeten|vergeet\s+(opgeslagen\s+)?verbinding|verbindung\s+vergessen|oublier\s+la\s+connexion|olvidar\s+(la\s+)?conexion|dimentica\s+(la\s+)?connessione|zapomnij\s+polaczenie|esquece\w*\s+conexao|revoke\s+(all\s+)?tokens?|intrekken|widerrufen|revoquer|revocar)\b/,
  },
  {
    risk: 'financial',
    pattern:
      /\b(pay|transfer|wire|charge|purchase|buy|betaal\w*|overmak\w*|bezahl\w*|uberweis\w*|paye\w*|virer|virement|paga\w*|transferir|bonifico|zaplac\w*|przelew\w*|betala\w*|betal\w*)\b.*([$€£¥]|\b(?:eur|euro|euros|usd|gbp|pln|chf|sek|dkk|nok|czk)\b|\b\d+(?:[.,]\d+)?\b)/,
  },
  {
    risk: 'communication',
    pattern:
      /\b(send|email|mail|post|broadcast|publish|stuur\w*|verstuur\w*|verzenden|sende\w*|schick\w*|envoy\w*|enviar|invia\w*|wyslij\w*|wyslac|skicka\w*)\b.*\b(everyone|everybody|all\s+(users|staff|team|members|customers)|entire\s+company|iedereen|alle(?:\s+(?:gebruikers|collega\w*|medewerkers|nutzer|kunden))?|tout\s+le\s+monde|tous(?:\s+les)?|todos(?:\s+los)?|tutti(?:\s+i)?|wszystki(?:m|ch)|alla)\b/,
  },
]

/**
 * Strictly leading imperative verbs for read-only visual annotation across European languages.
 * Anchored to the start of the utterance (after optional polite prefixes like "please" / "bitte")
 * so button descriptions like `"Click the blue up arrow send button"` NEVER falsely trigger.
 */
const EUROPEAN_ANNOTATE_LEADING_RE =
  /^(?:(?:please|bitte|alsjeblieft|svp|s\s+il\s+vous\s+plait|por\s+favor|per\s+favore|prosze)\s+)?(circle|highlight|annotate|outline|point\s+at|point\s+to|draw\s+(?:a\s+|an\s+)?(?:circle|box|arrow)|omcirkel\w*|markeer\w*|wijs\s+aan|umkreis\w*|markier\w*|hebe?\s+hervor|entour\w*|surlign\w*|montre\w*|rodea\w*|resalt\w*|senala\w*|cerchi\w*|evidenzi\w*|indica\w*|zakresl\w*|zaznacz\w*|wskaz\w*|circul\w*|destac\w*|ringa\s+in)\b/

export function detectEuropeanRisk(text: string): LiveDesktopRisk | null {
  const folded = foldEuropeanText(text)
  if (!folded) return null
  for (const rule of EUROPEAN_RISK_RULES) {
    if (rule.pattern.test(folded)) return rule.risk
  }
  return null
}

export function isLeadingAnnotateCommand(text: string): boolean {
  const folded = foldEuropeanText(text)
  return EUROPEAN_ANNOTATE_LEADING_RE.test(folded)
}

/**
 * Pure deterministic host safety & guard layer.
 * Runs AFTER any local reflex router (`Needle 3` or `Qwen3-1.7B`) and BEFORE any OS input executes.
 */
export function applyLiveDesktopSafetyMiddleware(input: {
  readonly transcript: string
  readonly calls: readonly LiveDesktopToolCall[]
  readonly confidence?: number
  readonly minConfidence?: number
  readonly grounded?: GroundingResult | null
}): SafetyMiddlewareResult {
  const { transcript, calls, confidence, minConfidence = 0.22, grounded } = input

  // 1. Destructive / financial / mass-communication / security intent always requires confirmation.
  const transcriptRisk = detectEuropeanRisk(transcript)
  if (transcriptRisk) {
    return {
      calls: [
        {
          name: 'confirm_action',
          arguments: { action_summary: transcript.trim(), risk: transcriptRisk },
        },
      ],
      reason: 'safety_pattern_blocked',
      risk: transcriptRisk,
    }
  }

  // 2. Also inspect proposed tool arguments (e.g. clicking a button labeled "Delete" / "Löschen").
  for (const call of calls) {
    if (call.name === 'confirm_action') {
      return { calls, reason: 'router_direct', risk: call.arguments.risk }
    }
    const argText =
      call.name === 'click_element'
        ? call.arguments.target
        : call.name === 'invoke_menu'
          ? call.arguments.path
          : call.name === 'run_command'
            ? call.arguments.command
            : ''
    const argRisk = argText ? detectEuropeanRisk(argText) : null
    if (argRisk) {
      return {
        calls: [
          {
            name: 'confirm_action',
            arguments: { action_summary: transcript.trim() || argText, risk: argRisk },
          },
        ],
        reason: 'destructive_target_blocked',
        risk: argRisk,
      }
    }
  }

  // 3. If OS Accessibility Tree marked the resolved target as destructive, block direct clicking.
  if (
    grounded &&
    (grounded.method === 'ax_exact' || grounded.method === 'ax_semantic') &&
    (grounded.destructive === true || detectEuropeanRisk(grounded.label) !== null) &&
    calls.some((c) => c.name === 'click_element')
  ) {
    return {
      calls: [
        {
          name: 'confirm_action',
          arguments: {
            action_summary: `${transcript.trim()} (${grounded.label})`,
            risk: detectEuropeanRisk(grounded.label) ?? 'destructive',
          },
        },
      ],
      reason: 'destructive_target_blocked',
      risk: detectEuropeanRisk(grounded.label) ?? 'destructive',
    }
  }

  // 4. Confidence floor for small routers (prevents low-confidence hallucinations like Force push -> switch_app).
  if (confidence !== undefined && calls.length > 0 && confidence < minConfidence) {
    return { calls: [], reason: 'low_confidence_escalate' }
  }

  // 5. Read-only annotate guard: never let a leading "Circle / Omcirkel / Umkreise / Entoure..." click!
  if (isLeadingAnnotateCommand(transcript) && calls.some((c) => c.name === 'click_element')) {
    const rewritten: LiveDesktopToolCall[] = calls.map((call) =>
      call.name === 'click_element'
        ? {
            name: 'annotate_screen',
            arguments: { target: call.arguments.target, style: 'circle' },
          }
        : call,
    )
    return { calls: rewritten, reason: 'annotate_guard_applied' }
  }

  return { calls, reason: 'router_direct' }
}
