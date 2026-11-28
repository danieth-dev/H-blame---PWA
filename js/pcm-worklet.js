/**
 * pcm-worklet.js — AudioWorkletProcessor para captura PCM16 16 kHz.
 */
const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 4096;

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(CHUNK_SAMPLES);
    this._offset = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel || !channel.length) return true;
    let i = 0;
    while (i < channel.length) {
      const take = Math.min(CHUNK_SAMPLES - this._offset, channel.length - i);
      this._buf.set(channel.subarray(i, i + take), this._offset);
      this._offset += take;
      i += take;
      if (this._offset >= CHUNK_SAMPLES) {
        const pcm = this._downsample(this._buf, sampleRate);
        this.port.postMessage(pcm.buffer, [pcm.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }

  _downsample(float32, fromRate) {
    const ratio = fromRate > TARGET_RATE ? fromRate / TARGET_RATE : 1;
    const len = ratio === 1 ? float32.length : Math.floor(float32.length / ratio);
    const pcm = new Int16Array(len);
    for (let i = 0; i < len; i++) {
      const idx = ratio === 1 ? i : Math.floor(i * ratio);
      const s = Math.max(-1, Math.min(1, float32[idx] || 0));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return pcm;
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
