/*
  OwnPDF – sw.js: praca offline i izolacja (COOP/COEP) potrzebna silnikowi LibreOffice.
  - Aplikacja i biblioteki z vendor/ trafiają do pamięci przy instalacji (reszta – przy pierwszym użyciu).
  - Silnik LibreOffice (soffice.wasm, soffice.data – ok. 247 MB) leży w osobnej pamięci „ownpdf-lo-…”;
    zapisuje go tam strona (lib/libreoffice.js) po pobraniu z unpkg, a tutaj tylko go podajemy pod adresem lo-engine/….
  - Do każdej odpowiedzi z naszej domeny dokładamy nagłówki Cross-Origin-Opener-Policy / -Embedder-Policy,
    bo GitHub Pages nie pozwala ich ustawić, a bez nich przeglądarka nie da SharedArrayBuffer (wątki WebAssembly).
  Pliki użytkownika nigdy tu nie trafiają – Service Worker obsługuje wyłącznie pliki samej aplikacji.
*/
'use strict';
const VERSION = '1.0.1';
const APP = 'ownpdf-app-' + VERSION;
const LO_VERSION = '2.7.2';
const LO = 'ownpdf-lo-' + LO_VERSION;

const CORE = [
  './', 'index.html', 'style.css', 'app.js', 'i18n.js', 'worker.js', 'manifest.webmanifest', 'logo.svg',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'lib/core.js', 'lib/pdfops.js', 'lib/xml.js', 'lib/office-fast.js', 'lib/libreoffice.js',
  'vendor/pdf-lib/pdf-lib.min.js', 'vendor/fontkit/fontkit.umd.min.js', 'vendor/jszip/jszip.min.js',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs', 'vendor/fonts/NotoSans-Regular.ttf'
];
// szybka konwersja Office i małe pliki LibreOffice – próbujemy od razu, ale ich brak nie blokuje instalacji
const EXTRA = [
  'vendor/docx-to-pdf/docx-to-pdf.wasm', 'vendor/sheetjs/xlsx.full.min.js',
  'vendor/fonts/Carlito-Regular.ttf', 'vendor/fonts/Carlito-Bold.ttf', 'vendor/fonts/Caladea-Regular.ttf', 'vendor/fonts/Caladea-Bold.ttf',
  'vendor/fonts/LiberationSans-Regular.ttf', 'vendor/fonts/LiberationSans-Bold.ttf', 'vendor/fonts/LiberationSerif-Regular.ttf', 'vendor/fonts/LiberationSerif-Bold.ttf',
  'vendor/libreoffice/browser.js', 'vendor/libreoffice/browser.worker.global.js', 'vendor/libreoffice/soffice.js', 'vendor/libreoffice/soffice.worker.js'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(APP);
    await c.addAll(CORE);
    await Promise.all(EXTRA.map(u => c.add(u).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith('ownpdf-') && k !== APP && k !== LO) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

/** Kopia odpowiedzi z nagłówkami izolacji (COOP/COEP/CORP). */
function isolate(res) {
  if (!res || res.status === 0 || res.type === 'opaque' || res.type === 'opaqueredirect') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // np. pobieranie silnika z unpkg – bez zmian
  const scope = new URL(self.registration.scope).pathname;
  const rel = url.pathname.startsWith(scope) ? url.pathname.slice(scope.length) : url.pathname;

  // silnik LibreOffice – tylko z pamięci (zapisuje go strona po pobraniu)
  if (rel.startsWith('lo-engine/')) {
    e.respondWith((async () => {
      const hit = await (await caches.open(LO)).match(url.pathname);
      return isolate(hit || new Response('LibreOffice engine not downloaded', { status: 404 }));
    })());
    return;
  }

  e.respondWith((async () => {
    const c = await caches.open(APP);
    if (req.mode === 'navigate') {
      // strona: najpierw sieć (świeża wersja), bez sieci – z pamięci
      // każda strona pod własnym adresem (bez ?…) – strony docelowe nie nadpisują aplikacji
      const key = url.origin + url.pathname;
      try {
        const res = await fetch(req);
        if (res.ok) c.put(key, res.clone());
        return isolate(res);
      } catch (err) {
        const hit = (await c.match(key)) || (await c.match(scope + 'index.html'));
        return isolate(hit || new Response('Offline', { status: 503 }));
      }
    }
    // biblioteki (przypięte wersje): z pamięci
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit && rel.startsWith('vendor/')) return isolate(hit);
    // pliki aplikacji (style, skrypty): najpierw sieć, żeby po aktualizacji HTML, CSS i JS były z tej samej wersji;
    // bez sieci – z pamięci
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok && res.type === 'basic') c.put(req, res.clone());
      return isolate(res);
    } catch (err) {
      return isolate(hit || new Response('Offline', { status: 503 }));
    }
  })());
});
