/**
 * views/charla-help.js — Subcontrolador del panel inline "UNA AYUDA" en Charla.
 */
import { getSetting } from '../db.js?v=44';
import { apiRequestHelp, deriveQuickStarters } from '../gemini.js?v=44';
import { live } from '../live.js?v=44';

export function createHelpPanel(
  container,
  { getLastTutorLine, isMeaningVisible, onSelectStarter, onUsedHelp, onToggle = null, scrollToBottom }
) {
  const card       = container.querySelector('#help-card');
  const closeBtn   = container.querySelector('#help-card-close');
  const simpleText = container.querySelector('#help-simple-text');
  const simpleSub  = container.querySelector('#help-simple-sub');
  const startersEl = container.querySelector('#help-starters');
  const triggerBtn = container.querySelector('#btn-help');
  let reqSeq = 0;

  function setOpen(open) {
    card.hidden = !open;
    if (!open) {
      reqSeq += 1;
      delete simpleText.dataset.pending;
    }
    triggerBtn.classList.toggle('btn-circle-lg--blue', open);
    triggerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    onToggle?.(open);
  }

  function renderStarters(starters) {
    startersEl.innerHTML = '';
    for (const s of starters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'help-starter-pill';
      btn.textContent = s;
      btn.addEventListener('click', () => {
        onSelectStarter(s.replace(/…|\.\.\.$/g, '').trim() + ' ');
      });
      startersEl.appendChild(btn);
    }
  }

  closeBtn.addEventListener('click', () => setOpen(false));

  triggerBtn.addEventListener('click', async () => {
    if (!card.hidden) {
      setOpen(false);
      return;
    }
    onUsedHelp();
    const lastLine = getLastTutorLine();
    const reqId = ++reqSeq;

    simpleText.textContent = 'Simplificando la pregunta…';
    simpleText.dataset.pending = '1';
    simpleSub.hidden = true;
    renderStarters(deriveQuickStarters(lastLine));
    setOpen(true);
    scrollToBottom();

    try {
      const hasPerm = (await getSetting('aiPermission')) === 'granted';
      const result = await apiRequestHelp({ lastTutorSpeech: lastLine });
      if (reqId !== reqSeq || card.hidden) return;
      delete simpleText.dataset.pending;
      simpleText.textContent = result.tutorSpeech || 'What do you do to relax?';
      if (result.subtitleTranslation && isMeaningVisible()) {
        simpleSub.textContent = result.subtitleTranslation;
        simpleSub.hidden = false;
      }
      if (Array.isArray(result.starters) && result.starters.length) {
        renderStarters(result.starters);
      }
      if (hasPerm && live.active && live.ready && !live.speaking) {
        live.sendText(
          'Say the last idea again in one simpler short English sentence, then wait. Do not read this note aloud.',
          true
        );
      }
    } catch (err) {
      if (reqId !== reqSeq || card.hidden) return;
      delete simpleText.dataset.pending;
      simpleText.textContent = 'What do you do to relax?';
      console.warn('Help error:', err);
    }
  });

  return {
    hide() {
      setOpen(false);
    },
    isOpen() {
      return !card.hidden;
    },
  };
}
