/**
 * pcm-worklet.js — AudioWorkletProcessor para captura PCM16 16 kHz con anti-aliasing y RMS.
 */
const TARGET_RATE = 16000;
const CHUNK_MS = 0.08; // ~80 ms por bloque en cualquier frecuencia nativa

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunkSamples = Math.max(512, Math.round(sampleRate * CHUNK_MS));
    this._buf = new Float32Array(this._chunkSamples);
    this._offset = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel || !channel.length) return true;
    let i = 0;
    while (i < channel.length) {
      const take = Math.min(this._chunkSamples - this._offset, channel.length - i);
      this._buf.set(channel.subarray(i, i + take), this._offset);
      this._offset += take;
      i += take;
      if (this._offset >= this._chunkSamples) {
        const { pcm, rms } = this._downsample(this._buf, sampleRate);
        this.port.postMessage({ pcm: pcm.buffer, rms }, [pcm.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }

  _downsample(float32, fromRate) {
    const ratio = fromRate > TARGET_RATE ? fromRate / TARGET_RATE : 1;
    const len = ratio === 1 ? float32.length : Math.floor(float32.length / ratio);
    const pcm = new Int16Array(len);
    let sumSq = 0;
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
      sumSq += s * s;
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const rms = len > 0 ? Math.sqrt(sumSq / len) : 0;
    return { pcm, rms };
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
