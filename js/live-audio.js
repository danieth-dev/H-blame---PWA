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
