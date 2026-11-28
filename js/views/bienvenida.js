/**
 * views/bienvenida.js — Pantalla de bienvenida / onboarding (Rediseño UX IA)
 * Tres pasos claros, clave de API cifrada, interruptor de permiso y botón Empezar a hablar.
 */
import { setSetting, getSetting } from '../db.js?v=41';
import { encryptApiKey, normalizeApiKey } from '../gemini.js?v=41';

export async function mountBienvenida(container, { navigate }) {
  container.innerHTML = `
    <div class="view-bienvenida">
      <div>
        <div class="view-bienvenida__title">Háblame</div>
        <div class="view-bienvenida__sub">
          Tu compañero para hablar inglés, sin sentir que estás en un examen.
        </div>
      </div>

      <div class="onboarding-steps">
        <div class="onboarding-step">
          <span class="onboarding-step__num">1</span>
          <div>
            <div class="onboarding-step__title">Habla, no estudies</div>
            <div class="onboarding-step__desc">Conversas en inglés; el español solo te acompaña.</div>
          </div>
        </div>

        <div class="onboarding-step">
          <span class="onboarding-step__num">2</span>
          <div>
            <div class="onboarding-step__title">Tu clave de Gemini</div>
            <div class="onboarding-step__desc">Se guarda cifrada en tu dispositivo.</div>
          </div>
        </div>

        <div class="onboarding-step">
          <span class="onboarding-step__num">3</span>
          <div>
            <div class="onboarding-step__title">Tu permiso</div>
            <div class="onboarding-step__desc">Enviamos tu voz y texto a Gemini para conversar.</div>
          </div>
        </div>
      </div>

      <div class="flex-1"></div>

      <div class="bienvenida-field">
        <label for="api-key-input" class="bienvenida-label">
          Clave de API de Gemini
        </label>
        <input
          id="api-key-input"
          type="password"
          autocomplete="off"
          spellcheck="false"
          placeholder="Pega tu clave aquí"
          class="settings-pill-input bienvenida-input"
          aria-label="Clave de API de Gemini"
        />
        <p id="key-error" class="bienvenida-error" hidden>
          Escribe tu clave de Gemini API para continuar.
        </p>
      </div>

      <div class="bienvenida-perm">
        <span>Permito enviar mi voz y texto a Gemini</span>
        <button
          id="btn-perm-toggle"
          type="button"
          role="switch"
          aria-checked="true"
          aria-label="Permito enviar mi voz y texto a Gemini"
          class="toggle-switch"
        >
          <span class="toggle-switch__thumb"></span>
        </button>
      </div>

      <button
        id="btn-enter"
        class="btn btn-gold btn-full btn--xl"
        type="button"
      >
        Empezar a hablar
      </button>
    </div>
  `;

  const existingCipher = await getSetting('apiKey');
  const savedPerm      = await getSetting('aiPermission');
  const input          = container.querySelector('#api-key-input');
  const errEl          = container.querySelector('#key-error');
  const permBtn        = container.querySelector('#btn-perm-toggle');
  const btnEnter       = container.querySelector('#btn-enter');

  let permGranted = savedPerm ? savedPerm === 'granted' : true;
  function syncPermSwitch() {
    permBtn.setAttribute('aria-checked', permGranted ? 'true' : 'false');
  }
  syncPermSwitch();

  permBtn.addEventListener('click', () => {
    permGranted = !permGranted;
    syncPermSwitch();
  });

  if (existingCipher) {
    input.placeholder = '(guardada)';
    input.value = '';
  }

  btnEnter.addEventListener('click', async () => {
    errEl.hidden = true;
    const raw = normalizeApiKey(input.value);

    if (!raw && existingCipher) {
      await setSetting('aiPermission', permGranted ? 'granted' : 'withdrawn');
      await setSetting('onboardingDone', true);
      navigate('/charla', true);
      return;
    }

    if (!raw) {
      errEl.textContent = 'Escribe tu clave de Gemini API para continuar.';
      errEl.hidden = false;
      input.focus();
      return;
    }

    btnEnter.disabled = true;
    try {
      const cipher = await encryptApiKey(raw);
      await setSetting('apiKey', cipher);
      await setSetting('aiPermission', permGranted ? 'granted' : 'withdrawn');
      await setSetting('onboardingDone', true);
      navigate('/charla', true);
    } catch (e) {
      console.warn('Error cifrando clave en bienvenida:', e);
      errEl.textContent = 'No se pudo cifrar la clave en este origen (requiere HTTPS o localhost).';
      errEl.hidden = false;
    } finally {
      btnEnter.disabled = false;
    }
  });
}
