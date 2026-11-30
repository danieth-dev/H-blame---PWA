/**
 * live.js — Servicio Gemini Live (singleton)
 * Posee WebSocket, micrófono, reproducción PCM y tool-calling.
 * La vista solo escucha eventos: started/stopped/listening/speaking/thinking/idleTick/transcript/needSubtitle/error/tool/situation
 *
 * Modelo: models/gemini-3.8-live — voz Aoede — PCM16 24 kHz salida
 * No enviar thinkingConfig. En UI solo outputTranscription.text (nunca part.text).
 */
import {
  getSetting,
  setSetting,
  getProfile,
  putProfile,
  getAllVocabulary,
  putVocab,
  putVocabBatch,
} from './db.js?v=52';
import { getDecryptedApiKey, buildSystemPrompt, getLocalPhonetics, apiExplainWord, apiAssessTurn } from './gemini.js?v=52';
import {
  getDefaultProfile,
  applyProfileTurn,
  applyVocabularyUsage,
  getOverdueVocabulary,
  detectUsedVocabularyInTurn,
  LEVEL_DESCRIPTIONS,
} from './pedagogy.js?v=52';
import { advanceIdle, acceptWords, pacingInstruction, CHECK_IN_MS, IDLE_CLOSE_MS } from './learning.js?v=52';
import { SITUATIONS_BY_ID, SITUATION_IDS_STR } from './situations.js?v=52';
import { LIVE_WS_PATH, buildLiveSetup, createPcmPlayer, downsampleTo16k, computePcmRms } from './live-audio.js?v=52';

const LANG = 'en';
const INPUT_RATE = 16000;
const MAX_MIC_DENIALS = 3;
const IDEMPOTENT_MS = 3000;
const DEDUP_WINDOW_MS = 6000;
const LIVE_TOOLS_RULES =
  'Never read tool results or history aloud. Use tools silently.\n' +
  'Never call guardar_palabra or actualizar_perfil_turno on [System cue] messages.\n' +
  'Tool rules: call guardar_palabra when the learner uses a non-trivial English content word or phrasal verb; call actualizar_perfil_turno once after every substantive learner turn (skip tiny one-word fillers like "ok"/"yes"); call listar_palabras_pendientes when you need review words; call cambiar_situacion if they ask for a new situation; call cerrar_sesion after a brief goodbye when they want to stop.';

const TOOL_DECLARATIONS = [
  {
    name: 'guardar_palabra',
    behavior: 'NON_BLOCKING',
    description:
      'Save one non-trivial English content lemma (singular noun, base verb, or full phrasal verb) the learner actually produced. Skip basic words like yes, ok, hi, be, have, do, pronouns, or articles. Never save a word only you said.',
    parameters: {
      type: 'OBJECT',
      properties: {
        lemma: { type: 'STRING' },
        form: { type: 'STRING' },
        quote: { type: 'STRING', description: 'Exact fragment from learner turn containing form' },
        meaning: { type: 'STRING', description: 'Short Spanish gloss' },
        kind: {
          type: 'STRING',
          format: 'enum',
          enum: ['independent', 'assisted', 'understanding', 'lapse'],
          description: 'independent (spontaneous spoken), assisted (echoed tutor or prompted), understanding, or lapse',
        },
      },
      required: ['lemma', 'form', 'quote', 'meaning', 'kind'],
    },
  },
  {
    name: 'listar_palabras_pendientes',
    description: 'List priority practice words and up to 5 due review lemmas silently. Never read the list aloud.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'actualizar_perfil_turno',
    behavior: 'NON_BLOCKING',
    description:
      'Update learner level (0-5) and profile after clear evidence from their own turn.',
    parameters: {
      type: 'OBJECT',
      properties: {
        outcome: {
          type: 'STRING',
          format: 'enum',
          enum: ['success', 'partial', 'uncertain', 'breakdown'],
        },
        suggestedLevel: { type: 'INTEGER' },
        quote: { type: 'STRING' },
        capability: { type: 'STRING', description: 'Short Spanish can-do phrase, or empty' },
        learnerFact: { type: 'STRING', description: 'Short personal fact the learner shared about their life or tastes (in English), or empty' },
        nextGoal: { type: 'STRING', description: 'Short next challenge in Spanish (3-7 words, no prefix), or empty' },
        isSpoken: { type: 'BOOLEAN' },
      },
      required: ['outcome', 'suggestedLevel'],
    },
  },
  {
    name: 'cambiar_situacion',
    description: `Switch conversation situation. id: ${SITUATION_IDS_STR}.`,
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING' },
        title: { type: 'STRING' },
      },
      required: ['id'],
    },
  },
  {
    name: 'cerrar_sesion',
    description: 'End the live session after a short English goodbye when time is up or the learner asks to stop.',
    parameters: {
      type: 'OBJECT',
      properties: {
        reason: { type: 'STRING' },
      },
    },
  },
];

function mapOutcomeToEvidence(outcome) {
  const map = {
    success: 'produccion_independiente',
    partial: 'produccion_asistida',
    uncertain: 'incierto',
    breakdown: 'lapso',
  };
  return map[outcome] || 'incierto';
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

class LiveService extends EventTarget {
  constructor() {
    super();
    this._ws = null;
    this._setupDone = false;
    this._starting = false;
    this._active = false;
    this._speaking = false;
    this._listening = false;
    this._thinking = false;
    this._micStream = null;
    this._micCtx = null;
    this._micNode = null;
    this._micSource = null;
    this._micFilters = [];
    this._micDenials = 0;
    this._echoHoldUntil = 0;
    this._lastMicLevelAt = 0;
    this._idleClock = { idleMs: 0, reminded: false };
    this._idleTimer = null;
    this._minuteTimer = null;
    this._voiceThinkTimer = null;
    this._lastTickAt = null;
    this._idlePaused = false;
    this._sessionStartedAt = null;
    this._outputBuf = '';
    this._inputBuf = '';
    this._tutorTurnId = null;
    this._userTurnId = null;
    this._recentTools = new Map();
    this._phoneticInFlight = new Set();
    this._msgQueue = Promise.resolve();
    this._player = createPcmPlayer({ onDrain: () => this._onAudioDrained() });
    this._session = {
      situation: '',
      situationTitle: '',
      interests: '',
      history: [],
      profile: null,
      vocabList: [],
      practiceWords: [],
      minuteLimit: 10,
      meaningVisible: true,
    };
    this._historyInjected = false;
    this._closeRequested = false;
    this._skipMic = false;
    this._usedHelpInTurn = false;
    this._lastProfileToolAt = 0;
    this._pendingTurnForAssess = null;
    this._assessTimer = null;
  }

  get active() {
    return this._active;
  }

  get ready() {
    return !!(this._ws && this._ws.readyState === WebSocket.OPEN && this._setupDone);
  }

  get starting() {
    return this._starting;
  }

  /** Sesión Live sin micrófono (p. ej. escribir). */
  get textOnly() {
    return !!this._skipMic;
  }

  get speaking() {
    return this._speaking;
  }

  get thinking() {
    return this._thinking;
  }

  get sessionStartedAt() {
    return this._sessionStartedAt;
  }

  get situation() {
    return {
      situation: this._session.situation,
      situationTitle: this._session.situationTitle,
    };
  }

  /** Espera setup WS listo. */
  async waitReady(timeoutMs = 10000) {
    if (this.ready) return true;
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (this.ready) return true;
      if (!this._active && !this._starting) return false;
      await new Promise((r) => setTimeout(r, 40));
    }
    return this.ready;
  }

  _emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  async start(options = {}) {
    if (this._active) return;
    if (this._starting) {
      await this.waitReady(15000);
      return;
    }
    this._starting = true;
    this._closeRequested = false;
    this._player.warm();

    try {
      const perm = await getSetting('aiPermission');
      if (perm !== 'granted') {
        throw new Error('NO_PERMISSION');
      }
      const key = await getDecryptedApiKey();
      if (!key) throw new Error('NO_KEY');

      await this._loadSessionContext(options);
      if (this._closeRequested) throw new Error('ABORTED');

      const url = `${LIVE_WS_PATH}?key=${encodeURIComponent(key)}`;
      await this._openSocket(url);
      if (this._closeRequested) throw new Error('ABORTED');

      this._skipMic = !!options.skipMic;
      if (!this._skipMic) {
        await this._openMic();
        if (this._closeRequested) throw new Error('ABORTED');
      }
      this._active = true;
      this._sessionStartedAt = Date.now();
      this._listening = !this._skipMic;
      this._emit('started', {});
      this._startMinuteLimit();
      if (!this._skipMic) {
        this._emit('listening', { active: true });
        this._startIdle();
      }

      // Saludo inicial o práctica de palabras
      const practiceWords = this._session.practiceWords || [];
      const sitTitle = (this._session.situationTitle || '').trim();
      const hasSituation = !!this._session.situation?.trim();
      if (options.skipGreeting || (this._skipMic && !options.forceGreeting)) {
        if (this._session.history.length && !this._historyInjected) {
          this._injectHistoryOnce({ silent: !!this._skipMic });
        }
      } else if (practiceWords.length && (!this._session.history.length || options.forceGreeting)) {
        const listStr = practiceWords.slice(0, 3).join(', ');
        const sitHint = hasSituation ? ` inside the situation "${sitTitle || 'chosen topic'}"` : '';
        this.sendText(
          `[System cue — do not read aloud or call tools: Say a brief warm greeting in English${sitHint} and ask one short question that naturally invites the learner to use one of these words: ${listStr}.]`,
          true
        );
      } else if (!this._session.history.length || options.forceGreeting) {
        const greetingPrompt = hasSituation
          ? `[System cue — do not read aloud or call tools: Open the situation "${sitTitle || 'chosen topic'}" directly with a brief warm English greeting and one short in-character question (do not use a generic "How are you doing today?"). Then stop.]`
          : '[System cue — do not read aloud or call tools: Say "Hi!" and ask one short question. Then stop.]';
        this.sendText(greetingPrompt, true);
      } else if (!this._historyInjected) {
        this._injectHistoryOnce();
      }
    } catch (e) {
      await this._cleanup(false);
      this._emit('error', { code: e.message || 'START_FAILED', message: this._errorMessage(e) });
      throw e;
    } finally {
      this._starting = false;
    }
  }

  async stop(reason = 'user') {
    this._closeRequested = true;
    clearInterval(this._idleTimer);
    clearTimeout(this._minuteTimer);
    clearTimeout(this._voiceThinkTimer);
    this._idleTimer = null;
    this._minuteTimer = null;

    if (this._ws && this._ws.readyState === WebSocket.OPEN && reason === 'limit') {
      try {
        this.sendText(
          '[System cue — do not read aloud or call tools: Say a very short goodbye in English because we reached the time limit. Then stop.]',
          true
        );
        await new Promise((r) => setTimeout(r, 1200));
      } catch (_) {}
    }

    this._flushPendingTutorTurn();
    await this._cleanup(true);
    this._emit('stopped', { reason });
  }

  /** Detiene Live (si está activo) y limpia el estado de uso/aprendizaje en memoria. */
  async resetUsageState() {
    if (this._active || this._starting || this._ws) {
      await this.stop('data_cleared');
    }
    this._session = {
      situation: '',
      situationTitle: '',
      interests: this._session.interests || '',
      history: [],
      profile: null,
      vocabList: [],
      practiceWords: [],
      minuteLimit: this._session.minuteLimit ?? 10,
      meaningVisible: this._session.meaningVisible ?? true,
    };
    this._recentTools.clear();
    this._phoneticInFlight.clear();
    this._historyInjected = false;
    this._usedHelpInTurn = false;
    this._lastProfileToolAt = 0;
    this._pendingTurnForAssess = null;
    clearTimeout(this._assessTimer);
    this._assessTimer = null;
  }

  /** Marca que el aprendiz consultó "Una ayuda" en el turno actual. */
  markUsedHelp() {
    this._usedHelpInTurn = true;
  }

  setIdlePaused(paused) {
    this._idlePaused = !!paused;
    this._lastTickAt = Date.now();
  }

  _flushPendingTutorTurn() {
    const tutorText = this._outputBuf.trim();
    const turnId = this._tutorTurnId;
    this._outputBuf = '';
    this._tutorTurnId = null;
    if (!tutorText || !turnId) return;
    this._emit('transcript', {
      role: 'tutor',
      text: tutorText,
      partial: false,
      full: tutorText,
      final: true,
      turnId,
    });
    const existingIdx = this._session.history.findIndex((h) => h.id === turnId);
    if (existingIdx >= 0) this._session.history[existingIdx].text = tutorText;
    else this._session.history.push({ id: turnId, speaker: 'tutor', text: tutorText, timestamp: Date.now() });
    this._emit('needSubtitle', { text: tutorText, turnId });
  }

  /** Texto del usuario o nota de sistema hacia el modelo (si turnComplete). */
  sendText(text, turnComplete = true, { resetIdle = true } = {}) {
    if (!this.ready) return false;
    const trimmed = String(text || '').trim();
    if (!trimmed) return false;
    if (resetIdle) this._resetIdle();
    else this._lastTickAt = Date.now();
    this._thinking = true;
    this._emit('thinking', { active: true });
    this._ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: trimmed }] }],
          turnComplete,
        },
      })
    );
    return true;
  }

  /** Espera a que Live esté listo y envía texto. */
  async sendClientText(text, turnComplete = true, { usedHelp = false } = {}) {
    if (!(await this.waitReady(12000))) return false;
    const trimmed = String(text || '').trim();
    if (!trimmed) return false;
    const helped = Boolean(usedHelp || this._usedHelpInTurn);
    this._usedHelpInTurn = helped;
    this._pendingTurnForAssess = {
      text: trimmed,
      at: Date.now(),
      isSpoken: false,
      usedHelp: helped,
    };
    const ok = this.sendText(trimmed, turnComplete);
    if (ok) {
      this._session.history.push({
        id: `live_typed_${Date.now()}`,
        speaker: 'user',
        text: trimmed,
        timestamp: Date.now(),
      });
      this._autoCheckSrsInUserTurn(trimmed).catch((e) => console.warn('SRS check:', e));
    } else {
      this._pendingTurnForAssess = null;
    }
    return ok;
  }

  /** Actualiza las palabras activas para practicar en la sesión. */
  async requestPracticeWords(words) {
    const list = (Array.isArray(words) ? words : [words]).map((w) => String(w || '').trim()).filter(Boolean);
    if (!list.length) return false;
    this._session.practiceWords = list;
    return true;
  }

  setMeaningVisible(v) {
    this._session.meaningVisible = !!v;
  }

  setGentlePace() {
    if (this._session.profile) this._session.profile.pacing = 'suave';
  }

  async _loadSessionContext(options) {
    const [profile, vocab, interests, minuteLimit] = await Promise.all([
      getProfile(LANG),
      getAllVocabulary(LANG),
      getSetting('interests'),
      getSetting('minuteLimit'),
    ]);
    this._session.profile = profile ?? getDefaultProfile(LANG);
    this._session.vocabList = vocab || [];
    this._session.interests = interests ?? '';
    this._session.minuteLimit = minuteLimit != null ? Number(minuteLimit) : 10;
    if (options.situation != null) this._session.situation = options.situation;
    if (options.situationTitle != null) this._session.situationTitle = options.situationTitle;
    if (Array.isArray(options.history)) this._session.history = options.history.slice();
    if (Array.isArray(options.practiceWords)) this._session.practiceWords = options.practiceWords;
    this._historyInjected = false;
  }

  _openSocket(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this._ws = ws;
      let settled = false;
      const setupTimer = setTimeout(() => {
        if (this._ws === ws && !settled) {
          try {
            ws.close();
          } catch (_) {}
          fail(new Error('WS_TIMEOUT'));
        }
      }, 12000);

      const fail = (err) => {
        clearTimeout(setupTimer);
        if (settled) return;
        settled = true;
        reject(err);
      };

      ws.onopen = () => {
        if (this._ws !== ws) return;
        const overdue = getOverdueVocabulary(this._session.vocabList, 5).map((v) => v.lemma);
        const prof = this._session.profile || getDefaultProfile(LANG);
        const currentLevel = Number.isInteger(prof.currentLevel) ? prof.currentLevel : 0;
        const levelFocus = LEVEL_DESCRIPTIONS[currentLevel]?.focus || '';
        const levelGuide = LEVEL_DESCRIPTIONS[currentLevel]?.guide || '';
        const pacingNote = pacingInstruction(prof.pacing || 'suave');
        const enableSearch = Boolean(
          SITUATIONS_BY_ID.today && this._session.situation === SITUATIONS_BY_ID.today.situation
        );
        const systemText = buildSystemPrompt({
          situation: this._session.situation,
          interests: this._session.interests,
          nextGoal: prof.nextTeachingGoal ?? '',
          vocabularyDue: overdue,
          practiceWords: this._session.practiceWords || [],
          currentLevel,
          levelFocus,
          levelGuide,
          pacingNote,
          rememberedFacts: prof.rememberedFacts || [],
          extraRules: LIVE_TOOLS_RULES,
        });
        ws.send(
          JSON.stringify(
            buildLiveSetup({
              systemText,
              tools: TOOL_DECLARATIONS,
              transcriptions: true,
              enableSearch,
            })
          )
        );
        if (enableSearch) {
          getSetting('searches').then((n) => setSetting('searches', (n || 0) + 1)).catch(() => {});
        }
      };

      ws.onmessage = (ev) => {
        this._msgQueue = this._msgQueue
          .then(() => this._handleWsMessage(ws, ev, () => {
            clearTimeout(setupTimer);
            if (!settled) {
              settled = true;
              resolve();
            }
          }))
          .catch((e) => console.warn('Live msg error:', e));
      };

      ws.onerror = () => {
        if (this._ws !== ws) return;
        this._emit('error', { code: 'WS', message: 'No se pudo conectar con Gemini Live.' });
        fail(new Error('WS_ERROR'));
      };

      ws.onclose = async (ev) => {
        clearTimeout(setupTimer);
        if (this._ws !== ws) return;
        this._setupDone = false;
        const reason = (ev && ev.reason) || '';
        if (!settled) {
          const err = new Error(reason ? `WS_CLOSED: ${reason}` : 'WS_CLOSED');
          err.closeReason = reason;
          fail(err);
          return;
        }
        if (this._active && !this._closeRequested) {
          await this._cleanup(true);
          this._emit('stopped', { reason: 'disconnect' });
          this._emit('error', {
            code: 'DISCONNECT',
            message: reason
              ? `La conexión de voz se cortó: ${reason}`
              : 'La conexión de voz se cortó. Toca Hablar para reconectar.',
          });
        }
      };
    });
  }

  async _handleWsMessage(ws, ev, onSetupComplete) {
    if (this._ws !== ws) return;
    let msg;
    try {
      const data = typeof ev.data === 'string' ? ev.data : await ev.data.text();
      msg = JSON.parse(data);
    } catch (_) {
      return;
    }
    if (this._ws !== ws) return;

    if (msg.setupComplete !== undefined) {
      this._setupDone = true;
      onSetupComplete?.();
      return;
    }

    if (msg.toolCall?.functionCalls?.length) {
      await this._handleToolCalls(msg.toolCall.functionCalls);
      return;
    }

    const sc = msg.serverContent;
    if (!sc) {
      if (msg.error) {
        this._emit('error', {
          code: 'SERVER',
          message: msg.error.message || 'Error del servidor Live',
        });
      }
      return;
    }

    // Nunca mostrar part.text (razonamiento). Solo audio + transcriptions.
    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part.inlineData?.data) {
          clearTimeout(this._voiceThinkTimer);
          if (this._thinking) {
            this._thinking = false;
            this._emit('thinking', { active: false });
          }
          if (this._player.queue(part.inlineData.data)) {
            this._speaking = true;
            this._listening = false;
            this._emit('speaking', { active: true });
            this._emit('listening', { active: false });
          }
        }
      }
    }

    if (sc.outputTranscription?.text) {
      clearTimeout(this._voiceThinkTimer);
      if (this._thinking) {
        this._thinking = false;
        this._emit('thinking', { active: false });
      }
      if (!this._tutorTurnId) this._tutorTurnId = `live_t_${Date.now()}`;
      const chunk = sc.outputTranscription.text;
      if (/[.!?]$/.test(this._outputBuf) && /^[A-Za-z]/.test(chunk)) {
        this._outputBuf += ' ';
      }
      this._outputBuf += chunk;
      this._emit('transcript', {
        role: 'tutor',
        text: sc.outputTranscription.text,
        partial: !sc.turnComplete,
        full: this._outputBuf.trim(),
        turnId: this._tutorTurnId,
      });
    }

    if (sc.inputTranscription?.text) {
      if (!this._userTurnId) this._userTurnId = `live_u_${Date.now()}`;
      this._inputBuf += sc.inputTranscription.text;
      this._emit('transcript', {
        role: 'user',
        text: sc.inputTranscription.text,
        partial: true,
        full: this._inputBuf.trim(),
        turnId: this._userTurnId,
      });
      this._resetIdle();
      clearTimeout(this._voiceThinkTimer);
      this._voiceThinkTimer = setTimeout(() => {
        if (this._active && !this._speaking && this._inputBuf.trim()) {
          this._thinking = true;
          this._emit('thinking', { active: true });
        }
      }, 700);
    }

    if (sc.interrupted) {
      this._flushPendingTutorTurn();
      this._player.flush();
      this._speaking = false;
      this._thinking = false;
      this._listening = this._active && !this._skipMic;
      this._emit('thinking', { active: false });
      this._emit('speaking', { active: false });
      if (this._listening) this._emit('listening', { active: true });
    }

    if (sc.generationComplete && !sc.turnComplete) {
      if (!this._player.hasPending()) {
        this._speaking = false;
        this._emit('speaking', { active: false });
        this._listening = this._active && !this._skipMic;
        if (this._listening) this._emit('listening', { active: true });
      }
      this._thinking = false;
      this._emit('thinking', { active: false });
    }

    if (sc.turnComplete) {
      const tutorText = this._outputBuf.trim();
      const userText = this._inputBuf.trim();
      const userTurnId = this._userTurnId || `live_u_${Date.now()}`;
      const tutorTurnId = this._tutorTurnId || `live_t_${Date.now()}`;

      this._outputBuf = '';
      this._inputBuf = '';
      this._tutorTurnId = null;
      this._userTurnId = null;

      if (userText) {
        this._pendingTurnForAssess = {
          text: userText,
          at: Date.now(),
          isSpoken: !this._skipMic,
          usedHelp: this._usedHelpInTurn,
        };
        this._emit('transcript', {
          role: 'user',
          text: userText,
          partial: false,
          full: userText,
          final: true,
          turnId: userTurnId,
        });
        this._session.history.push({
          id: userTurnId,
          speaker: 'user',
          text: userText,
          timestamp: Date.now(),
        });
        this._autoCheckSrsInUserTurn(userText).catch((e) => console.warn('SRS check:', e));
      }
      if (tutorText) {
        this._emit('transcript', {
          role: 'tutor',
          text: tutorText,
          partial: false,
          full: tutorText,
          final: true,
          turnId: tutorTurnId,
        });
        const existingIdx = this._session.history.findIndex((h) => h.id === tutorTurnId);
        if (existingIdx >= 0) {
          this._session.history[existingIdx].text = tutorText;
        } else {
          this._session.history.push({
            id: tutorTurnId,
            speaker: 'tutor',
            text: tutorText,
            timestamp: Date.now(),
          });
        }
        this._emit('needSubtitle', { text: tutorText, turnId: tutorTurnId });
        if (!this._skipMic && userText) {
          try {
            const voiceMs = (await getSetting('voiceMs')) ?? 0;
            await setSetting('voiceMs', voiceMs + Math.max(1500, (userText.length + tutorText.length) * 55));
          } catch (_) {}
        }
      }
      if (this._pendingTurnForAssess) {
        const pending = this._pendingTurnForAssess;
        this._pendingTurnForAssess = null;
        clearTimeout(this._assessTimer);
        this._assessTimer = setTimeout(() => {
          this._ensureTurnAssessed(pending).catch((e) => console.warn('Assess fallback:', e));
        }, 800);
      }

      this._thinking = false;
      this._emit('thinking', { active: false });
      if (!this._player.hasPending()) {
        this._speaking = false;
        this._emit('speaking', { active: false });
        this._listening = this._active && !this._skipMic;
        if (this._listening) this._emit('listening', { active: true });
      }
      if (!this._skipMic) {
        if (userText) this._resetIdle();
        else this._lastTickAt = Date.now();
      }
    }
  }

  _onAudioDrained() {
    if (!this._active) return;
    if (this._speaking) {
      this._speaking = false;
      this._echoHoldUntil = Date.now() + 280;
      this._emit('speaking', { active: false });
      this._emit('micLevel', { level: 0 });
    }
    if (!this._skipMic && !this._thinking) {
      this._listening = true;
      this._emit('listening', { active: true });
      this._lastTickAt = Date.now();
    }
  }

  _injectHistoryOnce({ silent = false } = {}) {
    if (this._historyInjected || !this._session.history.length || !this.ready) return;
    const turns = [];
    for (const t of this._session.history.slice(-16)) {
      const text = String(t.text || '').trim();
      if (!text) continue;
      const role = t.speaker === 'tutor' ? 'model' : 'user';
      const prev = turns[turns.length - 1];
      if (prev && prev.role === role) {
        prev.parts[0].text += ` ${text}`;
      } else {
        turns.push({ role, parts: [{ text }] });
      }
    }
    if (!turns.length) return;
    const shouldReply = !silent && turns[turns.length - 1].role === 'user';
    if (shouldReply) {
      this._thinking = true;
      this._emit('thinking', { active: true });
    }
    this._ws.send(JSON.stringify({ clientContent: { turns, turnComplete: shouldReply } }));
    this._historyInjected = true;
  }

  /** Activa el mic en una sesión que empezó solo con texto. */
  async enableMic() {
    if (!this._active || !this.ready) return false;
    if (!this._skipMic && this._micStream) return true;
    await this._openMic();
    this._skipMic = false;
    this._listening = true;
    this._startIdle();
    this._startMinuteLimit();
    this._emit('listening', { active: true });
    return true;
  }

  async _openMic() {
    if (this._micStream) return;
    try {
      this._micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      this._micDenials = 0;
    } catch (e) {
      this._micDenials += 1;
      throw new Error('MIC_DENIED');
    }

    this._micCtx = new AudioContext();
    if (this._micCtx.state === 'suspended') {
      await this._micCtx.resume().catch(() => {});
    }
    this._micSource = this._micCtx.createMediaStreamSource(this._micStream);
    const hp = this._micCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 85;
    hp.Q.value = 0.707;
    const lp = this._micCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 7200;
    lp.Q.value = 0.707;
    this._micFilters = [hp, lp];

    let usedWorklet = false;
    if (this._micCtx.audioWorklet) {
      try {
        await this._micCtx.audioWorklet.addModule('./js/pcm-worklet.js?v=52');
        const worklet = new AudioWorkletNode(this._micCtx, 'pcm-capture-processor');
        worklet.port.onmessage = (ev) => {
          const data = ev.data;
          if (data instanceof ArrayBuffer) {
            this._sendPcmBytes(new Uint8Array(data), 0);
          } else if (data?.pcm instanceof ArrayBuffer) {
            this._sendPcmBytes(new Uint8Array(data.pcm), Number(data.rms) || 0);
          }
        };
        this._micNode = worklet;
        usedWorklet = true;
      } catch (e) {
        console.warn('AudioWorklet falló, usando ScriptProcessor:', e?.message || e);
      }
    }
    if (!usedWorklet) {
      this._micNode = this._micCtx.createScriptProcessor(4096, 1, 1);
      this._micNode.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const pcm = downsampleTo16k(input, this._micCtx.sampleRate, INPUT_RATE);
        this._sendPcmBytes(new Uint8Array(pcm.buffer), computePcmRms(pcm));
      };
    }
    const mute = this._micCtx.createGain();
    mute.gain.value = 0;
    this._micSource.connect(hp);
    hp.connect(lp);
    lp.connect(this._micNode);
    this._micNode.connect(mute);
    mute.connect(this._micCtx.destination);
  }

  _sendPcmBytes(bytes, rms = 0) {
    if (!this._active || !this._setupDone || !this._ws || this._ws.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    // Compuerta anti-eco: silenciar envío del mic mientras habla el tutor (+280 ms de cola)
    if (this._speaking || this._player.hasPending()) {
      this._echoHoldUntil = now + 280;
      return;
    }
    if (now < this._echoHoldUntil) return;

    if (now - this._lastMicLevelAt >= 60) {
      this._lastMicLevelAt = now;
      const level = Math.min(1, Math.max(0, (rms - 0.012) * 5.2));
      this._emit('micLevel', { level });
    }

    this._ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            data: bytesToBase64(bytes),
            mimeType: `audio/pcm;rate=${INPUT_RATE}`,
          },
        },
      })
    );
  }

  async _handleToolCalls(calls) {
    const responses = [];
    for (const fc of calls) {
      const name = fc.name;
      const id = fc.id;
      const args = fc.args || fc.arguments || {};
      let parsed = args;
      if (typeof args === 'string') {
        try {
          parsed = JSON.parse(args);
        } catch {
          parsed = {};
        }
      }
      const result = await this._runTool(name, parsed);
      this._emit('tool', { name, args: parsed, result });
      const silent = name === 'guardar_palabra' || name === 'actualizar_perfil_turno';
      responses.push({ id, name, response: result, silent });
    }
    if (this._ws?.readyState === WebSocket.OPEN) {
      this._ws.send(
        JSON.stringify({
          toolResponse: {
            functionResponses: responses.map((r) => ({
              id: r.id,
              name: r.name,
              response: r.response,
              ...(r.silent ? { scheduling: 'SILENT' } : {}),
            })),
          },
        })
      );
    }
  }

  _idempotentKey(name, args) {
    return `${name}:${JSON.stringify(args)}`;
  }

  async _runTool(name, args) {
    const key = this._idempotentKey(name, args);
    const now = Date.now();
    for (const [k, v] of this._recentTools) {
      if (now - v.at >= DEDUP_WINDOW_MS) this._recentTools.delete(k);
    }
    const prev = this._recentTools.get(key);
    if (prev && now - prev.at < IDEMPOTENT_MS) {
      return prev.result;
    }
    let result;
    try {
      switch (name) {
        case 'guardar_palabra':
          result = await this._toolGuardarPalabra(args);
          break;
        case 'listar_palabras_pendientes':
          result = await this._toolListarPendientes();
          break;
        case 'actualizar_perfil_turno':
          result = await this._toolActualizarPerfil(args);
          break;
        case 'cambiar_situacion':
          result = this._toolCambiarSituacion(args);
          break;
        case 'cerrar_sesion':
          result = { ok: true, closing: true, reason: args.reason || 'model' };
          setTimeout(() => this.stop(args.reason || 'model'), 800);
          break;
        default:
          result = { ok: false, error: `Unknown tool: ${name}` };
      }
    } catch (e) {
      result = { ok: false, error: e.message || 'tool_failed' };
    }
    this._recentTools.set(key, { at: Date.now(), result });
    return result;
  }

  async _toolGuardarPalabra(args) {
    const lemma = String(args.lemma || '').trim();
    const form = String(args.form || '').trim();
    const quote = String(args.quote || '').trim();
    const meaning = String(args.meaning || '').trim();
    const rawKind = String(args.kind || '').trim();
    if (!lemma || !form || !quote || !meaning) {
      return { ok: false, error: 'Missing lemma, form, quote, or meaning' };
    }
    if (!['independent', 'assisted', 'understanding', 'lapse'].includes(rawKind)) {
      return { ok: false, error: 'Invalid kind' };
    }

    // Construir contexto de turnos recientes para acceptWords
    const now = Date.now();
    const lastUserTurns = this._session.history
      .filter((t) => t.speaker === 'user')
      .slice(-3)
      .map((t) => t.text)
      .join(' ');
    const userTextForCheck = [lastUserTurns, this._inputBuf].filter(Boolean).join(' ');
    const tutorLines = this._session.history
      .filter((t) => t.speaker === 'tutor')
      .slice(-5)
      .map((t) => ({ text: t.text, at: t.timestamp || now - 10000 }));

    const validated = acceptWords({
      userText: userTextForCheck,
      words: [{ lemma, form, quote, meaning, confidence: 0.95, language: LANG, kind: rawKind }],
      meaningVisible: this._session.meaningVisible,
      typed: this._skipMic,
      userAt: now,
      tutorLines,
      languageId: LANG,
    });

    if (!validated.length) {
      return { ok: false, error: 'Evidence quote/form not found in recent learner turns' };
    }
    const finalWord = validated[0];

    const { piece: savedPiece, existedBefore } = await this.upsertVocabPiece(
      { lemma: finalWord.lemma, heardForm: finalWord.form, quote: finalWord.quote, meaning: finalWord.meaning },
      {
        isIndependent: finalWord.kind === 'independent',
        situation: this._session.situationTitle || 'general',
        isLapse: finalWord.kind === 'lapse',
      }
    );
    return {
      ok: true,
      lemma: finalWord.lemma,
      kind: finalWord.kind,
      stage: savedPiece?.stage ?? 0,
      stability: savedPiece?.stability ?? 1,
      review: existedBefore,
    };
  }

  /** Enriquecimiento fonético perezoso en segundo plano sin bloquear la conversación. */
  async _enrichVocabPhonetics(savedPiece) {
    const key = String(savedPiece?.lemma || '').trim().toLowerCase();
    if (!key || savedPiece?.phonetic || this._phoneticInFlight.has(key)) return;
    this._phoneticInFlight.add(key);
    try {
      if ((await getSetting('aiPermission')) !== 'granted') return;
      const res = await apiExplainWord({ word: key, sentence: savedPiece.quote || '' });
      if (!res || res.offline || !res.phonetic) return;
      const target =
        this._session.vocabList.find((v) => String(v.lemma || '').trim().toLowerCase() === key) ||
        savedPiece;
      target.phonetic = res.phonetic;
      if (res.spanishPronunciation) target.spanishPronunciation = res.spanishPronunciation;
      await putVocab(target);
    } catch (_) {
    } finally {
      this._phoneticInFlight.delete(key);
    }
  }

  /** Registra y persiste una pieza de vocabulario manteniendo sincronizado _session.vocabList. */
  async upsertVocabPiece(piece, { isIndependent = false, situation = '', isLapse = false } = {}) {
    if (!this._active && !this._session.vocabList.length) {
      this._session.vocabList = (await getAllVocabulary(LANG)) || [];
    }
    const localPhon = !piece.phonetic ? getLocalPhonetics(piece.lemma) : null;
    const enrichedPiece = localPhon
      ? {
          ...piece,
          phonetic: localPhon.phonetic || '',
          spanishPronunciation: piece.spanishPronunciation || localPhon.spanishPronunciation || '',
        }
      : piece;
    const targetLemma = String(enrichedPiece.lemma || '').trim().toLowerCase();
    const existedBefore = this._session.vocabList.some(
      (v) => String(v.lemma || '').trim().toLowerCase() === targetLemma
    );
    this._session.vocabList = applyVocabularyUsage(
      LANG,
      this._session.vocabList,
      enrichedPiece,
      isIndependent,
      situation || this._session.situationTitle || 'general',
      isLapse
    );
    const savedPiece = this._session.vocabList.find(
      (v) => String(v.lemma || '').trim().toLowerCase() === targetLemma
    );
    if (savedPiece) {
      await putVocab(savedPiece);
      if (!savedPiece.phonetic) this._enrichVocabPhonetics(savedPiece);
    }
    return { piece: savedPiece, existedBefore };
  }

  /** Pipeline compartido para turnos escritos por Flash (vocabulario + perfil). */
  async recordFlashAssessment({
    userText,
    assessment,
    meaningVisible,
    situationTitle,
    practiceWords = [],
    tutorLines = [],
  }) {
    if (!assessment) return [];
    const [rawProfile, rawVocab] = await Promise.all([getProfile(LANG), getAllVocabulary(LANG)]);
    let profile = rawProfile || getDefaultProfile(LANG);
    let vocabList = rawVocab || [];
    const now = Date.now();
    const chips = [];
    const piecesToEnrich = [];

    const rawAssessmentWords = Array.isArray(assessment.words) ? [...assessment.words] : [];
    const detectedSrs = detectUsedVocabularyInTurn(userText, vocabList, practiceWords);
    for (const d of detectedSrs) {
      if (!rawAssessmentWords.some((w) => String(w.lemma || '').toLowerCase() === d.lemma)) {
        rawAssessmentWords.push({
          lemma: d.lemma,
          form: d.form,
          quote: d.quote,
          meaning: d.meaning,
          confidence: 0.95,
          language: LANG,
          kind: meaningVisible ? 'assisted' : 'independent',
        });
      }
    }

    if (rawAssessmentWords.length) {
      const accepted = acceptWords({
        userText,
        words: rawAssessmentWords,
        meaningVisible,
        typed: true,
        userAt: now,
        tutorLines,
        languageId: LANG,
      });
      const changedPieces = [];
      for (const w of accepted) {
        const key = w.lemma.toLowerCase();
        const existedBefore = vocabList.some((v) => String(v.lemma || '').toLowerCase() === key);
        const localPhon = getLocalPhonetics(w.lemma);
        vocabList = applyVocabularyUsage(
          LANG,
          vocabList,
          {
            lemma: w.lemma,
            heardForm: w.form,
            quote: w.quote,
            meaning: w.meaning,
            phonetic: localPhon.phonetic || '',
            spanishPronunciation: localPhon.spanishPronunciation || '',
          },
          w.kind === 'independent',
          situationTitle || 'general',
          w.kind === 'lapse'
        );
        const updatedItem = vocabList.find((v) => String(v.lemma || '').toLowerCase() === key);
        if (updatedItem) {
          changedPieces.push(updatedItem);
          if (!updatedItem.phonetic) piecesToEnrich.push(updatedItem);
        }
        chips.push({
          lemma: w.lemma,
          review: existedBefore,
          stability: updatedItem?.stability,
          stage: updatedItem?.stage,
        });
      }
      if (changedPieces.length) {
        await putVocabBatch(changedPieces);
      }
    }

    if (assessment.outcome && Number.isInteger(assessment.suggestedLevel)) {
      profile = applyProfileTurn(profile, {
        quote: userText.slice(0, 200),
        evidenceType: mapOutcomeToEvidence(assessment.outcome),
        demonstratedLevel: assessment.suggestedLevel,
        isSpoken: false,
        subtitlesVisible: meaningVisible,
        newLearnerFact: String(assessment.learnerFact || ''),
        nextTeachingGoal: assessment.nextGoal || '',
        contextSituation: situationTitle || 'general',
      });
      await putProfile(profile);
    }

    this._session.vocabList = vocabList;
    this._session.profile = profile;
    for (const piece of piecesToEnrich) {
      this._enrichVocabPhonetics(piece);
    }
    return chips;
  }

  /**
   * Respaldo determinístico de SRS: si el usuario dijo en su turno una palabra de `practiceWords`
   * o de su vocabulario y el modelo Live no invocó `guardar_palabra`, actualiza la memoria SRS.
   */
  async _autoCheckSrsInUserTurn(userText) {
    const matches = detectUsedVocabularyInTurn(
      userText,
      this._session.vocabList,
      this._session.practiceWords
    );
    if (!matches.length) return;
    for (const m of matches) {
      // Evitar duplicar si el modelo ya llamó a guardar_palabra para este lema hace <6s
      const alreadySavedRecently = [...this._recentTools.entries()].some(
        ([k, v]) =>
          k.startsWith('guardar_palabra:') &&
          String(v.result?.lemma || '').toLowerCase() === m.lemma &&
          Date.now() - v.at < 6000
      );
      if (alreadySavedRecently) continue;
      const res = await this._toolGuardarPalabra({
        lemma: m.lemma,
        form: m.form,
        quote: m.quote,
        meaning: m.meaning,
        kind: this._session.meaningVisible || this._skipMic ? 'assisted' : 'independent',
      });
      if (res?.ok) {
        this._emit('tool', { name: 'guardar_palabra', args: { lemma: m.lemma }, result: res });
      }
    }
  }

  async _toolListarPendientes() {
    const due = getOverdueVocabulary(this._session.vocabList, 5);
    return {
      ok: true,
      priorityPractice: (this._session.practiceWords || []).slice(0, 5),
      lemmas: due.map((v) => v.lemma),
    };
  }

  async _ensureTurnAssessed(pending) {
    if (!pending?.text) return;
    if (this._lastProfileToolAt >= pending.at) return;
    const clean = pending.text.trim();
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length < 2 && clean.length < 8) {
      this._usedHelpInTurn = false;
      return;
    }
    const prof = this._session.profile || getDefaultProfile(LANG);
    const lastTutor = [...(this._session.history || [])]
      .reverse()
      .find((t) => t.speaker === 'tutor');
    const res = await apiAssessTurn({
      userText: clean,
      lastTutorText: lastTutor?.text || '',
      isSpoken: pending.isSpoken,
      meaningVisible: this._session.meaningVisible,
      usedHelp: pending.usedHelp,
      currentLevel: Number.isInteger(prof.currentLevel) ? prof.currentLevel : 0,
    });
    if (!res || this._lastProfileToolAt >= pending.at) return;
    const effectiveOutcome = pending.usedHelp && res.outcome === 'success' ? 'partial' : res.outcome;
    this._session.profile = applyProfileTurn(prof, {
      quote: clean.slice(0, 200),
      evidenceType: mapOutcomeToEvidence(effectiveOutcome),
      demonstratedLevel: res.suggestedLevel,
      isSpoken: pending.isSpoken,
      subtitlesVisible: this._session.meaningVisible,
      newLearnerFact: res.learnerFact || '',
      nextTeachingGoal: res.nextGoal || '',
      contextSituation: this._session.situationTitle || 'general',
    });
    this._lastProfileToolAt = Date.now();
    this._usedHelpInTurn = false;
    await putProfile(this._session.profile);
  }

  async _toolActualizarPerfil(args) {
    if (!this._session.history.some((t) => t.speaker === 'user') && !this._inputBuf.trim()) {
      return { ok: false, error: 'No learner turn yet' };
    }
    const outcome = args.outcome;
    const level = Number(args.suggestedLevel);
    if (!['success', 'partial', 'uncertain', 'breakdown'].includes(outcome)) {
      return { ok: false, error: 'Invalid outcome' };
    }
    if (!Number.isInteger(level) || level < 0 || level > 5) {
      return { ok: false, error: 'suggestedLevel must be 0-5' };
    }
    const helped = this._usedHelpInTurn || Boolean(this._pendingTurnForAssess?.usedHelp);
    const effectiveOutcome = helped && outcome === 'success' ? 'partial' : outcome;
    this._lastProfileToolAt = Date.now();
    this._usedHelpInTurn = false;
    this._pendingTurnForAssess = null;
    clearTimeout(this._assessTimer);
    this._session.profile = applyProfileTurn(this._session.profile, {
      quote: String(args.quote || '').slice(0, 200),
      evidenceType: mapOutcomeToEvidence(effectiveOutcome),
      demonstratedLevel: level,
      isSpoken: args.isSpoken !== false && !this._skipMic,
      subtitlesVisible: this._session.meaningVisible,
      newLearnerFact: String(args.learnerFact || ''),
      nextTeachingGoal: String(args.nextGoal || ''),
      contextSituation: this._session.situationTitle || 'general',
    });
    await putProfile(this._session.profile);
    return { ok: true, currentLevel: this._session.profile.currentLevel };
  }

  _toolCambiarSituacion(args) {
    const id = String(args.id || '').trim();
    const known = SITUATIONS_BY_ID[id];
    if (!known && !args.title) {
      return { ok: false, error: 'Unknown situation id' };
    }
    const nextPrompt =
      known?.situation || 'Free conversation: follow whatever topic the learner wants.';
    if (known && known.situation === this._session.situation) {
      return {
        ok: true,
        title: this._session.situationTitle || known.title,
        situationPrompt: nextPrompt,
      };
    }
    this._session.situation = known?.situation ?? '';
    this._session.situationTitle = known?.title || args.title || id;
    this._emit('situation', {
      id,
      situation: this._session.situation,
      situationTitle: this._session.situationTitle,
    });
    return {
      ok: true,
      title: this._session.situationTitle,
      situationPrompt: nextPrompt,
    };
  }

  _startIdle() {
    this._idleClock = { idleMs: 0, reminded: false };
    this._lastTickAt = Date.now();
    clearInterval(this._idleTimer);
    this._idleTimer = setInterval(() => {
      if (!this._active || this._speaking || this._thinking || this._idlePaused) {
        this._lastTickAt = Date.now();
        return;
      }
      const now = Date.now();
      const elapsed = now - (this._lastTickAt || now);
      this._lastTickAt = now;
      const { clock, remind, close } = advanceIdle(this._idleClock, elapsed, true);
      this._idleClock = clock;
      this._emit('idleTick', {
        idleMs: clock.idleMs,
        checkInMs: CHECK_IN_MS,
        closeMs: IDLE_CLOSE_MS,
        reminded: clock.reminded,
      });
      if (remind) {
        this.sendText(
          '[System cue — do not read aloud or call tools: The learner has been silent. Ask once, briefly, in English if they are still there, tied to your last question. Then wait.]',
          true,
          { resetIdle: false }
        );
      }
      if (close) {
        this.stop('idle');
      }
    }, 1000);
  }

  _resetIdle() {
    this._idleClock = { idleMs: 0, reminded: false };
    this._lastTickAt = Date.now();
    this._emit('idleTick', {
      idleMs: 0,
      checkInMs: CHECK_IN_MS,
      closeMs: IDLE_CLOSE_MS,
      reminded: false,
    });
  }

  _startMinuteLimit() {
    clearTimeout(this._minuteTimer);
    if (this._skipMic) return;
    const mins = Number(this._session.minuteLimit);
    if (mins === 0) return;
    const ms = (mins > 0 ? mins : 10) * 60 * 1000;
    this._minuteTimer = setTimeout(() => {
      this.stop('limit');
    }, ms);
  }

  async _cleanup(emitListeningOff) {
    this._active = false;
    this._sessionStartedAt = null;
    this._listening = false;
    this._speaking = false;
    this._thinking = false;
    this._setupDone = false;
    this._skipMic = false;
    this._idlePaused = false;
    this._outputBuf = '';
    this._inputBuf = '';
    this._tutorTurnId = null;
    this._userTurnId = null;
    clearInterval(this._idleTimer);
    clearTimeout(this._minuteTimer);
    clearTimeout(this._voiceThinkTimer);
    clearTimeout(this._assessTimer);
    this._assessTimer = null;
    this._pendingTurnForAssess = null;
    this._usedHelpInTurn = false;
    this._echoHoldUntil = 0;

    if (this._micNode) {
      if (this._micNode.port) this._micNode.port.onmessage = null;
      try {
        this._micNode.disconnect();
      } catch (_) {}
      this._micNode = null;
    }
    for (const f of this._micFilters || []) {
      try {
        f.disconnect();
      } catch (_) {}
    }
    this._micFilters = [];
    if (this._micSource) {
      try {
        this._micSource.disconnect();
      } catch (_) {}
      this._micSource = null;
    }
    if (this._micStream) {
      this._micStream.getTracks().forEach((t) => t.stop());
      this._micStream = null;
    }
    this._player.flush();
    if (this._ws) {
      const oldWs = this._ws;
      this._ws = null;
      try {
        oldWs.close();
      } catch (_) {}
    }
    if (this._micCtx) {
      const ctx = this._micCtx;
      this._micCtx = null;
      ctx.close().catch(() => {});
    }
    if (emitListeningOff) {
      this._emit('micLevel', { level: 0 });
      this._emit('thinking', { active: false });
      this._emit('listening', { active: false });
      this._emit('speaking', { active: false });
    }
  }

  _errorMessage(e) {
    const code = e?.message || '';
    if (code === 'NO_KEY') return 'Necesitas una clave de Gemini API en Ajustes.';
    if (code === 'NO_PERMISSION') return 'Activa el permiso para enviar voz a Gemini en Ajustes.';
    if (code === 'MIC_DENIED') {
      return this._micDenials >= MAX_MIC_DENIALS
        ? 'El micrófono fue rechazado varias veces. Revisa los permisos del teléfono.'
        : 'No pude acceder al micrófono.';
    }
    if (code.startsWith('WS_CLOSED')) {
      const detail = code.replace(/^WS_CLOSED:?\s*/, '');
      if (/API key|API_KEY|invalid.*key/i.test(detail)) {
        return 'La clave de API no es válida. Revísala en Ajustes.';
      }
      if (/Unknown name|Invalid JSON/i.test(detail)) {
        return 'Configuración de voz rechazada por Gemini. Inténtalo de nuevo.';
      }
      if (detail) return `No pude iniciar la voz en directo (${detail.slice(0, 120)}).`;
    }
    return 'No pude iniciar la voz en directo.';
  }
}

export const live = new LiveService();
