# AGENTS.md — Háblame PWA

PWA estática y local-first de conversación en inglés. **No** hay `package.json`, bundler, paso de build, suite de tests, linter, typechecker ni CI.

## Ejecutar y verificar

- Sirve la raíz del repositorio: `python -m http.server 3001` y abre `http://localhost:3001`. Usa la IP LAN de la máquina para probar en un teléfono.
- `file://` no funciona: los módulos ES, el service worker, `crypto.subtle` y el micrófono requieren HTTP/HTTPS.
- `PRODUCT.md` menciona `npm run dev` en el puerto 3000; está desactualizado — no existe proyecto npm.
- No hay comprobaciones automatizadas. Verifica en un navegador a ancho de teléfono. Los cambios de voz, micrófono y audio requieren un navegador real con una clave de Gemini.
- Tras cambios en JS/CSS/SW, haz recarga forzada y revisa DevTools → Application → Service Workers.

## Ritual de cache-busting (crítico)

- Versión actual: **52**. Aparece en cada import local de módulo ES (`./db.js?v=52`), en las URLs de CSS/iconos/scripts en `index.html` y en `CACHE_NAME = 'hablame-v52'` en `sw.js`.
- Al publicar, sube el **mismo** número en todas partes (incluida la nota de versión en `SISTEMA.md`). Mezclar valores de `?v=` crea instancias duplicadas de módulos y rompe el estado compartido (especialmente el singleton `live` y la conexión a la DB).
- Añade cada nuevo JS/CSS/asset a `PRECACHE` en `sw.js`, o no funcionará offline. `sw.js` no lleva query string.
- Saltarse el incremento hace que los teléfonos conserven módulos/SW antiguos; commits anteriores corrigieron pantallas en blanco causadas exactamente por esto.

## Arquitectura

- `index.html` es el shell. `js/router.js` abre IndexedDB, migra el `localStorage` heredado `tertulia_*`, asegura la clave, aplica el tema y monta la ruta por hash.
- Cada `js/views/*.js` exporta `mountX(container, { navigate })` y puede devolver una función de desmontaje (Charla delega sus hojas/paneles en `js/views/charla-word-sheet.js` y `js/views/charla-help.js`). El router limpia `#view` antes de montar; no conserves referencias al DOM entre rutas.
- `js/live.js` es un singleton dueño del WebSocket de Gemini Live, micrófono (`AudioWorkletNode` vía `js/pcm-worklet.js` con respaldo `ScriptProcessorNode`), reproducción PCM, temporizadores, tool calls e historial de chat. Las vistas solo se suscriben a sus eventos `EventTarget` y nunca deben abrir un segundo socket Live principal.
- Invariantes del protocolo Live: el modelo es `models/gemini-3.8-live` (voz `Aoede`, PCM16 16 kHz entrada / 24 kHz salida), cuyas constantes y reproductor PCM16 compartido viven en `js/live-audio.js`. Nunca envíes `thinkingConfig` en el setup de Live y nunca renderices `part.text` en la UI (puede filtrar razonamiento) — usa solo `outputTranscription.text` e `inputTranscription.text`.
- Navegar fuera de Charla **no** debe detener Live ni el temporizador Pomodoro (`js/pomodoro.js`). El callback de desmontaje solo quita listeners de la vista; al volver a Charla se redibuja el estado actual.
- El chat escrito intenta primero Live en modo solo texto (`skipMic`) y solo cae a Flash HTTP como respaldo. Mantén ese orden; Flash es el respaldo por cuota, no el modo por defecto.
- La pronunciación de palabras importa `pronounceWithLive` directamente desde `js/live-pronounce.js` (no existe `live.speakOnce`), con `js/tts.js` (`speakWordBrowser`) como respaldo. No debe tocar la sesión de charla y solo debe llamar a Live cuando `aiPermission === 'granted'`.
- Las situaciones tienen una única fuente en `js/situations.js`, consumida por `js/views/temas.js` y `js/live.js` (`SITUATIONS_BY_ID` y `SITUATION_IDS_STR` en `TOOL_DECLARATIONS`). Cambia ese módulo para editar id, título o prompt.
- No hay backend. `js/gemini.js` llama directamente a Google desde el navegador (`MODELS_LIGHT` para subtítulos/explicaciones/ayuda; `MODELS_CHAT` para el respaldo escrito en Flash mediante `apiSendTurn`; no existe `apiInitConversation`), y `DEFAULT_API_KEY` debe permanecer vacío. En desarrollo puede sembrarse una clave con `localStorage.hablame_api_key_seed`, tras lo cual se cifra (PBKDF2 + AES-GCM) en IndexedDB.
- Protege toda llamada a Gemini (Live voz/texto, `pronounceWithLive`, Flash HTTP) detrás de `aiPermission === 'granted'`.
- Aplica `minuteLimit` (por defecto 10 min, `0 = Sin límite`) solo en sesiones con micrófono abierto (`_startMinuteLimit` en `js/live.js`); el chat escrito no tiene tope y el Pomodoro discreto (`js/pomodoro.js`) gestiona bloques voluntarios en Charla.

## Datos

- IndexedDB `hablame_v1` es la fuente de verdad, abierta solo por `js/db.js`. Stores: `profile`, `vocabulary`, `settings`, `sessions` (`saveSession` poda automáticamente a las últimas 20 sesiones).
- No subas `DB_VER` salvo que cambie el esquema, y no borres la DB para “arreglar” estado.
- `settings` es clave/valor: `apiKey`, `aiPermission`, `uiTheme`, `minuteLimit`, `pomodoroConfig`, `interests`, `onboardingDone`, `activeSession`, `voiceMs`, `searches`, más el flag interno `ls_migrated` (`js/db.js`).
- `activeSession` restaura la charla visible tras recargar. Restaurar no debe abrir el micrófono automáticamente.
- El paso de datos entre vistas usa `sessionStorage`: `hablame_situation`, `hablame_practice_words`, `hablame_new_topic`.
- El tema se guarda en IDB `settings.uiTheme` más `localStorage.hablame_theme`; el script inline en `index.html` evita el FOUC. Mantén ambas rutas funcionando.
- El tema ejecutable por defecto es **Tinta**, aunque `DESIGN.md` llame a Crema el tema por defecto.

## Invariantes pedagógicas

- `js/pedagogy.js` es puro (sin DB ni DOM): estabilidad FSRS-lite, etapas 0–3, niveles 0–5. `js/learning.js` valida la evidencia léxica. No dupliques ni saltes esta lógica en una vista.
- `acceptWords` descarta evidencia salvo que la cita (`quote`) sea un fragmento exacto del turno del aprendiz, la forma (`form`) esté dentro de la cita, la confianza sea 0.8–1 y el idioma sea `en`. Máximo 6 palabras por turno.
- `kind` se degrada a `assisted` cuando el significado está visible, la entrada es escrita o el tutor usó la forma en los últimos 90 segundos. Esto es intencional (efecto de generación); no lo “arregles”.
- Solo la producción independiente (`everIndependent`) puede alcanzar la etapa 3, y `deriveStageFromMemory` además exige ≥3 días distintos, ≥2 contextos, `stability >= 11` y `retrievability >= 0.78`. Las palabras en etapa 0 siempre tocan para repaso. Conserva la guardia contra práctica masiva.
- Las herramientas Live son las únicas mutaciones dirigidas por el modelo; el modelo nunca escribe en IndexedDB. `_runTool` aplica idempotencia de ~3 s y poda entradas expiradas. Mantén el respaldo SRS determinista (`detectUsedVocabularyInTurn` en `js/pedagogy.js`, invocado por `_autoCheckSrsInUserTurn` en `js/live.js` y `processFlashAssessment` en `js/views/charla.js`): los objetivos de una sola palabra coinciden solo por token completo (las frases con espacios coinciden por subcadena), y Live deduplica frente a llamadas recientes a `guardar_palabra` por `result.lemma` exacto dentro de 6 s.
- El prompt del tutor debe producir solo inglés. El español es copy de UI y texto de subtítulos. El habla no debe contener markdown ni asteriscos.

## Convenciones de UI

- El copy de la interfaz está en español; el habla del tutor está en inglés. No traduzcas la interfaz al inglés.
- Usa SVGs de trazo desde `js/icons.js`, nunca emojis ni iconos inline improvisados.
- Usa tokens de `css/tokens.css`. `--cream` es el lienzo y `--ink` el texto; en Tinta sus valores se invierten (lienzo oscuro, texto crema). No hardcodees la antigua paleta melocotón.
- Controles custom pensados para móvil: usa pills/steppers en lugar de `<select>` nativos. El menú contextual está desactivado globalmente salvo dentro de `.selectable`.
- Conserva el aviso de licencia MIT de Mural en `NOTICE` y la hoja de licencia embebida en `js/views/ajustes.js`.
- `DESIGN.md` es la referencia visual (llama a Crema por defecto; el código usa Tinta por defecto). `SISTEMA.md` tiene el detalle técnico profundo y coincide con v41.

## Dónde leer antes de cambiar comportamiento

- Intención de producto y reglas de voz: `PRODUCT.md`, `DESIGN.md`
- Eventos Live, tools, SRS, esquema de almacenamiento y rutas: `SISTEMA.md`
- Comportamiento real: `js/live.js`, `js/pedagogy.js`, `js/learning.js`, `js/views/charla.js`
