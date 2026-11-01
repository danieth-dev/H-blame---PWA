/**
 * views/palabras.js — Libreta de palabras + bloque "Tu inglés hoy" (Rediseño UX IA)
 * Tarjetas interactivas con pronunciación (Aoede + fallback TTS) y "Practicar en charla".
 */
import { getAllVocabulary, getProfile, putVocabBatch, getSetting, setSetting } from '../db.js?v=38';
import {
  applyVocabularyDecay,
  getOverdueVocabulary,
  getDefaultProfile,
  formatMemoryScheduleHint,
  getMemorySummary,
} from '../pedagogy.js?v=38';
import { pronounceWithLive } from '../live-pronounce.js?v=38';
import { speakWordBrowser } from '../tts.js?v=38';
import { getLocalPhonetics } from '../gemini.js?v=38';
import { icon } from '../icons.js?v=38';

const STAGE_LABEL = ['Nueva', 'Frágil', 'Creciendo', 'Estable'];

export async function mountPalabras(container, { navigate }) {
  container.innerHTML = `
    <div class="view-palabras">
      <div>
        <h2 class="view-title">Palabras</h2>
      </div>

      <!-- Bloque "Tu inglés hoy" -->
      <div class="english-today-card" id="english-today-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div class="english-today-card__kicker">TU INGLÉS HOY</div>
          <div id="today-srs-stats" style="font-size:12px;color:var(--gold-200);font-weight:500"></div>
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

      <div id="words-loading" style="text-align:center;padding:var(--sp-xl)">
        <div class="spinner" style="margin:0 auto"></div>
      </div>
      <div id="words-list" class="word-list" hidden></div>
      <div id="words-empty" class="empty-state" hidden>
        <div class="empty-state__icon">${icon.book({ size: 36 })}</div>
        <p id="empty-msg">Aún no hay palabras guardadas.<br>Empieza a hablar y aparecerán aquí.</p>
        <button type="button" id="btn-seed-starter" class="btn-outline-gold" style="margin-top:14px;height:42px;padding:0 18px">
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

  let allItems = [];
  let reviewTargets = ['fun', 'although', 'dream'];
  let currentFilter = 'all';

  function startPracticeInChat(words) {
    const clean = (Array.isArray(words) ? words : [words]).map((w) => String(w || '').trim()).filter(Boolean);
    if (!clean.length) return;
    try {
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
    try {
      let ok = false;
      try {
        ok = await pronounceWithLive(lemma);
      } catch (_) {}
      if (!ok) {
        await speakWordBrowser(lemma);
      }
    } finally {
      btn.disabled = false;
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
      const seedBtn = container.querySelector('#btn-seed-starter');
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
      const ipa = item.phonetic || localPhon.phonetic || `/${item.lemma}/`;
      const spPron = item.spanishPronunciation || localPhon.spanishPronunciation || '';
      const phonText = spPron ? `${ipa} · «${spPron}»` : ipa;
      const card = document.createElement('div');
      card.className = 'word-card';
      card.innerHTML = `
        <div class="word-card__top">
          <div style="flex:1;min-width:0">
            <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
              <div class="word-card__lemma">${escHtml(item.lemma)}</div>
              <span style="font-size:13px;color:var(--muted);font-weight:500">${escHtml(phonText)}</span>
            </div>
            <div class="word-card__meaning">
              ${escHtml(item.meaning)}${item.quote ? ` · <em>${escHtml(item.quote)}</em>` : ''}
            </div>
            <div style="font-size:12px;color:var(--muted);margin-top:3px;opacity:0.85">${escHtml(scheduleHint)}</div>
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
          <span style="flex:1"></span>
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

  filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      filterPills.forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      currentFilter = pill.dataset.filter;
      renderList();
    });
  });

  try {
    let [rawVocab, rawProfile, seededFlag] = await Promise.all([
      getAllVocabulary('en'),
      getProfile('en'),
      getSetting('starter_vocab_seeded_v37'),
    ]);
    const profile = rawProfile || getDefaultProfile('en');

    function buildStarterVocabulary() {
      const today = new Date().toISOString().split('T')[0];
      const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
      const threeDaysAgo = new Date(Date.now() - 3 * 86400000).toISOString().split('T')[0];
      return [
        {
          id: 'seed_fun',
          languageId: 'en',
          lemma: 'fun',
          heardForm: 'fun',
          phonetic: '/fʌn/',
          spanishPronunciation: 'fan',
          meaning: 'divertido / diversión',
          quote: 'That sounds like fun.',
          stage: 2,
          stability: 4.5,
          difficulty: 4.2,
          retrievability: 0.89,
          everIndependent: true,
          retrievalsCount: 2,
          lapsesCount: 0,
          firstUsedDate: threeDaysAgo,
          lastUsedDate: yesterday,
          lastUsedAt: Date.now() - 86400000,
          distinctDays: [threeDaysAgo, yesterday],
          contexts: ['El fin de semana'],
          dueDate: today,
          hadLapse: false,
        },
        {
          id: 'seed_although',
          languageId: 'en',
          lemma: 'although',
          heardForm: 'although',
          phonetic: '/ɔːlˈðoʊ/',
          spanishPronunciation: 'ol-DÓU',
          meaning: 'aunque',
          quote: 'I went out although it was raining.',
          stage: 1,
          stability: 1.8,
          difficulty: 5.6,
          retrievability: 0.84,
          everIndependent: true,
          retrievalsCount: 1,
          lapsesCount: 0,
          firstUsedDate: yesterday,
          lastUsedDate: yesterday,
          lastUsedAt: Date.now() - 86400000,
          distinctDays: [yesterday],
          contexts: ['Libre'],
          dueDate: today,
          hadLapse: false,
        },
        {
          id: 'seed_dream',
          languageId: 'en',
          lemma: 'dream',
          heardForm: 'dream',
          phonetic: '/driːm/',
          spanishPronunciation: 'drim',
          meaning: 'sueño / soñar',
          quote: 'My dream is to visit Japan.',
          stage: 0,
          stability: 0.8,
          difficulty: 5.2,
          retrievability: 0.88,
          everIndependent: false,
          retrievalsCount: 0,
          lapsesCount: 0,
          firstUsedDate: today,
          lastUsedDate: today,
          lastUsedAt: Date.now() - 3600000,
          distinctDays: [today],
          contexts: ['Un viaje'],
          dueDate: today,
          hadLapse: false,
        },
        {
          id: 'seed_journey',
          languageId: 'en',
          lemma: 'journey',
          heardForm: 'journey',
          phonetic: '/ˈdʒɜːrni/',
          spanishPronunciation: 'YÉR-ni',
          meaning: 'viaje / trayecto',
          quote: 'The train journey takes two hours.',
          stage: 3,
          stability: 14.0,
          difficulty: 3.8,
          retrievability: 0.96,
          everIndependent: true,
          retrievalsCount: 4,
          lapsesCount: 0,
          firstUsedDate: threeDaysAgo,
          lastUsedDate: today,
          lastUsedAt: Date.now() - 7200000,
          distinctDays: [threeDaysAgo, yesterday, today],
          contexts: ['Un viaje', 'El fin de semana'],
          dueDate: new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0],
          hadLapse: false,
        },
      ];
    }

    if ((!rawVocab || rawVocab.length === 0) && !seededFlag) {
      rawVocab = buildStarterVocabulary();
      await putVocabBatch(rawVocab);
      await setSetting('starter_vocab_seeded_v37', true);
    }

    const decayed = applyVocabularyDecay(rawVocab || []);
    if (decayed.changed) {
      await putVocabBatch(decayed.items);
    }
    allItems = decayed.items.sort((a, b) => (b.lastUsedDate || '').localeCompare(a.lastUsedDate || ''));

    // Poblar "Tu inglés hoy"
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

    const due = getOverdueVocabulary(allItems, 3);
    if (due.length) {
      reviewTargets = due.map((w) => w.lemma);
    } else if (allItems.length) {
      reviewTargets = allItems.slice(0, 3).map((w) => w.lemma);
    }
    const n = reviewTargets.length;
    btnReviewAll.textContent = `Repasar ${n} ${n === 1 ? 'palabra' : 'palabras'} en charla`;

    const summary = getMemorySummary(allItems);
    const statsEl = container.querySelector('#today-srs-stats');
    if (statsEl && summary.total > 0) {
      statsEl.textContent = `Retención ${summary.avgRetrievabilityPct}% · ${summary.dueCount} para hoy`;
    }

    const seedBtn = container.querySelector('#btn-seed-starter');
    seedBtn?.addEventListener('click', async () => {
      const starter = buildStarterVocabulary();
      await putVocabBatch(starter);
      await setSetting('starter_vocab_seeded_v37', true);
      allItems = starter;
      const s2 = getMemorySummary(allItems);
      if (statsEl) {
        statsEl.textContent = `Retención ${s2.avgRetrievabilityPct}% · ${s2.dueCount} para hoy`;
      }
      renderList();
    });

    loading.hidden = true;
    renderList();
  } catch (e) {
    loading.hidden = true;
    empty.hidden = false;
    console.error('Error cargando palabras:', e);
  }
}

function escHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
