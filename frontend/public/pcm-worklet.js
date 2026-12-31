// Streams raw microphone samples to the main thread in ~20 ms frames.
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = new Float32Array(Math.round(sampleRate * 0.02))
    this.filled = 0
  }

  process(inputs) {
    const input = inputs[0][0]
    if (!input) return true
    for (let i = 0; i < input.length; i++) {
      this.frame[this.filled++] = input[i]
      if (this.filled === this.frame.length) {
        this.port.postMessage(this.frame)
        this.filled = 0
      }
    }
    return true
  }
}

registerProcessor('pcm-capture', PcmCapture)
