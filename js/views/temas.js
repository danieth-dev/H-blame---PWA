/**
 * views/temas.js — Selector de situación + tarjeta dorada "Para hoy" (Rediseño UX IA)
 */
import { icon } from '../icons.js?v=52';
import { THEME_TINTA, normalizeTheme } from '../theme.js?v=52';
import { getAllVocabulary } from '../db.js?v=52';
import { applyVocabularyDecay, pickReviewLemmas } from '../pedagogy.js?v=52';
import { SITUATIONS_LIST } from '../situations.js?v=52';

function themeCardColor(theme) {
  const mode = normalizeTheme(document.documentElement.getAttribute('data-theme'));
  return mode === THEME_TINTA ? theme.colorTinta : theme.color;
}

export async function mountTemas(container, { navigate }) {
  let reviewWords = [];

  container.innerHTML = `
    <div class="view-temas">
      <div>
        <h2 class="view-title">Situaciones</h2>
        <p class="view-subtitle">Elige de qué quieres hablar hoy.</p>
      </div>

      <button id="btn-today-review" type="button" class="today-review-banner" hidden>
        <span class="flex-1">
          <span class="today-review-banner__kicker">PARA HOY</span>
          <span id="today-review-label" class="today-review-banner__main">Repasar palabras</span>
        </span>
        ${icon.mic({ size: 28 })}
      </button>

      <div class="view-temas__grid" id="themes-grid"></div>
    </div>
  `;

  const grid = container.querySelector('#themes-grid');
  const btnTodayReview = container.querySelector('#btn-today-review');
  const todayLabel = container.querySelector('#today-review-label');

  btnTodayReview.addEventListener('click', () => {
    if (!reviewWords.length) return;
    try {
      sessionStorage.removeItem('hablame_situation');
      sessionStorage.setItem('hablame_practice_words', JSON.stringify(reviewWords));
      sessionStorage.setItem('hablame_new_topic', 'true');
    } catch (_) {}
    navigate('/charla');
  });

  for (const theme of SITUATIONS_LIST) {
    const card = document.createElement('button');
    card.className = `theme-card${theme.wide ? ' theme-card--wide' : ''}`;
    card.style.background = themeCardColor(theme);
    card.dataset.id = theme.id;
    card.type = 'button';
    card.setAttribute('aria-label', theme.title);
    const iconHtml = icon[theme.iconName]?.({ size: 28 }) || '';
    card.innerHTML = `
      <div class="theme-card__icon">${iconHtml}</div>
      <span>
        <span class="theme-card__title">${theme.title}</span>
        <span class="theme-card__sub">${theme.subtitle}</span>
      </span>
    `;
    card.addEventListener('click', () => {
      try {
        sessionStorage.setItem(
          'hablame_situation',
          JSON.stringify({ id: theme.id, situation: theme.situation, title: theme.title })
        );
        sessionStorage.setItem('hablame_new_topic', 'true');
      } catch (_) {}
      navigate('/charla');
    });
    grid.appendChild(card);
  }

  try {
    const raw = await getAllVocabulary('en');
    if (!container.isConnected) return;
    const { items } = applyVocabularyDecay(raw);
    reviewWords = pickReviewLemmas(items, 3);
    if (reviewWords.length) {
      const count = reviewWords.length;
      if (todayLabel) {
        todayLabel.textContent = `Repasar ${count} ${count === 1 ? 'palabra' : 'palabras'}`;
      }
      btnTodayReview.hidden = false;
    } else {
      btnTodayReview.hidden = true;
    }
  } catch (_) {}
}
