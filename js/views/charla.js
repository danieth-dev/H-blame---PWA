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
  putVocabBatch,
} from '../db.js?v=38';
import {
  apiSendTurn,
  apiRequestHelp,
  apiExplainWord,
  apiSubtitle,
  clearExplainCache,
  deriveQuickStarters,
} from '../gemini.js?v=38';
import { pacingInstruction, acceptWords } from '../learning.js?v=38';
import {
  getDefaultProfile,
  applyProfileTurn,
  applyVocabularyUsage,
  getOverdueVocabulary,
  detectUsedVocabularyInTurn,
  LEVEL_DESCRIPTIONS,
} from '../pedagogy.js?v=38';
import { live } from '../live.js?v=38';
import { pronounceWithLive } from '../live-pronounce.js?v=38';
import { speakWordBrowser } from '../tts.js?v=38';
import { icon, setBtnIconLabel } from '../icons.js?v=38';

export async function mountCharla(container, { navigate }) {
  let history = [];
  let situation = '';
  let situationTitle = '';
  let meaningVisible = true;
  let sessionActive = false;
  let pendingActionAfterAiGrant = null;
  let interests = (await getSetting('interests')) ?? '';
  let practiceWords = [];
  let currentTutorBubbleId = null;
  let currentUserBubbleId = null;
  let usedHelpInTurn = false;
  const subtitleInFlight = new Set();
  const subtitleCache = new Map();
  let sheetWord = '';
  let sheetSentence = '';
  let sheetPhonetic = '';
  let sheetSpanishPron = '';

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
      <!-- Sub-barra superior: Situación · Cambiar | ES | + -->
      <div class="charla-topbar">
        <button id="btn-change-topic" type="button" class="charla-topic-btn" aria-label="Cambiar situación">
          ${icon.pin({ size: 20 })}
          <span id="situation-label">Libre · Cambiar</span>
        </button>
        <span style="flex:1"></span>
        <button
          id="btn-meaning"
          type="button"
          class="btn-circle btn-circle--active"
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
        <div id="srs-target-pills" style="display:flex;gap:6px;flex-wrap:wrap"></div>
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
            placeholder="Responde en inglés, español o mezclado…"
            aria-label="Respuesta escrita"
          />
          <button id="btn-send" class="btn btn-gold" type="button" style="height:50px;padding:0 20px;font-size:16px;flex-shrink:0">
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
          <div style="flex:1;min-width:0">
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
          <button id="word-sheet-practice" class="btn btn-gold btn-full" type="button" style="height:56px;border-radius:28px;font-size:17px">
            Quiero practicarla en la charla
          </button>
          <button id="word-sheet-retry" class="btn btn-secondary btn-full" type="button" hidden style="height:48px;border-radius:24px;font-size:16px">
            Reintentar explicación
          </button>
          <button id="word-sheet-close" class="btn btn-secondary btn-full" type="button" style="height:48px;border-radius:24px;font-size:17px">
            Cerrar
          </button>
        </div>
      </div>
    </div>

    <!-- Bottom Sheet: Permiso de IA -->
    <div id="ai-perm-backdrop" class="sheet-backdrop" hidden>
      <div class="sheet" role="dialog" aria-labelledby="ai-perm-title">
        <span class="sheet__handle"></span>
        <h3 id="ai-perm-title" style="font-size:20px;font-weight:800">Permiso para conversar</h3>
        <p style="font-size:16px;line-height:1.45;color:var(--muted)">
          Háblame necesita enviar tu voz o texto a Gemini API para generar las respuestas en inglés.
        </p>
        <p style="font-size:14px;color:var(--muted)">
          Los datos van directo a Google Gemini con tu clave. Puedes cambiar el permiso en Ajustes.
        </p>
        <div class="word-sheet__actions">
          <button id="btn-grant-ai" class="btn btn-gold btn-full" type="button" style="height:54px;border-radius:27px">
            Permitir y continuar
          </button>
          <button id="btn-cancel-ai" class="btn btn-secondary btn-full" type="button" style="height:48px;border-radius:24px">
            Ahora no
          </button>
        </div>
      </div>
    </div>

    <!-- Bottom Sheet: Confirmar Nueva charla -->
    <div id="confirm-new-backdrop" class="sheet-backdrop" hidden>
      <div class="sheet" role="dialog" aria-labelledby="confirm-new-title">
        <span class="sheet__handle"></span>
        <h3 id="confirm-new-title" style="font-size:20px;font-weight:800">¿Nueva charla?</h3>
        <p style="font-size:16px;line-height:1.45;color:var(--muted)">
          Se limpia la conversación en pantalla. Tus palabras y tu progreso se quedan guardados.
        </p>
        <div class="word-sheet__actions">
          <button id="btn-confirm-new" class="btn btn-gold btn-full" type="button" style="height:54px;border-radius:27px">
            Empezar de nuevo
          </button>
          <button id="btn-cancel-new" class="btn btn-secondary btn-full" type="button" style="height:48px;border-radius:24px">
            Cancelar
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
  const btnHelp            = container.querySelector('#btn-help');
  const btnNew             = container.querySelector('#btn-new');
  const textInput          = container.querySelector('#text-input');
  const typeRow            = container.querySelector('#type-row');
  const situationLabel     = container.querySelector('#situation-label');
  const btnChangeTopic     = container.querySelector('#btn-change-topic');
  const voiceStatus        = container.querySelector('#voice-status');
  const liveBannerText     = container.querySelector('#live-banner-text');
  const idleBarFill        = container.querySelector('#idle-bar-fill');
  const helpCard           = container.querySelector('#help-card');
  const helpClose          = container.querySelector('#help-card-close');
  const helpSimpleText     = container.querySelector('#help-simple-text');
  const helpSimpleSub      = container.querySelector('#help-simple-sub');
  const helpStarters       = container.querySelector('#help-starters');
  const wordBackdrop       = container.querySelector('#word-sheet-backdrop');
  const wordTitle          = container.querySelector('#word-sheet-title');
  const wordMeta           = container.querySelector('#word-sheet-meta');
  const wordBody           = container.querySelector('#word-sheet-body');
  const wordExample        = container.querySelector('#word-sheet-example');
  const wordPractice       = container.querySelector('#word-sheet-practice');
  const wordClose          = container.querySelector('#word-sheet-close');
  const wordSpeak          = container.querySelector('#word-sheet-speak');
  const wordRetry          = container.querySelector('#word-sheet-retry');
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
    voiceStatus.dataset.state = state === 'text' ? 'listening' : state;
    const labels = {
      off: 'Toca Hablar para conversar',
      listening: 'Tu turno · te escucho',
      thinking: 'Pensando…',
      speaking: 'Háblame está hablando',
      text: 'Modo texto · escribe o toca Hablar',
    };
    liveBannerText.textContent = customText || labels[state] || labels.off;
    if (state === 'listening') {
      if (!idleBarFill.style.width || idleBarFill.style.width === '0%') {
        idleBarFill.style.width = '40%';
      }
    } else {
      idleBarFill.style.width = '0%';
    }
  }

  function syncMicButton() {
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

    if (!live.active) setVoiceState('off');
    else if (live.thinking) setVoiceState('thinking');
    else if (live.speaking) setVoiceState('speaking');
    else if (live.textOnly) setVoiceState('text');
    else setVoiceState('listening');
  }

  function updateMeaningBtn() {
    btnMeaning.classList.toggle('btn-circle--active', meaningVisible);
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
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:8px">
          <button type="button" class="starter-pill" data-empty-action="greet">Empezar con saludo</button>
          <button type="button" class="starter-pill" data-empty-action="srs">Repasar 3 palabras</button>
          <button type="button" class="starter-pill" data-empty-action="topic">Elegir tema</button>
        </div>
      `;
      empty.querySelector('[data-empty-action="greet"]')?.addEventListener('click', () => {
        ensureAiPermission(() => startLive({ forceGreeting: true }));
      });
      empty.querySelector('[data-empty-action="srs"]')?.addEventListener('click', async () => {
        const vocab = await getAllVocabulary('en');
        const due = getOverdueVocabulary(vocab || [], 3).map((v) => v.lemma);
        practiceWords = due.length ? due : ['fun', 'although', 'dream'];
        renderSrsTargetBar();
        ensureAiPermission(() => startLive({ forceGreeting: true }));
      });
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
      .split(/\b/)
      .map((tok) =>
        /[A-Za-z]{2,}/.test(tok)
          ? `<span class="word-tap">${escHtml(tok)}</span>`
          : escHtml(tok)
      )
      .join('');
  }

  function renderBubbleToDOM(turn) {
    clearEmptyState();
    const { speaker, text, subtitle, id } = turn;
    const div = document.createElement('div');
    div.className = `bubble bubble--${speaker} selectable`;
    div.dataset.turnId = id;
    if (speaker === 'tutor') {
      div.innerHTML = `<span class="bubble__text">${decorateTappableWords(text)}</span>`;
      if (subtitle) {
        const sub = document.createElement('div');
        sub.className = 'bubble__subtitle';
        sub.textContent = subtitle;
        if (!meaningVisible) sub.style.display = 'none';
        div.appendChild(sub);
      }
    } else {
      div.innerHTML = `<span class="bubble__text">${escHtml(text)}</span>`;
    }
    chatScroll.appendChild(div);
    chatScroll.scrollTop = chatScroll.scrollHeight;
    return div;
  }

  /**
   * Crea o actualiza una única burbuja por turno, evitando duplicados.
   */
  function upsertBubble(speaker, text, { subtitle, id, final } = {}) {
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
      renderBubbleToDOM(turn);
      if (final) {
        history.push(turn);
        persistActiveSession();
      }
      return turnId;
    }

    const textSpan = el.querySelector('.bubble__text');
    if (speaker === 'tutor') {
      textSpan.innerHTML = decorateTappableWords(text);
    } else {
      textSpan.textContent = text;
    }

    if (subtitle != null && speaker === 'tutor') {
      let sub = el.querySelector('.bubble__subtitle');
      if (!sub) {
        sub = document.createElement('div');
        sub.className = 'bubble__subtitle';
        el.appendChild(sub);
      }
      sub.textContent = subtitle;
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

  /** Muestra el chip "+1 palabra · <lemma>" o "Memoria ↑ · <lemma>" debajo del turno del usuario. */
  function renderWordRewardChip(lemma, { review = false, stability = null } = {}) {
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
    chip.textContent = review ? `Memoria ↑ · ${clean}${daysHint}` : `+1 palabra · ${clean}`;
    chatScroll.appendChild(chip);
    chatScroll.scrollTop = chatScroll.scrollHeight;
  }

  /** Muestra un aviso de sistema (sin fingir que es burbuja hablada por el tutor). */
  function renderSystemCard(message, { id = '', ctaLabel = '', onCta = null } = {}) {
    clearEmptyState();
    const cardId = id || `sys_${Date.now()}`;
    let card = chatScroll.querySelector(`[data-sys-id="${cardId}"]`);
    if (!card) {
      card = document.createElement('div');
      card.className = 'system-card';
      card.dataset.sysId = cardId;
      chatScroll.appendChild(card);
    }
    card.innerHTML = `
      <span style="flex:1;line-height:1.4">${escHtml(message)}</span>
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
        lastUpdated: Date.now(),
      });
    } catch (e) {
      console.warn('Error guardando activeSession:', e);
    }
  }

  // ── Hoja de palabra ──────────────────────────────────────────────────
  async function loadWordExplain({ force = false } = {}) {
    const word = sheetWord;
    const sentence = sheetSentence;
    if (!word) return;
    wordMeta.textContent = '…';
    wordBody.textContent = 'Buscando significado…';
    wordExample.textContent = '';
    wordRetry.hidden = true;
    try {
      const result = await apiExplainWord({ word, sentence, force });
      sheetWord = result.word || word;
      sheetPhonetic = result.phonetic || `/${sheetWord.toLowerCase()}/`;
      sheetSpanishPron = result.spanishPronunciation || '';
      wordTitle.textContent = sheetWord;
      wordSpeak.setAttribute('aria-label', `Escuchar ${sheetWord}`);
      const pos = result.partOfSpeech || 'palabra';
      const pronHint = sheetSpanishPron ? ` · «${sheetSpanishPron}»` : '';
      wordMeta.textContent = `${sheetPhonetic}${pronHint} · ${pos}`;
      wordBody.textContent = result.contextualExplanation || '';
      wordExample.textContent = result.exampleUsage || '';
      wordRetry.hidden = !result.offline;
    } catch (err) {
      console.warn('Explicar palabra falló:', err?.message || err);
      wordMeta.textContent = `/${word.toLowerCase()}/`;
      wordBody.textContent =
        err?.message === 'NO_KEY'
          ? 'No hay clave de API configurada. Ve a Ajustes para añadirla.'
          : 'No pude consultar el significado ahora.';
      wordExample.textContent = '';
      wordRetry.hidden = err?.message === 'NO_KEY';
    }
  }

  chatScroll.addEventListener('click', async (e) => {
    const tok = e.target.closest('.word-tap');
    if (!tok) return;
    const word = tok.textContent.trim();
    const sentence = tok.closest('.bubble')?.querySelector('.bubble__text')?.textContent?.trim() ?? '';
    if (!word || word.length < 2) return;
    sheetWord = word;
    sheetSentence = sentence;
    wordTitle.textContent = word;
    wordSpeak.disabled = false;
    wordBackdrop.hidden = false;
    await loadWordExplain({ force: false });
  });

  wordRetry.addEventListener('click', async () => {
    clearExplainCache(sheetWord, sheetSentence);
    await loadWordExplain({ force: true });
  });

  wordSpeak.addEventListener('click', async () => {
    const word = sheetWord || wordTitle.textContent.trim();
    if (!word) return;
    ensureAiPermission(async () => {
      wordSpeak.disabled = true;
      wordSpeak.setAttribute('aria-busy', 'true');
      try {
        let ok = false;
        try {
          ok = await pronounceWithLive(word);
        } catch (e) {
          console.warn('Live pronounce:', e?.message || e);
        }
        if (!ok) await speakWordBrowser(word);
      } finally {
        wordSpeak.disabled = false;
        wordSpeak.removeAttribute('aria-busy');
        syncMicButton();
      }
    });
  });

  wordPractice.addEventListener('click', async () => {
    const word = (sheetWord || wordTitle.textContent || '').trim();
    const meaningSnap = (wordBody.textContent || '').trim().slice(0, 120);
    const quoteSnap = (wordExample.textContent || sheetSentence || '').trim().slice(0, 140);
    wordBackdrop.hidden = true;
    if (!word) return;
    if (!practiceWords.some((w) => w.toLowerCase() === word.toLowerCase())) {
      practiceWords = [...practiceWords, word].slice(-4);
    }
    renderSrsTargetBar();

    // Si aún no está en la libreta SRS, registrarla en Etapa 0 (Nueva / codificación inicial)
    try {
      const currentVocab = await getAllVocabulary('en');
      const exists = currentVocab.some((v) => String(v.lemma || '').toLowerCase() === word.toLowerCase());
      if (!exists && meaningSnap) {
        const nextList = applyVocabularyUsage(
          'en',
          currentVocab,
          {
            lemma: word.toLowerCase(),
            heardForm: word,
            quote: quoteSnap || word,
            meaning: meaningSnap,
            phonetic: sheetPhonetic,
            spanishPronunciation: sheetSpanishPron,
          },
          false,
          situationTitle || 'general',
          false
        );
        await putVocabBatch(nextList);
      }
    } catch (_) {}

    ensureAiPermission(async () => {
      if (live.active && live.ready) {
        await live.requestPracticeWords([word]);
      } else {
        await startLive({ forceGreeting: history.length === 0 });
        if (live.ready && history.length > 0) {
          await live.requestPracticeWords([word]);
        }
      }
    });
  });

  wordClose.addEventListener('click', () => {
    wordBackdrop.hidden = true;
  });
  wordBackdrop.addEventListener('click', (e) => {
    if (e.target === wordBackdrop) wordBackdrop.hidden = true;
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
    try {
      await live.start({
        situation,
        situationTitle,
        history: hist,
        practiceWords,
        forceGreeting: skipGreeting || skipMic ? false : forceGreeting || hist.length === 0,
        skipGreeting: skipGreeting || skipMic,
        skipMic,
      });
      sessionActive = true;
      syncMicButton();
      await persistActiveSession();
      return live.ready || (await live.waitReady(8000));
    } catch (e) {
      syncMicButton();
      console.warn('startLive falló:', e?.message || e);
      return false;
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
    syncMicButton();
  }
  function onStopped() {
    sessionActive = false;
    currentTutorBubbleId = null;
    currentUserBubbleId = null;
    syncMicButton();
    persistActiveSession();
  }
  function onListening(e) {
    if (e.detail?.active) setVoiceState('listening');
    else if (!live.speaking && !live.thinking) setVoiceState(live.active ? 'listening' : 'off');
    syncMicButton();
  }
  function onThinking(e) {
    if (e.detail?.active) setVoiceState('thinking');
    else syncMicButton();
  }
  function onSpeaking(e) {
    if (e.detail?.active) setVoiceState('speaking');
    else if (live.active) setVoiceState('listening');
    syncMicButton();
  }
  function onIdleTick(e) {
    if (!live.active || live.speaking || live.thinking || live.textOnly) return;
    const { idleMs = 0, checkInMs = 15000, closeMs = 30000, reminded = false } = e.detail || {};
    const pct = Math.min(100, Math.max(18, Math.round((idleMs / closeMs) * 100)));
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
      helpCard.hidden = true;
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
    const code = e.detail?.code || '';
    const msg = e.detail?.message || 'Error de conexión de voz.';
    if (code === 'NO_KEY' || code === 'NO_PERMISSION') {
      renderSystemCard(msg, {
        id: 'sys_err_auth',
        ctaLabel: 'Ajustes',
        onCta: () => navigate('/ajustes'),
      });
    } else {
      renderSystemCard(msg, {
        id: 'sys_err_conn',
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
    ensureAiPermission(async () => {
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

  // ── Botón Escribir y envío de texto ──────────────────────────────────
  btnType.addEventListener('click', () => {
    typeRow.hidden = !typeRow.hidden;
    btnType.classList.toggle('btn-circle-lg--active', !typeRow.hidden);
    if (!typeRow.hidden) textInput.focus();
  });

  function isQuotaError(err) {
    return /quota|billing|rate.?limit|resource.?exhausted|429/i.test(String(err?.message || err || ''));
  }

  async function sendTypedViaLive(text, historyBefore) {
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
    await new Promise((r) => setTimeout(r, 300));
    return !!(await live.sendClientText(text, true));
  }

  async function processFlashAssessment(userText, assessment) {
    if (!assessment) return;
    try {
      const [rawProfile, rawVocab] = await Promise.all([
        getProfile('en'),
        getAllVocabulary('en'),
      ]);
      let profile = rawProfile || getDefaultProfile('en');
      let vocabList = rawVocab || [];
      const now = Date.now();
      const tutorLines = history
        .filter((t) => t.speaker === 'tutor')
        .slice(-5)
        .map((t) => ({ text: t.text, at: t.timestamp || now - 10000 }));

      const rawAssessmentWords = Array.isArray(assessment.words) ? [...assessment.words] : [];
      // Añadir detección determinística de palabras SRS / practiceWords usadas en el texto
      const detectedSrs = detectUsedVocabularyInTurn(userText, vocabList, practiceWords);
      for (const d of detectedSrs) {
        if (!rawAssessmentWords.some((w) => String(w.lemma || '').toLowerCase() === d.lemma)) {
          rawAssessmentWords.push({
            lemma: d.lemma,
            form: d.form,
            quote: d.quote,
            meaning: d.meaning,
            confidence: 0.95,
            language: 'en',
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
          languageId: 'en',
        });
        for (const w of accepted) {
          const existedBefore = vocabList.some(
            (v) => String(v.lemma || '').toLowerCase() === w.lemma.toLowerCase()
          );
          vocabList = applyVocabularyUsage(
            'en',
            vocabList,
            { lemma: w.lemma, heardForm: w.form, quote: w.quote, meaning: w.meaning },
            w.kind === 'independent',
            situationTitle || 'general',
            w.kind === 'lapse'
          );
          const updatedItem = vocabList.find(
            (v) => String(v.lemma || '').toLowerCase() === w.lemma.toLowerCase()
          );
          renderWordRewardChip(w.lemma, {
            review: existedBefore,
            stability: updatedItem?.stability,
          });
        }
        if (accepted.length) {
          await putVocabBatch(vocabList);
        }
      }

      if (assessment.outcome && Number.isInteger(assessment.suggestedLevel)) {
        const evMap = {
          success: 'produccion_independiente',
          partial: 'produccion_asistida',
          uncertain: 'incierto',
          breakdown: 'lapso',
        };
        profile = applyProfileTurn(profile, {
          quote: userText.slice(0, 200),
          evidenceType: evMap[assessment.outcome] || 'incierto',
          demonstratedLevel: assessment.suggestedLevel,
          isSpoken: false,
          subtitlesVisible: meaningVisible,
          newLearnerFact: assessment.capability || '',
          nextTeachingGoal: assessment.nextGoal || '',
          contextSituation: situationTitle || 'general',
        });
        await putProfile(profile);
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
          rememberedFacts: prof.rememberedFacts || [],
          history: (historyBefore || history).slice(-20),
          lastUserTurn: {
            text,
            isSpoken: false,
            subtitlesWereVisible: meaningVisible,
            usedHelp: usedHelpInTurn,
          },
          pacingInstruction: pacingInstruction(prof.pacing || 'suave'),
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
    const text = textInput.value.trim();
    if (!text) return;
    textInput.value = '';
    typeRow.hidden = true;
    btnType.classList.remove('btn-circle-lg--active');
    helpCard.hidden = true;

    ensureAiPermission(async () => {
      const historyBefore = history.slice();
      upsertBubble('user', text, { id: `typed_${Date.now()}`, final: true });
      sessionActive = true;

      try {
        if (await sendTypedViaLive(text, historyBefore)) {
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
            ctaLabel: noKey ? 'Ajustes' : 'Hablar',
            onCta: () => {
              if (noKey) navigate('/ajustes');
              else btnMic.click();
            },
          }
        );
      }
    });
  }

  btnSend.addEventListener('click', sendTyped);
  textInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      btnSend.click();
    }
  });

  // ── Panel inline "UNA AYUDA" (frase más simple + arranques tocables) ─
  function renderStarterPills(starters) {
    helpStarters.innerHTML = '';
    for (const s of starters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'help-starter-pill';
      btn.textContent = s;
      btn.addEventListener('click', () => {
        const prefix = s.replace(/…|\.\.\.$/g, '').trim() + ' ';
        typeRow.hidden = false;
        btnType.classList.add('btn-circle-lg--active');
        textInput.value = prefix;
        textInput.focus();
        textInput.setSelectionRange(prefix.length, prefix.length);
      });
      helpStarters.appendChild(btn);
    }
  }

  helpClose.addEventListener('click', () => {
    helpCard.hidden = true;
  });

  btnHelp.addEventListener('click', async () => {
    if (!helpCard.hidden) {
      helpCard.hidden = true;
      return;
    }
    usedHelpInTurn = true;
    const lastTutor = [...history].reverse().find((t) => t.speaker === 'tutor');
    const lastLine = lastTutor?.text || 'What do you usually do to relax after a long day?';

    // Mostrar el panel de inmediato con arranques rápidos contextuales
    const quickStarters = deriveQuickStarters(lastLine);
    helpSimpleText.textContent = 'Simplificando la pregunta…';
    helpSimpleSub.hidden = true;
    renderStarterPills(quickStarters);
    helpCard.hidden = false;
    chatScroll.scrollTop = chatScroll.scrollHeight;

    try {
      const result = await apiRequestHelp({ lastTutorSpeech: lastLine });
      helpSimpleText.textContent = result.tutorSpeech || 'What do you do to relax?';
      if (result.subtitleTranslation && meaningVisible) {
        helpSimpleSub.textContent = result.subtitleTranslation;
        helpSimpleSub.hidden = false;
      }
      if (Array.isArray(result.starters) && result.starters.length) {
        renderStarterPills(result.starters);
      }
      // Si la sesión de voz Live está activa, pedirle también que reformule en voz
      if (live.active && live.ready && !live.speaking) {
        live.sendText(
          'Say the last idea again in one simpler short English sentence, then wait. Do not read this note aloud.',
          true
        );
      }
    } catch (err) {
      helpSimpleText.textContent = 'What do you do to relax?';
      console.warn('Help error:', err);
    }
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
    helpCard.hidden = true;
    if (history.length > 1) {
      await saveSession({ createdAt: Date.now(), turns: history.slice(-100) });
    }
    if (live.active) await live.stop('new_chat');
    history = [];
    chatScroll.innerHTML = '';
    currentTutorBubbleId = null;
    currentUserBubbleId = null;
    sessionActive = false;
    await setSetting('activeSession', null);
    renderEmptyStateIfNeeded();
    syncMicButton();
    ensureAiPermission(async () => {
      await startLive({ forceGreeting: true });
    });
  });

  // ── Restaurar historial visible (sin auto-conectar mic en recarga) ───
  const savedActive = await getSetting('activeSession');

  if (hasNewTopic && savedActive?.history?.length > 1) {
    await saveSession({ createdAt: Date.now(), turns: savedActive.history.slice(-100) });
    await setSetting('activeSession', null);
    history = [];
  } else if (!hasNewTopic && savedActive && Array.isArray(savedActive.history) && savedActive.history.length) {
    history = savedActive.history;
    situation = savedActive.situation || situation;
    situationTitle = savedActive.situationTitle || situationTitle;
    updateSituationLabel();
    for (const turn of history) renderBubbleToDOM(turn);
    sessionActive = !!savedActive.sessionActive;
  }

  // Si Live sigue activo (navegación interna), sincronizar
  if (live.active) {
    sessionActive = true;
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
      await startLive({ forceGreeting: history.length === 0 });
    });
  }

  syncMicButton();
  live.setMeaningVisible(meaningVisible);

  // Unmount: NO matar Live; solo desuscribir eventos de vista
  return () => {
    live.removeEventListener('started', onStarted);
    live.removeEventListener('stopped', onStopped);
    live.removeEventListener('listening', onListening);
    live.removeEventListener('thinking', onThinking);
    live.removeEventListener('speaking', onSpeaking);
    live.removeEventListener('idleTick', onIdleTick);
    live.removeEventListener('tool', onTool);
    live.removeEventListener('transcript', onTranscript);
    live.removeEventListener('needSubtitle', onNeedSubtitle);
    live.removeEventListener('error', onError);
    live.removeEventListener('situation', onSituation);
    wordBackdrop.hidden = true;
    aiPermBackdrop.hidden = true;
    confirmNewBackdrop.hidden = true;
  };
}
