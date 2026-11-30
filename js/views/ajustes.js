/**
 * views/ajustes.js — Pantalla de ajustes (Rediseño UX IA)
 * Apariencia Crema/Tinta, clave cifrada, interruptor de permiso, minutos, intereses, uso y licencia Mural.
 */
import { getSetting, setSetting, clearUsageData } from '../db.js?v=52';
import { encryptApiKey, normalizeApiKey } from '../gemini.js?v=52';
import { live } from '../live.js?v=52';
import {
  THEME_CREMA,
  THEME_TINTA,
  normalizeTheme,
  saveTheme,
} from '../theme.js?v=52';

export async function mountAjustes(container) {
  container.innerHTML = `
    <div class="view-ajustes">
      <div class="ajustes-head">
        <h2 class="view-title">Ajustes</h2>
      </div>

      <!-- ESTILO -->
      <div class="settings-block">
        <div class="settings-block__kicker">ESTILO</div>
        <div class="settings-block__title">Apariencia</div>
        <div class="settings-block__sub">Crema de día o tinta cálida de noche.</div>
        <div class="style-cards" role="group" aria-label="Estilo visual">
          <button type="button" class="style-card style-card--crema" data-theme="${THEME_CREMA}" aria-pressed="false">
            <div class="style-card__name">Crema</div>
            <div class="style-card__hint">Lienzo claro</div>
          </button>
          <button type="button" class="style-card style-card--tinta" data-theme="${THEME_TINTA}" aria-pressed="false">
            <div class="style-card__name">Tinta</div>
            <div class="style-card__hint">Noche cálida</div>
          </button>
        </div>
      </div>

      <!-- GEMINI API -->
      <div class="settings-block">
        <div class="settings-block__kicker">GEMINI API</div>
        <div class="settings-block__title">Clave de API</div>
        <div class="settings-block__sub">Se guarda cifrada en tu dispositivo.</div>
        <input
          id="key-input"
          type="password"
          autocomplete="off"
          spellcheck="false"
          placeholder="Pega tu clave aquí"
          class="settings-pill-input"
          aria-label="Clave"
        />
        <div class="settings-actions">
          <button id="btn-save-key" class="btn btn-gold btn--sm" type="button">
            Guardar
          </button>
          <button id="btn-clear-key" class="btn btn-danger-outline btn--sm" type="button">
            Borrar
          </button>
        </div>
        <p id="key-msg" class="settings-msg" hidden></p>
      </div>

      <!-- PRIVACIDAD E IA -->
      <div class="settings-block">
        <div class="settings-block__kicker">PRIVACIDAD E IA</div>
        <div class="settings-block__title">Permiso para enviar voz y texto</div>
        <div class="settings-block__sub">Permite que Háblame envíe tu voz y respuestas a Gemini.</div>
        <div class="settings-perm-row">
          <button
            id="btn-toggle-ai"
            type="button"
            role="switch"
            aria-checked="true"
            aria-label="Permiso para enviar voz y texto"
            class="toggle-switch"
          >
            <span class="toggle-switch__thumb"></span>
          </button>
          <span id="ai-status-text" class="settings-perm-status">Concedido</span>
        </div>
      </div>

      <!-- SESIÓN -->
      <div class="settings-block">
        <div class="settings-block__kicker">SESIÓN</div>
        <div class="settings-block__title">Límite de voz</div>
        <div class="settings-block__sub">Tope de seguridad para sesiones con micrófono. El chat escrito no tiene límite.</div>
        <div class="minute-pills" id="minute-pills">
          <button type="button" class="minute-pill" data-min="5">5 min</button>
          <button type="button" class="minute-pill" data-min="10">10 min</button>
          <button type="button" class="minute-pill" data-min="15">15 min</button>
          <button type="button" class="minute-pill" data-min="20">20 min</button>
          <button type="button" class="minute-pill" data-min="30">30 min</button>
          <button type="button" class="minute-pill" data-min="0">Sin límite</button>
        </div>
      </div>

      <!-- INTERESES -->
      <div class="settings-block">
        <div class="settings-block__kicker">INTERESES</div>
        <div class="settings-block__title">Temas que te gustan</div>
        <div class="settings-block__sub">Háblame puede tocarlos si encajan en la charla.</div>
        <textarea
          id="interests-input"
          class="settings-textarea selectable"
          rows="2"
          placeholder="Música, cocina, viajes…"
          aria-label="Temas que te gustan"
        ></textarea>
        <button id="btn-save-interests" class="btn btn-gold btn--sm" type="button">
          Guardar intereses
        </button>
        <p id="interests-msg" class="settings-msg" hidden></p>
      </div>

      <!-- DATOS DE USO -->
      <div class="settings-block">
        <div class="settings-block__kicker">DATOS DE USO</div>
        <div class="settings-block__title">Historial y progreso</div>
        <div id="voice-ms" class="settings-block__sub">0 s de voz</div>
        <button id="btn-clear-usage" class="btn btn-danger-outline btn--sm" type="button">
          Borrar datos de uso
        </button>
        <p id="usage-msg" class="settings-msg" hidden></p>
      </div>

      <!-- LICENCIA -->
      <div class="settings-block">
        <div class="settings-block__kicker">LICENCIA</div>
        <div class="settings-block__sub settings-block__sub--flush">
          Partes de este software adaptan Mural. Copyright &copy; 2026 Hackmamba (MIT).
        </div>
        <button id="btn-show-notice" class="btn btn-secondary btn--xs" type="button">
          Ver aviso de licencia
        </button>
      </div>

      <div class="settings-footer">
        Háblame PWA · local-first
      </div>
    </div>

    <!-- Sheet de Aviso de Licencia -->
    <div id="notice-sheet-backdrop" class="sheet-backdrop" hidden>
      <div class="sheet" role="dialog" aria-labelledby="notice-sheet-title">
        <span class="sheet__handle"></span>
        <h3 id="notice-sheet-title" class="sheet__title">Aviso de licencia (Mural)</h3>
        <pre class="selectable sheet__code">Parts of this software adapt Mural.
Copyright (c) 2026 Hackmamba

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.</pre>
        <button id="notice-sheet-close" class="btn btn-secondary btn-full btn--sm" type="button">
          Cerrar
        </button>
      </div>
    </div>

    <!-- Sheet de Confirmar Borrar datos de uso -->
    <div id="clear-usage-backdrop" class="sheet-backdrop" hidden>
      <div class="sheet" role="dialog" aria-labelledby="clear-usage-title">
        <span class="sheet__handle"></span>
        <h3 id="clear-usage-title" class="sheet__title">¿Borrar todos los datos de uso?</h3>
        <p class="sheet__text">
          Se borrarán tus conversaciones, tu libreta de palabras, tu nivel estimado y el tiempo de voz. Tu clave de API y preferencias se conservan.
        </p>
        <div class="word-sheet__actions">
          <button id="btn-confirm-clear-usage" class="btn btn-danger-outline btn-full btn--lg" type="button">
            Borrar todo
          </button>
          <button id="btn-cancel-clear-usage" class="btn btn-secondary btn-full btn--sm" type="button">
            Cancelar
          </button>
        </div>
      </div>
    </div>
  `;

  const keyInput         = container.querySelector('#key-input');
  const keyMsg           = container.querySelector('#key-msg');
  const interestsInput   = container.querySelector('#interests-input');
  const interestsMsg     = container.querySelector('#interests-msg');
  const voiceMsEl        = container.querySelector('#voice-ms');
  const usageMsg         = container.querySelector('#usage-msg');
  const clearBackdrop    = container.querySelector('#clear-usage-backdrop');
  const btnConfirmClear  = container.querySelector('#btn-confirm-clear-usage');
  const btnCancelClear   = container.querySelector('#btn-cancel-clear-usage');
  const aiStatusText     = container.querySelector('#ai-status-text');
  const btnToggleAi    = container.querySelector('#btn-toggle-ai');
  const minPills       = container.querySelectorAll('#minute-pills .minute-pill');
  const styleCards     = container.querySelectorAll('.style-card');
  const noticeBackdrop = container.querySelector('#notice-sheet-backdrop');
  const noticeClose    = container.querySelector('#notice-sheet-close');
  const btnShowNotice  = container.querySelector('#btn-show-notice');

  let [existingCipher, minuteLimit, interests, voiceMs, aiPermission, uiTheme] = await Promise.all([
    getSetting('apiKey'),
    getSetting('minuteLimit'),
    getSetting('interests'),
    getSetting('voiceMs'),
    getSetting('aiPermission'),
    getSetting('uiTheme'),
  ]);

  minuteLimit = minuteLimit != null ? Number(minuteLimit) : 10;
  aiPermission = aiPermission === 'granted' ? 'granted' : 'withdrawn';
  let currentTheme = normalizeTheme(
    uiTheme || document.documentElement.getAttribute('data-theme')
  );

  if (existingCipher) {
    keyInput.placeholder = '(guardada)';
  }

  interestsInput.value = interests ?? '';
  voiceMsEl.textContent = formatVoiceTime(voiceMs ?? 0);

  function updateStyleUi(theme) {
    currentTheme = normalizeTheme(theme);
    styleCards.forEach((btn) => {
      const on = btn.dataset.theme === currentTheme;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  updateStyleUi(currentTheme);

  styleCards.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.theme;
      updateStyleUi(next);
      await saveTheme(next);
    });
  });

  function updateAiUi() {
    const isGranted = aiPermission === 'granted';
    btnToggleAi.setAttribute('aria-checked', isGranted ? 'true' : 'false');
    aiStatusText.textContent = isGranted ? 'Concedido' : 'Revocado';
  }
  updateAiUi();

  btnToggleAi.addEventListener('click', async () => {
    aiPermission = aiPermission === 'granted' ? 'withdrawn' : 'granted';
    await setSetting('aiPermission', aiPermission);
    updateAiUi();
    if (aiPermission !== 'granted' && live.active) {
      await live.stop('permission_revoked');
    }
  });

  function updateMinUi(val) {
    minuteLimit = val === 0 ? 0 : Math.max(1, Math.min(60, val));
    minPills.forEach((p) => {
      p.classList.toggle('active', parseInt(p.dataset.min, 10) === minuteLimit);
    });
  }
  updateMinUi(minuteLimit);

  minPills.forEach((p) => {
    p.addEventListener('click', async () => {
      const v = parseInt(p.dataset.min, 10);
      updateMinUi(v);
      await setSetting('minuteLimit', v);
    });
  });

  const btnSaveKey = container.querySelector('#btn-save-key');
  btnSaveKey.addEventListener('click', async () => {
    const raw = normalizeApiKey(keyInput.value);
    keyMsg.hidden = false;
    if (!raw) {
      keyMsg.textContent = 'Escribe tu clave de API primero.';
      return;
    }
    btnSaveKey.disabled = true;
    try {
      const cipher = await encryptApiKey(raw);
      await setSetting('apiKey', cipher);
      keyInput.value = '';
      keyInput.placeholder = '(guardada)';
      keyMsg.textContent = 'Clave guardada y cifrada.';
    } catch (e) {
      console.warn('Error cifrando clave:', e);
      keyMsg.textContent = 'No se pudo cifrar la clave en este origen (requiere HTTPS o localhost).';
    } finally {
      btnSaveKey.disabled = false;
      setTimeout(() => { keyMsg.hidden = true; }, 2400);
    }
  });

  container.querySelector('#btn-clear-key').addEventListener('click', async () => {
    await setSetting('apiKey', null);
    if (live.active) {
      await live.stop('key_cleared');
    }
    keyInput.value = '';
    keyInput.placeholder = 'Pega tu clave aquí';
    keyMsg.hidden = false;
    keyMsg.textContent = 'Clave borrada.';
    setTimeout(() => { keyMsg.hidden = true; }, 2400);
  });

  container.querySelector('#btn-save-interests').addEventListener('click', async () => {
    await setSetting('interests', interestsInput.value.trim());
    interestsMsg.hidden = false;
    interestsMsg.textContent = 'Intereses guardados.';
    setTimeout(() => { interestsMsg.hidden = true; }, 2200);
  });

  container.querySelector('#btn-clear-usage').addEventListener('click', () => {
    clearBackdrop.hidden = false;
  });
  btnCancelClear.addEventListener('click', () => {
    clearBackdrop.hidden = true;
  });
  clearBackdrop.addEventListener('click', (e) => {
    if (e.target === clearBackdrop) clearBackdrop.hidden = true;
  });
  btnConfirmClear.addEventListener('click', async () => {
    btnConfirmClear.disabled = true;
    try {
      await live.resetUsageState();
      await clearUsageData();
      try {
        sessionStorage.removeItem('hablame_situation');
        sessionStorage.removeItem('hablame_practice_words');
        sessionStorage.removeItem('hablame_new_topic');
      } catch (_) {}
      voiceMsEl.textContent = formatVoiceTime(0);
      clearBackdrop.hidden = true;
      usageMsg.hidden = false;
      usageMsg.textContent = 'Datos de uso borrados.';
      setTimeout(() => { usageMsg.hidden = true; }, 2600);
    } finally {
      btnConfirmClear.disabled = false;
    }
  });

  btnShowNotice.addEventListener('click', () => { noticeBackdrop.hidden = false; });
  noticeClose.addEventListener('click', () => { noticeBackdrop.hidden = true; });
  noticeBackdrop.addEventListener('click', (e) => {
    if (e.target === noticeBackdrop) noticeBackdrop.hidden = true;
  });
}

function formatVoiceTime(ms) {
  const total   = Math.round((ms || 0) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes <= 0) return `${seconds} s de voz`;
  return `${minutes} min ${seconds} s de voz`;
}
