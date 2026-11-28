/**
 * views/charla-help.js — Subcontrolador del panel inline "UNA AYUDA" en Charla.
 */
import { getSetting } from '../db.js?v=41';
import { apiRequestHelp, deriveQuickStarters } from '../gemini.js?v=41';
import { live } from '../live.js?v=41';

export function createHelpPanel(
  container,
  { getLastTutorLine, isMeaningVisible, onSelectStarter, onUsedHelp, scrollToBottom }
) {
  const card       = container.querySelector('#help-card');
  const closeBtn   = container.querySelector('#help-card-close');
  const simpleText = container.querySelector('#help-simple-text');
  const simpleSub  = container.querySelector('#help-simple-sub');
  const startersEl = container.querySelector('#help-starters');
  const triggerBtn = container.querySelector('#btn-help');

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

  closeBtn.addEventListener('click', () => {
    card.hidden = true;
  });

  triggerBtn.addEventListener('click', async () => {
    if (!card.hidden) {
      card.hidden = true;
      return;
    }
    onUsedHelp();
    const lastLine = getLastTutorLine();

    simpleText.textContent = 'Simplificando la pregunta…';
    simpleSub.hidden = true;
    renderStarters(deriveQuickStarters(lastLine));
    card.hidden = false;
    scrollToBottom();

    try {
      const hasPerm = (await getSetting('aiPermission')) === 'granted';
      const result = await apiRequestHelp({ lastTutorSpeech: lastLine });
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
      simpleText.textContent = 'What do you do to relax?';
      console.warn('Help error:', err);
    }
  });

  return {
    hide() {
      card.hidden = true;
    },
  };
}
