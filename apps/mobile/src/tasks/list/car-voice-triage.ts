import {
  ATTENTION_INBOX_LABELS,
  parseVoicePrecedent,
  sortDecisionDeckItems,
  type AttentionInboxItem,
  type DecisionDeckItem,
  type DecisionDeckItemKind,
  type DecisionDeckResolution,
  type PrecedentRule,
} from '@dovo/protocol'

export type VoiceTriageCommand = 'approve' | 'deny' | 'skip' | 'repeat' | 'stop'

export type VoiceTriageIntent = {
  command: VoiceTriageCommand
  precedent?: {
    category: PrecedentRule['category']
    weekday?: number
    rationale: string
  }
}

export type DecisionDeckVoiceCommand =
  | VoiceTriageCommand
  | 'snooze'
  | 'answer'
  | 'takeover'
  | 'pause_all'

export type DecisionDeckVoiceIntent = {
  command: DecisionDeckVoiceCommand
  answerText?: string
  precedent?: VoiceTriageIntent['precedent']
}

type LocaleCommandDictionary = {
  negationPrefix: RegExp
  stop: RegExp
  deny: RegExp
  approve: RegExp
  skip: RegExp
  repeat: RegExp
  pauseAll: RegExp
  takeover: RegExp
  snooze: RegExp
  answerPrefix: RegExp
}

const ENGLISH_DICT: LocaleCommandDictionary = {
  negationPrefix:
    /\b(?:do\s+not|don't|dont|never|not|please\s+do\s+not|please\s+don't)\s+(?:approve|allow|accept|confirm|go\s+ahead|deny|reject|decline|block|skip|pass|snooze|defer|take\s*over|pause\s+all|stop\s+all|send)\b/i,
  stop: /\b(stop|cancel|quiet|exit|quit)\b/i,
  deny: /\b(deny|reject|decline|block|no)\b/i,
  approve: /\b(approve|allow|accept|confirm|yes|go\s+ahead)\b/i,
  skip: /\b(skip|next|pass)\b/i,
  repeat: /\b(repeat|again|what)\b/i,
  pauseAll: /\b(pause\s+all|stop\s+all\s+agents|panic\s+pause|relock\s+all|emergency\s+stop)\b/i,
  takeover: /\b(take\s*over|open\s+desktop|control\s+screen)\b/i,
  snooze: /\b(snooze|remind\s+me\s+later|defer|later)\b/i,
  answerPrefix: /^(?:answer|reply|respond|tell\s+(?:it|them|the\s+agent))\s*[:,]?\s+(.+)$/i,
}

/** Localized voice triage command dictionaries matching TinyASR / dictation locales (#143). */
export const VOICE_TRIAGE_LOCALE_DICTIONARIES: Readonly<Record<string, LocaleCommandDictionary>> = {
  en: ENGLISH_DICT,
  de: {
    negationPrefix:
      /\b(?:nicht|niemals|bitte\s+nicht)\s+(?:genehmigen|erlauben|akzeptieren|bestätigen|ablehnen|verweigern|überspringen|pausieren|übernehmen)\b/i,
    stop: /\b(stopp|abbrechen|beenden|ruhe)\b/i,
    deny: /\b(ablehnen|verweigern|blockieren|nein)\b/i,
    approve: /\b(genehmigen|erlauben|akzeptieren|bestätigen|ja|weiter)\b/i,
    skip: /\b(überspringen|nächste|nächstes|weitergehen)\b/i,
    repeat: /\b(wiederholen|nochmal|wie\s+bitte)\b/i,
    pauseAll: /\b(alle\s+pausieren|alle\s+stoppen|notstopp)\b/i,
    takeover: /\b(übernehmen|desktop\s+öffnen|bildschirm\s+steuern)\b/i,
    snooze: /\b(schlummern|später\s+erinnern|später)\b/i,
    answerPrefix: /^(?:antwort|antworte|antworten)\s*[:,]?\s+(.+)$/i,
  },
  fr: {
    negationPrefix:
      /\b(?:ne\s+pas|ne\s+jamais|pas)\s+(?:approuver|autoriser|accepter|confirmer|refuser|rejeter|ignorer|passer|suspendre)\b/i,
    stop: /\b(arrêter|annuler|quitter|silence)\b/i,
    deny: /\b(refuser|rejeter|bloquer|non)\b/i,
    approve: /\b(approuver|autoriser|accepter|confirmer|oui)\b/i,
    skip: /\b(ignorer|suivant|passer)\b/i,
    repeat: /\b(répéter|encore|comment)\b/i,
    pauseAll: /\b(tout\s+mettre\s+en\s+pause|tout\s+arrêter|arrêt\s+d'urgence)\b/i,
    takeover: /\b(prendre\s+le\s+contrôle|ouvrir\s+le\s+bureau)\b/i,
    snooze: /\b(reporter|plus\s+tard|rappeler\s+plus\s+tard)\b/i,
    answerPrefix: /^(?:répondre|réponse)\s*[:,]?\s+(.+)$/i,
  },
  es: {
    negationPrefix:
      /\b(?:no|nunca)\s+(?:aprobar|permitir|aceptar|confirmar|rechazar|denegar|omitir|saltar|pausar|posponer)\b/i,
    stop: /\b(detener|cancelar|salir|silencio)\b/i,
    deny: /\b(rechazar|denegar|bloquear|no)\b/i,
    approve: /\b(aprobar|permitir|aceptar|confirmar|sí|si|adelante)\b/i,
    skip: /\b(omitir|saltar|siguiente)\b/i,
    repeat: /\b(repetir|otra\s+vez|qué)\b/i,
    pauseAll: /\b(pausar\s+todo|detener\s+todo|parada\s+de\s+emergencia)\b/i,
    takeover: /\b(tomar\s+control|abrir\s+escritorio)\b/i,
    snooze: /\b(posponer|más\s+tarde|recordar\s+luego)\b/i,
    answerPrefix: /^(?:responder|respuesta|contestar)\s*[:,]?\s+(.+)$/i,
  },
  nl: {
    negationPrefix:
      /\b(?:niet|nooit)\s+(?:goedkeuren|toestaan|accepteren|bevestigen|afwijzen|weigeren|overslaan|pauzeren|overnemen)\b/i,
    stop: /\b(stoppen|annuleren|stil|sluiten)\b/i,
    deny: /\b(afwijzen|weigeren|blokkeren|nee)\b/i,
    approve: /\b(goedkeuren|toestaan|accepteren|bevestigen|ja)\b/i,
    skip: /\b(overslaan|volgende)\b/i,
    repeat: /\b(herhalen|opnieuw)\b/i,
    pauseAll: /\b(alles\s+pauzeren|alles\s+stoppen|noodstop)\b/i,
    takeover: /\b(overnemen|bureaublad\s+openen)\b/i,
    snooze: /\b(uitstellen|later\s+herinneren|later)\b/i,
    answerPrefix: /^(?:antwoord|beantwoord)\s*[:,]?\s+(.+)$/i,
  },
  it: {
    negationPrefix:
      /\b(?:non|mai)\s+(?:approvare|consentire|accettare|confermare|rifiutare|negare|saltare|sospendere)\b/i,
    stop: /\b(ferma|annulla|esci|silenzio)\b/i,
    deny: /\b(rifiuta|nega|blocca|no)\b/i,
    approve: /\b(approva|consenti|accetta|conferma|sì)\b/i,
    skip: /\b(salta|avanti|prossimo)\b/i,
    repeat: /\b(ripeti|ancora)\b/i,
    pauseAll: /\b(metti\s+tutto\s+in\s+pausa|ferma\s+tutto)\b/i,
    takeover: /\b(prendi\s+controllo|apri\s+desktop)\b/i,
    snooze: /\b(posticipa|più\s+tardi)\b/i,
    answerPrefix: /^(?:rispondi|risposta)\s*[:,]?\s+(.+)$/i,
  },
  pt: {
    negationPrefix:
      /\b(?:não|nunca)\s+(?:aprovar|permitir|aceitar|confirmar|rejeitar|negar|pular|pausar|adiar)\b/i,
    stop: /\b(parar|cancelar|sair|silêncio)\b/i,
    deny: /\b(rejeitar|negar|bloquear|não)\b/i,
    approve: /\b(aprovar|permitir|aceitar|confirmar|sim)\b/i,
    skip: /\b(pular|próximo|avançar)\b/i,
    repeat: /\b(repetir|novamente)\b/i,
    pauseAll: /\b(pausar\s+tudo|parar\s+tudo)\b/i,
    takeover: /\b(assumir\s+controle|abrir\s+tela)\b/i,
    snooze: /\b(adiar|mais\s+tarde)\b/i,
    answerPrefix: /^(?:responder|resposta)\s*[:,]?\s+(.+)$/i,
  },
  ja: {
    negationPrefix: /(?:承認しない|許可しない|拒否しない|スキップしない|停止しない)/,
    stop: /(?:ストップ|停止|終了|キャンセル)/,
    deny: /(?:拒否|却下|ブロック|いいえ)/,
    approve: /(?:承認|許可|確認|はい)/,
    skip: /(?:スキップ|次へ|パス)/,
    repeat: /(?:もう一度|リピート|繰り返)/,
    pauseAll: /(?:すべて一時停止|全停止|緊急停止)/,
    takeover: /(?:操作を引き継ぐ|デスクトップを開く)/,
    snooze: /(?:スヌーズ|後で)/,
    answerPrefix: /^(?:回答|返信)\s*[：:]?\s*(.+)$/,
  },
  ko: {
    negationPrefix: /(?:승인하지\s*마|거부하지\s*마|건너뛰지\s*마|중지하지\s*마)/,
    stop: /(?:중지|취소|종료)/,
    deny: /(?:거부|거절|차단|아니요)/,
    approve: /(?:승인|허용|확인|네)/,
    skip: /(?:건너뛰기|다음|패스)/,
    repeat: /(?:다시|반복)/,
    pauseAll: /(?:모두\s*일시중지|전체\s*중지)/,
    takeover: /(?:제어\s*가져오기|데스크톱\s*열기)/,
    snooze: /(?:나중에|다시\s*알림)/,
    answerPrefix: /^(?:답변|응답)\s*[:：]?\s*(.+)$/,
  },
  zh: {
    negationPrefix: /(?:不要批准|不要允许|不要拒绝|不要跳过|不要暂停)/,
    stop: /(?:停止|取消|退出)/,
    deny: /(?:拒绝|驳回|拦截|不)/,
    approve: /(?:批准|允许|同意|确认|好的)/,
    skip: /(?:跳过|下一个)/,
    repeat: /(?:重复|再说一遍)/,
    pauseAll: /(?:全部暂停|全部停止|紧急停止)/,
    takeover: /(?:接管|打开桌面)/,
    snooze: /(?:稍后|延后)/,
    answerPrefix: /^(?:回答|回复)\s*[：:]?\s*(.+)$/,
  },
}

function dictionariesForLocale(locale?: string): LocaleCommandDictionary[] {
  const base = locale?.trim().toLowerCase().split(/[-_]/)[0]
  if (!base || base === 'auto' || base === 'en') {
    return [ENGLISH_DICT]
  }
  const localized = VOICE_TRIAGE_LOCALE_DICTIONARIES[base]
  return localized ? [localized, ENGLISH_DICT] : [ENGLISH_DICT]
}

/** Detect negated voice commands ("do not approve", "don't reject", "nicht genehmigen", etc.). */
export function hasNegatedVoiceCommand(transcript: string, locale?: string): boolean {
  const cleaned = transcript.trim()
  if (!cleaned) return false
  return dictionariesForLocale(locale).some((dict) => dict.negationPrefix.test(cleaned))
}

const DECISION_DECK_KIND_LABELS: Record<DecisionDeckItemKind, string> = {
  approval: 'Approval request',
  question: 'Question',
  bot_takeover: 'Bot takeover request',
  captcha: 'CAPTCHA check',
  merge_conflict: 'Merge conflict',
  promotion: 'Promotion gate',
  budget_pause: 'Budget pause',
  egress_prompt: 'Network egress request',
  lesson_proposal: 'Lesson proposal',
  operation_approval: 'Operation approval',
}

export function parseVoiceTriageCommand(
  transcript: string,
  locale?: string,
): VoiceTriageCommand | null {
  const cleaned = transcript.trim()
  if (!cleaned) return null
  if (hasNegatedVoiceCommand(cleaned, locale)) return null
  for (const dict of dictionariesForLocale(locale)) {
    if (dict.stop.test(cleaned)) return 'stop'
    if (dict.deny.test(cleaned)) return 'deny'
    if (dict.approve.test(cleaned)) return 'approve'
    if (dict.skip.test(cleaned)) return 'skip'
    if (dict.repeat.test(cleaned)) return 'repeat'
  }
  return null
}

/** Parse a Car Mode voice command while preserving any spoken denial rationale as a revocable Precedent. */
export function parseVoiceTriageIntent(
  transcript: string,
  locale?: string,
): VoiceTriageIntent | null {
  const command = parseVoiceTriageCommand(transcript, locale)
  if (!command) return null
  if (command === 'deny') {
    const precedent = parseVoicePrecedent(transcript)
    return precedent ? { command, precedent } : { command }
  }
  return { command }
}

/** Parse a hands-free spoken command for Fleet Decision Deck triage across all threads. */
export function parseDecisionDeckVoiceIntent(
  transcript: string,
  locale?: string,
): DecisionDeckVoiceIntent | null {
  const cleaned = transcript.trim()
  if (!cleaned) return null
  if (hasNegatedVoiceCommand(cleaned, locale)) return null

  const dicts = dictionariesForLocale(locale)

  for (const dict of dicts) {
    if (dict.pauseAll.test(cleaned)) {
      return { command: 'pause_all' }
    }
  }

  for (const dict of dicts) {
    const answerMatch = cleaned.match(dict.answerPrefix)
    if (answerMatch?.[1]) {
      const answerText = answerMatch[1].trim()
      if (answerText) return { command: 'answer', answerText }
    }
  }

  for (const dict of dicts) {
    if (dict.takeover.test(cleaned)) {
      return { command: 'takeover' }
    }
  }

  for (const dict of dicts) {
    if (dict.snooze.test(cleaned)) {
      return { command: 'snooze' }
    }
  }

  const base = parseVoiceTriageIntent(cleaned, locale)
  if (!base) return null
  return base.precedent
    ? { command: base.command, precedent: base.precedent }
    : { command: base.command }
}

/**
 * Determine whether a hands-free voice command requires explicit second-step voice confirmation
 * before execution (fleet-wide pause, critical approvals, promotions, or network egress grants).
 */
export function requiresVoiceConfirmation(
  command: DecisionDeckVoiceCommand,
  item?: Pick<DecisionDeckItem, 'urgency' | 'kind'>,
): boolean {
  if (command === 'pause_all') return true
  if (
    command === 'approve' &&
    item &&
    (item.urgency === 'critical' ||
      item.kind === 'promotion' ||
      item.kind === 'egress_prompt' ||
      item.kind === 'operation_approval')
  ) {
    return true
  }
  return false
}

export function formatVoiceConfirmationPrompt(
  command: DecisionDeckVoiceCommand,
  itemTitle?: string,
): string {
  if (command === 'pause_all') {
    return 'Confirm pausing all running agents across every computer. Say Confirm to proceed, or Cancel.'
  }
  const target = itemTitle ? ` for ${itemTitle}` : ''
  return `Confirm ${command}${target}. Say Confirm to proceed, or Cancel.`
}

export function parseVoiceConfirmationResponse(
  transcript: string,
  locale?: string,
): 'confirm' | 'cancel' | null {
  const cleaned = transcript.trim()
  if (!cleaned) return null
  if (hasNegatedVoiceCommand(cleaned, locale)) return 'cancel'
  const command = parseVoiceTriageCommand(cleaned, locale)
  if (command === 'approve') return 'confirm'
  if (command === 'stop' || command === 'deny') return 'cancel'
  return null
}

export function orderDecisionDeckForVoice(items: readonly DecisionDeckItem[]): DecisionDeckItem[] {
  return sortDecisionDeckItems(items)
}

export function formatVoiceTriagePrompt(
  item: AttentionInboxItem,
  index: number,
  total: number,
): string {
  const kindLabel = ATTENTION_INBOX_LABELS[item.kind]
  const actions =
    item.kind === 'approval' && item.requestId
      ? 'Say Approve, Deny, Skip, or Stop.'
      : 'Say Skip, Repeat, or Stop.'
  return `Item ${index + 1} of ${total}: ${kindLabel} on ${item.title}. ${item.summary}. ${actions}`
}

export function formatDecisionDeckVoicePrompt(
  item: DecisionDeckItem,
  index: number,
  total: number,
): string {
  const kindLabel = DECISION_DECK_KIND_LABELS[item.kind]
  const urgencyPrefix = item.urgency === 'critical' ? 'Urgent. ' : ''
  const actions =
    item.kind === 'question'
      ? 'Say Answer followed by your reply, Snooze, Skip, or Stop.'
      : item.kind === 'bot_takeover' || item.kind === 'captcha'
        ? 'Say Takeover, Snooze, Pause all, Skip, or Stop.'
        : 'Say Approve, Deny, Snooze, Skip, or Stop.'
  return `${urgencyPrefix}Decision ${index + 1} of ${total} on ${item.runtimeName}: ${kindLabel} for ${item.title}. ${item.summary}. ${actions}`
}

/** Build an idempotent DecisionDeckResolution from a spoken command, or null for navigation commands. */
export function buildDecisionDeckVoiceResolution(
  item: DecisionDeckItem,
  intent: DecisionDeckVoiceIntent,
  requestId: string,
  resolvedAtIso: string,
  deviceId?: string,
): DecisionDeckResolution | null {
  if (intent.command === 'skip' || intent.command === 'repeat' || intent.command === 'stop') {
    return null
  }
  if (intent.command === 'answer' && !intent.answerText?.trim()) {
    return null
  }
  const note =
    intent.command === 'answer'
      ? intent.answerText?.trim()
      : intent.precedent
        ? intent.precedent.rationale
        : undefined
  return {
    itemId: item.id,
    requestId,
    decision: intent.command,
    ...(note ? { note } : {}),
    resolvedAt: resolvedAtIso,
    ...(deviceId ? { deviceId } : {}),
  }
}
