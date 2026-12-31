// In-process speech engine (sherpa-onnx): Whisper for STT, Piper (VITS) for TTS.
// Models live in ./models (see scripts/download-models.sh). Pinned to sherpa-onnx-node 1.x
// because 2.x dropped the built-in phonemizer that Piper voices need.
import fs from "node:fs";
import path from "node:path";
import sherpa from "sherpa-onnx-node";
import { dropNonSpeech } from "./sentence_buffer.js";
import { decodeAudio, encodeWav } from "./wav.js";

// language code -> directory of a sherpa Piper voice (contains *.onnx, tokens.txt, espeak-ng-data)
const VOICES: Record<string, string> = JSON.parse(
  process.env.PIPER_VOICES ?? '{"en": "models/vits-piper-en_US-lessac-medium"}',
);
const WHISPER_DIR = process.env.WHISPER_DIR ?? "models/sherpa-onnx-whisper-base";
const WHISPER_NAME = process.env.WHISPER_NAME ?? "base";
// Fixed language: with auto-detect ("") Whisper turns unclear audio into random languages.
const WHISPER_LANGUAGE = process.env.WHISPER_LANGUAGE ?? "en";
const VAD_MODEL = process.env.VAD_MODEL ?? "models/silero_vad.onnx";
const VAD_WINDOW = 512; // samples at 16 kHz, required by Silero

const abs = (p: string) => path.resolve(process.cwd(), p);

// The native recognizer/synthesizer are not documented as re-entrant: run calls one at a time.
let chain: Promise<unknown> = Promise.resolve();
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

let recognizer: any;
function getRecognizer() {
  if (!recognizer) {
    const dir = abs(WHISPER_DIR);
    recognizer = new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        whisper: {
          encoder: path.join(dir, `${WHISPER_NAME}-encoder.int8.onnx`),
          decoder: path.join(dir, `${WHISPER_NAME}-decoder.int8.onnx`),
          language: WHISPER_LANGUAGE,
          task: "transcribe",
          tailPaddings: -1,
        },
        tokens: path.join(dir, `${WHISPER_NAME}-tokens.txt`),
        numThreads: 2,
        provider: "cpu",
        debug: 0,
      },
    });
  }
  return recognizer;
}

let vad: any;
/** Whether the audio contains a human voice. Whisper invents text when it does not. */
export function hasSpeech(samples: Float32Array, sampleRate: number): boolean {
  if (vad === undefined) {
    const model = abs(VAD_MODEL);
    if (!fs.existsSync(model)) {
      console.warn(`${model} is missing, so noise may be taken for speech. Run scripts/download-models.sh`);
      vad = null;
    } else {
      vad = new sherpa.Vad(
        {
          sileroVad: { model, threshold: 0.5, minSpeechDuration: 0.1, minSilenceDuration: 0.3, windowSize: VAD_WINDOW },
          sampleRate: 16000,
          numThreads: 1,
          provider: "cpu",
          debug: 0,
        },
        60,
      );
    }
  }
  if (!vad) return true;
  const audio =
    sampleRate === 16000
      ? samples
      : Float32Array.from(
          { length: Math.floor((samples.length * 16000) / sampleRate) },
          (_, i) => samples[Math.floor((i * sampleRate) / 16000)],
        );
  vad.reset();
  for (let i = 0; i + VAD_WINDOW <= audio.length; i += VAD_WINDOW) {
    vad.acceptWaveform(audio.subarray(i, i + VAD_WINDOW));
    if (!vad.isEmpty()) return true;
  }
  vad.flush();
  return !vad.isEmpty();
}

const voices = new Map<string, any>();
function getVoice(lang: string) {
  let tts = voices.get(lang);
  if (!tts) {
    const dir = abs(VOICES[lang]);
    const onnx = fs.readdirSync(dir).find((f) => f.endsWith(".onnx") && !f.endsWith(".onnx.json"));
    if (!onnx) throw new Error(`no .onnx voice file in ${dir}`);
    tts = new sherpa.OfflineTts({
      model: {
        vits: {
          model: path.join(dir, onnx),
          tokens: path.join(dir, "tokens.txt"),
          dataDir: path.join(dir, "espeak-ng-data"),
        },
        numThreads: 2,
        provider: "cpu",
        debug: false,
      },
      maxNumSentences: 1,
    });
    voices.set(lang, tts);
  }
  return tts;
}

export function hasVoice(language: string): boolean {
  return language.split("-")[0].toLowerCase() in VOICES;
}

export async function transcribe(
  audio: Buffer,
  _filename: string,
  mimeType: string,
): Promise<{ text: string; language: string }> {
  const { samples, sampleRate } = decodeAudio(audio, mimeType);
  return serialize(async () => {
    if (!hasSpeech(samples, sampleRate)) return { text: "", language: WHISPER_LANGUAGE || "en" };
    const rec = getRecognizer();
    const stream = rec.createStream();
    stream.acceptWaveform({ samples, sampleRate }); // resampled to 16 kHz internally
    const result = await rec.decodeAsync(stream);
    return { text: dropNonSpeech(String(result.text ?? "").trim()), language: String(result.lang || WHISPER_LANGUAGE || "en") };
  });
}

/** Returns WAV bytes, or null when no voice is configured for the language. */
export async function synthesize(text: string, language: string): Promise<Buffer | null> {
  const lang = language.split("-")[0].toLowerCase();
  if (!hasVoice(lang)) return null;
  return serialize(async () => {
    const audio = await getVoice(lang).generateAsync({ text, sid: 0, speed: 1.0 });
    return encodeWav(audio.samples, audio.sampleRate);
  });
}
