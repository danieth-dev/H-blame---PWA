/**
 * views/charla.js — Vista de conversación (Rediseño UX IA: Gemini Live + Flash)
 *
 * Incluye:
 *  - Sub-barra superior: [Pin] Situación · Cambiar | [ES] | [+]
 *  - Una sola burbuja por turno con subtítulo integrado y palabras tocables (subrayado punteado dorado)
 *  - Chip de logro "+1 palabra · <lema>" al guardar vocabulario
 *  - Panel inline "UNA AYUDA" con frase simplificada y 3 "arranques de frase" tocables
 *  - Bloque de voz con 7 cápsulas doradas, estados (Tu turno / Pensando / Hablando / 15s) y barra de progreso
 *  - Fila de acciones: [Escribir] · [Hablar] · [Una ayuda ?]
 *  - Hoja de palabra con fonética, categoría, bocina dorada y "Quiero practicarla en la charla"
 */
import {
  getSetting,
  setSetting,
  saveSession,
  getProfile,
  putProfile,
  getAllVocabulary,
} from '../db.js?v=52';
import {
  apiSendTurn,
  apiSubtitle,
} from '../gemini.js?v=52';
import { pacingInstruction } from '../learning.js?v=52';
import {
  getDefaultProfile,
  pickReviewLemmas,
  LEVEL_DESCRIPTIONS,
} from '../pedagogy.js?v=52';
import { live } from '../live.js?v=52';
import { pomodoro } from '../pomodoro.js?v=52';
import { icon, setBtnIconLabel } from '../icons.js?v=52';
import { createWordSheet } from './charla-word-sheet.js?v=52';
import { createHelpPanel } from './charla-help.js?v=52';

export async function mountCharla(container, { navigate }) {
  let history = [];
  let situation = '';
  let situationTitle = '';
  let meaningVisible = true;
  let sessionActive = false;
  let pendingActionAfterAiGrant = null;
  let interests = (await getSetting('interests')) ?? '';
  let sessionStartedAt = null;
  let practiceWords = [];
  let currentTutorBubbleId = null;
  let currentUserBubbleId = null;
  let usedHelpInTurn = false;
  const subtitleInFlight = new Set();
  const subtitleCache = new Map();
  let sendingTyped = false;

  let hasNewTopic = false;
  try {
    if (sessionStorage.getItem('hablame_new_topic') === 'true') {
      hasNewTopic = true;
      sessionStorage.removeItem('hablame_new_topic');
    }
    const rawSit = sessionStorage.getItem('hablame_situation');
    if (rawSit) {
      const obj = JSON.parse(rawSit);
      situation = obj.situation ?? '';
      situationTitle = obj.title ?? '';
      sessionStorage.removeItem('hablame_situation');
    }
    const rawPractice = sessionStorage.getItem('hablame_practice_words');
    if (rawPractice) {
      const arr = JSON.parse(rawPractice);
      if (Array.isArray(arr) && arr.length) {
        practiceWords = arr.map((w) => String(w || '').trim()).filter(Boolean);
      }
      sessionStorage.removeItem('hablame_practice_words');
    }
  } catch (_) {}

  container.innerHTML = `
    <div class="view-charla" id="charla-root">
      <!-- Sub-barra superior: Situación · Cambiar | Pomodoro | ES | + -->
      <div class="charla-topbar">
        <button id="btn-change-topic" type="button" class="charla-topic-btn" aria-label="Cambiar situación">
          ${icon.pin({ size: 20 })}
          <span id="situation-label">Libre · Cambiar</span>
        </button>
        <span class="flex-1"></span>
        <button
          id="btn-pomodoro"
          type="button"
          class="btn-circle pomo-btn"
          aria-label="Temporizador Pomodoro"
          aria-pressed="false"
        >
          <svg class="pomo-ring" viewBox="0 0 44 44" aria-hidden="true" hidden>
            <circle class="pomo-ring__bg" cx="22" cy="22" r="20"></circle>
            <circle class="pomo-ring__fg" cx="22" cy="22" r="20" stroke-dasharray="125.66" stroke-dashoffset="125.66"></circle>
          </svg>
          <span class="pomo-btn__icon" aria-hidden="true">${icon.clock({ size: 20 })}</span>
          <span class="pomo-btn__time" hidden>10:00</span>
          <span class="pomo-btn__dot" hidden aria-hidden="true"></span>
        </button>
        <button
          id="btn-meaning"
          type="button"
          class="btn-circle btn-circle--blue"
          aria-pressed="true"
          aria-label="Subtítulos en español activados"
        >ES</button>
        <button
          id="btn-new"
          type="button"
          class="btn-circle"
          aria-label="Nueva charla"
        >
          ${icon.plus({ size: 22 })}
        </button>
      </div>

      <!-- Tira compacta de palabras SRS activas para usar en esta charla -->
      <div id="srs-target-bar" class="srs-target-bar" hidden>
        <span class="srs-target-bar__label">Para usar:</span>
        <div id="srs-target-pills" class="srs-target-bar__pills"></div>
      </div>

      <!-- Área de conversación -->
      <div class="view-charla__scroll" id="chat-scroll" role="log" aria-live="polite" aria-label="Conversación"></div>

      <!-- Panel inline "UNA AYUDA" (andamiaje dual) -->
      <div id="help-card" class="help-card" hidden>
        <div class="help-card__head">
          <span class="help-card__tag">UNA AYUDA</span>
          <button type="button" id="help-card-close" class="help-card__close" aria-label="Cerrar ayuda">
            ${icon.close({ size: 18 })}
          </button>
        </div>
        <div class="help-card__simple">
          <b>Más simple:</b> <span id="help-simple-text">What do you do to relax?</span>
        </div>
        <div id="help-simple-sub" class="help-card__sub" hidden></div>
        <div class="help-card__prompt">¿Cómo empiezo mi respuesta?</div>
        <div id="help-starters" class="help-card__starters"></div>
      </div>

      <!-- Bloque de cápsulas de voz y turno -->
      <div id="voice-status" class="voice-status" data-state="off" role="status" aria-live="polite">
        <div class="voice-bars-7" aria-hidden="true">
          <span></span><span></span><span></span><span></span><span></span><span></span><span></span>
        </div>
        <div id="live-banner-text" class="voice-status__label">Toca Hablar para conversar</div>
        <div id="idle-bar-track" class="voice-status__track">
          <div id="idle-bar-fill" class="voice-status__fill" style="width:0%"></div>
        </div>
      </div>

      <!-- Campo desplegable para Escribir -->
      <div id="type-row" class="charla-type-row" hidden>
        <div class="charla-type-row__inner">
          <input
            id="text-input"
            class="charla-type-input selectable"
            type="text"
            placeholder="Escribe en inglés o español…"
            aria-label="Respuesta escrita"
          />
          <button id="btn-send" class="btn btn-gold btn--md" type="button">
            Enviar
          </button>
        </div>
      </div>

      <!-- Fila principal de acciones: Escribir · Hablar · Una ayuda -->
      <div class="charla-actions">
        <button id="btn-type" class="btn-circle-lg" type="button" aria-label="Escribir">
          ${icon.keyboard({ size: 22 })}
        </button>
        <button id="btn-mic" class="charla-mic-btn" type="button">
          ${icon.mic({ size: 22 })}
          <span>Hablar</span>
        </button>
        <button id="btn-help" class="btn-circle-lg" type="button" aria-label="Una ayuda">
          ${icon.help({ size: 22 })}
        </button>
      </div>
    </div>

    <!-- Bottom Sheet: Hoja de palabra -->
    <div id="word-sheet-backdrop" class="sheet-backdrop" hidden>
      <div class="sheet" role="dialog" aria-labelledby="word-sheet-title">
        <span class="sheet__handle"></span>
        <div class="word-sheet__head">
          <div class="flex-1">
            <div id="word-sheet-title" class="word-sheet__title"></div>
            <div id="word-sheet-meta" class="word-sheet__meta"></div>
          </div>
          <button id="word-sheet-speak" class="word-sheet__speak-gold" type="button" aria-label="Escuchar palabra">
            ${icon.speaker({ size: 26 })}
          </button>
        </div>
        <div id="word-sheet-body" class="selectable word-sheet__body"></div>
        <div id="word-sheet-example" class="selectable word-sheet__example"></div>
        <div class="word-sheet__actions">
          <button id="word-sheet-practice" class="btn btn-gold btn-full" type="button">
            Quiero practicarla en la charla
          </button>
          <button id="word-sheet-retry" class="btn btn-secondary btn-full btn--sm" type="button" hidden>
            Reintentar explicación
          </button>
          <button id="word-sheet-close" class="btn btn-secondary btn-full btn--sm" type="button">
            Cerrar
          </button>
        </div>
      </div>
    </div>

    <!-- Bottom Sheet: Permiso de IA -->
    <div id="ai-perm-backdrop" class="sheet-backdrop" hidden>
      <div class="sheet" role="dialog" aria-labelledby="ai-perm-title">
        <span class="sheet__handle"></span>
        <h3 id="ai-perm-title" class="sheet__title">Permiso para conversar</h3>
        <p class="sheet__text">
          Háblame necesita enviar tu voz o texto a Gemini API para generar las respuestas en inglés.
        </p>
        <p class="sheet__sub">
          Los datos van directo a Google Gemini con tu clave. Puedes cambiar el permiso en Ajustes.
        </p>
        <div class="word-sheet__actions">
          <button id="btn-grant-ai" class="btn btn-gold btn-full btn--lg" type="button">
            Permitir y continuar
          </button>
          <button id="btn-cancel-ai" class="btn btn-secondary btn-full btn--sm" type="button">
            Ahora no
          </button>
        </div>
      </div>
    </div>

    <!-- Bottom Sheet: Confirmar Nueva charla -->
    <div id="confirm-new-backdrop" class="sheet-backdrop" hidden>
      <div class="sheet" role="dialog" aria-labelledby="confirm-new-title">
        <span class="sheet__handle"></span>
        <h3 id="confirm-new-title" class="sheet__title">¿Nueva charla?</h3>
        <p class="sheet__text">
          Se limpia la conversación en pantalla. Tus palabras y tu progreso se quedan guardados.
        </p>
        <div class="word-sheet__actions">
          <button id="btn-confirm-new" class="btn btn-gold btn-full btn--lg" type="button">
            Empezar de nuevo
          </button>
          <button id="btn-cancel-new" class="btn btn-secondary btn-full btn--sm" type="button">
            Cancelar
          </button>
        </div>
      </div>
    </div>

    <!-- Bottom Sheet: Pomodoro de práctica -->
    <div id="pomodoro-sheet-backdrop" class="sheet-backdrop" hidden>
      <div class="sheet" role="dialog" aria-labelledby="pomodoro-sheet-title">
        <span class="sheet__handle"></span>
        <h3 id="pomodoro-sheet-title" class="sheet__title">Pomodoro de práctica</h3>

        <div id="pomo-status-box" class="pomo-status-box" hidden>
          <div id="pomo-phase-label" class="pomo-status-box__phase">Enfoque en curso</div>
          <div id="pomo-readout" class="pomo-status-box__readout">Tiempo oculto · corriendo sin presión</div>
          <button id="btn-pomo-peek" type="button" class="pomo-peek-btn" hidden>
            Asomarme al tiempo
          </button>
        </div>

        <div id="pomo-duration-wrap">
          <div class="pomo-section-label">Duración del bloque</div>
          <div class="minute-pills" id="pomo-focus-pills">
            <button type="button" class="minute-pill" data-min="5">5 min</button>
            <button type="button" class="minute-pill active" data-min="10">10 min</button>
            <button type="button" class="minute-pill" data-min="15">15 min</button>
            <button type="button" class="minute-pill" data-min="20">20 min</button>
            <button type="button" class="minute-pill" data-min="25">25 min</button>
          </div>
        </div>

        <div class="pomo-switch-row">
          <div>
            <div class="pomo-switch-row__label">Ocultar tiempo mientras practico</div>
            <div class="pomo-switch-row__sub">Corre en silencio para no agobiarte mirando el reloj.</div>
          </div>
          <button
            id="btn-pomo-hide"
            type="button"
            role="switch"
            aria-checked="true"
            aria-label="Ocultar tiempo mientras practico"
            class="toggle-switch"
          >
            <span class="toggle-switch__thumb"></span>
          </button>
        </div>

        <div class="pomo-switch-row">
          <div>
            <div class="pomo-switch-row__label">Cerrar voz al terminar</div>
            <div class="pomo-switch-row__sub">Despide el micrófono al cumplirse el bloque.</div>
          </div>
          <button
            id="btn-pomo-stop-mic"
            type="button"
            role="switch"
            aria-checked="true"
            aria-label="Cerrar voz al terminar"
            class="toggle-switch"
          >
            <span class="toggle-switch__thumb"></span>
          </button>
        </div>

        <div class="word-sheet__actions">
          <button id="btn-pomo-start" class="btn btn-gold btn-full btn--lg" type="button">
            Iniciar Pomodoro
          </button>
          <button id="btn-pomo-break" class="btn btn-gold btn-full btn--lg" type="button" hidden>
            Descanso (5 min)
          </button>
          <button id="btn-pomo-pause" class="btn btn-gold btn-full" type="button" hidden>
            Pausar
          </button>
          <div id="pomo-running-row" class="pomo-actions-grid" hidden>
            <button id="btn-pomo-plus5" class="btn btn-secondary btn-full btn--sm" type="button">
              +5 min
            </button>
            <button id="btn-pomo-stop" class="btn btn-danger-outline btn-full btn--sm" type="button">
              Detener
            </button>
          </div>
          <button id="btn-pomo-plus5-done" class="btn btn-secondary btn-full btn--sm" type="button" hidden>
            +5 min más
          </button>
          <button id="btn-pomo-done-close" class="btn btn-secondary btn-full btn--sm" type="button" hidden>
            Seguir libre
          </button>
          <button id="btn-pomo-close" class="btn btn-secondary btn-full btn--sm" type="button">
            Cerrar
          </button>
        </div>
      </div>
    </div>
  `;

  const chatScroll         = container.querySelector('#chat-scroll');
  const btnMic             = container.querySelector('#btn-mic');
  const btnType            = container.querySelector('#btn-type');
  const btnSend            = container.querySelector('#btn-send');
  const btnMeaning         = container.querySelector('#btn-meaning');
  const btnNew             = container.querySelector('#btn-new');
  const btnPomodoro        = container.querySelector('#btn-pomodoro');
  const pomoRingSvg        = container.querySelector('#btn-pomodoro .pomo-ring');
  const pomoRingFg         = container.querySelector('#btn-pomodoro .pomo-ring__fg');
  const pomoIconEl         = container.querySelector('#btn-pomodoro .pomo-btn__icon');
  const pomoTimeEl         = container.querySelector('#btn-pomodoro .pomo-btn__time');
  const pomoDotEl          = container.querySelector('#btn-pomodoro .pomo-btn__dot');
  const pomoBackdrop       = container.querySelector('#pomodoro-sheet-backdrop');
  const pomoStatusBox      = container.querySelector('#pomo-status-box');
  const pomoPhaseLabel     = container.querySelector('#pomo-phase-label');
  const pomoReadout        = container.querySelector('#pomo-readout');
  const btnPomoPeek        = container.querySelector('#btn-pomo-peek');
  const pomoDurationWrap   = container.querySelector('#pomo-duration-wrap');
  const pomoFocusPills     = container.querySelectorAll('#pomo-focus-pills .minute-pill');
  const btnPomoHide        = container.querySelector('#btn-pomo-hide');
  const btnPomoStopMic     = container.querySelector('#btn-pomo-stop-mic');
  const btnPomoStart       = container.querySelector('#btn-pomo-start');
  const btnPomoBreak       = container.querySelector('#btn-pomo-break');
  const btnPomoPause       = container.querySelector('#btn-pomo-pause');
  const pomoRunningRow     = container.querySelector('#pomo-running-row');
  const btnPomoPlus5       = container.querySelector('#btn-pomo-plus5');
  const btnPomoStop        = container.querySelector('#btn-pomo-stop');
  const btnPomoPlus5Done   = container.querySelector('#btn-pomo-plus5-done');
  const btnPomoDoneClose   = container.querySelector('#btn-pomo-done-close');
  const btnPomoClose       = container.querySelector('#btn-pomo-close');
  const textInput          = container.querySelector('#text-input');
  const typeRow            = container.querySelector('#type-row');
  const situationLabel     = container.querySelector('#situation-label');
  const btnChangeTopic     = container.querySelector('#btn-change-topic');
  const voiceStatus        = container.querySelector('#voice-status');
  const voiceBars          = container.querySelector('.voice-bars-7');
  const liveBannerText     = container.querySelector('#live-banner-text');
  const idleBarFill        = container.querySelector('#idle-bar-fill');
  const aiPermBackdrop     = container.querySelector('#ai-perm-backdrop');
  const btnGrantAi         = container.querySelector('#btn-grant-ai');
  const btnCancelAi        = container.querySelector('#btn-cancel-ai');
  const confirmNewBackdrop = container.querySelector('#confirm-new-backdrop');
  const btnConfirmNew      = container.querySelector('#btn-confirm-new');
  const btnCancelNew       = container.querySelector('#btn-cancel-new');
  const srsTargetBar       = container.querySelector('#srs-target-bar');
  const srsTargetPills     = container.querySelector('#srs-target-pills');
  const completedTargets   = new Set();

  function renderSrsTargetBar() {
    if (!practiceWords.length) {
      srsTargetBar.hidden = true;
      return;
    }
    srsTargetBar.hidden = false;
    srsTargetPills.innerHTML = practiceWords
      .map((w) => {
        const clean = String(w || '').trim().toLowerCase();
        const done = completedTargets.has(clean);
        return `<span class="srs-target-pill${done ? ' done' : ''}" data-target-lemma="${escHtml(clean)}">${done ? '✓ ' : ''}${escHtml(clean)}</span>`;
      })
      .join('');
  }
  renderSrsTargetBar();

  function updateSituationLabel() {
    const label = (situationTitle || '').trim() || 'Libre';
    situationLabel.textContent = `${label} · Cambiar`;
  }
  updateSituationLabel();

  btnChangeTopic.addEventListener('click', () => navigate('/temas'));

  function setVoiceState(state, customText = '') {
    voiceStatus.dataset.state = state;
    const labels = {
      off: 'Toca Hablar para conversar',
      listening: 'Tu turno · te escucho',
      thinking: 'Pensando…',
      speaking: 'Háblame está hablando',
      text: 'Modo texto · escribe o toca Hablar',
    };
    liveBannerText.textContent = customText || labels[state] || labels.off;
    if (state !== 'listening') {
      voiceBars?.style.setProperty('--mic-level', '0');
    }
    if (state !== 'listening' && state !== 'warn') {
      idleBarFill.style.width = '0%';
    }
  }

  function syncMicButton() {
    btnMic.classList.toggle('charla-mic-btn--live', live.active && !live.textOnly);
    btnMic.disabled = !!live.starting;
    if (live.active) {
      if (live.textOnly) {
        setBtnIconLabel(btnMic, icon.mic({ size: 22 }), 'Hablar');
      } else {
        setBtnIconLabel(btnMic, icon.stop({ size: 20 }), 'Detener');
      }
      sessionActive = true;
    } else {
      setBtnIconLabel(btnMic, icon.mic({ size: 22 }), 'Hablar');
    }

    if (!live.active) {
      if (live.starting) setVoiceState('thinking', 'Conectando…');
      else setVoiceState('off');
    } else if (live.thinking) setVoiceState('thinking');
    else if (live.speaking) setVoiceState('speaking');
    else if (live.textOnly) setVoiceState('text');
    else setVoiceState('listening');
  }

  function updateMeaningBtn() {
    btnMeaning.classList.toggle('btn-circle--blue', meaningVisible);
    btnMeaning.setAttribute('aria-pressed', meaningVisible ? 'true' : 'false');
    btnMeaning.setAttribute(
      'aria-label',
      meaningVisible ? 'Subtítulos en español activados' : 'Subtítulos en español desactivados'
    );
  }
  updateMeaningBtn();

  btnMeaning.addEventListener('click', () => {
    meaningVisible = !meaningVisible;
    updateMeaningBtn();
    live.setMeaningVisible(meaningVisible);
    container.querySelectorAll('.bubble__subtitle').forEach((el) => {
      el.style.display = meaningVisible ? '' : 'none';
    });
  });

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normLine(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function renderEmptyStateIfNeeded() {
    const existingEmpty = chatScroll.querySelector('.charla-empty');
    const hasBubbles = !!chatScroll.querySelector('.bubble, .system-card');
    if (!hasBubbles && !existingEmpty) {
      const empty = document.createElement('div');
      empty.className = 'charla-empty';
      empty.innerHTML = `
        <div class="charla-empty__hi">Hi!</div>
        <div class="charla-empty__hola">¡Hola!</div>
        <div class="charla-empty__hint">
          Toca <b>Hablar</b> o el teclado para empezar en inglés, español o mezclando los dos.
        </div>
        <div class="charla-empty__actions">
          <button type="button" class="help-starter-pill" data-empty-action="greet">Empezar con saludo</button>
          <button type="button" class="help-starter-pill" data-empty-action="srs" hidden>Repasar palabras</button>
          <button type="button" class="help-starter-pill" data-empty-action="topic">Elegir tema</button>
        </div>
      `;
      const srsBtn = empty.querySelector('[data-empty-action="srs"]');
      empty.querySelector('[data-empty-action="greet"]')?.addEventListener('click', () => {
        ensureAiPermission(() => startLive({ forceGreeting: true, skipMic: true }));
      });
      srsBtn?.addEventListener('click', async () => {
        const vocab = await getAllVocabulary('en');
        const due = pickReviewLemmas(vocab || [], 3);
        if (!due.length) return;
        practiceWords = due;
        renderSrsTargetBar();
        ensureAiPermission(() => startLive({ forceGreeting: true, skipMic: true }));
      });
      getAllVocabulary('en').then((vocab) => {
        if (!srsBtn || !empty.isConnected) return;
        const due = pickReviewLemmas(vocab || [], 3);
        if (due.length) {
          srsBtn.textContent = `Repasar ${due.length} ${due.length === 1 ? 'palabra' : 'palabras'}`;
          srsBtn.hidden = false;
        }
      }).catch(() => {});
      empty.querySelector('[data-empty-action="topic"]')?.addEventListener('click', () => {
        navigate('/temas');
      });
      chatScroll.appendChild(empty);
    } else if (hasBubbles && existingEmpty) {
      existingEmpty.remove();
    }
  }

  function clearEmptyState() {
    chatScroll.querySelector('.charla-empty')?.remove();
  }

  function decorateTappableWords(text) {
    return String(text || '')
      .split(/([\p{L}]+(?:['’-][\p{L}]+)*)/u)
      .map((tok, i) =>
        i % 2 === 1 && tok.length >= 1
          ? `<span class="word-tap">${escHtml(tok)}</span>`
          : escHtml(tok)
      )
      .join('');
  }

  function setTypingBubble(active) {
    const existing = chatScroll.querySelector('[data-typing-bubble="1"]');
    if (!active) {
      existing?.remove();
      return;
    }
    if (existing) return;
    clearEmptyState();
    const div = document.createElement('div');
    div.className = 'bubble bubble--tutor bubble--typing';
    div.dataset.typingBubble = '1';
    div.setAttribute('role', 'status');
    div.setAttribute('aria-label', 'Háblame está pensando');
    div.innerHTML = '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>';
    chatScroll.appendChild(div);
    chatScroll.scrollTop = chatScroll.scrollHeight;
  }

  function renderBubbleToDOM(turn) {
    clearEmptyState();
    const { speaker, text, subtitle, id, _pendingSubtitle } = turn;
    const div = document.createElement('div');
    div.className = `bubble bubble--${speaker} selectable`;
    div.dataset.turnId = id;
    div.innerHTML = `<span class="bubble__text">${decorateTappableWords(text)}</span>`;
    const textSpan = div.querySelector('.bubble__text');
    if (textSpan) textSpan.dataset.rawText = text;
    if (speaker === 'tutor') {
      if (subtitle) {
        const sub = document.createElement('div');
        sub.className = 'bubble__subtitle';
        sub.textContent = subtitle;
        if (!meaningVisible) sub.style.display = 'none';
        div.appendChild(sub);
      } else if (_pendingSubtitle && meaningVisible) {
        const sub = document.createElement('div');
        sub.className = 'bubble__subtitle';
        sub.textContent = 'Traduciendo…';
        sub.dataset.pending = '1';
        div.appendChild(sub);
      }
    }
    chatScroll.appendChild(div);
    chatScroll.scrollTop = chatScroll.scrollHeight;
    return div;
  }

  /**
   * Crea o actualiza una única burbuja por turno, evitando duplicados.
   */
  function upsertBubble(speaker, text, { subtitle, id, final } = {}) {
    if (speaker === 'tutor') setTypingBubble(false);
    clearEmptyState();
    let turnId = id || `${Date.now()}_${speaker}`;

    // Anti-duplicado si el último nodo en DOM es del mismo hablante y mismo texto
    let el = chatScroll.querySelector(`[data-turn-id="${turnId}"]`);
    if (!el && speaker === 'tutor') {
      const allTutorEls = [...chatScroll.querySelectorAll('.bubble--tutor')];
      const lastEl = allTutorEls[allTutorEls.length - 1];
      if (lastEl) {
        const lastTxt = lastEl.querySelector('.bubble__text')?.textContent || '';
        if (normLine(lastTxt) === normLine(text)) {
          el = lastEl;
          turnId = lastEl.dataset.turnId || turnId;
        }
      }
    }

    if (!el) {
      const turn = { id: turnId, speaker, text, subtitle: subtitle || '', timestamp: Date.now() };
      renderBubbleToDOM({ ...turn, _pendingSubtitle: speaker === 'tutor' && !subtitle });
      if (final) {
        history.push(turn);
        persistActiveSession();
      }
      return turnId;
    }

    const textSpan = el.querySelector('.bubble__text');
    if (textSpan.dataset.rawText !== text) {
      textSpan.innerHTML = decorateTappableWords(text);
      textSpan.dataset.rawText = text;
    }

    if (subtitle != null && speaker === 'tutor') {
      let sub = el.querySelector('.bubble__subtitle');
      if (!sub) {
        sub = document.createElement('div');
        sub.className = 'bubble__subtitle';
        el.appendChild(sub);
      }
      sub.textContent = subtitle;
      delete sub.dataset.pending;
      sub.style.display = meaningVisible ? '' : 'none';
    }

    chatScroll.scrollTop = chatScroll.scrollHeight;
    if (final) {
      const existing = history.find((h) => h.id === turnId);
      if (existing) {
        existing.text = text;
        if (subtitle != null) existing.subtitle = subtitle;
      } else {
        history.push({ id: turnId, speaker, text, subtitle: subtitle || '', timestamp: Date.now() });
      }
      persistActiveSession();
    }
    return turnId;
  }

  /** Muestra el chip "+1 palabra · <lemma>", "Memoria ↑ · <lemma>" o "Practicada · <lemma>". */
  function renderWordRewardChip(lemma, { review = false, stability = null, stage = null } = {}) {
    const clean = String(lemma || '').trim().toLowerCase();
    if (!clean) return;
    if (practiceWords.some((w) => w.toLowerCase() === clean)) {
      completedTargets.add(clean);
      renderSrsTargetBar();
    }
    const existing = chatScroll.querySelector(`[data-reward-lemma="${CSS.escape(clean)}"]`);
    if (existing) return;
    const chip = document.createElement('div');
    chip.className = 'word-reward-chip';
    chip.dataset.rewardLemma = clean;
    const daysHint = stability && review ? ` (${Math.max(1, Math.round(stability))}d)` : '';
    if (!review) {
      chip.textContent = `+1 palabra · ${clean}`;
    } else if (stage >= 1) {
      chip.textContent = `Memoria ↑ · ${clean}${daysHint}`;
    } else {
      chip.textContent = `Practicada · ${clean}`;
    }
    chatScroll.appendChild(chip);
    chatScroll.scrollTop = chatScroll.scrollHeight;
  }

  /** Muestra un aviso de sistema (sin fingir que es burbuja hablada por el tutor). */
  function renderSystemCard(message, { id = '', ctaLabel = '', onCta = null, tone = '' } = {}) {
    setTypingBubble(false);
    clearEmptyState();
    const cardId = id || `sys_${Date.now()}`;
    let card = chatScroll.querySelector(`[data-sys-id="${cardId}"]`);
    if (!card) {
      card = document.createElement('div');
      card.dataset.sysId = cardId;
      chatScroll.appendChild(card);
    }
    card.className = `system-card${tone === 'error' ? ' system-card--error' : ''}`;
    card.innerHTML = `
      <span class="system-card__msg">${escHtml(message)}</span>
      ${ctaLabel ? `<button type="button" class="system-card__btn">${escHtml(ctaLabel)}</button>` : ''}
    `;
    if (ctaLabel && typeof onCta === 'function') {
      card.querySelector('.system-card__btn')?.addEventListener('click', onCta);
    }
    chatScroll.scrollTop = chatScroll.scrollHeight;
  }

  async function persistActiveSession() {
    try {
      await setSetting('activeSession', {
        history,
        situation,
        situationTitle,
        sessionActive: live.active || sessionActive,
        sessionStartedAt: sessionStartedAt ?? live.sessionStartedAt ?? null,
        lastUpdated: Date.now(),
      });
    } catch (e) {
      console.warn('Error guardando activeSession:', e);
    }
  }

  // ── Hoja de palabra ──────────────────────────────────────────────────
  const wordSheet = createWordSheet(container, {
    ensureAiPermission,
    getSituationTitle: () => situationTitle,
    syncMicButton,
    onPracticeWord: (word) => {
      if (!practiceWords.some((w) => w.toLowerCase() === word.toLowerCase())) {
        practiceWords = [...practiceWords, word].slice(-4);
      }
      renderSrsTargetBar();
      ensureAiPermission(async () => {
        if (live.active && live.ready) {
          await live.requestPracticeWords([word]);
        } else {
          await startLive({
            skipMic: true,
            skipGreeting: history.length > 0,
            forceGreeting: history.length === 0,
          });
          if (live.ready && history.length > 0) {
            await live.requestPracticeWords([word]);
          }
        }
      });
    },
  });

  chatScroll.addEventListener('click', (e) => {
    const tok = e.target.closest('.word-tap');
    if (!tok) return;
    const word = tok.textContent.trim();
    const sentence = tok.closest('.bubble')?.querySelector('.bubble__text')?.textContent?.trim() ?? '';
    if (!word) return;
    wordSheet.open(word, sentence);
  });

  // ── Permiso de IA ─────────────────────────────────────────────────────
  async function ensureAiPermission(action) {
    const perm = await getSetting('aiPermission');
    if (perm === 'granted') {
      action();
      return;
    }
    pendingActionAfterAiGrant = action;
    aiPermBackdrop.hidden = false;
  }

  btnGrantAi.addEventListener('click', async () => {
    aiPermBackdrop.hidden = true;
    await setSetting('aiPermission', 'granted');
    if (pendingActionAfterAiGrant) {
      const act = pendingActionAfterAiGrant;
      pendingActionAfterAiGrant = null;
      act();
    }
  });
  btnCancelAi.addEventListener('click', () => {
    aiPermBackdrop.hidden = true;
    pendingActionAfterAiGrant = null;
  });

  // ── Control de sesión Live ───────────────────────────────────────────
  async function startLive({
    forceGreeting = false,
    skipGreeting = false,
    historyForLive = null,
    skipMic = false,
  } = {}) {
    const key = await getSetting('apiKey');
    if (!key) {
      renderSystemCard('Necesitas guardar tu clave de Gemini API para conversar.', {
        id: 'sys_nokey',
        ctaLabel: 'Ir a Ajustes',
        onCta: () => navigate('/ajustes'),
      });
      return false;
    }
    chatScroll.querySelector('[data-sys-id="sys_nokey"]')?.remove();

    const hist = Array.isArray(historyForLive) ? historyForLive : history;
    btnMic.disabled = true;
    if (!live.active) {
      setVoiceState('thinking', 'Conectando…');
      if (!hist.length) setTypingBubble(true);
    }
    try {
      await live.start({
        situation,
        situationTitle,
        history: hist,
        practiceWords,
        forceGreeting: skipGreeting ? false : forceGreeting || (!skipMic && hist.length === 0),
        skipGreeting: !!skipGreeting,
        skipMic,
      });
      sessionActive = true;
      await persistActiveSession();
      return live.ready || (await live.waitReady(8000));
    } catch (e) {
      console.warn('startLive falló:', e?.message || e);
      return false;
    } finally {
      btnMic.disabled = false;
      syncMicButton();
    }
  }

  async function stopLive() {
    if (live.active) await live.stop('user');
    sessionActive = false;
    syncMicButton();
    await persistActiveSession();
  }

  // ── Eventos del servicio Live ─────────────────────────────────────────
  function onStarted() {
    sessionActive = true;
    if (!sessionStartedAt) sessionStartedAt = Date.now();
    syncMicButton();
  }
  function onStopped() {
    sessionActive = false;
    sessionStartedAt = null;
    currentTutorBubbleId = null;
    currentUserBubbleId = null;
    voiceBars?.style.setProperty('--mic-level', '0');
    setTypingBubble(false);
    syncMicButton();
    persistActiveSession();
  }
  function onMicLevel(e) {
    const level = Math.max(0, Math.min(1, Number(e.detail?.level) || 0));
    voiceBars?.style.setProperty('--mic-level', level.toFixed(2));
  }
  function onListening(e) {
    if (e.detail?.active) setVoiceState('listening');
    else if (!live.speaking && !live.thinking) setVoiceState(live.active ? 'listening' : 'off');
    syncMicButton();
  }
  function onThinking(e) {
    if (e.detail?.active) {
      setVoiceState('thinking');
      if (!currentTutorBubbleId) setTypingBubble(true);
    } else {
      setTypingBubble(false);
      syncMicButton();
    }
  }
  function onSpeaking(e) {
    if (e.detail?.active) setVoiceState('speaking');
    else if (live.active) setVoiceState('listening');
    syncMicButton();
  }
  function onIdleTick(e) {
    if (!live.active || live.speaking || live.thinking || live.textOnly) return;
    const { idleMs = 0, checkInMs = 15000, closeMs = 30000, reminded = false } = e.detail || {};
    const pct = Math.min(100, Math.max(0, Math.round((idleMs / closeMs) * 100)));
    idleBarFill.style.width = `${pct}%`;

    const preWarnMs = Math.max(10000, checkInMs - 5000); // 10s: aviso previo a los 15s
    if (reminded) {
      const secsLeft = Math.max(1, Math.ceil((closeMs - idleMs) / 1000));
      voiceStatus.dataset.state = 'warn';
      liveBannerText.textContent = `¿Sigues ahí? · pausa en ${secsLeft} s`;
    } else if (idleMs >= preWarnMs) {
      voiceStatus.dataset.state = 'warn';
      liveBannerText.textContent = 'Sin prisa · di algo o toca ? para una ayuda';
    } else {
      voiceStatus.dataset.state = 'listening';
      liveBannerText.textContent = 'Tu turno · te escucho';
    }
  }
  function onTool(e) {
    const { name, result } = e.detail || {};
    if (name === 'guardar_palabra' && result?.ok && result?.lemma) {
      renderWordRewardChip(result.lemma, {
        review: !!result.review,
        stability: result.stability,
        stage: result.stage,
      });
    }
  }

  function onTranscript(e) {
    const { role, full, final, turnId } = e.detail || {};
    if (!full) return;
    if (role === 'tutor') {
      let id = turnId || currentTutorBubbleId;
      if (final) {
        const last = [...history].reverse().find((t) => t.speaker === 'tutor');
        if (last && normLine(last.text) === normLine(full)) {
          id = last.id;
        }
      }
      if (!id) id = `live_t_${Date.now()}`;
      currentTutorBubbleId = id;
      const cached = subtitleCache.get(normLine(full));
      upsertBubble('tutor', full, {
        id,
        subtitle: cached || undefined,
        final: !!final,
      });
      if (final) currentTutorBubbleId = null;
    } else if (role === 'user') {
      if (final) helpPanel.hide();
      if (turnId) currentUserBubbleId = turnId;
      else if (!currentUserBubbleId) currentUserBubbleId = `live_u_${Date.now()}`;
      upsertBubble('user', full, { id: currentUserBubbleId, final: !!final });
      if (final) currentUserBubbleId = null;
    }
  }

  function ensureSubtitleEl(turnId) {
    const el = chatScroll.querySelector(`[data-turn-id="${turnId}"]`);
    if (!el) return null;
    let sub = el.querySelector('.bubble__subtitle');
    if (!sub) {
      sub = document.createElement('div');
      sub.className = 'bubble__subtitle';
      el.appendChild(sub);
    }
    return sub;
  }

  async function onNeedSubtitle(e) {
    const text = e.detail?.text;
    let turnId =
      e.detail?.turnId ||
      [...history].reverse().find((t) => t.speaker === 'tutor' && normLine(t.text) === normLine(text))?.id ||
      [...chatScroll.querySelectorAll('.bubble--tutor')].pop()?.dataset?.turnId;
    if (!text || !turnId) return;
    if ((await getSetting('aiPermission')) !== 'granted') return;

    const key = normLine(text);
    const last = [...history].reverse().find((t) => t.speaker === 'tutor');
    if (last && normLine(last.text) === key) turnId = last.id;

    const cached = subtitleCache.get(key);
    if (cached) {
      upsertBubble('tutor', text, { id: turnId, subtitle: cached, final: true });
      return;
    }

    if (subtitleInFlight.has(key)) return;
    subtitleInFlight.add(key);

    const sub = ensureSubtitleEl(turnId);
    if (sub && meaningVisible) {
      sub.textContent = 'Traduciendo…';
      sub.style.display = '';
      sub.dataset.pending = '1';
    }

    try {
      const { subtitleTranslation } = await apiSubtitle(text);
      if (!subtitleTranslation) {
        if (sub && meaningVisible) {
          delete sub.dataset.pending;
          sub.textContent = 'Sin traducción. Toca para reintentar.';
          sub.style.display = '';
          sub.style.cursor = 'pointer';
          sub.onclick = () => {
            sub.onclick = null;
            sub.style.cursor = '';
            subtitleInFlight.delete(key);
            onNeedSubtitle({ detail: { text, turnId } });
          };
        }
        return;
      }
      subtitleCache.set(key, subtitleTranslation);
      if (!chatScroll.querySelector(`[data-turn-id="${turnId}"]`)) return;
      upsertBubble('tutor', text, { id: turnId, subtitle: subtitleTranslation, final: true });
    } catch (err) {
      console.warn('Subtítulo falló:', err?.message || err);
      if (sub && meaningVisible) {
        delete sub.dataset.pending;
        sub.textContent = 'Sin traducción. Toca para reintentar.';
        sub.style.display = '';
        sub.style.cursor = 'pointer';
        sub.onclick = () => {
          sub.onclick = null;
          sub.style.cursor = '';
          subtitleInFlight.delete(key);
          onNeedSubtitle({ detail: { text, turnId } });
        };
      }
    } finally {
      subtitleInFlight.delete(key);
    }
  }

  function onError(e) {
    setTypingBubble(false);
    const code = e.detail?.code || '';
    const msg = e.detail?.message || 'Error de conexión de voz.';
    if (code === 'NO_KEY' || code === 'NO_PERMISSION') {
      renderSystemCard(msg, {
        id: 'sys_err_auth',
        tone: 'error',
        ctaLabel: 'Ajustes',
        onCta: () => navigate('/ajustes'),
      });
    } else {
      renderSystemCard(msg, {
        id: 'sys_err_conn',
        tone: 'error',
        ctaLabel: 'Reconectar',
        onCta: () => {
          chatScroll.querySelector('[data-sys-id="sys_err_conn"]')?.remove();
          ensureAiPermission(() => startLive({ forceGreeting: history.length === 0 }));
        },
      });
    }
    syncMicButton();
  }

  function onSituation(e) {
    situation = e.detail?.situation ?? situation;
    situationTitle = e.detail?.situationTitle ?? situationTitle;
    updateSituationLabel();
    persistActiveSession();
  }

  live.addEventListener('started', onStarted);
  live.addEventListener('stopped', onStopped);
  live.addEventListener('micLevel', onMicLevel);
  live.addEventListener('listening', onListening);
  live.addEventListener('thinking', onThinking);
  live.addEventListener('speaking', onSpeaking);
  live.addEventListener('idleTick', onIdleTick);
  live.addEventListener('tool', onTool);
  live.addEventListener('transcript', onTranscript);
  live.addEventListener('needSubtitle', onNeedSubtitle);
  live.addEventListener('error', onError);
  live.addEventListener('situation', onSituation);

  // ── Botón Hablar ─────────────────────────────────────────────────────
  btnMic.addEventListener('click', () => {
    if (btnMic.disabled || live.starting) return;
    ensureAiPermission(async () => {
      if (btnMic.disabled || live.starting) return;
      if (live.active) {
        if (live.textOnly) {
          try {
            await live.enableMic();
            syncMicButton();
            setVoiceState('listening');
          } catch (e) {
            console.warn('No se pudo activar el mic:', e?.message || e);
            renderSystemCard('No pude abrir el micrófono. Revisa el permiso del navegador.', {
              id: 'sys_err_mic',
              tone: 'error',
            });
          }
          return;
        }
        await stopLive();
        return;
      }
      await startLive({ forceGreeting: history.length === 0 });
    });
  });

  function syncIdlePause() {
    live.setIdlePaused(!typeRow.hidden || helpPanel.isOpen());
  }

  // ── Botón Escribir y envío de texto ──────────────────────────────────
  btnType.addEventListener('click', () => {
    typeRow.hidden = !typeRow.hidden;
    btnType.classList.toggle('btn-circle-lg--active', !typeRow.hidden);
    if (!typeRow.hidden) {
      textInput.focus();
      chatScroll.scrollTop = chatScroll.scrollHeight;
    }
    syncIdlePause();
  });

  function isQuotaError(err) {
    return /quota|billing|rate.?limit|resource.?exhausted|429/i.test(String(err?.message || err || ''));
  }

  async function sendTypedViaLive(text, historyBefore, { usedHelp = false } = {}) {
    const wasReady = live.ready;
    if (!live.active && !live.starting) {
      const ok = await startLive({
        skipGreeting: true,
        skipMic: true,
        historyForLive: historyBefore,
      });
      if (!ok) return false;
    } else if (live.starting) {
      await live.waitReady(12000);
    }
    if (!(live.active || live.ready)) return false;
    if (!(await live.waitReady(8000))) return false;
    if (!wasReady) await new Promise((r) => setTimeout(r, 300));
    return !!(await live.sendClientText(text, true, { usedHelp }));
  }

  async function processFlashAssessment(userText, assessment) {
    if (!assessment) return;
    try {
      const now = Date.now();
      const tutorLines = history
        .filter((t) => t.speaker === 'tutor')
        .slice(-5)
        .map((t) => ({ text: t.text, at: t.timestamp || now - 10000 }));
      const chips = await live.recordFlashAssessment({
        userText,
        assessment,
        meaningVisible,
        situationTitle,
        practiceWords,
        tutorLines,
      });
      for (const c of chips) {
        renderWordRewardChip(c.lemma, { review: c.review, stability: c.stability, stage: c.stage });
      }
    } catch (e) {
      console.warn('Error procesando assessment Flash:', e);
    }
  }

  async function sendTypedViaFlash(text, historyBefore) {
    let lastErr = null;
    const [rawProfile, rawVocab] = await Promise.all([getProfile('en'), getAllVocabulary('en')]);
    const prof = rawProfile || getDefaultProfile('en');
    const due = getOverdueVocabulary(rawVocab || [], 5).map((v) => v.lemma);
    const currentLevel = Number.isInteger(prof.currentLevel) ? prof.currentLevel : 0;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        setVoiceState('thinking');
        const result = await apiSendTurn({
          situation,
          interests,
          nextGoal: prof.nextTeachingGoal || '',
          vocabularyDue: due,
          practiceWords,
          currentLevel,
          levelFocus: LEVEL_DESCRIPTIONS[currentLevel]?.focus || '',
          levelGuide: LEVEL_DESCRIPTIONS[currentLevel]?.guide || '',
          rememberedFacts: prof.rememberedFacts || [],
          history: (historyBefore || history).slice(-20),
          lastUserTurn: {
            text,
            isSpoken: false,
            subtitlesWereVisible: meaningVisible,
            usedHelp: usedHelpInTurn,
          },
          pacingInstruction: pacingInstruction(prof.pacing || 'suave'),
          enableSearch: Boolean(situation && /recent web search/i.test(situation)),
        });
        const tutorText = (result.tutorSpeech || '').trim();
        if (!tutorText) throw new Error('EMPTY_REPLY');
        const turnId = `flash_${Date.now()}`;
        const key = normLine(tutorText);
        let subtitle = (result.subtitleTranslation || '').trim() || subtitleCache.get(key) || '';
        if (subtitle) subtitleCache.set(key, subtitle);
        upsertBubble('tutor', tutorText, {
          id: turnId,
          subtitle: subtitle || (meaningVisible ? 'Traduciendo…' : ''),
          final: true,
        });
        if (!subtitle && meaningVisible) {
          onNeedSubtitle({ detail: { text: tutorText, turnId } });
        }
        await processFlashAssessment(text, result.assessment);
        usedHelpInTurn = false;
        syncMicButton();
        return true;
      } catch (err) {
        lastErr = err;
        if (err.message === 'NO_KEY' || isQuotaError(err)) break;
      }
    }
    syncMicButton();
    throw lastErr || new Error('FLASH_FAILED');
  }

  async function sendTyped() {
    if (sendingTyped) return;
    const text = textInput.value.trim();
    if (!text) return;

    ensureAiPermission(async () => {
      if (sendingTyped) return;
      sendingTyped = true;
      btnSend.disabled = true;
      textInput.value = '';
      typeRow.hidden = true;
      btnType.classList.remove('btn-circle-lg--active');
      helpPanel.hide();
      syncIdlePause();

      try {
        const historyBefore = history.slice();
        upsertBubble('user', text, { id: `typed_${Date.now()}`, final: true });
        setTypingBubble(true);
        sessionActive = true;
        if (!sessionStartedAt) sessionStartedAt = Date.now();
        persistActiveSession();

        try {
          if (await sendTypedViaLive(text, historyBefore, { usedHelp: usedHelpInTurn })) {
            usedHelpInTurn = false;
            syncMicButton();
            return;
          }
        } catch (e) {
          console.warn('Live texto falló:', e?.message || e);
        }

        try {
          await sendTypedViaFlash(text, historyBefore);
        } catch (err) {
          setTypingBubble(false);
          const noKey = err?.message === 'NO_KEY';
          const quota = isQuotaError(err);
          renderSystemCard(
            noKey
              ? 'No tienes una clave de API guardada. Ve a Ajustes para añadirla.'
              : quota
                ? 'Se agotó la cuota de texto (Flash). Toca Hablar para usar voz en directo.'
                : 'No pude responder ahora. Inténtalo de nuevo o toca Hablar.',
            {
              id: 'sys_err_send',
              tone: 'error',
              ctaLabel: noKey ? 'Ajustes' : 'Hablar',
              onCta: () => {
                if (noKey) navigate('/ajustes');
                else btnMic.click();
              },
            }
          );
        }
      } finally {
        sendingTyped = false;
        btnSend.disabled = false;
      }
    });
  }

  btnSend.addEventListener('click', sendTyped);
  textInput.addEventListener('input', syncIdlePause);
  textInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      btnSend.click();
    }
  });

  // ── Panel inline "UNA AYUDA" ─────────────────────────────────────────
  const helpPanel = createHelpPanel(container, {
    getLastTutorLine: () => {
      const lastTutor = [...history].reverse().find((t) => t.speaker === 'tutor');
      return lastTutor?.text || 'What do you usually do to relax after a long day?';
    },
    isMeaningVisible: () => meaningVisible,
    onUsedHelp: () => {
      usedHelpInTurn = true;
      live.markUsedHelp();
      live.setGentlePace();
      getProfile('en')
        .then((p) => {
          if (p && p.pacing !== 'suave') return putProfile({ ...p, pacing: 'suave' });
        })
        .catch(() => {});
    },
    onToggle: syncIdlePause,
    onSelectStarter: (prefix) => {
      typeRow.hidden = false;
      btnType.classList.add('btn-circle-lg--active');
      textInput.value = prefix;
      textInput.focus();
      textInput.setSelectionRange(prefix.length, prefix.length);
      helpPanel.hide();
      syncIdlePause();
    },
    scrollToBottom: () => { chatScroll.scrollTop = chatScroll.scrollHeight; },
  });

  // ── Botón Nueva charla (+) ───────────────────────────────────────────
  btnNew.addEventListener('click', () => {
    confirmNewBackdrop.hidden = false;
  });
  btnCancelNew.addEventListener('click', () => {
    confirmNewBackdrop.hidden = true;
  });
  confirmNewBackdrop.addEventListener('click', (e) => {
    if (e.target === confirmNewBackdrop) confirmNewBackdrop.hidden = true;
  });
  btnConfirmNew.addEventListener('click', async () => {
    confirmNewBackdrop.hidden = true;
    helpPanel.hide();
    if (history.length > 1) {
      await saveSession({ createdAt: Date.now(), turns: history.slice(-100) });
    }
    history = [];
    practiceWords = [];
    completedTargets.clear();
    renderSrsTargetBar();
    chatScroll.innerHTML = '';
    currentTutorBubbleId = null;
    currentUserBubbleId = null;
    sessionActive = false;
    sessionStartedAt = null;
    try { sessionStorage.removeItem('hablame_situation'); } catch (_) {}
    if (live.active) await live.stop('new_chat');
    await setSetting('activeSession', null);
    renderEmptyStateIfNeeded();
    syncMicButton();
  });

  // ── Restaurar historial visible (sin auto-conectar mic en recarga) ───
  const savedActive = await getSetting('activeSession');
  const wasVoiceActive = live.active && !live.textOnly;

  if (hasNewTopic && live.active) {
    await live.stop('topic_change');
  }

  if (hasNewTopic && savedActive?.history?.length >= 1) {
    if (savedActive.history.length > 1) {
      await saveSession({ createdAt: Date.now(), turns: savedActive.history.slice(-100) });
    }
    await setSetting('activeSession', null);
    history = [];
    sessionStartedAt = null;
  } else if (!hasNewTopic && savedActive && Array.isArray(savedActive.history) && savedActive.history.length) {
    history = savedActive.history;
    situation = savedActive.situation || situation;
    situationTitle = savedActive.situationTitle || situationTitle;
    sessionStartedAt = savedActive.sessionStartedAt ?? live.sessionStartedAt ?? null;
    updateSituationLabel();
    for (const turn of history) renderBubbleToDOM(turn);
    sessionActive = !!savedActive.sessionActive;
  }

  // Si Live sigue activo (navegación interna), sincronizar
  if (live.active) {
    sessionActive = true;
    if (!sessionStartedAt) sessionStartedAt = live.sessionStartedAt ?? Date.now();
    const sit = live.situation;
    if (sit.situationTitle) {
      situation = sit.situation;
      situationTitle = sit.situationTitle;
      updateSituationLabel();
    }
    if (practiceWords.length && live.ready) {
      live.requestPracticeWords(practiceWords);
    }
  }

  renderEmptyStateIfNeeded();

  const hasKey = !!(await getSetting('apiKey'));
  if (!hasKey && !history.length) {
    renderSystemCard('Configura tu clave de Gemini API en Ajustes para empezar a hablar.', {
      id: 'sys_nokey',
      ctaLabel: 'Ir a Ajustes',
      onCta: () => navigate('/ajustes'),
    });
  } else if (hasNewTopic || practiceWords.length) {
    ensureAiPermission(async () => {
      await startLive({
        forceGreeting: history.length === 0,
        skipGreeting: history.length > 0,
        skipMic: !wasVoiceActive,
      });
      if (live.ready && history.length > 0 && practiceWords.length) {
        await live.requestPracticeWords(practiceWords);
      }
    });
  }

  syncMicButton();
  live.setMeaningVisible(meaningVisible);

  // ── Temporizador Pomodoro discreto ────────────────────────────────────
  let peekingPomoTime = false;
  const RING_CIRCUMFERENCE = 125.66;

  function openPomodoroSheet() {
    peekingPomoTime = false;
    pomoBackdrop.hidden = false;
    pomodoro.setSheetOpen(true);
    syncPomodoroUi(pomodoro.getSnapshot());
  }
  function closePomodoroSheet() {
    peekingPomoTime = false;
    pomoBackdrop.hidden = true;
    pomodoro.setSheetOpen(false);
  }

  function syncPomodoroUi(snap) {
    if (!snap) return;
    const { phase, paused, progress, formatted, config } = snap;
    const isRunningOrPaused = phase === 'focus' || phase === 'break';
    const isDone = phase === 'done_focus' || phase === 'done_break';
    const showRingClock = isRunningOrPaused && !config.hideTime;
    const showQuietDot = isRunningOrPaused && config.hideTime;

    btnPomodoro.dataset.phase = phase;
    btnPomodoro.dataset.paused = paused ? '1' : '0';
    btnPomodoro.setAttribute('aria-pressed', isRunningOrPaused ? 'true' : 'false');
    btnPomodoro.setAttribute(
      'aria-label',
      isRunningOrPaused
        ? config.hideTime
          ? 'Pomodoro en curso (tiempo oculto)'
          : `Pomodoro ${phase === 'break' ? 'descanso' : 'enfoque'}: ${formatted}`
        : 'Temporizador Pomodoro'
    );

    pomoRingSvg.hidden = !showRingClock;
    pomoTimeEl.hidden = !showRingClock;
    pomoIconEl.hidden = showRingClock;
    pomoDotEl.hidden = !showQuietDot;
    if (showRingClock) {
      pomoTimeEl.textContent = formatted;
      const offset = RING_CIRCUMFERENCE * (1 - progress);
      pomoRingFg.style.strokeDashoffset = offset.toFixed(2);
    }

    pomoFocusPills.forEach((p) => {
      p.classList.toggle('active', parseInt(p.dataset.min, 10) === config.focusMin);
    });
    btnPomoHide.setAttribute('aria-checked', config.hideTime ? 'true' : 'false');
    btnPomoStopMic.setAttribute('aria-checked', config.stopMicOnEnd ? 'true' : 'false');

    pomoDurationWrap.hidden = isRunningOrPaused || phase === 'done_focus';
    pomoStatusBox.hidden = phase === 'idle';
    if (isRunningOrPaused) {
      pomoPhaseLabel.dataset.phase = phase;
      pomoPhaseLabel.textContent = paused
        ? 'En pausa'
        : phase === 'break'
          ? 'Descanso en curso'
          : 'Enfoque en curso';
      const hideReadout = config.hideTime && !peekingPomoTime;
      pomoReadout.dataset.hidden = hideReadout ? '1' : '0';
      pomoReadout.textContent = hideReadout ? 'Tiempo oculto · corriendo sin presión' : formatted;
      btnPomoPeek.hidden = !(config.hideTime && !peekingPomoTime);
    } else if (isDone) {
      pomoPhaseLabel.dataset.phase = phase === 'done_break' ? 'break' : 'focus';
      pomoPhaseLabel.textContent = phase === 'done_break' ? 'Descanso terminado' : '¡Bloque completado!';
      pomoReadout.dataset.hidden = '0';
      pomoReadout.textContent = phase === 'done_break' ? `${config.breakMin} min listos` : `${config.focusMin} min de enfoque`;
      btnPomoPeek.hidden = true;
    }

    btnPomoStart.hidden = !(phase === 'idle' || phase === 'done_break');
    btnPomoStart.textContent = phase === 'done_break' ? 'Nuevo bloque' : 'Iniciar Pomodoro';
    btnPomoBreak.hidden = phase !== 'done_focus';
    btnPomoBreak.textContent = `Descanso (${config.breakMin} min)`;
    btnPomoPause.hidden = !isRunningOrPaused;
    btnPomoPause.textContent = paused ? 'Reanudar' : 'Pausar';
    pomoRunningRow.hidden = !isRunningOrPaused;
    btnPomoPlus5Done.hidden = phase !== 'done_focus';
    btnPomoDoneClose.hidden = !isDone;
    btnPomoDoneClose.textContent = phase === 'done_focus' ? 'Seguir libre' : 'Cerrar';
    btnPomoClose.hidden = isDone;
  }

  function onPomodoroChange(e) {
    syncPomodoroUi(e.detail || pomodoro.getSnapshot());
  }

  function onPomodoroComplete(e) {
    const detail = e.detail || {};
    if (detail.phase === 'focus') {
      if (detail.stopMicOnEnd && live.active && !live.textOnly) {
        live.stop('limit');
      }
      renderSystemCard(`Bloque de ${detail.focusMin} min completado.`, {
        id: 'sys_pomo_done',
        ctaLabel: 'Abrir Pomodoro',
        onCta: openPomodoroSheet,
      });
    } else if (detail.phase === 'break') {
      renderSystemCard(`Descanso de ${detail.breakMin} min terminado. ¿Listo para otro bloque?`, {
        id: 'sys_pomo_break_done',
        ctaLabel: 'Abrir Pomodoro',
        onCta: openPomodoroSheet,
      });
    }
    syncPomodoroUi(pomodoro.getSnapshot());
  }

  btnPomodoro.addEventListener('click', openPomodoroSheet);
  btnPomoClose.addEventListener('click', closePomodoroSheet);
  pomoBackdrop.addEventListener('click', (e) => {
    if (e.target === pomoBackdrop) closePomodoroSheet();
  });
  btnPomoPeek.addEventListener('click', () => {
    peekingPomoTime = true;
    syncPomodoroUi(pomodoro.getSnapshot());
  });
  pomoFocusPills.forEach((p) => {
    p.addEventListener('click', () => {
      pomodoro.updateConfig({ focusMin: parseInt(p.dataset.min, 10) });
    });
  });
  btnPomoHide.addEventListener('click', () => {
    const cur = pomodoro.getSnapshot().config.hideTime;
    peekingPomoTime = false;
    pomodoro.updateConfig({ hideTime: !cur });
  });
  btnPomoStopMic.addEventListener('click', () => {
    const cur = pomodoro.getSnapshot().config.stopMicOnEnd;
    pomodoro.updateConfig({ stopMicOnEnd: !cur });
  });
  btnPomoStart.addEventListener('click', () => {
    chatScroll.querySelector('[data-sys-id="sys_pomo_done"]')?.remove();
    chatScroll.querySelector('[data-sys-id="sys_pomo_break_done"]')?.remove();
    pomodoro.startFocus();
    closePomodoroSheet();
  });
  btnPomoBreak.addEventListener('click', () => {
    chatScroll.querySelector('[data-sys-id="sys_pomo_done"]')?.remove();
    pomodoro.startBreak();
    closePomodoroSheet();
  });
  btnPomoPause.addEventListener('click', () => {
    const snap = pomodoro.getSnapshot();
    if (snap.paused) pomodoro.resume();
    else pomodoro.pause();
  });
  btnPomoPlus5.addEventListener('click', () => {
    pomodoro.addMinutes(5);
  });
  btnPomoPlus5Done.addEventListener('click', () => {
    chatScroll.querySelector('[data-sys-id="sys_pomo_done"]')?.remove();
    pomodoro.addMinutes(5);
    closePomodoroSheet();
  });
  btnPomoStop.addEventListener('click', () => {
    pomodoro.stop();
    closePomodoroSheet();
  });
  btnPomoDoneClose.addEventListener('click', () => {
    pomodoro.stop();
    closePomodoroSheet();
  });

  pomodoro.addEventListener('change', onPomodoroChange);
  pomodoro.addEventListener('complete', onPomodoroComplete);
  await pomodoro.loadConfig();
  syncPomodoroUi(pomodoro.getSnapshot());

  // Unmount: NO matar Live ni Pomodoro; solo desuscribir eventos de vista
  return () => {
    live.setIdlePaused(false);
    live.removeEventListener('started', onStarted);
    live.removeEventListener('stopped', onStopped);
    live.removeEventListener('micLevel', onMicLevel);
    live.removeEventListener('listening', onListening);
    live.removeEventListener('thinking', onThinking);
    live.removeEventListener('speaking', onSpeaking);
    live.removeEventListener('idleTick', onIdleTick);
    live.removeEventListener('tool', onTool);
    live.removeEventListener('transcript', onTranscript);
    live.removeEventListener('needSubtitle', onNeedSubtitle);
    live.removeEventListener('error', onError);
    live.removeEventListener('situation', onSituation);
    pomodoro.removeEventListener('change', onPomodoroChange);
    pomodoro.removeEventListener('complete', onPomodoroComplete);
    pomodoro.setSheetOpen(false);
    pomoBackdrop.hidden = true;
    wordSheet.destroy();
    aiPermBackdrop.hidden = true;
    confirmNewBackdrop.hidden = true;
  };
}
