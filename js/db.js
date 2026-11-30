/**
 * db.js — Único módulo que abre IndexedDB hablame_v1
 * Reglas native-pwa:
 *  - No borrar la base para probar
 *  - Solo insertar semilla si la clave falta
 *  - No subir versión de DB si el esquema no cambió
 */

const DB_NAME = 'hablame_v1';
const DB_VER  = 1;

let _db = null;
let _dbPromise = null;

/** Abre (o reutiliza) la conexión. */
export function openDB() {
  if (_db) return Promise.resolve(_db);
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;

      // profile: { key: 'en', ...LearnerProfile }
      if (!db.objectStoreNames.contains('profile')) {
        db.createObjectStore('profile', { keyPath: 'targetLanguageId' });
      }

      // vocabulary: { id, languageId, lemma, ... }
      if (!db.objectStoreNames.contains('vocabulary')) {
        const vs = db.createObjectStore('vocabulary', { keyPath: 'id' });
        vs.createIndex('languageId', 'languageId');
        vs.createIndex('lemma', 'lemma');
      }

      // settings: { key, value }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }

      // sessions: historial de conversaciones
      if (!db.objectStoreNames.contains('sessions')) {
        const ss = db.createObjectStore('sessions', { autoIncrement: true, keyPath: 'id' });
        ss.createIndex('createdAt', 'createdAt');
      }
    };

    req.onblocked = () => console.warn('IndexedDB bloqueada por otra pestaña');

    req.onsuccess = (e) => {
      _db = e.target.result;
      _db.onversionchange = () => {
        _db?.close();
        _db = null;
        _dbPromise = null;
      };
      _db.onclose = () => {
        _db = null;
        _dbPromise = null;
      };
      resolve(_db);
    };

    req.onerror = () => {
      _dbPromise = null;
      reject(req.error);
    };
  });
  return _dbPromise;
}

async function withStore(storeName, mode, run) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let resultReq = null;
    if (mode === 'readonly') {
      resultReq = run(store);
      resultReq.onsuccess = () => resolve(resultReq.result ?? null);
      resultReq.onerror = () => reject(resultReq.error);
    } else {
      run(store);
      tx.oncomplete = () => resolve();
    }
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('TX_ABORTED'));
  });
}

/** Lee un valor del store settings por su clave. */
export function getSetting(key) {
  return withStore('settings', 'readonly', (s) => s.get(key)).then((r) => r?.value ?? null);
}

/** Escribe (upsert) un valor en settings. */
export function setSetting(key, value) {
  return withStore('settings', 'readwrite', (s) => s.put({ key, value }));
}

/** Carga el perfil del aprendiz (languageId = 'en'). */
export function getProfile(languageId = 'en') {
  return withStore('profile', 'readonly', (s) => s.get(languageId));
}

/** Guarda (upsert) el perfil. */
export function putProfile(profile) {
  return withStore('profile', 'readwrite', (s) => s.put(profile));
}

/** Devuelve todo el vocabulario para un languageId. */
export function getAllVocabulary(languageId = 'en') {
  return withStore('vocabulary', 'readonly', (s) => s.index('languageId').getAll(languageId)).then(
    (r) => r ?? []
  );
}

/** Upsert de una pieza de vocabulario. */
export function putVocab(piece) {
  return withStore('vocabulary', 'readwrite', (s) => s.put(piece));
}

/** Upsert de varias piezas de vocabulario en una sola transacción. */
export function putVocabBatch(pieces) {
  if (!pieces.length) return Promise.resolve();
  return withStore('vocabulary', 'readwrite', (s) => {
    for (const p of pieces) s.put(p);
  });
}

const MAX_SESSIONS = 20;

/** Guarda una sesión de conversación y poda las más antiguas más allá de MAX_SESSIONS. */
export function saveSession(session) {
  return withStore('sessions', 'readwrite', (s) => {
    s.add(session);
    const cursorReq = s.index('createdAt').openCursor(null, 'prev');
    let seen = 0;
    cursorReq.onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor) return;
      seen += 1;
      if (seen > MAX_SESSIONS) cursor.delete();
      cursor.continue();
    };
  });
}

/**
 * Borra todos los datos de uso y aprendizaje (perfil, vocabulario, sesiones, charla activa y contadores).
 * Conserva configuración del usuario (apiKey, aiPermission, uiTheme, minuteLimit, interests, onboardingDone).
 */
export async function clearUsageData() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['profile', 'vocabulary', 'sessions', 'settings'], 'readwrite');
    tx.objectStore('profile').clear();
    tx.objectStore('vocabulary').clear();
    tx.objectStore('sessions').clear();
    const settings = tx.objectStore('settings');
    settings.put({ key: 'activeSession', value: null });
    settings.put({ key: 'voiceMs', value: 0 });
    settings.put({ key: 'searches', value: 0 });
    settings.delete('starter_vocab_seeded_v37');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('TX_ABORTED'));
  });
}

/* ──────────────────────────────────────────────
   Migración desde localStorage (primera apertura)
   ────────────────────────────────────────────── */
export async function migrateFromLocalStorage() {
  const migrated = await getSetting('ls_migrated');
  if (migrated) return;

  try {
    const rawProfile = localStorage.getItem('tertulia_profile_en');
    const rawVocab   = localStorage.getItem('tertulia_vocab_en');

    if (rawProfile) {
      const p = JSON.parse(rawProfile);
      await putProfile(p);
      localStorage.removeItem('tertulia_profile_en');
    }
    if (rawVocab) {
      const items = JSON.parse(rawVocab);
      if (Array.isArray(items)) await putVocabBatch(items);
      localStorage.removeItem('tertulia_vocab_en');
    }
    await setSetting('ls_migrated', true);
  } catch (e) {
    console.warn('Migración desde localStorage falló:', e);
  }
}
