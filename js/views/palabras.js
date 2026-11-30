/**
 * views/palabras.js — Libreta de palabras + bloque "Tu inglés hoy" (Rediseño UX IA)
 * Tarjetas interactivas con pronunciación (Aoede + fallback TTS) y "Practicar en charla".
 */
import { getAllVocabulary, getProfile, putVocabBatch, getSetting } from '../db.js?v=52';
import {
  applyVocabularyDecay,
  computeProficiencyAssessment,
  getDefaultProfile,
  formatMemoryScheduleHint,
  getMemorySummary,
  pickReviewLemmas,
} from '../pedagogy.js?v=52';
import { pronounceWithLive } from '../live-pronounce.js?v=52';
import { speakWordBrowser } from '../tts.js?v=52';
import { getLocalPhonetics, apiExplainWord } from '../gemini.js?v=52';
import { icon } from '../icons.js?v=52';

const STAGE_LABEL = ['Nueva', 'Frágil', 'Creciendo', 'Estable'];

export async function mountPalabras(container, { navigate }) {
  container.innerHTML = `
    <div class="view-palabras">
      <div>
        <h2 class="view-title">Palabras</h2>
      </div>

      <!-- Bloque "Tu inglés hoy" -->
      <div class="english-today-card" id="english-today-card">
        <div class="english-today-card__head">
          <div class="english-today-card__kicker">TU INGLÉS HOY</div>
          <span id="level-confidence" class="level-confidence" data-conf="none">Sin evaluar</span>
        </div>

        <div class="level-meter" id="level-meter">
          <div class="level-meter__row">
            <div class="level-meter__title-wrap">
              <span id="level-cefr-badge" class="level-meter__badge" data-empty="1">—</span>
              <span id="level-cefr-name" class="level-meter__name">Sin evaluar aún</span>
            </div>
            <span id="level-cefr-sub" class="level-meter__sub">0%</span>
          </div>
          <div
            id="level-progressbar"
            class="level-meter__track"
            role="progressbar"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow="0"
            aria-label="Nivel estimado de inglés MCER"
          >
            <div id="level-meter-fill" class="level-meter__fill" style="width:0%"></div>
          </div>
          <div id="level-ticks" class="level-meter__ticks" aria-hidden="true">
            <span>A1</span>
            <span>A2</span>
            <span>B1</span>
            <span>B2</span>
            <span>C1</span>
            <span>C2</span>
          </div>
          <div id="level-next-action" class="level-meter__hint">
            Habla o escribe algunos turnos en Charla para calcular tu nivel real.
          </div>
        </div>

        <details class="level-evidence" id="level-evidence">
          <summary class="level-evidence__summary">
            <span>Ver datos reales · <span id="today-srs-stats">Sin palabras aún</span></span>
          </summary>
          <div id="level-evidence-body" class="level-evidence__body"></div>
        </details>

        <div class="english-today-card__goal" id="today-goal" hidden></div>
        <div class="english-today-card__caps" id="today-caps" hidden></div>
        <button type="button" id="btn-review-in-chat" class="english-today-card__btn">
          Empezar a conversar
        </button>
      </div>

      <!-- Selector customizado de filtro por estado -->
      <div id="filter-chips" class="filter-chips-row">
        <button type="button" class="custom-pill active" data-filter="all">Todas</button>
        <button type="button" class="custom-pill" data-filter="0">Nuevas</button>
        <button type="button" class="custom-pill" data-filter="1">Frágiles</button>
        <button type="button" class="custom-pill" data-filter="2">Creciendo</button>
        <button type="button" class="custom-pill" data-filter="3">Estables</button>
      </div>

      <div id="words-loading" class="loading-box">
        <div class="spinner spinner--center"></div>
      </div>
      <div id="words-list" class="word-list" hidden></div>
      <div id="words-empty" class="empty-state" hidden>
        <div class="empty-state__icon">${icon.book({ size: 36 })}</div>
        <p id="empty-msg">Aún no hay palabras guardadas.<br>Empieza a hablar en Charla y aparecerán aquí.</p>
      </div>
    </div>
  `;

  const loading      = container.querySelector('#words-loading');
  const list         = container.querySelector('#words-list');
  const empty        = container.querySelector('#words-empty');
  const emptyMsg     = container.querySelector('#empty-msg');
  const filterPills  = container.querySelectorAll('#filter-chips .custom-pill');
  const goalEl       = container.querySelector('#today-goal');
  const capsEl       = container.querySelector('#today-caps');
  const btnReviewAll = container.querySelector('#btn-review-in-chat');
  const statsEl      = container.querySelector('#today-srs-stats');
  const levelConfEl  = container.querySelector('#level-confidence');
  const levelBadgeEl = container.querySelector('#level-cefr-badge');
  const levelNameEl  = container.querySelector('#level-cefr-name');
  const levelSubEl   = container.querySelector('#level-cefr-sub');
  const levelBarEl   = container.querySelector('#level-progressbar');
  const levelFillEl  = container.querySelector('#level-meter-fill');
  const levelTicksEl = container.querySelector('#level-ticks');
  const levelHintEl  = container.querySelector('#level-next-action');
  const levelBodyEl  = container.querySelector('#level-evidence-body');

  let allItems = [];
  let reviewTargets = [];
  let currentFilter = 'all';

  function startPracticeInChat(words) {
    const clean = (Array.isArray(words) ? words : [words]).map((w) => String(w || '').trim()).filter(Boolean);
    if (!clean.length) return;
    try {
      sessionStorage.removeItem('hablame_situation');
      sessionStorage.setItem('hablame_practice_words', JSON.stringify(clean));
    } catch (_) {}
    navigate('/charla');
  }

  btnReviewAll.addEventListener('click', () => {
    if (reviewTargets.length) {
      startPracticeInChat(reviewTargets);
    } else {
      try {
        sessionStorage.removeItem('hablame_practice_words');
      } catch (_) {}
      navigate('/charla');
    }
  });

  async function handleSpeakWord(lemma, btn) {
    if (!lemma || btn.disabled) return;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      const perm = await getSetting('aiPermission');
      let ok = false;
      if (perm === 'granted') {
        try {
          ok = await pronounceWithLive(lemma);
        } catch (_) {}
      }
      if (!ok) {
        await speakWordBrowser(lemma);
      }
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  }

  function renderList() {
    list.innerHTML = '';
    const filtered = currentFilter === 'all'
      ? allItems
      : allItems.filter((item) => String(item.stage) === currentFilter);

    if (!filtered.length) {
      list.hidden = true;
      empty.hidden = false;
      emptyMsg.innerHTML = allItems.length === 0
        ? 'Aún no hay palabras guardadas.<br>Empieza a hablar en Charla y aparecerán aquí.'
        : 'No hay palabras en esta categoría.';
      return;
    }

    empty.hidden = true;
    list.hidden  = false;

    for (const item of filtered) {
      const stage = Number.isInteger(item.stage) ? item.stage : 0;
      const scheduleHint = formatMemoryScheduleHint(item);
      const localPhon = getLocalPhonetics(item.lemma);
      const ipa = item.phonetic || localPhon.phonetic || '';
      const spPron = item.spanishPronunciation || localPhon.spanishPronunciation || '';
      const phonText = ipa && spPron ? `${ipa} · «${spPron}»` : (ipa || (spPron ? `«${spPron}»` : ''));
      const card = document.createElement('div');
      card.className = 'word-card';
      card.innerHTML = `
        <div class="word-card__top">
          <div class="flex-1">
            <div class="word-card__lemma-row">
              <div class="word-card__lemma">${escHtml(item.lemma)}</div>
              ${phonText ? `<span class="word-card__phon">${escHtml(phonText)}</span>` : ''}
            </div>
            <div class="word-card__meaning">
              ${escHtml(item.meaning)}${item.quote ? ` · <em>${escHtml(item.quote)}</em>` : ''}
            </div>
            <div class="word-card__schedule">${escHtml(scheduleHint)}</div>
          </div>
          <span class="stage-pill stage-pill--${stage}">${STAGE_LABEL[stage] || 'Nueva'}</span>
        </div>
        <div class="word-card__bottom">
          <button type="button" class="word-card__speak" data-speak="${escHtml(item.lemma)}" aria-label="Escuchar ${escHtml(item.lemma)}">
            ${icon.speaker({ size: 22 })}
          </button>
          <button type="button" class="btn-outline-gold word-card__practice" data-practice="${escHtml(item.lemma)}">
            Practicar en charla
          </button>
          <span class="flex-1"></span>
          <span class="word-bars" aria-label="Etapa ${stage} de 3">
            <span class="word-bar${stage >= 1 ? ' lit' : ''}"></span>
            <span class="word-bar${stage >= 2 ? ' lit' : ''}"></span>
            <span class="word-bar${stage >= 3 ? ' lit' : ''}"></span>
          </span>
        </div>
      `;
      const speakBtn = card.querySelector('[data-speak]');
      const practiceBtn = card.querySelector('[data-practice]');
      speakBtn?.addEventListener('click', () => handleSpeakWord(item.lemma, speakBtn));
      practiceBtn?.addEventListener('click', () => startPracticeInChat([item.lemma]));
      list.appendChild(card);
    }
  }

  function hydrateAndRender(items, profile) {
    allItems = [...items].sort((a, b) => (b.lastUsedDate || '').localeCompare(a.lastUsedDate || ''));

    const rawGoal = (profile.nextTeachingGoal || '').trim();
    if (rawGoal && !/iniciar conversaci/i.test(rawGoal)) {
      goalEl.textContent = rawGoal.startsWith('Próximo reto') ? rawGoal : `Próximo reto: ${rawGoal}`;
      goalEl.hidden = false;
    } else {
      goalEl.textContent = '';
      goalEl.hidden = true;
    }

    const caps = Array.isArray(profile.capabilities) && profile.capabilities.length
      ? profile.capabilities.slice(0, 3).map((c) => c.description || `Nivel ${c.level}`)
      : [];
    if (caps.length) {
      capsEl.innerHTML = caps.map((c) => `<span class="cap-chip">${escHtml(c)}</span>`).join('');
      capsEl.hidden = false;
    } else {
      capsEl.innerHTML = '';
      capsEl.hidden = true;
    }

    reviewTargets = pickReviewLemmas(allItems, 3);
    const n = reviewTargets.length;
    btnReviewAll.textContent = n > 0
      ? `Repasar ${n} ${n === 1 ? 'palabra' : 'palabras'} en charla`
      : 'Empezar a conversar';

    const summary = getMemorySummary(allItems);
    if (statsEl) {
      statsEl.textContent = summary.total > 0
        ? `Retención ${summary.avgRetrievabilityPct}% · ${summary.dueCount} para hoy`
        : 'Sin palabras aún';
    }

    const prof = computeProficiencyAssessment(profile, allItems);
    if (levelConfEl) {
      levelConfEl.textContent = prof.confidence.label;
      levelConfEl.dataset.conf = prof.confidence.level;
    }
    if (levelBadgeEl) {
      levelBadgeEl.textContent = prof.hasData ? prof.cefr : '—';
      if (prof.hasData) delete levelBadgeEl.dataset.empty;
      else levelBadgeEl.dataset.empty = '1';
    }
    if (levelNameEl) {
      levelNameEl.textContent = prof.hasData ? prof.cefrName : 'Sin evaluar aún';
    }
    if (levelSubEl) {
      levelSubEl.textContent = !prof.hasData
        ? '0%'
        : prof.nextCefr
          ? `${prof.bandProgressPct}% hacia ${prof.nextCefr}`
          : 'Nivel máximo';
    }
    if (levelBarEl && levelFillEl) {
      levelBarEl.setAttribute('aria-valuenow', String(prof.overallPct));
      levelFillEl.style.width = `${prof.overallPct}%`;
    }
    if (levelTicksEl) {
      const tickSpans = levelTicksEl.querySelectorAll('span');
      tickSpans.forEach((sp, idx) => {
        sp.classList.toggle('is-reached', prof.hasData && idx <= prof.bandIndex);
        sp.classList.toggle('is-current', prof.hasData && idx === prof.bandIndex);
      });
    }
    if (levelHintEl) {
      levelHintEl.textContent = prof.nextAction;
    }
    if (levelBodyEl) {
      const m = prof.metrics;
      const p = prof.pillars;
      const rows = [
        {
          label: 'Desempeño (45%)',
          val: `${m.evaluatedTurns} ${m.evaluatedTurns === 1 ? 'turno' : 'turnos'} · ${m.successPct}% éxito`,
          pct: p.performance.pct,
        },
        {
          label: 'Vocabulario FSRS (25%)',
          val: `${m.effectiveWords} efectivas · ${m.avgRetentionPct}% ret.`,
          pct: p.vocab.pct,
        },
        {
          label: 'Autonomía (15%)',
          val: `${m.successPct}% propia · ${m.stableWords} estables`,
          pct: p.autonomy.pct,
        },
        {
          label: 'Constancia y temas (15%)',
          val: `${m.activeDays} ${m.activeDays === 1 ? 'día' : 'días'} · ${m.contexts} ${m.contexts === 1 ? 'tema' : 'temas'}`,
          pct: p.consistency.pct,
        },
      ];
      levelBodyEl.innerHTML = rows
        .map(
          (r) => `
          <div class="level-pillar">
            <div class="level-pillar__head">
              <span class="level-pillar__label">${escHtml(r.label)}</span>
              <span class="level-pillar__val">${escHtml(r.val)}</span>
            </div>
            <div class="level-pillar__track">
              <div class="level-pillar__fill" style="width:${r.pct}%"></div>
            </div>
          </div>`
        )
        .join('') +
        `<div class="level-evidence__note">Calculado con turnos evaluados, memoria FSRS y diversidad de temas y días — sin XP artificiales.</div>`;
    }

    renderList();
  }

  filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      filterPills.forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      currentFilter = pill.dataset.filter;
      renderList();
    });
  });

  let activeProfile = getDefaultProfile('en');

  try {
    const [rawVocab, rawProfile] = await Promise.all([
      getAllVocabulary('en'),
      getProfile('en'),
    ]);
    activeProfile = rawProfile || getDefaultProfile('en');

    const decayed = applyVocabularyDecay(rawVocab || []);
    const items = decayed.items;
    if (decayed.changed) {
      await putVocabBatch(items);
    }

    loading.hidden = true;
    hydrateAndRender(items, activeProfile);

    const missingPhon = items
      .filter((it) => !it.phonetic && !getLocalPhonetics(it.lemma).phonetic)
      .slice(0, 5);
    if (missingPhon.length) {
      (async () => {
        try {
          if ((await getSetting('aiPermission')) !== 'granted') return;
          const enriched = [];
          for (const it of missingPhon) {
            if (!container.isConnected) return;
            const res = await apiExplainWord({ word: it.lemma, sentence: it.quote || '' });
            if (res && !res.offline && res.phonetic) {
              it.phonetic = res.phonetic;
              if (res.spanishPronunciation) it.spanishPronunciation = res.spanishPronunciation;
              enriched.push(it);
            }
          }
          if (enriched.length && container.isConnected) {
            await putVocabBatch(enriched);
            renderList();
          }
        } catch (_) {}
      })();
    }
  } catch (e) {
    loading.hidden = true;
    empty.hidden = false;
    emptyMsg.textContent = 'No se pudo cargar tu libreta de palabras.';
    console.error('Error cargando palabras:', e);
  }
}

function escHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
