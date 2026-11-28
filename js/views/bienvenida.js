/**
 * views/bienvenida.js — Pantalla de bienvenida / onboarding (Rediseño UX IA)
 * Tres pasos claros, clave de API cifrada, interruptor de permiso y botón Empezar a hablar.
 */
import { setSetting, getSetting } from '../db.js?v=39';
import { encryptApiKey, normalizeApiKey } from '../gemini.js?v=39';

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

      <div style="flex:1"></div>

      <div style="display:flex;flex-direction:column;gap:8px">
        <label for="api-key-input" style="font-size:14px;font-weight:700;color:var(--muted)">
          Clave de API de Gemini
        </label>
        <input
          id="api-key-input"
          type="password"
          autocomplete="off"
          spellcheck="false"
          placeholder="Pega tu clave aquí"
          class="settings-pill-input"
          style="height:56px;border-radius:28px;margin-bottom:0"
          aria-label="Clave de API de Gemini"
        />
        <p id="key-error" style="font-size:13px;color:#E74C3C;margin-top:2px" hidden>
          Escribe tu clave de Gemini API para continuar.
        </p>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
        <span style="font-size:15px;line-height:1.4">Permito enviar mi voz y texto a Gemini</span>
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
        class="btn btn-gold btn-full"
        type="button"
        style="height:60px;border-radius:30px;font-size:17px;font-weight:800"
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
