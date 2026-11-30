/**
 * pomodoro.js — Temporizador Pomodoro discreto (singleton EventTarget)
 * Precisión basada en endAt real; soporta modo "Ocultar tiempo" sin agobio.
 */
import { getSetting, setSetting } from './db.js?v=51';

const DEFAULT_CONFIG = {
  focusMin: 10,
  breakMin: 5,
  hideTime: true,
  stopMicOnEnd: true,
};
const VALID_FOCUS = new Set([5, 10, 15, 20, 25]);
const VALID_BREAK = new Set([3, 5, 10]);

export function formatPomodoroClock(ms) {
  const totalSec = Math.max(0, Math.ceil((ms || 0) / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function localDayKey(nowMs) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function sanitizeConfig(raw) {
  const focusMin = VALID_FOCUS.has(Number(raw?.focusMin)) ? Number(raw.focusMin) : DEFAULT_CONFIG.focusMin;
  const breakMin = VALID_BREAK.has(Number(raw?.breakMin)) ? Number(raw.breakMin) : DEFAULT_CONFIG.breakMin;
  return {
    focusMin,
    breakMin,
    hideTime: raw?.hideTime !== undefined ? Boolean(raw.hideTime) : DEFAULT_CONFIG.hideTime,
    stopMicOnEnd: raw?.stopMicOnEnd !== undefined ? Boolean(raw.stopMicOnEnd) : DEFAULT_CONFIG.stopMicOnEnd,
  };
}

export class PomodoroService extends EventTarget {
  constructor({ nowFn = () => Date.now() } = {}) {
    super();
    this._now = nowFn;
    this._config = { ...DEFAULT_CONFIG };
    this._loaded = false;
    this._phase = 'idle'; // 'idle' | 'focus' | 'break' | 'done_focus' | 'done_break'
    this._paused = false;
    this._durationMs = 0;
    this._remainingMs = 0;
    this._endAt = null;
    this._completedToday = 0;
    this._completedDate = localDayKey(this._now());
    this._sheetOpen = false;
    this._timer = null;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.isRunning()) this.tick();
      });
    }
  }

  isRunning() {
    return (this._phase === 'focus' || this._phase === 'break') && !this._paused;
  }

  async loadConfig() {
    if (this._loaded) return { ...this._config };
    this._loaded = true;
    try {
      const saved = await getSetting('pomodoroConfig');
      if (saved && typeof saved === 'object') {
        this._config = sanitizeConfig(saved);
      }
    } catch (_) {}
    this._emitChange();
    return { ...this._config };
  }

  async updateConfig(patch) {
    this._config = sanitizeConfig({ ...this._config, ...(patch || {}) });
    this._loaded = true;
    this._reschedule();
    this._emitChange();
    try {
      await setSetting('pomodoroConfig', { ...this._config });
    } catch (_) {}
    return { ...this._config };
  }

  startFocus(minutes = this._config.focusMin) {
    const min = VALID_FOCUS.has(Number(minutes)) ? Number(minutes) : this._config.focusMin;
    this._config.focusMin = min;
    this._phase = 'focus';
    this._paused = false;
    this._durationMs = min * 60_000;
    this._remainingMs = this._durationMs;
    this._endAt = this._now() + this._durationMs;
    this._reschedule();
    this._emitChange();
  }

  startBreak(minutes = this._config.breakMin) {
    const min = VALID_BREAK.has(Number(minutes)) ? Number(minutes) : this._config.breakMin;
    this._config.breakMin = min;
    this._phase = 'break';
    this._paused = false;
    this._durationMs = min * 60_000;
    this._remainingMs = this._durationMs;
    this._endAt = this._now() + this._durationMs;
    this._reschedule();
    this._emitChange();
  }

  pause() {
    if (!this.isRunning()) return;
    this._remainingMs = Math.max(0, (this._endAt ?? this._now()) - this._now());
    this._paused = true;
    this._endAt = null;
    clearInterval(this._timer);
    this._timer = null;
    this._emitChange();
  }

  resume() {
    if (!this._paused || (this._phase !== 'focus' && this._phase !== 'break')) return;
    if (this._remainingMs <= 0) {
      this.tick();
      return;
    }
    this._paused = false;
    this._endAt = this._now() + this._remainingMs;
    this._reschedule();
    this._emitChange();
  }

  addMinutes(extraMin = 5) {
    const extraMs = Math.max(1, Number(extraMin) || 5) * 60_000;
    if (this._phase === 'done_focus' || this._phase === 'done_break') {
      this._phase = this._phase === 'done_break' ? 'break' : 'focus';
      this._paused = false;
      this._durationMs = extraMs;
      this._remainingMs = extraMs;
      this._endAt = this._now() + extraMs;
      this._reschedule();
      this._emitChange();
      return;
    }
    if (this._phase !== 'focus' && this._phase !== 'break') return;
    const baseRem = this._paused
      ? this._remainingMs
      : Math.max(0, (this._endAt ?? this._now()) - this._now());
    this._durationMs += extraMs;
    this._remainingMs = baseRem + extraMs;
    if (!this._paused) {
      this._endAt = this._now() + this._remainingMs;
    }
    this._emitChange();
  }

  stop() {
    clearInterval(this._timer);
    this._timer = null;
    this._phase = 'idle';
    this._paused = false;
    this._durationMs = 0;
    this._remainingMs = 0;
    this._endAt = null;
    this._emitChange();
  }

  reset() {
    this.stop();
  }

  setSheetOpen(open) {
    const next = Boolean(open);
    if (this._sheetOpen === next) return;
    this._sheetOpen = next;
    this._reschedule();
  }

  tick() {
    if (!this.isRunning() || this._endAt == null) return;
    const nowMs = this._now();
    const rem = Math.max(0, this._endAt - nowMs);
    this._remainingMs = rem;
    if (rem > 0) {
      this._emitChange();
      return;
    }

    clearInterval(this._timer);
    this._timer = null;
    this._endAt = null;
    this._paused = false;
    const finishedPhase = this._phase;

    const todayKey = localDayKey(nowMs);
    if (this._completedDate !== todayKey) {
      this._completedDate = todayKey;
      this._completedToday = 0;
    }
    if (finishedPhase === 'focus') {
      this._completedToday += 1;
      this._phase = 'done_focus';
    } else {
      this._phase = 'done_break';
    }

    this._playChime();
    this._emitChange();
    this.dispatchEvent(
      new CustomEvent('complete', {
        detail: {
          phase: finishedPhase,
          focusMin: this._config.focusMin,
          breakMin: this._config.breakMin,
          completedToday: this._completedToday,
          stopMicOnEnd: this._config.stopMicOnEnd,
        },
      })
    );
  }

  getSnapshot() {
    const nowMs = this._now();
    const todayKey = localDayKey(nowMs);
    const completedToday = this._completedDate === todayKey ? this._completedToday : 0;
    const remainingMs = this.isRunning() && this._endAt != null
      ? Math.max(0, this._endAt - nowMs)
      : this._remainingMs;
    const progress = this._durationMs > 0
      ? Math.min(1, Math.max(0, 1 - remainingMs / this._durationMs))
      : 0;
    return {
      phase: this._phase,
      paused: this._paused,
      durationMs: this._durationMs,
      remainingMs,
      progress,
      formatted: formatPomodoroClock(remainingMs),
      config: { ...this._config },
      completedToday,
    };
  }

  _reschedule() {
    clearInterval(this._timer);
    this._timer = null;
    if (!this.isRunning()) return;
    const intervalMs = (!this._config.hideTime || this._sheetOpen) ? 1000 : 4000;
    this._timer = setInterval(() => this.tick(), intervalMs);
  }

  _emitChange() {
    this.dispatchEvent(new CustomEvent('change', { detail: this.getSnapshot() }));
  }

  _playChime() {
    if (typeof window === 'undefined') return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      const notes = [523.25, 659.25];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = now + idx * 0.16;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.06, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.58);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.62);
      });
      setTimeout(() => {
        ctx.close().catch(() => {});
      }, 1200);
    } catch (_) {}
  }
}

export const pomodoro = new PomodoroService();
