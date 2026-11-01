/**
 * views/temas.js — Selector de situación + tarjeta dorada "Para hoy" (Rediseño UX IA)
 */
import { icon } from '../icons.js?v=38';
import { THEME_TINTA, normalizeTheme } from '../theme.js?v=38';
import { getAllVocabulary } from '../db.js?v=38';
import { applyVocabularyDecay, getOverdueVocabulary } from '../pedagogy.js?v=38';

const THEMES = [
  {
    id: 'coffee',
    title: 'Un café',
    subtitle: 'Pedir, quedarse, charlar',
    icon: icon.cup({ size: 28 }),
    color: '#FFF0E8',
    colorTinta: '#3a2b24',
    situation:
      'Sit in a café and talk in English about ordering a drink, staying a while, and the people around the table. British and American words both fit.',
  },
  {
    id: 'weekend',
    title: 'El fin de semana',
    subtitle: 'Qué hiciste y qué viene',
    icon: icon.sun({ size: 28 }),
    color: '#F2EEF8',
    colorTinta: '#2b2938',
    situation: 'Talk in English about a recent weekend and a plan for the next one. Follow the details the learner offers.',
  },
  {
    id: 'shopping',
    title: 'De compras',
    subtitle: 'Precio, cantidad, preferencia',
    icon: icon.bag({ size: 28 }),
    color: '#EAF4EC',
    colorTinta: '#22302a',
    situation:
      'Shop together in English: fruit, prices, quantities, and asking for a recommendation. Stay inside what the learner wants to buy.',
  },
  {
    id: 'travel',
    title: 'Un viaje',
    subtitle: 'El camino, no el horario inventado',
    icon: icon.train({ size: 28 }),
    color: '#EEF3FA',
    colorTinta: '#222c38',
    situation:
      'Plan a trip in English. Let the learner choose the place. Talk about the journey and what they hope to do. Do not invent live timetables.',
  },
  {
    id: 'today',
    title: 'El mundo de hoy',
    subtitle: 'Solo lo que la búsqueda devuelva',
    icon: icon.news({ size: 28 }),
    color: '#FFFDE8',
    colorTinta: '#363020',
    situation:
      'Ask which current topic they want. Discuss only facts from a recent web search. If no sources came back, say so and stay with their opinion.',
  },
  {
    id: 'psychology',
    title: 'Psicología',
    subtitle: 'Emociones, hábitos y cómo pensamos',
    icon: icon.brain({ size: 28 }),
    color: '#F3EEF8',
    colorTinta: '#2e2539',
    situation:
      'Talk in English about psychology in everyday life: emotions, habits, stress, motivation, and how we think. You may also touch concepts, authors, books, or general culture of psychology when it fits the chat. Do not force a lecture or name-drop every turn. Keep it conversational. Do not give clinical diagnoses or therapy. If the topic turns sensitive, stay gentle and suggest professional help when that fits.',
  },
  {
    id: 'free',
    title: 'Libre',
    subtitle: 'Sin situación fija',
    icon: icon.chat({ size: 28 }),
    color: '#F3F0E8',
    colorTinta: '#2a2824',
    situation: '',
    wide: true,
  },
];

function themeCardColor(theme) {
  const mode = normalizeTheme(document.documentElement.getAttribute('data-theme'));
  return mode === THEME_TINTA ? theme.colorTinta : theme.color;
}

export async function mountTemas(container, { navigate }) {
  let reviewWords = ['fun', 'although', 'dream'];
  try {
    const raw = await getAllVocabulary('en');
    const { items } = applyVocabularyDecay(raw);
    const due = getOverdueVocabulary(items, 3);
    if (due.length) {
      reviewWords = due.map((w) => w.lemma);
    } else if (items.length) {
      reviewWords = items.slice(0, 3).map((w) => w.lemma);
    }
  } catch (_) {}

  const count = reviewWords.length || 3;
  const labelText = `Repasar ${count} ${count === 1 ? 'palabra' : 'palabras'}`;

  container.innerHTML = `
    <div class="view-temas">
      <div>
        <h2 class="view-title">Situaciones</h2>
        <p class="view-subtitle">Elige de qué quieres hablar hoy.</p>
      </div>

      <button id="btn-today-review" type="button" class="today-review-banner">
        <span style="flex:1">
          <span class="today-review-banner__kicker">PARA HOY</span>
          <span id="today-review-label" class="today-review-banner__main">${labelText}</span>
        </span>
        ${icon.mic({ size: 28 })}
      </button>

      <div class="view-temas__grid" id="themes-grid"></div>
    </div>
  `;

  const grid = container.querySelector('#themes-grid');
  const btnTodayReview = container.querySelector('#btn-today-review');

  btnTodayReview.addEventListener('click', () => {
    try {
      sessionStorage.setItem('hablame_practice_words', JSON.stringify(reviewWords));
      sessionStorage.setItem('hablame_new_topic', 'true');
    } catch (_) {}
    navigate('/charla');
  });

  for (const theme of THEMES) {
    const card = document.createElement('button');
    card.className = `theme-card${theme.wide ? ' theme-card--wide' : ''}`;
    card.style.background = themeCardColor(theme);
    card.dataset.id = theme.id;
    card.type = 'button';
    card.setAttribute('aria-label', theme.title);
    card.innerHTML = `
      <div class="theme-card__icon">${theme.icon}</div>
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
}
