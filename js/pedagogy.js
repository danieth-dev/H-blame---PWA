/**
 * pedagogy.js — Motor pedagógico y Repetición Espaciada Científica (FSRS-lite + SLA)
 * Lógica pura; sin efectos de lado, sin acceso directo a DB.
 *
 * Fundamentos científicos implementados:
 *  1. Curva de olvido de ley de potencia (FSRS / Wixted & Ebbesen):
 *       R(t, S) = (1 + (19/81) * (t / S))^(-0.5)
 *     donde S (Stability) son los días hasta que la probabilidad de recuerdo R cae al 90%.
 *  2. Efecto de espaciado vs. práctica masiva (Cepeda et al., 2006):
 *     Repetir la misma palabra varias veces el mismo día no infla S artificialmente;
 *     la consolidación fuerte ocurre al recuperar la palabra tras un intervalo entre días
 *     cuando existe "dificultad deseable" (R < 0.95).
 *  3. Diversidad contextual (Bjork & Bjork - Encoding Variability):
 *     Usar un lema en una situación conversacional nueva otorga un bono de transferencia.
 *  4. Producción activa vs. asistida (Generation / Testing Effect):
 *     Solo la producción independiente expande S de forma exponencial; el uso asistido
 *     refuerza la huella inicial y un lapso recalibra D (dificultad) y acorta S.
 */
import { normalizeSpaces, matchWholeTerm } from './learning.js?v=52';

export function getTodayDateStr(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalDate(str) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(str || '').trim());
  if (!match) return null;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function addDaysToDate(days, from = new Date()) {
  const base = from instanceof Date ? from : (parseLocalDate(from) || new Date());
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const wholeDays = Math.max(1, Math.round(days));
  d.setDate(d.getDate() + wholeDays);
  return getTodayDateStr(d);
}

export function getDaysDifference(d1Str, d2Str) {
  const date1 = parseLocalDate(d1Str);
  const date2 = parseLocalDate(d2Str);
  if (!date1 || !date2) return 0;
  return Math.max(0, Math.round((date2 - date1) / 86_400_000));
}

export const LEVEL_DESCRIPTIONS = {
  0: {
    cefr: 'A1',
    cefrName: 'Acceso',
    title: 'Fragmentos y presentaciones',
    focus: 'Saludos, presentaciones y fragmentos cortos útiles.',
    guide: 'Use 4-8 word present-tense sentences and concrete everyday words. Ask easy choice or yes/no questions. Accept 1-2 word or Spanish replies.',
  },
  1: {
    cefr: 'A2',
    cefrName: 'Plataforma',
    title: 'Preguntas y acuerdos cotidianos',
    focus: 'Preguntas cotidianas, concordancia y presente.',
    guide: 'Use short present-tense sentences and simple wh- questions about daily routines, likes, and agreements.',
  },
  2: {
    cefr: 'B1',
    cefrName: 'Umbral',
    title: 'Relatos conectados y pasado',
    focus: 'Relatos sencillos conectados, hechos pasados.',
    guide: 'Use clear connected sentences and invite short stories about past events and near plans (past simple, going to).',
  },
  3: {
    cefr: 'B2',
    cefrName: 'Avanzado',
    title: 'Razones y opiniones',
    focus: 'Razones, opiniones y estructuras que enlazan argumentos.',
    guide: 'Invite reasons, opinions, comparisons, present perfect, and linking words (because, although, so, however).',
  },
  4: {
    cefr: 'C1',
    cefrName: 'Dominio',
    title: 'Matiz y registro',
    focus: 'Matiz, registro, hipótesis y variación regional.',
    guide: 'Use natural idioms, conditionals, subtle register shifts, and nuanced follow-up questions.',
  },
  5: {
    cefr: 'C2',
    cefrName: 'Maestría',
    title: 'Conversación flexible',
    focus: 'Conversación flexible, precisa e idiomática.',
    guide: 'Converse with full idiomatic flexibility, nuance, humor, and tact at a natural pace.',
  },
};

const DEFAULT_STABILITY_BY_STAGE = [0.6, 1.8, 6.0, 18.0];
const MIN_STABILITY = 0.5;
const MAX_STABILITY = 180.0;

/**
 * Probabilidad estimada de recuperación R(t, S) en [0, 1] según curva FSRS.
 * En t = 0 -> R = 1.0; en t = S -> R = 0.90.
 */
export function computeRetrievability(elapsedDays, stability) {
  const s = Math.max(MIN_STABILITY, Number(stability) || 1.0);
  const t = Math.max(0, Number(elapsedDays) || 0);
  if (t <= 0) return 1.0;
  return Math.pow(1 + (19 / 81) * (t / s), -0.5);
}

/**
 * Calcula días transcurridos entre el último uso de una palabra y hoy.
 */
export function getElapsedDaysForPiece(piece, today = getTodayDateStr()) {
  const lastStr = piece?.lastUsedDate || piece?.firstUsedDate || today;
  return getDaysDifference(lastStr, today);
}

/**
 * Deriva la etapa pedagógica (0..3) a partir de la estabilidad S, la recuperabilidad R,
 * los días distintos de uso y la variedad de contextos.
 */
export function deriveStageFromMemory({
  stability,
  retrievability,
  distinctDaysCount,
  contextsCount,
  everIndependent,
  hadRecentLapse = false,
}) {
  if (!everIndependent || stability < 1.2) return 0;
  if (hadRecentLapse || retrievability < 0.70) return 1;
  if (distinctDaysCount >= 3 && contextsCount >= 2 && stability >= 11 && retrievability >= 0.78) {
    return 3;
  }
  if (distinctDaysCount >= 2 && stability >= 3.2 && retrievability >= 0.72) {
    return 2;
  }
  return 1;
}

/**
 * Formatea una etiqueta breve de memoria/repaso para la UI (p. ej. "Memoria 91% · repaso en 2 días").
 */
export function formatMemoryScheduleHint(piece, today = getTodayDateStr()) {
  if ((piece?.stage ?? 0) === 0) {
    return piece?.userPracticed
      ? 'Practicada con apoyo · dila por voz sin ES para fijarla'
      : 'Recién vista · dila por voz sin ES para fijarla';
  }
  const elapsed = getElapsedDaysForPiece(piece, today);
  const s = Number(piece?.stability) || DEFAULT_STABILITY_BY_STAGE[piece?.stage || 0] || 1;
  const r = computeRetrievability(elapsed, s);
  const pct = Math.round(r * 100);
  const due = piece?.dueDate || today;
  const reps = piece?.retrievalsCount || (piece?.stage >= 1 ? 1 : 0);
  const intervalDays = Math.max(1, Math.round(s));
  if (due <= today || r <= 0.90 || piece?.stage === 0) {
    return `Memoria ${pct}% · toca repasar hoy (intervalo ${intervalDays}d)`;
  }
  const daysLeft = Math.max(1, getDaysDifference(today, due));
  return `Memoria ${pct}% · próximo repaso en ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'} (${reps} ${reps === 1 ? 'uso' : 'usos'})`;
}

/**
 * Calcula métricas globales de memoria SRS para el bloque "Tu inglés hoy".
 */
export function getMemorySummary(vocabList = [], today = getTodayDateStr()) {
  if (!Array.isArray(vocabList) || !vocabList.length) {
    return { total: 0, dueCount: 0, stableCount: 0, avgRetrievabilityPct: 100 };
  }
  let sumR = 0;
  let dueCount = 0;
  let stableCount = 0;
  for (const p of vocabList) {
    const elapsed = getElapsedDaysForPiece(p, today);
    const s = Number(p.stability) || DEFAULT_STABILITY_BY_STAGE[p.stage || 0] || 1;
    const r = computeRetrievability(elapsed, s);
    sumR += r;
    if ((p.dueDate || today) <= today || r <= 0.90 || p.stage === 0) dueCount += 1;
    if (p.stage >= 3) stableCount += 1;
  }
  return {
    total: vocabList.length,
    dueCount,
    stableCount,
    avgRetrievabilityPct: Math.round((sumR / vocabList.length) * 100),
  };
}

function sliceQuoteAround(text, idx, termLen, maxLen = 140) {
  if (text.length <= maxLen) return text;
  const half = Math.floor((maxLen - termLen) / 2);
  let start = Math.max(0, idx - half);
  let end = Math.min(text.length, start + maxLen);
  if (end - start < maxLen) start = Math.max(0, end - maxLen);
  return text.slice(start, end).trim();
}

/**
 * Detecta determinísticamente si el aprendiz usó en su turno palabras de su libreta SRS
 * o de las palabras objetivo (`practiceWords`), respaldando al tool-calling de Gemini Live.
 */
export function detectUsedVocabularyInTurn(userText, vocabList = [], practiceWords = []) {
  const cleanText = normalizeSpaces(userText);
  if (!cleanText || cleanText.length < 2) return [];
  const matched = [];
  const seen = new Set();

  // 1) Revisar palabras objetivo activas (practiceWords)
  for (const rawTarget of practiceWords || []) {
    const lemma = normalizeSpaces(rawTarget).toLowerCase();
    if (!lemma || seen.has(lemma)) continue;
    const idx = matchWholeTerm(cleanText, lemma);
    if (idx >= 0) {
      seen.add(lemma);
      const existing = (vocabList || []).find((v) => String(v.lemma || '').toLowerCase() === lemma);
      matched.push({
        lemma,
        form: lemma,
        quote: sliceQuoteAround(cleanText, idx, lemma.length),
        meaning: existing?.meaning || 'practicada en conversación',
        isFromPracticeTarget: true,
        existedBefore: !!existing,
      });
    }
  }

  // 2) Revisar palabras existentes en la libreta SRS (incluye frases multipalabra y guiones)
  for (const item of vocabList || []) {
    const lemma = normalizeSpaces(item.lemma).toLowerCase();
    if (!lemma || seen.has(lemma)) continue;
    const heard = normalizeSpaces(item.heardForm).toLowerCase();
    const heardIdx = heard ? matchWholeTerm(cleanText, heard) : -1;
    const lemmaIdx = heardIdx >= 0 ? -1 : matchWholeTerm(cleanText, lemma);
    const idx = heardIdx >= 0 ? heardIdx : lemmaIdx;
    if (idx >= 0) {
      const matchedForm = heardIdx >= 0 ? heard : lemma;
      seen.add(lemma);
      matched.push({
        lemma,
        form: matchedForm,
        quote: sliceQuoteAround(cleanText, idx, matchedForm.length),
        meaning: item.meaning || 'practicada en conversación',
        isFromPracticeTarget: false,
        existedBefore: true,
      });
    }
  }

  return matched.slice(0, 3);
}

export function getDefaultProfile(languageId = 'en') {
  return {
    targetLanguageId: languageId,
    currentLevel: 0,
    independentSuccessStreak: 0,
    consecutiveBlockages: 0,
    pacing: 'suave',
    rememberedFacts: [],
    nextTeachingGoal: '',
    capabilities: [],
    evidenceLog: [],
    totalEvaluatedTurns: 0,
    activeDays: [],
  };
}

/**
 * Actualiza el estado de memoria (R y decaimiento natural de etapa si venció hace tiempo)
 * al abrir la libreta o iniciar sesión.
 */
export function applyVocabularyDecay(items, today = getTodayDateStr()) {
  let changed = false;
  const next = (items || []).map((piece) => {
    const oldStage = Number.isInteger(piece.stage) ? piece.stage : 0;
    const s = Number(piece.stability) || DEFAULT_STABILITY_BY_STAGE[oldStage] || 1.0;
    const d = Number(piece.difficulty) || 5.0;
    const elapsed = getElapsedDaysForPiece(piece, today);
    const r = computeRetrievability(elapsed, s);
    const distinctDays = Array.isArray(piece.distinctDays) ? piece.distinctDays : [today];
    const contexts = Array.isArray(piece.contexts) ? piece.contexts : ['general'];
    const everIndependent = Boolean(piece.everIndependent || oldStage >= 1);

    const computedStage = deriveStageFromMemory({
      stability: s,
      retrievability: r,
      distinctDaysCount: distinctDays.length,
      contextsCount: contexts.length,
      everIndependent,
      hadRecentLapse: Boolean(piece.pendingLapseRecovery),
    });
    const newStage = Math.min(oldStage, computedStage);

    if (
      newStage !== oldStage ||
      piece.stability == null ||
      piece.difficulty == null ||
      Math.abs((piece.retrievability ?? 1) - r) > 0.03
    ) {
      changed = true;
      return {
        ...piece,
        stage: newStage,
        stability: Number(s.toFixed(2)),
        difficulty: Number(d.toFixed(2)),
        retrievability: Number(r.toFixed(3)),
        everIndependent,
      };
    }
    return piece;
  });
  return { items: next, changed };
}

/**
 * Registra un evento de uso o encuentro con una palabra aplicando las ecuaciones
 * de repetición espaciada (FSRS-lite + diversidad contextual + guardia de práctica masiva).
 */
export function applyVocabularyUsage(
  languageId,
  vocabList,
  piece,
  isIndependent,
  contextSituation = 'general',
  isLapse = false,
  today = getTodayDateStr()
) {
  const normalizedLemma = String(piece.lemma || '').trim().toLowerCase();
  if (!normalizedLemma) return vocabList;

  const existingIndex = vocabList.findIndex(
    (v) => String(v.lemma || '').trim().toLowerCase() === normalizedLemma
  );
  const updatedList = [...vocabList];
  const nowMs = Date.now();
  const ctx = String(contextSituation || 'general').trim() || 'general';

  if (existingIndex >= 0) {
    const existing = updatedList[existingIndex];
    const prevStage = Number.isInteger(existing.stage) ? existing.stage : 0;
    const prevS = Math.max(MIN_STABILITY, Number(existing.stability) || DEFAULT_STABILITY_BY_STAGE[prevStage] || 1.0);
    const prevD = Math.min(10, Math.max(1, Number(existing.difficulty) || 5.0));
    const elapsedDays = getElapsedDaysForPiece(existing, today);
    const r = computeRetrievability(elapsedDays, prevS);

    const prevDays = Array.isArray(existing.distinctDays) ? existing.distinctDays : [];
    const prevContexts = Array.isArray(existing.contexts) ? existing.contexts : [];
    const isNewDay = !prevDays.includes(today);
    const isNewContext = !prevContexts.includes(ctx);

    const distinctDays = !isLapse && isNewDay ? [...prevDays, today] : prevDays;
    const contexts = !isLapse && isNewContext ? [...prevContexts, ctx] : prevContexts;
    const everIndependent = Boolean(existing.everIndependent || prevStage >= 1 || (isIndependent && !isLapse));
    const pendingLapseRecovery = isLapse ? true : (isIndependent ? false : Boolean(existing.pendingLapseRecovery));

    let nextS = prevS;
    let nextD = prevD;

    if (isLapse) {
      // Lapso: penaliza dificultad y reduce estabilidad (curva de reaprendizaje)
      nextD = Math.min(10, prevD + 1.0);
      nextS = Math.max(1.0, prevS * 0.35);
    } else if (isIndependent) {
      if (!existing.everIndependent && prevStage === 0) {
        // Primer salto de asistida -> producción independiente
        nextS = Math.max(2.0, prevS * 2.5);
        nextD = Math.max(1, prevD - 0.15);
      } else if (isNewDay) {
        // Recuperación espaciada en un nuevo día (FSRS-lite):
        // Cuanto menor era R (más cerca o pasado el vencimiento), mayor ganancia de consolidación
        const contextBonus = isNewContext ? 1.25 : 1.0;
        const difficultyFactor = (11 - prevD) / 6; // [0.16 .. 1.66]
        const damping = Math.pow(prevS, -0.18);
        const spacingBoost = Math.exp(0.95 * (1 - r)) - 0.15;
        const growth = 1 + 1.45 * difficultyFactor * damping * Math.max(0.25, spacingBoost) * contextBonus;
        nextS = Math.min(MAX_STABILITY, Math.max(prevS + 1.0, prevS * growth));
        nextD = Math.max(1, prevD - 0.2);
      } else if (isNewContext) {
        // Mismo día, pero transferida a una situación conversacional nueva
        nextS = Math.min(MAX_STABILITY, prevS * 1.18);
      }
      // Nota científica: si es el mismo día y mismo contexto (práctica masiva), S se mantiene
    } else {
      // Uso asistido (subtítulo visible, teclado o eco inmediato): acotado a huella inicial (<= 2.5d)
      if (isNewDay) {
        nextS = prevS >= 2.5 ? prevS : Math.min(2.5, Math.max(1.0, prevS * 1.12));
        nextD = Math.min(10, prevD + 0.15);
      }
    }

    const newStage = deriveStageFromMemory({
      stability: nextS,
      retrievability: 1.0,
      distinctDaysCount: distinctDays.length,
      contextsCount: contexts.length,
      everIndependent,
      hadRecentLapse: pendingLapseRecovery,
    });

    const intervalDays = Math.max(1, Math.round(nextS));

    updatedList[existingIndex] = {
      ...existing,
      heardForm: piece.heardForm || existing.heardForm,
      quote: piece.quote || existing.quote,
      meaning: piece.meaning || existing.meaning,
      phonetic: piece.phonetic || existing.phonetic || '',
      spanishPronunciation: piece.spanishPronunciation || existing.spanishPronunciation || '',
      stage: newStage,
      stability: Number(nextS.toFixed(2)),
      difficulty: Number(nextD.toFixed(2)),
      retrievability: 1.0,
      everIndependent,
      retrievalsCount: (existing.retrievalsCount || 0) + (isIndependent && !isLapse ? 1 : 0),
      lapsesCount: (existing.lapsesCount || 0) + (isLapse ? 1 : 0),
      lastUsedDate: today,
      lastUsedAt: nowMs,
      distinctDays,
      contexts,
      dueDate: addDaysToDate(intervalDays, parseLocalDate(today) || new Date()),
      hadLapse: existing.hadLapse || isLapse,
      pendingLapseRecovery,
      isStarterSeed: false,
      userPracticed: true,
    };
    return updatedList;
  }

  // Palabra vista o producida por primera vez
  const initialIndependent = Boolean(isIndependent && !isLapse);
  const initialStage = initialIndependent ? 1 : 0;
  const initialS = initialIndependent ? 1.8 : 0.8;
  const initialD = initialIndependent ? 4.8 : 5.4;

  const created = {
    id: `${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    languageId,
    lemma: piece.lemma.trim().toLowerCase(),
    heardForm: (piece.heardForm || piece.lemma || '').trim(),
    quote: (piece.quote || '').trim(),
    meaning: (piece.meaning || '').trim(),
    phonetic: (piece.phonetic || '').trim(),
    spanishPronunciation: (piece.spanishPronunciation || '').trim(),
    stage: initialStage,
    stability: initialS,
    difficulty: initialD,
    retrievability: 1.0,
    everIndependent: initialIndependent,
    retrievalsCount: initialIndependent ? 1 : 0,
    lapsesCount: isLapse ? 1 : 0,
    firstUsedDate: today,
    lastUsedDate: today,
    lastUsedAt: nowMs,
    distinctDays: [today],
    contexts: [ctx],
    dueDate: addDaysToDate(Math.max(1, Math.round(initialS)), parseLocalDate(today) || new Date()),
    hadLapse: isLapse,
    pendingLapseRecovery: isLapse,
    isStarterSeed: false,
    userPracticed: true,
  };
  updatedList.unshift(created);
  return updatedList;
}

/**
 * Selecciona las palabras prioritarias para repaso hoy según urgencia científica:
 *  1. Palabras vencidas (dueDate <= today) o con recuperabilidad R <= 0.90
 *  2. Ordenadas por menor R(t, S) (mayor riesgo de olvido / zona de dificultad deseable)
 *  3. Evita proponer palabras que ya se practicaron con éxito en los últimos minutos
 */
export function getOverdueVocabulary(vocabList, limit = 5, today = getTodayDateStr()) {
  if (!Array.isArray(vocabList) || !vocabList.length) return [];
  const nowMs = Date.now();
  const SESSION_COOLDOWN_MS = 10 * 60 * 1000; // 10 min de enfriamiento tras usarla en la sesión actual

  const scored = vocabList
    .map((p) => {
      const elapsed = getElapsedDaysForPiece(p, today);
      const s = Number(p.stability) || DEFAULT_STABILITY_BY_STAGE[p.stage || 0] || 1.0;
      const r = computeRetrievability(elapsed, s);
      const isDue = (p.dueDate || today) <= today || r <= 0.90 || p.stage === 0;
      const recentlyUsedInSession = p.lastUsedAt && nowMs - p.lastUsedAt < SESSION_COOLDOWN_MS && p.stage >= 1;
      return { piece: p, r, isDue, recentlyUsedInSession };
    })
    .filter((item) => item.isDue && !item.recentlyUsedInSession);

  // Ordenar: primero las que están en la zona óptima de recuperación (menor R primero)
  scored.sort((a, b) => a.r - b.r);

  return scored.slice(0, limit).map((item) => item.piece);
}

/** Selecciona lemas prioritarios para repaso en charla (solo palabras reales). */
export function pickReviewLemmas(items = [], limit = 3, fallback = []) {
  const due = getOverdueVocabulary(items, limit);
  if (due.length) return due.map((w) => w.lemma);
  if (Array.isArray(items) && items.length) return items.slice(0, limit).map((w) => w.lemma);
  return [...fallback];
}

export function applyProfileTurn(profile, turn, today = getTodayDateStr()) {
  let currentLevel = profile.currentLevel;
  let streak       = profile.independentSuccessStreak;
  let blockages    = profile.consecutiveBlockages;
  let pacing       = profile.pacing;

  if (turn.evidenceType === 'produccion_independiente') {
    streak += 1;
    blockages = 0;
    if (streak >= 2 && currentLevel < 5 && turn.demonstratedLevel > currentLevel) {
      currentLevel = Math.min(5, currentLevel + 1);
      streak = 0;
    }
    if (turn.isSpoken && !turn.subtitlesVisible && turn.demonstratedLevel >= 2 && streak >= 2) {
      pacing = 'amplio';
    } else if (currentLevel >= 1 && pacing === 'suave') {
      pacing = 'natural';
    }
  } else if (turn.evidenceType === 'lapso') {
    streak = 0;
    blockages += 1;
    currentLevel = Math.max(0, currentLevel - 1);
    pacing = 'suave';
  } else {
    streak = 0;
    if (turn.subtitlesVisible || !turn.isSpoken) {
      if (pacing === 'amplio') pacing = 'natural';
    }
  }

  const rememberedFacts = [...(profile.rememberedFacts || [])];
  if (turn.newLearnerFact?.trim().length > 3) {
    const fact = turn.newLearnerFact.trim();
    if (!rememberedFacts.includes(fact)) rememberedFacts.push(fact);
  }
  const cappedFacts = rememberedFacts.slice(-30);

  let capabilities = [...(profile.capabilities || [])];
  if (turn.evidenceType === 'produccion_independiente' && turn.demonstratedLevel >= 1) {
    const capTitle = LEVEL_DESCRIPTIONS[turn.demonstratedLevel]?.focus || `Nivel ${turn.demonstratedLevel}`;
    const capIndex = capabilities.findIndex((c) => c.level === turn.demonstratedLevel);
    if (capIndex >= 0) {
      const ex = capabilities[capIndex];
      const dd = ex.distinctDays.includes(today) ? ex.distinctDays : [...ex.distinctDays, today];
      const cx = ex.contexts.includes(turn.contextSituation) ? ex.contexts : [...ex.contexts, turn.contextSituation];
      const count = ex.occurrencesCount + 1;
      capabilities[capIndex] = {
        ...ex,
        occurrencesCount: count,
        distinctDays: dd,
        contexts: cx,
        isFirm: dd.length >= 2 && cx.length >= 2 && count >= 3,
      };
    } else {
      capabilities.push({
        id: `cap_${turn.demonstratedLevel}`,
        description: capTitle,
        level: turn.demonstratedLevel,
        occurrencesCount: 1,
        distinctDays: [today],
        contexts: [turn.contextSituation],
        isFirm: false,
      });
    }
  }

  const prevTotal = Math.max(
    Number(profile.totalEvaluatedTurns) || 0,
    (profile.evidenceLog || []).filter((e) => e.type !== 'incierto').length
  );
  const totalEvaluatedTurns = turn.evidenceType !== 'incierto' ? prevTotal + 1 : prevTotal;
  const prevActiveDays = Array.isArray(profile.activeDays) ? profile.activeDays : [];
  const activeDays = prevActiveDays.includes(today)
    ? prevActiveDays
    : [...prevActiveDays, today].slice(-365);

  return {
    ...profile,
    currentLevel,
    independentSuccessStreak: streak,
    consecutiveBlockages: blockages,
    pacing,
    rememberedFacts: cappedFacts,
    nextTeachingGoal: turn.nextTeachingGoal || profile.nextTeachingGoal,
    capabilities,
    totalEvaluatedTurns,
    activeDays,
    evidenceLog: [
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        quote: turn.quote,
        type: turn.evidenceType,
        level: turn.demonstratedLevel,
        isSpoken: turn.isSpoken,
        subtitlesVisible: turn.subtitlesVisible,
      },
      ...(profile.evidenceLog || []).slice(0, 49),
    ],
  };
}

function interpolateMilestones(val, milestones) {
  if (val <= milestones[0]) return 0;
  if (val >= milestones[5]) return 5;
  for (let i = 0; i < 5; i++) {
    if (val >= milestones[i] && val <= milestones[i + 1]) {
      return i + (val - milestones[i]) / (milestones[i + 1] - milestones[i]);
    }
  }
  return 0;
}

/**
 * Calcula la estimación científica de nivel MCER (A1–C2) a partir de:
 *  - Desempeño observado en turnos evaluados (45%)
 *  - Vocabulario productivo ponderado por etapa y recuperabilidad FSRS R(t,S) (25%)
 *  - Autonomía y precisión comunicativa (15%)
 *  - Constancia espaciada en días y transferencia entre contextos (15%)
 * Ignora palabras semilla no practicadas y aplica guardias anti-inflado / anti-farming.
 */
export function computeProficiencyAssessment(profile, vocabList = [], today = getTodayDateStr()) {
  const isRealVocab = (p) =>
    !(p?.isStarterSeed === true || (String(p?.id || '').startsWith('seed_') && !p?.userPracticed));
  const realVocab = (Array.isArray(vocabList) ? vocabList : []).filter(isRealVocab);

  const rawLog = Array.isArray(profile?.evidenceLog) ? profile.evidenceLog : [];
  const evalTurns = rawLog.filter((e) => e && e.type !== 'incierto');
  const totalEvaluatedTurns = Math.max(Number(profile?.totalEvaluatedTurns) || 0, evalTurns.length);
  const hasData = totalEvaluatedTurns > 0 || realVocab.length > 0;

  // Días distintos activos
  const activeDaysSet = new Set();
  for (const d of profile?.activeDays || []) {
    if (d) activeDaysSet.add(String(d));
  }
  for (const e of evalTurns) {
    if (Number.isFinite(e.timestamp)) {
      activeDaysSet.add(getTodayDateStr(new Date(e.timestamp)));
    }
  }
  for (const p of realVocab) {
    if (p.everIndependent || (p.retrievalsCount || 0) > 0 || (p.stage || 0) >= 1) {
      for (const d of p.distinctDays || []) {
        if (d) activeDaysSet.add(String(d));
      }
    }
  }
  for (const c of profile?.capabilities || []) {
    for (const d of c?.distinctDays || []) {
      if (d) activeDaysSet.add(String(d));
    }
  }
  const activeDaysCount = activeDaysSet.size;

  // Contextos distintos
  const contextsSet = new Set();
  for (const p of realVocab) {
    for (const ctx of p.contexts || []) {
      const clean = String(ctx || '').trim().toLowerCase();
      if (clean) contextsSet.add(clean);
    }
  }
  for (const c of profile?.capabilities || []) {
    for (const ctx of c?.contexts || []) {
      const clean = String(ctx || '').trim().toLowerCase();
      if (clean) contextsSet.add(clean);
    }
  }
  if (contextsSet.size > 1 && contextsSet.has('general')) {
    contextsSet.delete('general');
  }
  const contextsCount = contextsSet.size === 0 && hasData ? 1 : contextsSet.size;

  // Pilar 1: Desempeño (0..5, peso 45%)
  let sumW = 0;
  let sumWL = 0;
  for (let i = 0; i < evalTurns.length; i++) {
    const e = evalTurns[i];
    const recency = Math.pow(0.94, i);
    const lvl = Math.max(0, Math.min(5, Number(e.level) || 0));
    let w = 0;
    let effLvl = lvl;
    if (e.type === 'produccion_independiente') {
      w = 1.0 * recency;
    } else if (e.type === 'produccion_asistida') {
      w = 0.65 * recency;
    } else {
      w = 0.75 * recency;
      effLvl = Math.max(0, lvl - 0.8);
    }
    sumW += w;
    sumWL += w * effLvl;
  }
  const rawWeightedLevel = sumW > 0 ? sumWL / sumW : 0;
  const sampleConf = totalEvaluatedTurns > 0 ? 1 - Math.exp(-totalEvaluatedTurns / 6) : 0;
  const performanceScore = Math.max(0, Math.min(5, rawWeightedLevel * sampleConf));

  // Pilar 2: Vocabulario productivo FSRS (0..5, peso 25%)
  let effectiveWords = 0;
  let sumR = 0;
  let stableWords = 0;
  for (const p of realVocab) {
    const elapsed = getElapsedDaysForPiece(p, today);
    const s = Number(p.stability) || DEFAULT_STABILITY_BY_STAGE[p.stage || 0] || 1.0;
    const r = computeRetrievability(elapsed, s);
    const stage = Number.isInteger(p.stage) ? p.stage : 0;
    const stageWeight =
      stage >= 3 ? 1.0 : stage === 2 ? 0.65 : stage === 1 && p.everIndependent ? 0.30 : 0.10;
    effectiveWords += stageWeight * r;
    sumR += r;
    if (stage >= 3) stableWords += 1;
  }
  const avgRetentionPct = realVocab.length ? Math.round((sumR / realVocab.length) * 100) : 0;
  const vocabScore = interpolateMilestones(effectiveWords, [0, 12, 35, 85, 175, 320]);

  // Pilar 3: Autonomía y precisión (0..5, peso 15%)
  let autonomySum = 0;
  let independentCount = 0;
  for (const e of evalTurns) {
    if (e.type === 'produccion_independiente') {
      autonomySum += 1.0;
      independentCount += 1;
    } else if (e.type === 'produccion_asistida') {
      autonomySum += 0.55;
    }
  }
  const autonomyRatio = evalTurns.length ? autonomySum / evalTurns.length : 0;
  const successPct = evalTurns.length ? Math.round((independentCount / evalTurns.length) * 100) : 0;
  const autonomyCeiling = Math.min(5, rawWeightedLevel + 0.75);
  const autonomyScore = Math.min(5, autonomyRatio * autonomyCeiling * sampleConf);

  // Pilar 4: Constancia espaciada y transferencia contextual (0..5, peso 15%)
  const daysScore = interpolateMilestones(activeDaysCount, [0, 2, 5, 12, 25, 45]);
  const contextsScore = interpolateMilestones(contextsCount, [0, 2, 3, 5, 6, 7]);
  const firmCapsCount = (profile?.capabilities || []).filter((c) => c?.isFirm).length;
  const rawConsistency = Math.min(
    5,
    0.55 * daysScore + 0.45 * contextsScore + Math.min(1.0, firmCapsCount * 0.25)
  );
  const consistencyCeiling = Math.min(5, Math.max(rawWeightedLevel, vocabScore) + 1.0);
  const consistencyScore = hasData ? Math.min(rawConsistency, consistencyCeiling) : 0;

  // Puntuación compuesta + guardia anti-inflado
  const rawComposite =
    0.45 * performanceScore +
    0.25 * vocabScore +
    0.15 * autonomyScore +
    0.15 * consistencyScore;

  let compositeScore = 0;
  if (!hasData) {
    compositeScore = 0;
  } else if (totalEvaluatedTurns === 0) {
    compositeScore = Math.min(rawComposite, 0.75);
  } else {
    compositeScore = Math.min(5, rawComposite, rawWeightedLevel + 0.85);
  }

  const bandIndex = Math.min(5, Math.floor(compositeScore));
  const bandInfo = LEVEL_DESCRIPTIONS[bandIndex];
  const nextBandInfo = bandIndex < 5 ? LEVEL_DESCRIPTIONS[bandIndex + 1] : null;
  const bandProgressPct = !hasData
    ? 0
    : bandIndex === 5
      ? 100
      : Math.round((compositeScore - bandIndex) * 100);
  const overallPct = !hasData ? 0 : Math.round((compositeScore / 5) * 100);

  let confidence;
  if (totalEvaluatedTurns === 0) {
    confidence = { level: 'none', label: 'Sin evaluar' };
  } else if (totalEvaluatedTurns < 6) {
    confidence = { level: 'low', label: 'Muestra inicial' };
  } else if (totalEvaluatedTurns < 18 || activeDaysCount < 3) {
    confidence = { level: 'medium', label: 'En curso' };
  } else {
    confidence = { level: 'high', label: 'Medición fiable' };
  }

  let nextAction;
  if (!hasData) {
    nextAction = 'Habla o escribe algunos turnos en Charla para calcular tu nivel real.';
  } else if (totalEvaluatedTurns < 6) {
    const rem = 6 - totalEvaluatedTurns;
    nextAction = `Completa ${rem} ${rem === 1 ? 'turno' : 'turnos'} más en Charla para afinar tu estimación.`;
  } else {
    const ranked = [
      { key: 'performance', score: performanceScore },
      { key: 'vocab', score: vocabScore },
      { key: 'autonomy', score: autonomyScore },
      { key: 'consistency', score: consistencyScore },
    ].sort((a, b) => a.score - b.score);
    const weakest = ranked[0].key;
    if (weakest === 'vocab') {
      nextAction = 'Usa tus palabras en días distintos para subir tu léxico activo FSRS.';
    } else if (weakest === 'consistency') {
      nextAction = 'Practica en otro tema o en un día nuevo para consolidar la transferencia.';
    } else if (weakest === 'autonomy') {
      nextAction = 'Responde con frases completas en inglés para subir tu autonomía.';
    } else {
      nextAction = nextBandInfo
        ? `Enfócate en ${nextBandInfo.focus.toLowerCase()}`
        : 'Sigue conversando con naturalidad y matiz para mantener tu maestría.';
    }
  }

  return {
    hasData,
    compositeScore: Number(compositeScore.toFixed(2)),
    bandIndex,
    cefr: bandInfo.cefr,
    cefrName: bandInfo.cefrName,
    bandTitle: bandInfo.title,
    nextCefr: nextBandInfo?.cefr || null,
    bandProgressPct,
    overallPct,
    confidence,
    nextAction,
    metrics: {
      evaluatedTurns: totalEvaluatedTurns,
      successPct,
      realVocabCount: realVocab.length,
      effectiveWords: Number(effectiveWords.toFixed(1)),
      stableWords,
      avgRetentionPct,
      activeDays: activeDaysCount,
      contexts: contextsCount,
      firmCapabilities: firmCapsCount,
    },
    pillars: {
      performance: {
        score: Number(performanceScore.toFixed(2)),
        pct: Math.round((performanceScore / 5) * 100),
      },
      vocab: {
        score: Number(vocabScore.toFixed(2)),
        pct: Math.round((vocabScore / 5) * 100),
      },
      autonomy: {
        score: Number(autonomyScore.toFixed(2)),
        pct: Math.round((autonomyScore / 5) * 100),
      },
      consistency: {
        score: Number(consistencyScore.toFixed(2)),
        pct: Math.round((consistencyScore / 5) * 100),
      },
    },
  };
}
