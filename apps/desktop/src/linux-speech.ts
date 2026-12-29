export function speechChunks(text: string) {
  const chunks: string[] = []
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(
    text,
  )) {
    let rest = segment
    while (rest.length > 200) {
      const space = rest.lastIndexOf(' ', 199)
      const length = space > 0 ? space + 1 : /[\uD800-\uDBFF]/.test(rest[199]) ? 199 : 200
      chunks.push(rest.slice(0, length))
      rest = rest.slice(length)
    }
    if (rest) chunks.push(rest)
  }
  return chunks
}

// Linux Chromium may cancel or wedge a voice on pause. Submit only one sentence at a time.
export function installLinuxSpeech(synth: SpeechSynthesis) {
  const speak = synth.speak.bind(synth)
  const cancel = synth.cancel.bind(synth)
  const queue: { source: SpeechSynthesisUtterance; chunks: string[] }[] = []
  let active: SpeechSynthesisUtterance | undefined
  let paused = false
  const next = () => {
    const job = queue[0]
    if (active || paused || !job) return
    const { source, chunks } = job
    const part = new SpeechSynthesisUtterance(chunks.shift() ?? '')
    active = part
    part.lang = source.lang
    part.voice = source.voice
    part.volume = source.volume
    part.pitch = source.pitch
    part.rate = source.rate
    const finish = (event: SpeechSynthesisEvent) => {
      if (active !== part) return
      active = undefined
      if (event.type === 'error' || !chunks.length) {
        queue.shift()
        source.dispatchEvent(
          event.type === 'error'
            ? new SpeechSynthesisErrorEvent('error', {
                utterance: source,
                error: (event as SpeechSynthesisErrorEvent).error,
              })
            : new SpeechSynthesisEvent('end', { utterance: source }),
        )
      }
      next()
    }
    part.onend = finish
    part.onerror = finish
    speak(part)
  }
  Object.defineProperties(synth, {
    paused: { configurable: true, get: () => paused },
    pending: { configurable: true, get: () => queue.length > 1 || !!queue[0]?.chunks.length },
  })
  synth.speak = (source) => {
    queue.push({ source, chunks: speechChunks(source.text) })
    next()
  }
  synth.pause = () => {
    paused = true
  }
  synth.resume = () => {
    paused = false
    next()
  }
  synth.cancel = () => {
    active = undefined
    queue.length = 0
    paused = false
    cancel()
  }
}
