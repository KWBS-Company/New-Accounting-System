import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { TOKEN_KEY } from '@/api/client'
import { UtteranceDetector } from '@/lib/utteranceDetector'

export type VoiceState = 'off' | 'listening' | 'thinking' | 'speaking'

type Context = { chatId?: string; model?: string; targetLanguage?: string }
type Handlers = {
  onTranscript: (text: string, language: string) => void
  onToken: (text: string) => void
  onDone: (chatId: string, chatTitle: string) => void
  onError: (message: string) => void
}

const ECHO_TAIL_MS = 600 // room echo can linger this long after playback stops

const PCM_MIME = 'audio/x-pcm-f32;rate=16000'

/** Resamples captured microphone audio to 16 kHz mono float32 PCM. */
async function toPcm16k(samples: Float32Array, sampleRate: number): Promise<ArrayBuffer> {
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil((samples.length / sampleRate) * 16000)), 16000)
  const buffer = offline.createBuffer(1, samples.length, sampleRate)
  buffer.getChannelData(0).set(samples)
  const src = offline.createBufferSource()
  src.buffer = buffer
  src.connect(offline.destination)
  src.start()
  const rendered = await offline.startRendering()
  return rendered.getChannelData(0).slice().buffer
}

function socketOrigin(): string {
  const base = import.meta.env.VITE_API_URL ?? ''
  try {
    return new URL(base, window.location.origin).origin
  } catch {
    return window.location.origin
  }
}

export function useVoiceChat(getContext: () => Context, handlers: Handlers) {
  const [state, setState] = useState<VoiceState>('off')
  const stateRef = useRef<VoiceState>('off')
  const handlersRef = useRef(handlers)
  const contextRef = useRef(getContext)
  handlersRef.current = handlers
  contextRef.current = getContext

  const socketRef = useRef<Socket | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const detectorRef = useRef<UtteranceDetector | null>(null)
  const playQueue = useRef<string[]>([])
  const playerRef = useRef<HTMLAudioElement | null>(null)
  const lastPlayedAt = useRef(0)
  const heldRef = useRef(false) // playback paused until we know whether a sound was speech
  const turnActiveRef = useRef(false) // the server is still working on a reply

  const set = (s: VoiceState) => {
    stateRef.current = s
    setState(s)
  }

  const stopPlayback = useCallback(() => {
    playQueue.current.forEach((u) => URL.revokeObjectURL(u))
    playQueue.current = []
    playerRef.current?.pause()
    playerRef.current = null
  }, [])

  const playNext = useCallback(() => {
    if (playerRef.current || heldRef.current) return
    const url = playQueue.current.shift()
    if (!url) {
      if (stateRef.current === 'speaking') set(turnActiveRef.current ? 'thinking' : 'listening')
      return
    }
    const audio = new Audio(url)
    playerRef.current = audio
    set('speaking')
    const finish = () => {
      URL.revokeObjectURL(url)
      playerRef.current = null
      lastPlayedAt.current = Date.now()
      playNext()
    }
    audio.onended = finish
    audio.onerror = finish
    // AbortError only means we paused it before it started.
    void audio.play().catch((e: DOMException) => e.name !== 'AbortError' && finish())
  }, [])

  /** The last sound was not speech: carry on with whatever was happening before it. */
  const resume = useCallback(() => {
    if (detectorRef.current?.active) return // another sound is being recorded; decide after that
    heldRef.current = false
    if (playerRef.current) {
      void playerRef.current.play().catch(() => undefined)
      set('speaking')
    } else if (playQueue.current.length > 0) {
      playNext()
    } else {
      set(turnActiveRef.current ? 'thinking' : 'listening')
    }
  }, [playNext])

  const stop = useCallback(() => {
    detectorRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    void audioCtxRef.current?.close()
    audioCtxRef.current = null
    socketRef.current?.emit('voice:cancel')
    socketRef.current?.disconnect()
    socketRef.current = null
    stopPlayback()
    heldRef.current = false
    turnActiveRef.current = false
    set('off')
  }, [stopPlayback])

  const start = useCallback(async () => {
    if (stateRef.current !== 'off') return
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
    } catch {
      handlersRef.current.onError('Microphone access was denied.')
      return
    }
    streamRef.current = stream

    const socket = io(`${socketOrigin()}/ai-chat/voice`, {
      auth: { token: localStorage.getItem(TOKEN_KEY) ?? '' },
    })
    socketRef.current = socket
    socket.on('voice:transcript', (m: { text: string; language: string }) => {
      stopPlayback() // real speech: drop what is left of the previous reply
      heldRef.current = detectorRef.current?.active ?? false
      turnActiveRef.current = true
      if (!heldRef.current) set('thinking')
      handlersRef.current.onTranscript(m.text, m.language)
    })
    socket.on('voice:ignored', resume)
    socket.on('voice:token', (m: { text: string }) => handlersRef.current.onToken(m.text))
    socket.on('voice:audio', (m: { audio: ArrayBuffer }) => {
      playQueue.current.push(URL.createObjectURL(new Blob([m.audio], { type: 'audio/wav' })))
      playNext()
    })
    socket.on('voice:done', (m: { chatId: string; chatTitle: string }) => {
      handlersRef.current.onDone(m.chatId, m.chatTitle)
      turnActiveRef.current = false
      if (stateRef.current === 'thinking' && !heldRef.current) set('listening')
    })
    socket.on('voice:error', (m: { message: string }) => {
      handlersRef.current.onError(m.message)
      turnActiveRef.current = false
      resume()
    })
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') {
        handlersRef.current.onError('Voice connection was rejected. Please sign in again.')
        stop()
        return
      }
      if (stateRef.current === 'off') return
      turnActiveRef.current = false
      resume()
    })

    // Capture continuously so the detector can include audio from just before speech was noticed.
    const ctx = new AudioContext()
    audioCtxRef.current = ctx
    try {
      await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}pcm-worklet.js`)
    } catch {
      if (audioCtxRef.current !== ctx) return // stopped while loading
      handlersRef.current.onError('Could not start the microphone.')
      stop()
      return
    }
    if (audioCtxRef.current !== ctx) return
    const detector = new UtteranceDetector(ctx.sampleRate)
    detectorRef.current = detector

    const sendUtterance = async (samples: Float32Array) => {
      set('thinking')
      try {
        const audio = await toPcm16k(samples, ctx.sampleRate)
        socketRef.current?.emit('voice:audio', { audio, mimeType: PCM_MIME, ...contextRef.current() })
      } catch {
        handlersRef.current.onError('Could not process the recording.')
        resume()
      }
    }

    const capture = new AudioWorkletNode(ctx, 'pcm-capture')
    capture.port.onmessage = (e: MessageEvent<Float32Array>) => {
      if (detectorRef.current !== detector) return
      const assistantAudible =
        playerRef.current !== null || Date.now() - lastPlayedAt.current < ECHO_TAIL_MS
      const event = detector.push(e.data, assistantAudible)
      if (event?.type === 'start') {
        // Only pause: the server decides whether this was speech or just noise.
        heldRef.current = true
        playerRef.current?.pause()
        set('listening')
      } else if (event?.type === 'end') {
        void sendUtterance(event.audio)
      }
    }
    ctx.createMediaStreamSource(stream).connect(capture)
    capture.connect(ctx.destination) // outputs silence; keeps the node running

    set('listening')
  }, [playNext, resume, stop, stopPlayback])

  useEffect(() => stop, [stop])

  return { state, start, stop }
}
