/**
 * situations.js — Catálogo único de situaciones conversacionales.
 * Consumido por views/temas.js y live.js.
 */
export const SITUATIONS_LIST = [
  {
    id: 'coffee',
    title: 'Un café',
    subtitle: 'Pedir, quedarse, charlar',
    iconName: 'cup',
    color: '#FFF0E8',
    colorTinta: '#3a2b24',
    situation:
      'Sit in a café and talk in English about ordering a drink, staying a while, and the people around the table. British and American words both fit.',
  },
  {
    id: 'weekend',
    title: 'El fin de semana',
    subtitle: 'Qué hiciste y qué viene',
    iconName: 'sun',
    color: '#F2EEF8',
    colorTinta: '#2b2938',
    situation:
      'Talk in English about a recent weekend and a plan for the next one. Follow the details the learner offers.',
  },
  {
    id: 'shopping',
    title: 'De compras',
    subtitle: 'Precio, cantidad, preferencia',
    iconName: 'bag',
    color: '#EAF4EC',
    colorTinta: '#22302a',
    situation:
      'Shop together in English: fruit, prices, quantities, and asking for a recommendation. Stay inside what the learner wants to buy.',
  },
  {
    id: 'travel',
    title: 'Un viaje',
    subtitle: 'El camino, no el horario inventado',
    iconName: 'train',
    color: '#EEF3FA',
    colorTinta: '#222c38',
    situation:
      'Plan a trip in English. Let the learner choose the place. Talk about the journey and what they hope to do. Do not invent live timetables.',
  },
  {
    id: 'today',
    title: 'El mundo de hoy',
    subtitle: 'Solo lo que la búsqueda devuelva',
    iconName: 'news',
    color: '#FFFDE8',
    colorTinta: '#363020',
    situation:
      'Ask which current topic they want. Discuss only facts from a recent web search. If no sources came back, say so and stay with their opinion.',
  },
  {
    id: 'psychology',
    title: 'Psicología',
    subtitle: 'Emociones, hábitos y cómo pensamos',
    iconName: 'brain',
    color: '#F3EEF8',
    colorTinta: '#2e2539',
    situation:
      'Talk in English about psychology in everyday life: emotions, habits, stress, motivation, and how we think. You may also touch concepts, authors, books, or general culture of psychology when it fits the chat. Do not force a lecture or name-drop every turn. Keep it conversational. Do not give clinical diagnoses or therapy. If the topic turns sensitive, stay gentle and suggest professional help when that fits.',
  },
  {
    id: 'free',
    title: 'Libre',
    subtitle: 'Sin situación fija',
    iconName: 'chat',
    color: '#F3F0E8',
    colorTinta: '#2a2824',
    situation: '',
    wide: true,
  },
];

export const SITUATIONS_BY_ID = Object.fromEntries(SITUATIONS_LIST.map((s) => [s.id, s]));
export const SITUATION_IDS_STR = SITUATIONS_LIST.map((s) => s.id).join('|');
