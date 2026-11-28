/**
 * views/palabras.js — Libreta de palabras + bloque "Tu inglés hoy" (Rediseño UX IA)
 * Tarjetas interactivas con pronunciación (Aoede + fallback TTS) y "Practicar en charla".
 */
import { getAllVocabulary, getProfile, putVocabBatch, getSetting, setSetting } from '../db.js?v=44';
import {
  applyVocabularyDecay,
  getDefaultProfile,
  formatMemoryScheduleHint,
  getMemorySummary,
  getTodayDateStr,
  addDaysToDate,
  pickReviewLemmas,
} from '../pedagogy.js?v=44';
import { pronounceWithLive } from '../live-pronounce.js?v=44';
import { speakWordBrowser } from '../tts.js?v=44';
import { getLocalPhonetics, apiExplainWord } from '../gemini.js?v=44';
import { icon } from '../icons.js?v=44';

const STAGE_LABEL = ['Nueva', 'Frágil', 'Creciendo', 'Estable'];

function buildStarterVocabulary() {
  const now = Date.now();
  const today = getTodayDateStr(new Date(now));
  const yesterday = getTodayDateStr(new Date(now - 86_400_000));
  const threeDaysAgo = getTodayDateStr(new Date(now - 3 * 86_400_000));
  const makeSeed = (lemma, opts) => ({
    id: `seed_${lemma}`,
    languageId: 'en',
    lemma,
    heardForm: lemma,
    retrievability: 1,
    lapsesCount: 0,
    dueDate: today,
    hadLapse: false,
    pendingLapseRecovery: false,
    ...opts,
  });
  return [
    makeSeed('fun', {
      phonetic: '/fʌn/', spanishPronunciation: 'fan', meaning: 'divertido / diversión',
      quote: 'That sounds like fun.', stage: 2, stability: 4.5, difficulty: 4.2,
      everIndependent: true, retrievalsCount: 2, firstUsedDate: threeDaysAgo, lastUsedDate: yesterday,
      lastUsedAt: now - 86_400_000, distinctDays: [threeDaysAgo, yesterday], contexts: ['El fin de semana'],
    }),
    makeSeed('although', {
      phonetic: '/ɔːlˈðoʊ/', spanishPronunciation: 'ol-DÓU', meaning: 'aunque',
      quote: 'I went out although it was raining.', stage: 1, stability: 1.8, difficulty: 5.6,
      everIndependent: true, retrievalsCount: 1, firstUsedDate: yesterday, lastUsedDate: yesterday,
      lastUsedAt: now - 86_400_000, distinctDays: [yesterday], contexts: ['Libre'],
    }),
    makeSeed('dream', {
      phonetic: '/driːm/', spanishPronunciation: 'drim', meaning: 'sueño / soñar',
      quote: 'My dream is to visit Japan.', stage: 0, stability: 0.8, difficulty: 5.2,
      everIndependent: false, retrievalsCount: 0, firstUsedDate: today, lastUsedDate: today,
      lastUsedAt: now - 3_600_000, distinctDays: [today], contexts: ['Un viaje'],
    }),
    makeSeed('journey', {
      phonetic: '/ˈdʒɜːrni/', spanishPronunciation: 'YÉR-ni', meaning: 'viaje / trayecto',
      quote: 'The train journey takes two hours.', stage: 3, stability: 14.0, difficulty: 3.8,
      everIndependent: true, retrievalsCount: 4, firstUsedDate: threeDaysAgo, lastUsedDate: today,
      lastUsedAt: now - 7_200_000, distinctDays: [threeDaysAgo, yesterday, today],
      contexts: ['Un viaje', 'El fin de semana'], dueDate: addDaysToDate(14, new Date(now)),
    }),
  ];
}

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
          <div id="today-srs-stats" class="english-today-card__stats"></div>
        </div>
        <div class="english-today-card__goal" id="today-goal">
          Próximo reto: contar qué hiciste ayer
        </div>
        <div class="english-today-card__caps" id="today-caps">
          <span class="cap-chip">Presentarte</span>
          <span class="cap-chip">Preguntas cotidianas</span>
        </div>
        <button type="button" id="btn-review-in-chat" class="english-today-card__btn">
          Repasar 3 palabras en charla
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
        <p id="empty-msg">Aún no hay palabras guardadas.<br>Empieza a hablar y aparecerán aquí.</p>
        <button type="button" id="btn-seed-starter" class="btn btn-outline-gold btn--wrap">
          Cargar palabras iniciales (fun · although · dream · journey)
        </button>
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
  const seedBtn      = container.querySelector('#btn-seed-starter');

  let allItems = [];
  let reviewTargets = ['fun', 'although', 'dream'];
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
    startPracticeInChat(reviewTargets);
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
      if (seedBtn) seedBtn.hidden = allItems.length > 0;
      emptyMsg.innerHTML = allItems.length === 0
        ? 'Aún no hay palabras guardadas.<br>Empieza a hablar o carga las palabras iniciales para probar.'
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
    } else {
      goalEl.textContent = 'Próximo reto: contar qué hiciste ayer';
    }

    const caps = Array.isArray(profile.capabilities) && profile.capabilities.length
      ? profile.capabilities.slice(0, 3).map((c) => c.description || `Nivel ${c.level}`)
      : ['Presentarte', 'Preguntas cotidianas'];
    capsEl.innerHTML = caps.map((c) => `<span class="cap-chip">${escHtml(c)}</span>`).join('');

    reviewTargets = pickReviewLemmas(allItems, 3);
    const n = reviewTargets.length;
    btnReviewAll.textContent = `Repasar ${n} ${n === 1 ? 'palabra' : 'palabras'} en charla`;

    const summary = getMemorySummary(allItems);
    if (statsEl) {
      statsEl.textContent = summary.total > 0
        ? `Retención ${summary.avgRetrievabilityPct}% · ${summary.dueCount} para hoy`
        : '';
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
  seedBtn?.addEventListener('click', async () => {
    const starter = applyVocabularyDecay(buildStarterVocabulary()).items;
    await putVocabBatch(starter);
    await setSetting('starter_vocab_seeded_v37', true);
    hydrateAndRender(starter, activeProfile);
  });

  try {
    let [rawVocab, rawProfile, seededFlag] = await Promise.all([
      getAllVocabulary('en'),
      getProfile('en'),
      getSetting('starter_vocab_seeded_v37'),
    ]);
    activeProfile = rawProfile || getDefaultProfile('en');

    let items;
    if ((!rawVocab || rawVocab.length === 0) && !seededFlag) {
      items = applyVocabularyDecay(buildStarterVocabulary()).items;
      await putVocabBatch(items);
      await setSetting('starter_vocab_seeded_v37', true);
    } else {
      const decayed = applyVocabularyDecay(rawVocab || []);
      items = decayed.items;
      if (decayed.changed) {
        await putVocabBatch(items);
      }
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
    if (seedBtn) seedBtn.hidden = true;
    emptyMsg.textContent = 'No se pudo cargar tu libreta de palabras.';
    console.error('Error cargando palabras:', e);
  }
}

function escHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
