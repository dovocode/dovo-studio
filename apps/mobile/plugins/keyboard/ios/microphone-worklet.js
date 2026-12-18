// Resample mono capture to 16 kHz using weighted area averaging across render quanta.
// Preserves fractional sample positions for both 44.1 kHz and 48 kHz iOS microphone input.
class DovoPCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.samples = []
    this.sum = 0
    this.weight = 0
    this.peak = 0
    this.ratio = sampleRate / 16000
    this.port.onmessage = () => {
      this.flush()
      this.port.postMessage({ flushed: true })
    }
  }

  flush() {
    if (this.samples.length) {
      this.port.postMessage({ samples: this.samples, peak: this.peak })
      this.samples = []
      this.peak = 0
    }
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (const value of channel) {
      let remaining = 1
      while (remaining > 1e-9) {
        const take = Math.min(remaining, this.ratio - this.weight)
        this.sum += value * take
        this.weight += take
        remaining -= take
        if (this.weight >= this.ratio - 1e-9) {
          const sample = Math.max(-1, Math.min(1, this.sum / this.ratio))
          const abs = Math.abs(sample)
          if (abs > this.peak) this.peak = abs
          this.samples.push(sample)
          this.sum = 0
          this.weight = 0
          if (this.samples.length === 1600) {
            this.flush()
          }
        }
      }
    }
    // Outputs remain silent so captured audio is never played back through the speaker.
    return true
  }
}

registerProcessor('dovo-pcm', DovoPCMProcessor)
