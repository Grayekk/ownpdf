/*
  OwnPDF – lib/libreoffice.js: dokładna konwersja Office → PDF silnikiem LibreOffice skompilowanym do WebAssembly
  (@matbee/libreoffice-converter, MPL-2.0). Ładowane dopiero po kliknięciu „Dokładna konwersja”.

  Jedyny wyjątek od zasady „zero sieci”: jednorazowe pobranie samego silnika (soffice.wasm + soffice.data)
  z unpkg w przypiętej wersji. Pliki użytkownika nigdy nie opuszczają przeglądarki – silnik działa w Workerze.
  Pobrany silnik leży w Cache Storage („ownpdf-lo-<wersja>”), a Service Worker (sw.js) podaje go pod adresem
  lo-engine/<wersja>/… z nagłówkami COOP/COEP – dzięki temu po pierwszym razie działa także offline.
*/
(function () {
  'use strict';
  const O = window.OwnPDF;
  const t = O.t;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const LO_VERSION = '2.7.2';
  const CDN = 'https://unpkg.com/@matbee/libreoffice-converter@' + LO_VERSION + '/wasm/';
  const CACHE = 'ownpdf-lo-' + LO_VERSION;
  const base = new URL('.', document.baseURI).href;
  const local = f => base + 'lo-engine/' + LO_VERSION + '/' + f;
  const FILES = [
    { name: 'soffice.wasm', size: 147416331, type: 'application/wasm' },
    { name: 'soffice.data', size: 99735918, type: 'application/octet-stream' }
  ];
  const TOTAL = FILES.reduce((a, f) => a + f.size, 0);
  const DOWNLOAD_MB = 150; // przesyłane (wasm skompresowany gzipem ~49 MB + dane ~100 MB)
  const mb = n => (n / 1048576).toFixed(0);

  let converter = null, convP = null;
  let queue = Promise.resolve();
  let abort = null;

  const dlg = $('lo-dlg');
  function show({ msg, warn, go, cancel = true, progress = false }) {
    $('lo-msg').innerHTML = msg;
    $('lo-warn').hidden = !warn;
    if (warn) $('lo-warn').textContent = warn;
    $('lo-prog').hidden = !progress;
    $('lo-go').hidden = !go;
    if (go) $('lo-go').textContent = go;
    $('lo-cancel').hidden = !cancel;
    if (!dlg.open) dlg.showModal();
  }
  function setProgress(pct, text) {
    $('lo-prog').hidden = false;
    const bar = $('lo-bar');
    if (pct == null) bar.removeAttribute('value'); else bar.value = Math.max(0, Math.min(100, pct));
    $('lo-pt').textContent = text || '';
  }
  function close() { if (dlg.open) dlg.close(); }
  /** Czeka na „Pobierz” (true) albo „Anuluj” / Esc (false). */
  function ask() {
    return new Promise(resolve => {
      const done = v => { $('lo-go').onclick = $('lo-cancel').onclick = null; dlg.oncancel = null; resolve(v); };
      $('lo-go').onclick = () => done(true);
      $('lo-cancel').onclick = () => { close(); done(false); };
      dlg.oncancel = () => done(false);
      $('lo-go').focus();
    });
  }

  /** Słabe urządzenie: mało pamięci albo telefon – silnik potrzebuje 1–2 GB RAM. */
  function weakDevice() {
    const mem = navigator.deviceMemory;
    const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    return (mem && mem < 4) || phone;
  }

  async function cached() {
    if (!('caches' in window)) return false;
    const c = await caches.open(CACHE);
    for (const f of FILES) {
      const r = await c.match(local(f.name));
      if (!r) return false;
    }
    return true;
  }

  /** Pobiera silnik z unpkg do Cache Storage, z postępem; AbortController przerywa. */
  async function download() {
    abort = new AbortController();
    $('lo-cancel').onclick = () => abort.abort();
    dlg.oncancel = e => { e.preventDefault(); abort.abort(); };
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const c = await caches.open(CACHE);
    let done = 0;
    for (const f of FILES) {
      if (await c.match(local(f.name))) { done += f.size; continue; }
      const res = await fetch(CDN + f.name, { signal: abort.signal, mode: 'cors', credentials: 'omit' });
      if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        chunks.push(value);
        got += value.length;
        const all = done + got;
        setProgress((all / TOTAL) * 100, t('loDl', { done: mb(all), total: mb(TOTAL), pct: Math.round((all / TOTAL) * 100) }));
      }
      if (got !== f.size) throw new Error(t('loSize', { name: f.name }));
      const blob = new Blob(chunks, { type: f.type });
      chunks.length = 0;
      await c.put(local(f.name), new Response(blob, { headers: { 'Content-Type': f.type, 'Content-Length': String(f.size) } }));
      done += f.size;
    }
    abort = null;
  }

  async function engine() {
    if (converter) return converter;
    if (!convP) {
      convP = (async () => {
        const mod = await import(base + 'vendor/libreoffice/browser.js');
        const conv = new mod.WorkerBrowserConverter({
          sofficeJs: base + 'vendor/libreoffice/soffice.js',
          sofficeWasm: local('soffice.wasm'),
          sofficeData: local('soffice.data'),
          sofficeWorkerJs: base + 'vendor/libreoffice/soffice.worker.js',
          browserWorkerJs: base + 'vendor/libreoffice/browser.worker.global.js',
          onProgress: p => { if (p && typeof p.percent === 'number' && p.phase !== 'complete') setProgress(null, t('loStarting')); }
        });
        await conv.initialize();
        converter = conv;
        return conv;
      })();
      convP.catch(() => { convP = null; });
    }
    return convP;
  }

  /** Bez izolacji (COOP/COEP) silnik nie ruszy – potrzebny Service Worker i jedno przeładowanie strony. */
  async function ensureIsolated() {
    if (window.crossOriginIsolated) return true;
    if (!('serviceWorker' in navigator) || !window.isSecureContext) {
      show({ msg: esc(t('loNoSupport')), cancel: true });
      $('lo-cancel').onclick = close;
      return false;
    }
    const lost = O.S.pages.length > 0;
    show({ msg: esc(t('loReload')) + (lost ? '<br><b>' + esc(t('loReloadLost')) + '</b>' : ''), go: t('loReloadBtn') });
    if (await ask()) {
      try { sessionStorage.setItem('ownpdf-reload-for-lo', '1'); } catch (e) { /* tryb prywatny */ }
      location.reload();
    }
    return false;
  }

  async function run(file, ext, replaceId) {
    if (!(await ensureIsolated())) return;
    if (!(await cached())) {
      const warn = weakDevice() ? t('loWeak') : '';
      show({ msg: esc(t('loAsk', { mb: DOWNLOAD_MB, unpacked: Math.round(TOTAL / 1e6) })), warn, go: t('loGoBtn') });
      if (!(await ask())) { O.toast(t('loCancelled')); return; }
      $('lo-go').hidden = true;
      setProgress(0, t('loDl', { done: 0, total: mb(TOTAL), pct: 0 }));
      try {
        await download();
      } catch (e) {
        abort = null;
        close();
        if (e && e.name === 'AbortError') { O.toast(t('loCancelled')); return; }
        O.notice(esc(t('loDlFail', { msg: (e && e.message) || e })), 'bad');
        return;
      }
    }
    show({ msg: esc(t('loConverting', { name: file.name })), cancel: false, progress: true });
    setProgress(null, t('loStarting'));
    try {
      const conv = await engine();
      setProgress(null, t('loConverting', { name: file.name }));
      const res = await conv.convert(new Uint8Array(await file.arrayBuffer()), { outputFormat: 'pdf' }, file.name);
      const before = O.snapshot();
      const src = await O.addPdf(file.name, new Uint8Array(res.data), { replace: replaceId, extra: { office: { file, ext, engine: 'libreoffice', mode: 'exact' } } });
      close();
      if (src) { O.commit(before); O.toast(t('loDone', { name: file.name })); }
    } catch (e) {
      console.error(e);
      close();
      O.notice(esc(t('loFail', { name: file.name, msg: (e && e.message) || e })), 'bad');
    }
  }

  window.OwnPDFExact = {
    /** Kolejkuje konwersje – silnik przetwarza jeden plik naraz. */
    convert(file, ext, replaceId) {
      queue = queue.then(() => run(file, ext, replaceId)).catch(e => console.error(e));
      return queue;
    },
    cached, LO_VERSION, TOTAL
  };
})();
