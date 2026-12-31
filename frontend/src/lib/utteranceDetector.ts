const START_RMS = 0.04 // loudness that counts as speech
const BARGE_IN_RMS = 0.09 // higher bar while the assistant is speaking (avoids echo triggering)
const SILENCE_MS = 900 // quiet this long = end of utterance
const MIN_VOICED_MS = 120 // less loud audio than this is a click or a cough, not speech
const VOICED_WINDOW_MS = 400 // MIN_VOICED_MS must be reached within this window
const PRE_ROLL_MS = 800 // audio kept from before detection, so the first word is not clipped

export type UtteranceEvent = { type: 'start' } | { type: 'end'; audio: Float32Array }

/** Splits a continuous microphone signal into utterances. */
export class UtteranceDetector {
  private frames: { samples: Float32Array; ms: number; loud: boolean }[] = []
  private quietMs = 0
  private speaking = false
  private readonly sampleRate: number

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate
  }

  /** True from the 'start' event until the 'end' event. */
  get active(): boolean {
    return this.speaking
  }

  push(samples: Float32Array, assistantSpeaking: boolean): UtteranceEvent | null {
    let sum = 0
    for (const v of samples) sum += v * v
    const rms = Math.sqrt(sum / samples.length)
    const ms = (samples.length / this.sampleRate) * 1000
    // The higher bar only applies to starting: once the user has interrupted, playback has stopped.
    const loud = rms > (assistantSpeaking && !this.speaking ? BARGE_IN_RMS : START_RMS)
    this.frames.push({ samples, ms, loud })

    if (this.speaking) {
      this.quietMs = loud ? 0 : this.quietMs + ms
      if (this.quietMs < SILENCE_MS) return null
      const audio = this.join()
      this.frames = []
      this.speaking = false
      return { type: 'end', audio }
    }

    let kept = 0
    let voiced = 0
    let first = this.frames.length
    while (first > 0 && kept < PRE_ROLL_MS) {
      const frame = this.frames[--first]
      if (frame.loud && kept < VOICED_WINDOW_MS) voiced += frame.ms
      kept += frame.ms
    }
    this.frames.splice(0, first)

    if (voiced < MIN_VOICED_MS) return null
    this.speaking = true
    this.quietMs = 0
    return { type: 'start' }
  }

  private join(): Float32Array {
    const out = new Float32Array(this.frames.reduce((n, f) => n + f.samples.length, 0))
    let offset = 0
    for (const f of this.frames) {
      out.set(f.samples, offset)
      offset += f.samples.length
    }
    return out
  }
}
