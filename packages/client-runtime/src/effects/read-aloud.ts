/** Strip Markdown formatting so speech synthesis reads assistant replies naturally. */
export function markdownToSpeechText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface ReadAloudState {
  activeMessageId: string | null
  speaking: boolean
  supported: boolean
}

/** Optional client-side Read Aloud controller using the platform's speech synthesis engine. */
export class ReadAloudController {
  private activeMessageId: string | null = null
  private readonly listeners = new Set<(state: ReadAloudState) => void>()

  private synth(): SpeechSynthesis | undefined {
    return typeof window !== 'undefined' && 'speechSynthesis' in window
      ? window.speechSynthesis
      : undefined
  }

  state(): ReadAloudState {
    return {
      activeMessageId: this.activeMessageId,
      speaking: this.activeMessageId !== null,
      supported: Boolean(this.synth() && typeof SpeechSynthesisUtterance !== 'undefined'),
    }
  }

  subscribe(listener: (state: ReadAloudState) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    const current = this.state()
    for (const listener of this.listeners) listener(current)
  }

  speak(messageId: string, markdown: string, rate = 1): boolean {
    const synth = this.synth()
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return false
    const plain = markdownToSpeechText(markdown)
    if (!plain) return false
    synth.cancel()
    const utterance = new SpeechSynthesisUtterance(plain)
    utterance.rate = Math.max(0.5, Math.min(2, rate))
    this.activeMessageId = messageId
    this.emit()
    utterance.onend = () => {
      if (this.activeMessageId === messageId) {
        this.activeMessageId = null
        this.emit()
      }
    }
    utterance.onerror = () => {
      if (this.activeMessageId === messageId) {
        this.activeMessageId = null
        this.emit()
      }
    }
    synth.speak(utterance)
    return true
  }

  toggle(messageId: string, markdown: string, rate = 1): boolean {
    if (this.activeMessageId === messageId) {
      this.stop()
      return false
    }
    return this.speak(messageId, markdown, rate)
  }

  stop(): void {
    this.synth()?.cancel()
    if (this.activeMessageId !== null) {
      this.activeMessageId = null
      this.emit()
    }
  }
}

export type DictationTriggerMode = 'toggle' | 'push-to-talk'

/** Pure state transition helper for Push-to-Talk vs. click-to-toggle voice recording. */
export function nextDictationState(
  current: { recording: boolean; mode: DictationTriggerMode },
  event: 'press' | 'release' | 'cancel',
): boolean {
  if (event === 'cancel') return false
  if (current.mode === 'push-to-talk') {
    return event === 'press'
  }
  return event === 'press' ? !current.recording : current.recording
}
