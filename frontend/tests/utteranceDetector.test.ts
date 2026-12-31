import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UtteranceDetector } from '../src/lib/utteranceDetector.ts'

const RATE = 16000
const FRAME = 320 // 20 ms

/** Feeds `ms` of constant-loudness audio; returns the events that fired. */
function feed(d: UtteranceDetector, ms: number, level: number, assistantSpeaking = false) {
  const events = []
  for (let t = 0; t < ms; t += 20) {
    const e = d.push(new Float32Array(FRAME).fill(level), assistantSpeaking)
    if (e) events.push(e)
  }
  return events
}

test('keeps the audio from before speech was detected', () => {
  const d = new UtteranceDetector(RATE)
  feed(d, 1000, 0)
  feed(d, 200, 0.02) // quiet onset, below the threshold
  assert.deepEqual(feed(d, 500, 0.2).map((e) => e.type), ['start'])
  const [end] = feed(d, 1000, 0)
  assert.equal(end.type, 'end')
  const onset = end.type === 'end' ? end.audio.filter((v) => Math.abs(v - 0.02) < 1e-6).length : 0
  assert.equal(onset, 0.2 * RATE)
})

test('ignores a short click', () => {
  const d = new UtteranceDetector(RATE)
  assert.deepEqual([...feed(d, 500, 0), ...feed(d, 60, 0.5), ...feed(d, 2000, 0)], [])
})

test('accepts a short word', () => {
  const d = new UtteranceDetector(RATE)
  const events = [...feed(d, 500, 0), ...feed(d, 200, 0.2), ...feed(d, 1000, 0)]
  assert.deepEqual(events.map((e) => e.type), ['start', 'end'])
})

test('needs louder speech to interrupt the assistant', () => {
  const d = new UtteranceDetector(RATE)
  assert.deepEqual(feed(d, 1000, 0.06, true), [])
  assert.deepEqual(feed(d, 500, 0.12, true).map((e) => e.type), ['start'])
})

test('an interruption is not cut off when the voice drops to normal loudness', () => {
  const d = new UtteranceDetector(RATE)
  feed(d, 300, 0.12, true)
  assert.deepEqual(feed(d, 3000, 0.06, true), [])
})
