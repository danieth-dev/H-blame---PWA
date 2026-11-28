/**
 * live-pronounce.js — Conexión Live aislada solo para pronunciar una palabra.
 * No toca la sesión de charla (singleton live.js).
 */
import { getSetting } from './db.js?v=46';
import { getDecryptedApiKey } from './gemini.js?v=46';
import { LIVE_WS_PATH, buildLiveSetup, createPcmPlayer } from './live-audio.js?v=46';

const SYSTEM = `You are a pronunciation speaker only.
When given an English word, speak that single word aloud once, clearly, with natural stress.
Do not say anything else. Do not greet. Do not ask questions. Do not explain. Do not continue any conversation.`;

let _abort = null;
let _runSeq = 0;

/**
 * Pronuncia una palabra con Aoede en un WebSocket aparte.
 * @returns {Promise<boolean>}
 */
export async function pronounceWithLive(word) {
  const w = String(word || '').trim();
  if (!w) return false;

  const runId = ++_runSeq;
  try {
    _abort?.();
  } catch (_) {}

  if ((await getSetting('aiPermission')) !== 'granted') return false;
  if (runId !== _runSeq) return false;

  const key = await getDecryptedApiKey();
  if (!key) throw new Error('NO_KEY');
  if (runId !== _runSeq) return false;

  let ws = null;
  let heardAudio = false;
  let closed = false;
  let hardTimer = null;
  let abortResolve = null;
  const player = createPcmPlayer();

  const cleanup = (fromAbort = false) => {
    if (closed) return;
    closed = true;
    clearTimeout(hardTimer);
    hardTimer = null;
    if (ws && ws.readyState <= WebSocket.OPEN) {
      try {
        ws.close();
      } catch (_) {}
    }
    ws = null;
    player.flush();
    if (_abort === abortThis) _abort = null;
    if (fromAbort) abortResolve?.();
  };
  const abortThis = () => cleanup(true);
  _abort = abortThis;

  try {
    player.warm();

    await new Promise((resolve, reject) => {
      let setupDone = false;
      let turnDone = false;
      abortResolve = () => {
        if (!turnDone) {
          turnDone = true;
          resolve();
        }
      };
      const fail = (e) => {
        if (!closed && !turnDone) {
          turnDone = true;
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      };

      ws = new WebSocket(`${LIVE_WS_PATH}?key=${encodeURIComponent(key)}`);

      const finishOk = async () => {
        if (turnDone || closed) return;
        turnDone = true;
        await player.waitDrain(heardAudio ? 6000 : 500);
        resolve();
      };

      ws.onopen = () => {
        if (closed || runId !== _runSeq) return;
        ws.send(JSON.stringify(buildLiveSetup({ systemText: SYSTEM })));
      };

      ws.onmessage = async (ev) => {
        if (closed || runId !== _runSeq) return;
        let msg;
        try {
          const data = typeof ev.data === 'string' ? ev.data : await ev.data.text();
          msg = JSON.parse(data);
        } catch (_) {
          return;
        }
        if (closed || runId !== _runSeq) return;

        if (msg.setupComplete !== undefined) {
          if (setupDone) return;
          setupDone = true;
          ws.send(
            JSON.stringify({
              clientContent: {
                turns: [
                  {
                    role: 'user',
                    parts: [{ text: `Speak only this English word once, then stop: ${w}` }],
                  },
                ],
                turnComplete: true,
              },
            })
          );
          return;
        }

        if (msg.error) {
          fail(new Error(msg.error.message || 'Live pronounce error'));
          return;
        }

        const sc = msg.serverContent;
        if (!sc) return;

        if (sc.modelTurn?.parts) {
          for (const part of sc.modelTurn.parts) {
            if (closed || runId !== _runSeq) return;
            if (part.inlineData?.data) {
              try {
                if (player.queue(part.inlineData.data)) heardAudio = true;
              } catch (_) {}
            }
          }
        }

        if (sc.turnComplete || sc.generationComplete) {
          await finishOk();
        }
      };

      ws.onerror = () => fail(new Error('WS_PRONOUNCE_ERROR'));
      ws.onclose = () => {
        if (closed) return;
        if (!setupDone && !turnDone) fail(new Error('WS_PRONOUNCE_CLOSED'));
        else if (!turnDone) finishOk();
      };

      hardTimer = setTimeout(() => {
        if (!turnDone && !closed) finishOk();
      }, 16000);
    });

    return heardAudio;
  } catch (e) {
    console.warn('pronounceWithLive:', e?.message || e);
    return false;
  } finally {
    cleanup(false);
  }
}
