# SISTEMA — Háblame PWA

Última actualización: 2026-11-28

## Qué hace la app

Háblame es un compañero de conversación de inglés para el teléfono. El tutor habla solo inglés (variedad internacional); el español aparece debajo como subtítulo de significado. El usuario puede responder en voz o teclado, en español, inglés o mezclando los dos. La lógica pedagógica adapta el nivel (0–5) sin penalizar por tener subtítulos visibles e integra **Repetición Espaciada Científica (FSRS-lite + SLA)** directamente dentro de la conversación.

## Stack técnico (según native-pwa)

- HTML5 semántico + módulos ES nativos, sin bundler ni build step
- Vanilla CSS con custom properties y tokens de `DESIGN.md`
- Servido por `python -m http.server 3001` en local; preparado para GitHub Pages en producción
- `file://` nunca funciona (Service Worker y ES modules requieren contexto seguro HTTP/HTTPS)

## Voz en directo (Gemini Live)

| Pieza | Valor |
|---|---|
| Servicio | `js/live.js` (singleton: WS, mic, PCM, tools) + `js/live-audio.js` (setup/player PCM16) |
| Vista | `js/views/charla.js` + `charla-word-sheet.js` + `charla-help.js` (solo dibujan y escuchan eventos) |
| Situaciones | `js/situations.js` (fuente única para Temas y Live) |
| Modelo | `models/gemini-3.8-live` |
| Endpoint | `wss://…/v1beta.GenerativeService.BidiGenerateContent?key=` |
| Voz | Aoede |
| Audio salida | PCM16 24 kHz |
| Audio entrada | PCM16 16 kHz con filtro pasa-altos/bajos + downsampling anti-aliasing (`js/pcm-worklet.js`, respaldo `ScriptProcessorNode`), compuerta anti-eco y VAD paciente (`silenceDurationMs: 1300`) |
| thinkingConfig | no se envía |
| UI de texto Live | solo `outputTranscription.text` (nunca `part.text`) |
| Clave | `settings.apiKey` cifrada en IndexedDB (Ajustes / bienvenida) |
| Sin clave / sin permiso | no hay sesión Live; banner y CTA a Ajustes |

### Eventos UI (`live`)

`started` · `stopped` · `listening` · `speaking` · `thinking` · `micLevel` · `idleTick` · `transcript` · `needSubtitle` · `error` · `tool` · `situation`

Banner: Apagado / Escuchando / Respondiendo.

### Flash (resto)

`js/gemini.js` (móvil / free tier):
- Subtítulos + explicar: `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3.5-flash`
- Escribir / ayuda: `gemini-3.5-flash` → `gemini-3.8-flash`
- Caché de explicaciones; si falla todo, glosa local + «Reintentar»
- **Escribir**: Live **sin mic** (misma API que Hablar; evita cuota Flash). Flash solo si Live no arranca.
- **Hablar**: Live + mic (si ya había sesión solo-texto, activa el mic sin cortar).
- Subtítulos: caché por frase, anti-duplicado, «Sin traducción» con toque para reintentar.
- Hoja de palabra: bocina → conexión Live **aislada** (`js/live-pronounce.js`, Aoede); no usa la sesión de charla. TTS del navegador solo si falla.

### Tools Live (el modelo no escribe en IDB)

| Tool | Efecto |
|---|---|
| `guardar_palabra` | `applyVocabularyUsage` + vocabulario |
| `listar_palabras_pendientes` | overdue (hasta 5) |
| `actualizar_perfil_turno` | `applyProfileTurn` + perfil |
| `cambiar_situacion` | situación de la sesión + evento UI |
| `cerrar_sesion` | cierra Live |

Idempotencia ~3 s en mutaciones. Error claro al modelo si falla o es ambigua.

### Repetición Espaciada Científica (FSRS-lite en `js/pedagogy.js`)

Basada en la curva de olvido de ley de potencia (Wickelgren 1974 / FSRS) y principios de adquisición de segundas lenguas (SLA):

- **Recuperabilidad continua $R(t, S)$**: `computeRetrievability(elapsedDays, stability)` calcula la probabilidad de recordar una palabra tras $t$ días según su estabilidad $S \in [0.5, 180]$ días:
  $$R(t, S) = \left(1 + \frac{19}{81}\frac{t}{S}\right)^{-0.5}$$
  Cuando $t = S$, $R = 0.90$ (umbral óptimo de dificultad deseable de Bjork).
- **Guardia contra práctica masiva (Spacing vs. Massed Practice)**: repetir una palabra varias veces en la misma sesión actualiza su timestamp pero aplica ganancia mínima a $S$, evitando inflar artificialmente la etapa hasta que ocurra una recuperación espaciada real.
- **Recuperación activa vs. asistida (Generation Effect)**: el uso independiente (`wasIndependent: true`) multiplica la ganancia de estabilidad $S$ y reduce la dificultad $D \in [1, 10]$; para alcanzar la etapa `Estable (3)` se exige al menos una producción independiente (`everIndependent: true`), $\ge 3$ días distintos, $\ge 2$ contextos, $S \ge 11$ días y $R \ge 0.78$.
- **Diversidad contextual (Transfer-Appropriate Processing)**: usar una palabra en una situación distinta (`situationId` en `contextsUsed`) otorga un bono del $+25\%$ de estabilidad.
- **Rastreo determinista en vivo (`_autoCheckSrsInUserTurn`)**: además del tool `guardar_palabra`, al cerrarse el turno del usuario en `js/live.js` se verifica determinísticamente si produjo alguna palabra objetivo o pendiente de repaso, garantizando el avance de memoria y emitiendo el chip de recompensa (`+1 palabra` o `Memoria ↑`).

### Sesión y navegación

- Cambiar de ruta **no** mata Live ni el Pomodoro (`js/pomodoro.js`); al volver a Charla se redibuja el estado.
- Recargar restaura `activeSession` (historial visible); Live **no** auto-abre el mic.
- Reconexión: historial inyectado una vez como contexto privado (no releer en voz alta).
- «Nueva charla»: confirma → archiva/borra solo la charla visible → sesión limpia; no borra vocabulario ni perfil.
- Idle: recordatorio ~15 s; cierre ~30 s. Límite de voz (`minuteLimit`, `0 = Sin límite`) solo aplica con micrófono abierto; el chat escrito es libre y el Pomodoro en Charla permite bloques discretos con tiempo oculto o visible.

## Datos en el dispositivo (local-first)

Base de datos: **IndexedDB** `hablame_v1` (un solo módulo `js/db.js`).

| Store | keyPath | Índices | Propósito |
|---|---|---|---|
| `profile` | `"targetLanguageId"` | — | Perfil pedagógico (`en`) |
| `vocabulary` | `id` | `languageId`, `lemma` | Vocabulario con etapas |
| `settings` | `key` | — | Ajustes, permiso, sesión activa, clave |
| `sessions` | `id` (auto) | `createdAt` | Historial archivado (poda automática a 20) |

### Claves de settings

| Clave | Tipo | Por defecto | Propósito |
|---|---|---|---|
| `apiKey` | string cifrado (PBKDF2 + AES-GCM) | `null` | Clave Gemini (nunca en el repo) |
| `aiPermission` | `"granted"` \| `"withdrawn"` | `"withdrawn"` | Consentimiento voz/texto → Gemini |
| `uiTheme` | `"crema"` \| `"tinta"` | `"tinta"` | Tema visual elegido en Ajustes |
| `minuteLimit` | number | 10 | Tope de seguridad de voz en minutos (`0 = Sin límite`) |
| `pomodoroConfig` | object | `{focusMin:10,...}` | Preferencias del Pomodoro discreto |
| `interests` | string | `""` | Temas de interés |
| `onboardingDone` | boolean | false | Bienvenida completada |
| `activeSession` | object | `null` | Charla visible (recargar no la pierde) |
| `voiceMs` | number | 0 | Tiempo de voz acumulado |
| `searches` | number | 0 | Contador de consultas de actualidad |
| `ls_migrated` | boolean | false | Flag interno de migración `localStorage` |

## Rutas (hash router)

| Hash | Vista | Archivo |
|---|---|---|
| `#/` | Bienvenida | `js/views/bienvenida.js` |
| `#/charla` | Charla Live + Flash | `js/views/charla.js` |
| `#/temas` | Situaciones | `js/views/temas.js` |
| `#/palabras` | Libreta | `js/views/palabras.js` |
| `#/ajustes` | Estilo (Crema/Tinta), clave, permiso, límite | `js/views/ajustes.js` |

## Reglas nativas y gestos (native-pwa)

1. Menú contextual desactivado salvo `.selectable`; sin drag de vínculos; scroll con `touch-action: pan-y` y `overscroll-behavior: contain`.
2. Controles custom (pills, steppers); sin `<select>` nativo de Android.
3. Service Worker **red-primero**; caché `hablame-v52` (`updateViaCache: 'none'`, reload al activar). Imports JS con `?v=52` en cadena (gemini/live/db).
   - Cabecera: solo wordmark «Háblame» (sin icono).
   - Iconos PWA: `icons/icon-*.png` con `purpose: any`; `icons/icon-maskable-*.png` con `purpose: maskable` (pájaro al 52 % en zona segura). Apple: `icon-512` a sangre. Tras cambiar iconos hay que borrar el acceso directo e instalar de nuevo.
   - Marca: `assets/logo.png` (bienvenida); fuentes en `assets/brand/`.
   - Prompt: puede usar contracciones e informalidad natural; no forzar jerga en cada turno.
   - Estilo: `settings.uiTheme` (`crema` | `tinta`) + `localStorage hablame_theme` (arranque sin FOUC). Tokens en `css/tokens.css`; aplica `js/theme.js`. Temas: pasteles claros en Crema, tintas cálidas por ficha en Tinta.
   - Iconos UI: SVG de trazo en `js/icons.js` (sin emoji), también en Temas.
4. Aviso Mural (`NOTICE`) embebido en la app.
