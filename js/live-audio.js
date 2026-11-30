/**
 * live-audio.js — Constantes, setup y reproductor PCM16 24 kHz compartido para Gemini Live.
 * Invariante: nunca incluir thinkingConfig en setup.
 */
export const LIVE_MODEL = 'models/gemini-3.8-live';
export const LIVE_WS_PATH =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
export const LIVE_VOICE = 'Aoede';
export const LIVE_OUTPUT_RATE = 24000;

export function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Downsampling PCM16 mono con promediado anti-aliasing de ventana. */
export function downsampleTo16k(float32, fromRate, targetRate = 16000) {
  const ratio = fromRate > targetRate ? fromRate / targetRate : 1;
  const len = ratio === 1 ? float32.length : Math.floor(float32.length / ratio);
  const pcm = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    let sample;
    if (ratio === 1) {
      sample = float32[i] || 0;
    } else {
      const start = Math.floor(i * ratio);
      const end = Math.max(start + 1, Math.min(float32.length, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) sum += float32[j] || 0;
      sample = sum / (end - start);
    }
    const s = Math.max(-1, Math.min(1, sample));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return pcm;
}

/** RMS normalizado [0..1] de un Int16Array PCM16. */
export function computePcmRms(int16) {
  if (!int16 || !int16.length) return 0;
  let sumSq = 0;
  for (let i = 0; i < int16.length; i++) {
    const s = int16[i] / 0x8000;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / int16.length);
}

export function buildLiveSetup({ systemText, tools = null, transcriptions = false, enableSearch = false }) {
  const setup = {
    model: LIVE_MODEL,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: LIVE_VOICE },
        },
      },
    },
    systemInstruction: { parts: [{ text: systemText }] },
  };
  const toolItems = [];
  if (enableSearch) toolItems.push({ googleSearch: {} });
  if (tools) toolItems.push({ functionDeclarations: tools });
  if (toolItems.length) setup.tools = toolItems;
  if (transcriptions) {
    setup.inputAudioTranscription = {};
    setup.outputAudioTranscription = {};
    setup.realtimeInputConfig = {
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        prefixPaddingMs: 300,
        silenceDurationMs: 1300,
      },
      activityHandling: 'NO_INTERRUPTION',
    };
  }
  return { setup };
}

/** Reproductor PCM16 24 kHz con seguimiento real de drenado. */
export function createPcmPlayer({ onDrain = null } = {}) {
  let ctx = null;
  let playTime = 0;
  let activeSources = 0;

  function warm() {
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: LIVE_OUTPUT_RATE });
      playTime = ctx.currentTime;
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  function queue(b64) {
    warm();
    const bytes = base64ToUint8(b64);
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    if (!samples.length) return false;
    const f32 = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) f32[i] = samples[i] / 0x8000;
    const buf = ctx.createBuffer(1, f32.length, LIVE_OUTPUT_RATE);
    buf.copyToChannel(f32, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime, playTime);
    activeSources += 1;
    src.onended = () => {
      activeSources = Math.max(0, activeSources - 1);
      if (activeSources === 0) onDrain?.();
    };
    src.start(startAt);
    playTime = startAt + buf.duration;
    return true;
  }

  function hasPending() {
    return activeSources > 0 || !!(ctx && ctx.state !== 'closed' && ctx.currentTime < playTime - 0.05);
  }

  function waitDrain(ms = 6000) {
    return new Promise((resolve) => {
      if (!hasPending()) {
        resolve();
        return;
      }
      const t0 = Date.now();
      const id = setInterval(() => {
        if (!hasPending() || Date.now() - t0 > ms) {
          clearInterval(id);
          resolve();
        }
      }, 40);
    });
  }

  function flush() {
    activeSources = 0;
    playTime = 0;
    if (ctx) {
      const old = ctx;
      ctx = null;
      try {
        old.close();
      } catch (_) {}
    }
  }

  return { warm, queue, hasPending, waitDrain, flush };
}
