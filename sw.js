/* Hablame PWA – Service Worker
   Estrategia: network-first; cache solo sin conexion.
   Subir CACHE_NAME en cada publicacion.
*/
const CACHE_NAME = 'hablame-v51';

self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/tokens.css',
  './css/base.css',
  './css/components.css',
  './css/layout.css',
  './js/router.js',
  './js/db.js',
  './js/gemini.js',
  './js/live.js',
  './js/live-audio.js',
  './js/live-pronounce.js',
  './js/pcm-worklet.js',
  './js/pomodoro.js',
  './js/situations.js',
  './js/theme.js',
  './js/tts.js',
  './js/icons.js',
  './js/pedagogy.js',
  './js/learning.js',
  './js/views/bienvenida.js',
  './js/views/charla.js',
  './js/views/charla-word-sheet.js',
  './js/views/charla-help.js',
  './js/views/temas.js',
  './js/views/palabras.js',
  './js/views/ajustes.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/icon-monochrome-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon.svg',
  './icons/favicon-32.png',
  './favicon.ico',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((c) => c.addAll(PRECACHE))
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.ok && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(e.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const hit =
          (await caches.match(e.request)) ||
          (await caches.match(e.request, { ignoreSearch: true })) ||
          (e.request.mode === 'navigate' ? await caches.match('./index.html') : null);
        return (
          hit ||
          new Response('Sin conexión', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        );
      })
  );
});
