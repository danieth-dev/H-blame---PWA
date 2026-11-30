/**
 * views/charla-word-sheet.js — Subcontrolador de la hoja de palabra en Charla.
 */
import { apiExplainWord, clearExplainCache } from '../gemini.js?v=51';
import { live } from '../live.js?v=51';
import { pronounceWithLive } from '../live-pronounce.js?v=51';
import { speakWordBrowser } from '../tts.js?v=51';

function compactMeaning(text, maxLen = 96) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const m = /^(.+?[.!?])(?:\s|$)/.exec(clean);
  if (m && m[1].length <= maxLen) return m[1];
  let cut = clean.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace > maxLen * 0.5) cut = cut.slice(0, lastSpace);
  return cut.replace(/[,;:\s]+$/, '') + '…';
}

export function createWordSheet(
  container,
  { ensureAiPermission, getSituationTitle, syncMicButton, onPracticeWord }
) {
  const backdrop  = container.querySelector('#word-sheet-backdrop');
  const titleEl   = container.querySelector('#word-sheet-title');
  const metaEl    = container.querySelector('#word-sheet-meta');
  const bodyEl    = container.querySelector('#word-sheet-body');
  const exampleEl = container.querySelector('#word-sheet-example');
  const practiceBtn = container.querySelector('#word-sheet-practice');
  const closeBtn  = container.querySelector('#word-sheet-close');
  const speakBtn  = container.querySelector('#word-sheet-speak');
  const retryBtn  = container.querySelector('#word-sheet-retry');

  let word = '';
  let sentence = '';
  let phonetic = '';
  let spanishPron = '';
  let meaning = '';
  let example = '';
  let ready = false;
  let reqSeq = 0;
  let destroyed = false;

  async function loadExplain({ force = false } = {}) {
    if (!word) return;
    const reqId = ++reqSeq;
    ready = false;
    practiceBtn.disabled = true;
    meaning = '';
    example = '';
    metaEl.textContent = '…';
    bodyEl.textContent = 'Buscando significado…';
    bodyEl.dataset.pending = '1';
    exampleEl.textContent = '';
    retryBtn.hidden = true;
    try {
      const result = await apiExplainWord({ word, sentence, force });
      if (destroyed || reqId !== reqSeq) return;
      delete bodyEl.dataset.pending;
      word = result.word || word;
      phonetic = result.phonetic || '';
      spanishPron = result.spanishPronunciation || '';
      meaning = result.contextualExplanation || '';
      example = result.exampleUsage || '';
      titleEl.textContent = word;
      speakBtn.setAttribute('aria-label', `Escuchar ${word}`);
      const pos = result.partOfSpeech || 'palabra';
      metaEl.textContent = [phonetic, spanishPron ? `«${spanishPron}»` : '', pos].filter(Boolean).join(' · ');
      bodyEl.textContent = meaning;
      exampleEl.textContent = example;
      retryBtn.hidden = !result.offline;
      ready = Boolean(meaning);
      practiceBtn.disabled = !ready;
    } catch (err) {
      if (destroyed || reqId !== reqSeq) return;
      delete bodyEl.dataset.pending;
      console.warn('Explicar palabra falló:', err?.message || err);
      metaEl.textContent = '';
      bodyEl.textContent =
        err?.message === 'NO_KEY'
          ? 'No hay clave de API configurada. Ve a Ajustes para añadirla.'
          : 'No pude consultar el significado ahora.';
      exampleEl.textContent = '';
      retryBtn.hidden = err?.message === 'NO_KEY';
    }
  }

  retryBtn.addEventListener('click', async () => {
    clearExplainCache(word, sentence);
    await loadExplain({ force: true });
  });

  speakBtn.addEventListener('click', () => {
    const target = word || titleEl.textContent.trim();
    if (!target) return;
    ensureAiPermission(async () => {
      speakBtn.disabled = true;
      speakBtn.setAttribute('aria-busy', 'true');
      try {
        let ok = false;
        try {
          ok = await pronounceWithLive(target);
        } catch (e) {
          console.warn('Live pronounce:', e?.message || e);
        }
        if (!ok) await speakWordBrowser(target);
      } finally {
        speakBtn.disabled = false;
        speakBtn.removeAttribute('aria-busy');
        syncMicButton();
      }
    });
  });

  practiceBtn.addEventListener('click', async () => {
    if (!ready) return;
    const target = (word || titleEl.textContent || '').trim();
    const meaningSnap = compactMeaning(meaning, 96);
    const quoteSnap = (example || sentence || '').trim().slice(0, 140);
    backdrop.hidden = true;
    if (!target) return;

    if (meaningSnap) {
      try {
        await live.upsertVocabPiece(
          {
            lemma: target.toLowerCase(),
            heardForm: target,
            quote: quoteSnap || target,
            meaning: meaningSnap,
            phonetic,
            spanishPronunciation: spanishPron,
          },
          { isIndependent: false, situation: getSituationTitle() || 'general', isLapse: false }
        );
      } catch (_) {}
    }
    onPracticeWord(target);
  });

  closeBtn.addEventListener('click', () => {
    backdrop.hidden = true;
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) backdrop.hidden = true;
  });

  return {
    async open(nextWord, nextSentence) {
      word = nextWord;
      sentence = nextSentence;
      titleEl.textContent = nextWord;
      speakBtn.setAttribute('aria-label', `Escuchar ${nextWord}`);
      speakBtn.disabled = false;
      backdrop.hidden = false;
      await loadExplain({ force: false });
    },
    destroy() {
      destroyed = true;
      backdrop.hidden = true;
    },
  };
}
