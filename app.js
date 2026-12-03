/*
  OwnPDF – app.js: interfejs stołu roboczego.
  Pliki użytkownika: odczyt z dysku/schowka → pdf.js (miniatury, w jego Workerze) i worker.js (pdf-lib) → pobranie.
  Żadnych zapytań sieciowych z plikami użytkownika.
*/
(function () {
  'use strict';
  const C = window.OwnPDFCore;
  const I = window.OwnPDFI18n;

  // ============================================================ Język
  // ?lang=pl|en w adresie, potem zapamiętany wybór, potem język przeglądarki. Zmiana bez przeładowania (stół zostaje).
  let LANG = (() => {
    try {
      const u = new URLSearchParams(location.search).get('lang');
      if (u === 'pl' || u === 'en') { localStorage.setItem('ownpdf-lang', u); return u; }
      return localStorage.getItem('ownpdf-lang') || (/^pl/i.test(navigator.language || '') ? 'pl' : 'en');
    } catch (e) { return 'pl'; }
  })();
  const L = () => (LANG === 'en' ? 1 : 0);
  function t(key, vars) {
    const m = I.M[key];
    let s = m ? m[L()] : key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? vars[k] : ''));
    return s;
  }
  const pl = (n, key) => C.plural(n, I.M[key][L()], LANG);

  // ============================================================ Narzędzia
  const $ = id => document.getElementById(id);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = id => '<svg aria-hidden="true"><use href="#' + id + '"/></svg>';
  const isTyping = el => el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);

  let toastTimer;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  /** Komunikat nad siatką (z przyciskiem zamknięcia i opcjonalnymi akcjami). */
  function notice(html, cls = '', actions = []) {
    const p = document.createElement('div');
    p.className = 'note ' + cls;
    p.innerHTML = '<span>' + html + '</span>';
    const span = p.firstChild;
    actions.forEach(a => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn small'; b.textContent = a.label;
      b.addEventListener('click', () => { a.run(); if (a.close !== false) p.remove(); });
      span.appendChild(document.createElement('br'));
      span.appendChild(b);
    });
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'icon-btn'; x.setAttribute('aria-label', LANG === 'en' ? 'Close' : 'Zamknij');
    x.innerHTML = icon('i-x');
    x.addEventListener('click', () => p.remove());
    p.appendChild(x);
    $('notices').appendChild(p);
    return p;
  }

  let busyTimer = null, busyDepth = 0;
  /** Pokazuje „pracuję…” dopiero po 250 ms (bez migania przy szybkich operacjach). */
  async function withBusy(msg, fn) {
    busyDepth++;
    $('busy-t').textContent = msg;
    if (!busyTimer) busyTimer = setTimeout(() => { $('busy').hidden = false; }, 250);
    try { return await fn(); } finally {
      if (--busyDepth === 0) { clearTimeout(busyTimer); busyTimer = null; $('busy').hidden = true; }
    }
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // ============================================================ Worker (pdf-lib)
  const worker = new Worker('worker.js');
  let rpcSeq = 0;
  const pending = new Map();
  worker.onmessage = e => {
    const { id, ok, result, error, progress } = e.data;
    const p = pending.get(id);
    if (!p) return;
    if (progress !== undefined) { if (p.onProgress) p.onProgress(progress); return; }
    pending.delete(id);
    if (ok) p.resolve(result);
    else p.reject(Object.assign(new Error(error.message), { code: error.code, info: error.info }));
  };
  worker.onerror = e => { console.error('worker', e.message); };
  function rpc(cmd, args, transfer, onProgress) {
    const id = ++rpcSeq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      worker.postMessage({ id, cmd, args }, transfer || []);
    });
  }

  // ============================================================ pdf.js (miniatury, podgląd, wykrywanie haseł)
  let pdfjsP = null;
  function pdfjs() {
    if (!pdfjsP) {
      pdfjsP = import('./vendor/pdfjs/pdf.min.mjs').then(m => {
        m.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', document.baseURI).href;
        return m;
      });
    }
    return pdfjsP;
  }
  const base = new URL('.', document.baseURI).href;
  const PDFJS_OPTS = {
    standardFontDataUrl: base + 'vendor/pdfjs/standard_fonts/',
    cMapUrl: base + 'vendor/pdfjs/cmaps/', cMapPacked: true,
    wasmUrl: base + 'vendor/pdfjs/wasm/', iccUrl: base + 'vendor/pdfjs/iccs/',
    isEvalSupported: false, enableXfa: false, verbosity: 0
  };

  // ============================================================ Stan
  /*
    sources: id → { id, name, kind, color, doc (pdf.js), count, sizes:[{w,h,rot}] }
    pages:   [{ uid, src, index, rot, blank? }]  – kolejność = kolejność w wyniku
  */
  const S = {
    sources: new Map(), pages: [], sel: new Set(), anchor: null, focus: null, undo: [], redo: [], colorN: 0,
    img: { page: 'a4', orient: 'auto', margin: 'small', quality: 'original' }, // ustawienia stron ze zdjęciami
    num: null, wm: null, meta: {} // dodatki: numery stron, znak wodny, metadane (null = wyłączone)
  };
  let uidN = 0;
  const uid = p => p + (++uidN).toString(36);
  let nameDirty = false;

  function snapshot() { return { pages: S.pages.map(p => Object.assign({}, p)), sel: [...S.sel], focus: S.focus }; }
  function restore(s) { S.pages = s.pages.map(p => Object.assign({}, p)); S.sel = new Set(s.sel.filter(u => S.pages.some(p => p.uid === u))); S.focus = s.focus; }
  /** Zapamiętuje stan sprzed zmiany (Ctrl+Z). */
  function commit(before) {
    S.undo.push(before);
    if (S.undo.length > 100) S.undo.shift();
    S.redo = [];
    render();
  }
  function undo() {
    if (!S.undo.length) { toast(t('nothing')); return; }
    S.redo.push(snapshot());
    restore(S.undo.pop());
    render();
    toast(t('undone'));
  }
  function redo() {
    if (!S.redo.length) return;
    S.undo.push(snapshot());
    restore(S.redo.pop());
    render();
    toast(t('redone'));
  }

  const pageIndex = u => S.pages.findIndex(p => p.uid === u);
  const selectedIdx = () => S.pages.map((p, i) => (S.sel.has(p.uid) ? i : -1)).filter(i => i >= 0);
  /** Strony, na których działa operacja: zaznaczone, a gdy nic nie zaznaczono – strona z fokusem. */
  function targetUids() {
    if (S.sel.size) return S.pages.filter(p => S.sel.has(p.uid)).map(p => p.uid);
    return S.focus && pageIndex(S.focus) >= 0 ? [S.focus] : [];
  }

  // ============================================================ Dodawanie plików
  // ?tool=split itd. (ze stron docelowych): po dodaniu plików otworzy się właściwa zakładka
  let pendingTool = new URLSearchParams(location.search).get('tool');

  async function addFiles(list) {
    const files = Array.from(list || []);
    if (!files.length) return;
    const before = snapshot();
    let added = 0, lastName = '', imagesAdded = 0;
    for (const f of files) {
      const k = C.detectKind(f.name, f.type);
      try {
        if (k.kind === 'pdf') {
          const bytes = new Uint8Array(await f.arrayBuffer());
          if (await withBusy(t('loading', { name: f.name }), () => addPdf(f.name, bytes))) { added++; lastName = f.name; }
        } else if (k.kind === 'image') {
          if (await withBusy(t('loading', { name: f.name }), () => addImage(f))) { added++; lastName = f.name; imagesAdded++; }
        } else if (k.kind === 'office') {
          if (await withBusy(t('converting', { name: f.name }), () => addOffice(f, k.ext))) { added++; lastName = f.name; }
        } else {
          notice(t('unsupported', { name: '<b>' + esc(f.name) + '</b>' }), 'bad');
        }
      } catch (e) {
        console.error(e);
        notice(t('broken', { name: esc(f.name) }), 'bad');
      }
    }
    if (added) {
      commit(before);
      toast(added === 1 ? t('added', { name: lastName }) : t('addedN', { n: added }));
      afterAdd();
      if (imagesAdded) document.dispatchEvent(new CustomEvent('ownpdf:images-added', { detail: { n: imagesAdded } }));
    }
  }

  /**
   * Zdjęcie → źródło z jedną stroną. JPEG i PNG trafiają do PDF bez zmian (wymiary i EXIF z nagłówka),
   * WebP i inne formaty przeglądarka przekodowuje na JPEG (albo PNG, gdy jest przezroczystość).
   */
  async function addImage(file) {
    let bytes = new Uint8Array(await file.arrayBuffer());
    let info = C.imageInfo(bytes);
    try {
      if (!info) {
        bytes = await reencodeImage(file);
        info = C.imageInfo(bytes);
      }
      if (!info) throw new Error('format');
    } catch (e) {
      notice(t('imgBad', { name: esc(file.name) }), 'bad');
      return null;
    }
    const src = newSource(file.name, 'image');
    src.img = info;
    src.size = bytes.length;
    src.blob = new Blob([bytes], { type: info.mime });
    src.url = URL.createObjectURL(src.blob);
    src.count = 1;
    await rpc('put', { id: src.id, source: { type: 'image', name: file.name, mime: info.mime, bytes, w: info.w, h: info.h, orientation: info.orientation } }, [bytes.buffer]);
    S.sources.set(src.id, src);
    S.pages.push({ uid: uid('p'), src: src.id, index: 0, rot: 0 });
    if (!nameDirty) $('out-name').value = C.outputFileName(firstSourceName() || file.name);
    return src;
  }

  /** Przekodowanie przez przeglądarkę (WebP, HEIC w Safari itp.): JPEG 0.92, a gdy obraz ma przezroczystość – PNG. */
  async function reencodeImage(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    let alpha = false;
    const step = Math.max(1, Math.floor(Math.sqrt((cv.width * cv.height) / 250000)));
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
    for (let y = 0; y < cv.height && !alpha; y += step) for (let x = 0; x < cv.width; x += step) { if (data[(y * cv.width + x) * 4 + 3] < 250) { alpha = true; break; } }
    if (!alpha) { ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); }
    const blob = await new Promise(r => cv.toBlob(r, alpha ? 'image/png' : 'image/jpeg', 0.92));
    cv.width = cv.height = 0;
    return new Uint8Array(await blob.arrayBuffer());
  }

  /** Układ zdjęcia na stronie wg bieżących ustawień (zakładka „Zdjęcia”). */
  function imgLayout(src) {
    const d = C.orientedSize(src.img.w, src.img.h, src.img.orientation);
    return C.imageLayout(d.w, d.h, S.img);
  }

  function newSource(name, kind) {
    const src = { id: uid('s'), name, kind, color: C.sourceColor(S.colorN++), count: 0, sizes: [] };
    return src;
  }

  /** PDF → źródło + strony na końcu stołu. Zwraca źródło albo null (hasło, ograniczenia, uszkodzony). */
  async function addPdf(name, bytes, opts = {}) {
    const lib = await pdfjs();
    let doc, task;
    try {
      task = lib.getDocument(Object.assign({ data: bytes.slice() }, PDFJS_OPTS));
      doc = await task.promise;
    } catch (e) {
      if (task) task.destroy();
      if (e && e.name === 'PasswordException') notice(t('password', { name: esc(name) }), 'bad');
      else notice(t('broken', { name: esc(name) }), 'bad');
      return null;
    }
    const src = newSource(name, 'pdf');
    Object.assign(src, opts.extra || {});
    try {
      const res = await rpc('put', { id: src.id, source: { type: 'pdf', name, bytes } }, [bytes.buffer]);
      src.sizes = res.sizes;
    } catch (e) {
      task.destroy();
      if (e.code === 'encrypted') notice(t('restricted', { name: esc(name) }), 'bad');
      else notice(t('broken', { name: esc(name) }), 'bad');
      return null;
    }
    src.doc = doc;
    src.count = doc.numPages;
    S.sources.set(src.id, src);
    const pages = [];
    for (let i = 0; i < src.count; i++) pages.push({ uid: uid('p'), src: src.id, index: i, rot: 0 });
    if (opts.replace) {
      // podmiana stron innego źródła (np. dokładna konwersja) – w tym samym miejscu stołu
      const at = S.pages.findIndex(p => p.src === opts.replace);
      S.pages = S.pages.filter(p => p.src !== opts.replace);
      S.pages.splice(at < 0 ? S.pages.length : at, 0, ...pages);
    } else {
      S.pages.push(...pages);
    }
    if (!nameDirty) $('out-name').value = C.outputFileName(firstSourceName() || name);
    return src;
  }

  // ============================================================ Dokumenty Office → PDF
  /*
    Szybka konwersja w Workerze (lib/office-fast.js); oryginalny plik zostaje w pamięci karty,
    żeby można go było jednym kliknięciem przeliczyć dokładnym silnikiem (LibreOffice, lib/libreoffice.js).
  */
  const officeNoted = new Set();
  async function addOffice(file, ext) {
    const engine = C.officeEngine(ext);
    if (!engine) { offerExact(file, ext, t('officeNoFast', { name: '<b>' + esc(file.name) + '</b>', fmt: C.officeLabel(ext) })); return null; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let res;
    try {
      res = await rpc('office', { ext, bytes, lang: LANG }, [bytes.buffer]);
    } catch (e) {
      console.warn(e);
      offerExact(file, ext, t('officeFailed', { name: '<b>' + esc(file.name) + '</b>' }));
      return null;
    }
    const src = await addPdf(file.name, res.bytes, { extra: { office: { file, ext, engine: res.engine, warnings: res.warnings, mode: 'fast' } } });
    if (!src) return null;
    noteOffice(res.engine, res.warnings, file.name);
    return src;
  }
  /** Uczciwa informacja o szybkiej konwersji – raz na sesję dla danego rodzaju dokumentu (+ ostrzeżenia z tego pliku). */
  function noteOffice(engine, warnings, name) {
    const extra = (warnings || []).map(w => t('ow_' + w)).filter(x => x && x.indexOf('ow_') !== 0);
    if (officeNoted.has(engine) && !extra.length) return;
    const first = !officeNoted.has(engine);
    officeNoted.add(engine);
    let html = '';
    if (first && engine !== 'text') html += esc(t('officeNote_' + engine)) + ' ' + esc(t('officeNoteExact'));
    if (extra.length) html += (html ? '<br>' : '') + t('officeWarn', { name: '<b>' + esc(name) + '</b>', list: esc(extra.join('; ')) });
    if (html) notice(html, 'info');
  }
  function officeTag(s) {
    const o = s.office;
    const fmt = C.officeLabel(o.ext);
    if (o.mode === 'exact') return '<span class="tag" title="' + esc(t('officeTagExactT')) + '">' + esc(t('officeTagExact', { fmt })) + '</span>';
    return '<span class="tag" title="' + esc(t('officeTagFastT')) + '">' + esc(t('officeTagFast', { fmt })) + '</span>' +
      '<button type="button" class="btn small exact" data-f="exact">' + esc(t('officeExactBtn')) + '</button>';
  }
  /** Format bez szybkiego silnika albo nieudana szybka konwersja → propozycja dokładnej. */
  function offerExact(file, ext, html) {
    notice(html, 'info', [{ label: t('exactGo'), run: () => requestExact(file, ext, null) }]);
  }
  function exactConvert(srcId) {
    const s = S.sources.get(srcId);
    if (s && s.office) requestExact(s.office.file, s.office.ext, srcId);
  }
  /** Dokładna konwersja (LibreOffice) – moduł lib/libreoffice.js ładowany dopiero teraz. */
  let exactP = null;
  function requestExact(file, ext, replaceId) {
    if (!exactP) {
      exactP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'lib/libreoffice.js';
        s.onload = () => resolve(window.OwnPDFExact);
        s.onerror = () => { exactP = null; reject(new Error('lib/libreoffice.js')); };
        document.head.appendChild(s);
      });
    }
    return exactP.then(x => x.convert(file, ext, replaceId)).catch(e => reportError(e));
  }

  function firstSourceName() {
    const p = S.pages.find(x => !x.blank);
    return p ? S.sources.get(p.src).name : '';
  }

  function afterAdd() {
    if (pendingTool) { openToolFor(pendingTool); pendingTool = null; }
  }
  /** Po kliknięciu kafelka („Podziel PDF” itd.) i dodaniu plików – otwórz właściwą zakładkę. */
  function openToolFor(tool) {
    const map = { split: 'split', img2pdf: 'img', pdf2img: 'toimg', numbers: 'extra', watermark: 'extra' };
    if (map[tool] && $('tab-' + map[tool])) selectTab(map[tool]);
    const box = { numbers: 'num-on', watermark: 'wm-on' }[tool];
    if (box && !$(box).checked) { $(box).checked = true; $(box).dispatchEvent(new Event('change', { bubbles: true })); }
  }

  // ============================================================ Operacje na stronach
  function rotate(delta) {
    const us = targetUids();
    if (!us.length) { toast(t('noSel')); return; }
    const before = snapshot();
    const set = new Set(us);
    S.pages = S.pages.map(p => (set.has(p.uid) ? Object.assign({}, p, { rot: C.addRotation(p.rot, delta) }) : p));
    commit(before);
  }

  function removePages(us) {
    if (!us.length) { toast(t('noSel')); return; }
    const before = snapshot();
    const set = new Set(us);
    const firstIdx = S.pages.findIndex(p => set.has(p.uid));
    S.pages = S.pages.filter(p => !set.has(p.uid));
    us.forEach(u => S.sel.delete(u));
    const next = S.pages[Math.min(firstIdx, S.pages.length - 1)];
    S.focus = next ? next.uid : null;
    commit(before);
    toast(t('deleted', { n: us.length }));
  }

  function duplicate() {
    const us = targetUids();
    if (!us.length) { toast(t('noSel')); return; }
    const before = snapshot();
    const set = new Set(us);
    const out = [], fresh = [];
    for (const p of S.pages) {
      out.push(p);
      if (set.has(p.uid)) { const c = Object.assign({}, p, { uid: uid('p') }); out.push(c); fresh.push(c.uid); }
    }
    S.pages = out;
    S.sel = new Set(fresh);
    S.focus = fresh[fresh.length - 1];
    commit(before);
  }

  /** Rozmiar „jak sąsiednia strona” – w orientacji, w jakiej ją widać. */
  function visualSize(p) {
    if (!p) return null;
    if (p.blank) return C.rotatedSize(p.blank.w, p.blank.h, p.rot);
    const s = S.sources.get(p.src);
    if (s && s.kind === 'image') { const L = imgLayout(s); return C.rotatedSize(L.pageW, L.pageH, p.rot); }
    const z = s && s.sizes[p.index];
    if (!z) return null;
    return C.rotatedSize(z.w, z.h, C.addRotation(z.rot, p.rot));
  }

  function insertBlank(kind) {
    const before = snapshot();
    const idx = S.sel.size ? Math.max(...selectedIdx()) : (S.focus ? pageIndex(S.focus) : S.pages.length - 1);
    const neighbour = S.pages[idx] || S.pages[idx + 1];
    const size = kind === 'a4' || !neighbour ? { w: C.PAGE_SIZES.a4[0], h: C.PAGE_SIZES.a4[1] } : visualSize(neighbour) || { w: C.PAGE_SIZES.a4[0], h: C.PAGE_SIZES.a4[1] };
    const p = { uid: uid('p'), src: null, index: 0, rot: 0, blank: { w: Math.round(size.w * 100) / 100, h: Math.round(size.h * 100) / 100 } };
    S.pages.splice(idx + 1, 0, p);
    S.sel = new Set([p.uid]);
    S.focus = p.uid;
    commit(before);
  }

  function movePagesTo(us, target) {
    const set = new Set(us);
    const idxs = S.pages.map((p, i) => (set.has(p.uid) ? i : -1)).filter(i => i >= 0);
    if (!idxs.length) return;
    const before = snapshot();
    const next = C.moveItems(S.pages, idxs, target);
    if (next.every((p, i) => p === S.pages[i])) return;
    S.pages = next;
    commit(before);
  }

  function shiftSelected(delta) {
    const us = targetUids();
    const set = new Set(us);
    const idxs = S.pages.map((p, i) => (set.has(p.uid) ? i : -1)).filter(i => i >= 0);
    if (!idxs.length) return;
    const next = C.shiftItems(S.pages, idxs, delta);
    if (next.every((p, i) => p === S.pages[i])) return;
    const before = snapshot();
    S.pages = next;
    commit(before);
    const pos = pageIndex(S.focus) + 1;
    announce(t('movedTo', { n: pos }));
  }

  /** Przenosi wszystkie strony pliku `srcId` przed (after=false) albo za (after=true) strony pliku `targetId`. */
  function moveFile(srcId, targetId, after) {
    if (srcId === targetId) return;
    const idxs = S.pages.map((p, i) => (p.src === srcId ? i : -1)).filter(i => i >= 0);
    const tIdx = S.pages.map((p, i) => (p.src === targetId ? i : -1)).filter(i => i >= 0);
    if (!idxs.length || !tIdx.length) return;
    const target = after ? tIdx[tIdx.length - 1] + 1 : tIdx[0];
    const before = snapshot();
    S.pages = C.moveItems(S.pages, idxs, target);
    commit(before);
  }

  function removeSource(srcId) {
    removePages(S.pages.filter(p => p.src === srcId).map(p => p.uid));
  }

  function clearBench() {
    if (!S.pages.length) return;
    const before = snapshot();
    S.pages = []; S.sel.clear(); S.focus = null;
    commit(before);
    toast(t('cleared'));
  }

  // ============================================================ Zaznaczanie
  function setSel(us, focus) {
    S.sel = new Set(us);
    if (focus !== undefined) S.focus = focus;
    renderSelection();
  }
  function selectAll() { setSel(S.pages.map(p => p.uid)); }
  function selectParity(par) { setSel(C.paritySelect(S.pages.map(p => p.uid), par)); }
  function clickSelect(u, e) {
    const order = S.pages.map(p => p.uid);
    if (e.shiftKey && S.anchor) {
      const range = C.rangeSelect(order, S.anchor, u);
      setSel(e.ctrlKey || e.metaKey ? [...new Set([...S.sel, ...range])] : range, u);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.pointerType === 'touch' || e.toggle) {
      const s = new Set(S.sel);
      s.has(u) ? s.delete(u) : s.add(u);
      S.anchor = u;
      setSel([...s], u);
      return;
    }
    S.anchor = u;
    setSel([u], u);
  }

  // ============================================================ Rysowanie: siatka, pliki, pasek stanu
  const tiles = new Map(); // uid → element
  const grid = $('grid');

  function render() {
    const has = S.pages.length > 0;
    document.body.classList.toggle('has-files', has);
    $('drop').hidden = has;
    ['toolbar', 'grid', 'status', 'panel', 'files'].forEach(id => { $(id).hidden = !has; });
    // usuń z zaznaczenia strony, których już nie ma
    const alive = new Set(S.pages.map(p => p.uid));
    S.sel.forEach(u => { if (!alive.has(u)) S.sel.delete(u); });
    if (S.focus && !alive.has(S.focus)) S.focus = S.pages.length ? S.pages[0].uid : null;
    renderGrid();
    renderFiles();
    renderSelection();
    $('undo').disabled = !S.undo.length;
    $('redo').disabled = !S.redo.length;
    document.dispatchEvent(new CustomEvent('ownpdf:render'));
  }

  function makeTile(p) {
    const el = document.createElement('div');
    el.className = 'tile';
    el.id = 'pg-' + p.uid;
    el.dataset.uid = p.uid;
    el.setAttribute('role', 'option');
    el.innerHTML = '<span class="bar"></span><span class="chk" aria-hidden="true">' + icon('i-check') + '</span>' +
      '<div class="thumb"><div class="ph"></div></div>' +
      '<div class="cap"><b></b><span class="dot"></span><span class="src"></span></div>' +
      '<div class="acts">' +
      '<button type="button" tabindex="-1" data-a="zoom">' + icon('i-zoom') + '</button>' +
      '<button type="button" tabindex="-1" data-a="rot" class="hov">' + icon('i-rotr') + '</button>' +
      '<button type="button" tabindex="-1" data-a="del" class="hov danger">' + icon('i-trash') + '</button></div>';
    return el;
  }

  function updateTile(el, p, i) {
    const src = p.blank ? null : S.sources.get(p.src);
    const color = src ? src.color : 'var(--line)';
    el.style.setProperty('--c', color);
    el.querySelector('.cap b').textContent = i + 1;
    el.querySelector('.cap .src').textContent = !src ? t('blankPage') : src.kind === 'image' ? src.name : src.name + ' · ' + t('pageOf', { n: p.index + 1 });
    const lbl = (src ? t('tileLabel', { n: i + 1, name: src.name, p: p.index + 1 }) : t('tileBlank', { n: i + 1 })) +
      (p.rot ? t('rotatedBy', { deg: p.rot }) : '');
    el.setAttribute('aria-label', lbl);
    const [z, r, d] = el.querySelectorAll('.acts button');
    z.setAttribute('aria-label', t('zoom')); z.title = t('zoom');
    r.setAttribute('aria-label', t('rotR')); r.title = t('rotR');
    d.setAttribute('aria-label', t('del')); d.title = t('del');
    // miniatura
    const thumb = el.querySelector('.thumb');
    const key = thumbKey(p);
    if (thumb.dataset.key !== key) {
      thumb.dataset.key = key;
      if (p.blank) {
        const s = scaleBox(p.blank.w, p.blank.h);
        thumb.innerHTML = '<span class="blank" style="width:' + s.w + '%;aspect-ratio:' + p.blank.w + '/' + p.blank.h + '"></span>';
      } else if (src.kind === 'image') {
        thumb.innerHTML = imagePageHtml(src);
      } else if (thumbs.has(key)) {
        thumb.innerHTML = '<img alt="" src="' + thumbs.get(key) + '">';
      } else {
        thumb.innerHTML = '<div class="ph"></div>';
        observe(el);
      }
    }
    const img = thumb.firstElementChild;
    if (img) img.style.transform = p.rot ? 'rotate(' + p.rot + 'deg)' : '';
    let badge = el.querySelector('.rot-badge');
    if (p.rot && !badge) { badge = document.createElement('span'); badge.className = 'rot-badge'; thumb.appendChild(badge); }
    if (badge) { if (p.rot) badge.textContent = p.rot + '°'; else badge.remove(); }
  }
  const scaleBox = (w, h) => (w >= h ? { w: 100 } : { w: Math.round((w / h) * 1000) / 10 });
  const pct = v => (Math.round(v * 10000) / 100) + '%';
  /** Strona ze zdjęciem w miniaturze: biała kartka w proporcjach strony, zdjęcie tam, gdzie będzie w PDF. */
  function imagePageHtml(src) {
    const L = imgLayout(src);
    const W = L.pageW, H = L.pageH;
    return '<span class="blank ipage" style="width:' + scaleBox(W, H).w + '%;aspect-ratio:' + W + '/' + H + '">' +
      '<img alt="" draggable="false" src="' + src.url + '" style="left:' + pct(L.x / W) + ';top:' + pct((H - L.y - L.h) / H) + ';width:' + pct(L.w / W) + ';height:' + pct(L.h / H) + '"></span>';
  }

  function renderGrid() {
    const seen = new Set();
    S.pages.forEach((p, i) => {
      let el = tiles.get(p.uid);
      if (!el) { el = makeTile(p); tiles.set(p.uid, el); }
      updateTile(el, p, i);
      seen.add(p.uid);
    });
    for (const [k, el] of tiles) if (!seen.has(k)) { unobserve(el); el.remove(); tiles.delete(k); }
    let prev = null;
    for (const p of S.pages) {
      const el = tiles.get(p.uid);
      const want = prev ? prev.nextSibling : grid.firstChild;
      if (el !== want) grid.insertBefore(el, want);
      prev = el;
    }
  }

  function renderSelection() {
    for (const p of S.pages) {
      const el = tiles.get(p.uid);
      if (!el) continue;
      el.setAttribute('aria-selected', S.sel.has(p.uid) ? 'true' : 'false');
      el.classList.toggle('focus', p.uid === S.focus);
    }
    if (S.focus && tiles.get(S.focus)) grid.setAttribute('aria-activedescendant', 'pg-' + S.focus);
    else grid.removeAttribute('aria-activedescendant');
    const n = S.sel.size;
    $$('[data-needs-sel]').forEach(b => { b.disabled = n === 0 && !(b.closest('.tb') && S.focus); });
    $('dl-sel').disabled = n === 0;
    $('extract-go').disabled = n === 0;
    $('extract').disabled = n === 0;
    $('selbar').hidden = n === 0;
    document.body.classList.toggle('sel-on', n > 0);
    $('selbar-n').textContent = t('selbar', { n });
    renderStatus();
    document.dispatchEvent(new CustomEvent('ownpdf:sel'));
  }

  function renderStatus() {
    const files = new Set(S.pages.filter(p => !p.blank).map(p => p.src)).size;
    let h = t('status', { pages: S.pages.length, pagesW: pl(S.pages.length, 'pages'), files, filesW: pl(files, 'files') });
    if (S.sel.size) h += t('statusSel', { n: S.sel.size });
    $('status-t').innerHTML = h;
  }

  function renderFiles() {
    const ul = $('files');
    const order = [];
    for (const p of S.pages) if (!p.blank && !order.includes(p.src)) order.push(p.src);
    ul.hidden = !order.length;
    ul.innerHTML = order.map((id, i) => {
      const s = S.sources.get(id);
      const n = S.pages.filter(p => p.src === id).length;
      return '<li class="chip" data-src="' + id + '" style="--c:' + s.color + '">' +
        '<span class="sw"></span>' +
        '<button type="button" class="grip" data-f="grip" aria-label="' + esc(t('dragFile')) + '" title="' + esc(t('dragFile')) + '" tabindex="-1">' + icon('i-grip') + '</button>' +
        '<button type="button" class="nm" data-f="sel" title="' + esc(t('fileSelect')) + '">' + esc(s.name) + '</button>' +
        '<span class="meta">' + n + ' ' + pl(n, 'pages') + '</span>' +
        (s.office ? officeTag(s) : '') +
        '<button type="button" class="icon-btn" data-f="up" aria-label="' + esc(t('fileUp')) + '" title="' + esc(t('fileUp')) + '"' + (i === 0 ? ' disabled' : '') + '>' + icon('i-up') + '</button>' +
        '<button type="button" class="icon-btn" data-f="down" aria-label="' + esc(t('fileDown')) + '" title="' + esc(t('fileDown')) + '"' + (i === order.length - 1 ? ' disabled' : '') + '>' + icon('i-down') + '</button>' +
        '<button type="button" class="icon-btn danger" data-f="rm" aria-label="' + esc(t('fileRemove')) + ': ' + esc(s.name) + '" title="' + esc(t('fileRemove')) + '">' + icon('i-x') + '</button>' +
        '</li>';
    }).join('');
  }

  // aria-live dla przesunięć klawiaturą
  const live = document.createElement('p');
  live.className = 'sr-only'; live.setAttribute('aria-live', 'polite');
  document.body.appendChild(live);
  const announce = msg => { live.textContent = ''; setTimeout(() => { live.textContent = msg; }, 30); };

  // ============================================================ Miniatury (najpierw widoczne, po 2 naraz)
  const thumbs = new Map(); // klucz → blob URL
  const thumbKey = p => {
    if (p.blank) return 'blank:' + p.blank.w + 'x' + p.blank.h;
    const s = S.sources.get(p.src);
    if (s && s.kind === 'image') return 'img:' + p.src + ':' + S.img.page + S.img.orient + S.img.margin;
    return p.src + ':' + p.index;
  };
  const queue = [];
  let active = 0;
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const e of entries) {
      const u = e.target.dataset.uid;
      if (e.isIntersecting) { if (!queue.includes(u)) queue.unshift(u); }
      else { const i = queue.indexOf(u); if (i >= 0) queue.splice(i, 1); }
    }
    pump();
  }, { rootMargin: '600px 0px' }) : null;
  function observe(el) { if (io) io.observe(el); else { queue.push(el.dataset.uid); pump(); } }
  function unobserve(el) { if (io) io.unobserve(el); }

  function pump() {
    while (active < 2 && queue.length) {
      const u = queue.shift();
      const p = S.pages.find(x => x.uid === u);
      const el = tiles.get(u);
      if (!p || !el || p.blank || S.sources.get(p.src).kind !== 'pdf') continue;
      const key = thumbKey(p);
      if (thumbs.has(key)) { el.querySelector('.thumb').dataset.key = ''; updateTile(el, p, pageIndex(u)); unobserve(el); continue; }
      active++;
      renderThumb(p).then(url => {
        thumbs.set(key, url);
        // wszystkie kafelki z tą samą stroną (duplikaty) dostają obrazek
        for (const q of S.pages) if (thumbKey(q) === key) { const t2 = tiles.get(q.uid); if (t2) { t2.querySelector('.thumb').dataset.key = ''; updateTile(t2, q, pageIndex(q.uid)); unobserve(t2); } }
      }).catch(err => { console.warn('miniatura', err && err.message); unobserve(el); })
        .finally(() => { active--; pump(); });
    }
  }

  /**
   * Strona stołu → płótno (tak, jak będzie wyglądać w wyniku, z obrotem).
   * opt = { maxPx } (dłuższy bok w pikselach) albo { dpi }.
   */
  async function rasterize(p, opt) {
    const size = (w, h) => {
      if (opt.dpi) return C.rasterSize(w, h, opt.dpi);
      const s = opt.maxPx / Math.max(w, h);
      return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)), scale: s };
    };
    const cv = document.createElement('canvas');
    const src = p.blank ? null : S.sources.get(p.src);
    if (src && src.kind === 'pdf') {
      const page = await src.doc.getPage(p.index + 1);
      const rot = (page.rotate + p.rot) % 360;
      const vp1 = page.getViewport({ scale: 1, rotation: rot });
      const z = size(vp1.width, vp1.height);
      const vp = page.getViewport({ scale: z.scale, rotation: rot });
      cv.width = Math.max(1, Math.round(vp.width));
      cv.height = Math.max(1, Math.round(vp.height));
      const ctx = cv.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise;
      page.cleanup();
      return cv;
    }
    // zdjęcie albo pusta strona – składamy sami
    let W, H, L = null;
    if (src) { L = imgLayout(src); W = L.pageW; H = L.pageH; } else { W = p.blank.w; H = p.blank.h; }
    const vis = C.rotatedSize(W, H, p.rot);
    const z = size(vis.w, vis.h);
    cv.width = z.w; cv.height = z.h;
    const ctx = cv.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    if (src) {
      const bmp = await createImageBitmap(src.blob, { imageOrientation: 'from-image' });
      const sc = z.scale;
      ctx.translate(cv.width / 2, cv.height / 2);
      ctx.rotate((p.rot * Math.PI) / 180);
      ctx.translate((-W * sc) / 2, (-H * sc) / 2);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, L.x * sc, (H - L.y - L.h) * sc, L.w * sc, L.h * sc);
      bmp.close();
    }
    return cv;
  }
  async function pageBlob(p, opt, type = 'image/jpeg', quality = 0.85) {
    const cv = await rasterize(p, opt);
    const blob = await new Promise(r => cv.toBlob(r, type, quality));
    cv.width = cv.height = 0;
    return blob;
  }
  async function renderThumb(p) {
    const px = Math.round(220 * Math.min(2, window.devicePixelRatio || 1));
    return URL.createObjectURL(await pageBlob(Object.assign({}, p, { rot: 0 }), { maxPx: px }));
  }

  // ============================================================ Siatka: mysz, dotyk, klawiatura
  let suppressClick = false;

  grid.addEventListener('click', e => {
    if (suppressClick) { suppressClick = false; return; }
    const tile = e.target.closest('.tile');
    if (!tile) { if (e.target === grid) setSel([]); return; }
    const u = tile.dataset.uid;
    const act = e.target.closest('.acts button');
    if (act) {
      const a = act.dataset.a;
      if (a === 'zoom') openPreview(u);
      else if (a === 'rot') { S.focus = u; withTargets([u], () => rotate(90)); }
      else if (a === 'del') removePages([u]);
      return;
    }
    clickSelect(u, { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, pointerType: lastPointerType });
    grid.focus({ preventScroll: true });
  });
  grid.addEventListener('dblclick', e => { const tile = e.target.closest('.tile'); if (tile && !e.target.closest('.acts')) openPreview(tile.dataset.uid); });
  // natywne przeciąganie obrazków przerywałoby nasze (pointercancel)
  grid.addEventListener('dragstart', e => e.preventDefault());
  $('files').addEventListener('dragstart', e => e.preventDefault());
  grid.addEventListener('contextmenu', e => { if (lastPointerType === 'touch' && e.target.closest('.tile')) e.preventDefault(); });

  /** Wykonuje operację na konkretnych stronach (przyciski na kafelku), bez zmiany zaznaczenia. */
  function withTargets(us, fn) {
    const sel = S.sel;
    S.sel = new Set(us);
    try { fn(); } finally { S.sel = new Set([...sel].filter(u => pageIndex(u) >= 0)); renderSelection(); }
  }

  function columns() {
    const els = grid.children;
    if (els.length < 2) return 1;
    const top = els[0].offsetTop;
    let n = 0;
    for (const el of els) { if (el.offsetTop !== top) break; n++; }
    return Math.max(1, n);
  }

  function moveFocus(to, e) {
    to = Math.max(0, Math.min(S.pages.length - 1, to));
    const u = S.pages[to].uid;
    if (e && e.shiftKey) {
      if (!S.anchor) S.anchor = S.focus || u;
      setSel(C.rangeSelect(S.pages.map(p => p.uid), S.anchor, u), u);
    } else {
      S.focus = u;
      renderSelection();
    }
    const el = tiles.get(u);
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  grid.addEventListener('focus', () => {
    if (!S.focus && S.pages.length) { S.focus = S.pages[0].uid; renderSelection(); }
  });

  grid.addEventListener('keydown', e => {
    if (!S.pages.length) return;
    const i = Math.max(0, pageIndex(S.focus));
    const cols = columns();
    const k = e.key;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[k];
    if (delta !== undefined) {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { shiftSelected(delta); const el = tiles.get(S.focus); if (el) el.scrollIntoView({ block: 'nearest' }); return; }
      moveFocus(i + delta, e);
      return;
    }
    if (k === 'Home' || k === 'End') { e.preventDefault(); moveFocus(k === 'Home' ? 0 : S.pages.length - 1, e); return; }
    if (k === ' ' || k === 'Spacebar') {
      e.preventDefault();
      if (S.focus) clickSelect(S.focus, { toggle: true });
      return;
    }
    if (k === 'Enter') { e.preventDefault(); if (S.focus) openPreview(S.focus); }
  });

  // ------------------------------------------------------------ przeciąganie (mysz od razu, dotyk po przytrzymaniu)
  let lastPointerType = 'mouse';
  let press = null; // { x, y, id, el, type, timer, kind: 'page'|'file' }
  let drag = null;  // { kind, items, el, target, after }

  function startPress(e, el, kind) {
    lastPointerType = e.pointerType || 'mouse';
    if (e.button !== 0) return;
    press = { x: e.clientX, y: e.clientY, id: e.pointerId, el, kind, type: lastPointerType };
    if (press.type !== 'mouse') {
      press.timer = setTimeout(() => { if (press) { beginDrag(press); if (navigator.vibrate) navigator.vibrate(12); } }, kind === 'file' ? 250 : 380);
    }
  }
  grid.addEventListener('pointerdown', e => {
    const tile = e.target.closest('.tile');
    lastPointerType = e.pointerType || 'mouse';
    if (!tile || e.target.closest('.acts')) return;
    startPress(e, tile, 'page');
  });
  $('files').addEventListener('pointerdown', e => {
    const chip = e.target.closest('.chip');
    if (!chip || e.target.closest('[data-f=up],[data-f=down],[data-f=rm],[data-f=exact]')) return;
    if (e.pointerType !== 'mouse' && !e.target.closest('[data-f=grip]')) return; // na dotyku: tylko za uchwyt
    startPress(e, chip, 'file');
  });

  window.addEventListener('pointermove', e => {
    if (press && !drag && e.pointerId === press.id) {
      const d = Math.hypot(e.clientX - press.x, e.clientY - press.y);
      if (press.type === 'mouse' && d > 6) beginDrag(press);
      else if (press.type !== 'mouse' && d > 10) { clearTimeout(press.timer); press = null; } // to było przewijanie
    }
    if (drag) { e.preventDefault(); moveDrag(e.clientX, e.clientY); }
  }, { passive: false });
  // na dotyku blokujemy przewijanie dopiero, gdy przeciąganie już trwa
  document.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
  window.addEventListener('pointerup', e => endPress(e, false));
  window.addEventListener('pointercancel', e => endPress(e, true));

  function endPress(e, cancel) {
    if (press && press.timer) clearTimeout(press.timer);
    press = null;
    if (drag) { finishDrag(cancel); suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); }
  }

  function beginDrag(pr) {
    if (pr.timer) clearTimeout(pr.timer);
    const ghost = $('ghost');
    if (pr.kind === 'page') {
      const u = pr.el.dataset.uid;
      if (!S.sel.has(u)) { S.anchor = u; setSel([u], u); }
      const items = S.pages.filter(p => S.sel.has(p.uid)).map(p => p.uid);
      items.forEach(x => { const el = tiles.get(x); if (el) el.classList.add('dragging'); });
      const img = pr.el.querySelector('.thumb img, .thumb .blank');
      ghost.innerHTML = (img ? img.outerHTML : '') + (items.length > 1 ? '<b>' + items.length + '</b>' : '');
      drag = { kind: 'page', items };
    } else {
      pr.el.classList.add('dragging');
      ghost.innerHTML = '<span style="display:block;font-weight:700;padding:6px;text-align:center">' + esc(pr.el.querySelector('.nm').textContent) + '</span>';
      drag = { kind: 'file', items: [pr.el.dataset.src] };
    }
    ghost.hidden = false;
    document.body.classList.add('dragging');
    moveDrag(pr.x, pr.y);
  }

  let scrollRaf = null, lastXY = [0, 0];
  function moveDrag(x, y) {
    lastXY = [x, y];
    const ghost = $('ghost');
    ghost.style.left = x + 'px';
    ghost.style.top = y + 'px';
    clearMarks();
    const list = drag.kind === 'page' ? Array.from(grid.children) : Array.from($('files').children);
    let best = null, bd = Infinity;
    for (const el of list) {
      const r = el.getBoundingClientRect();
      const cx = Math.max(r.left, Math.min(x, r.right)), cy = Math.max(r.top, Math.min(y, r.bottom));
      const d = Math.hypot(x - cx, (y - cy) * 2);
      if (d < bd) { bd = d; best = { el, r }; }
    }
    if (best && bd < 160) {
      const after = x > best.r.left + best.r.width / 2;
      best.el.classList.add(after ? 'drop-after' : 'drop-before');
      drag.target = best.el; drag.after = after;
    } else { drag.target = null; }
    // automatyczne przewijanie przy krawędzi okna
    const edge = 70, vh = window.innerHeight;
    const speed = y < edge ? -Math.ceil((edge - y) / 4) : y > vh - edge ? Math.ceil((y - (vh - edge)) / 4) : 0;
    if (speed && !scrollRaf) {
      const step = () => {
        if (!drag) { scrollRaf = null; return; }
        const yy = lastXY[1];
        const s = yy < edge ? -Math.ceil((edge - yy) / 4) : yy > window.innerHeight - edge ? Math.ceil((yy - (window.innerHeight - edge)) / 4) : 0;
        if (!s) { scrollRaf = null; return; }
        window.scrollBy(0, s);
        moveDrag(lastXY[0], lastXY[1]);
        scrollRaf = requestAnimationFrame(step);
      };
      scrollRaf = requestAnimationFrame(step);
    }
  }
  function clearMarks() { $$('.drop-before,.drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after')); }

  function finishDrag(cancel) {
    const d = drag;
    drag = null;
    $('ghost').hidden = true;
    document.body.classList.remove('dragging');
    $$('.dragging').forEach(el => el.classList.remove('dragging'));
    clearMarks();
    if (cancel || !d.target) return;
    if (d.kind === 'page') {
      let target = pageIndex(d.target.dataset.uid) + (d.after ? 1 : 0);
      movePagesTo(d.items, target);
    } else {
      moveFile(d.items[0], d.target.dataset.src, d.after);
    }
  }

  // ------------------------------------------------------------ pliki (chipy)
  $('files').addEventListener('click', e => {
    if (suppressClick) return;
    const b = e.target.closest('button');
    const chip = e.target.closest('.chip');
    if (!b || !chip) return;
    const id = chip.dataset.src;
    const order = [];
    for (const p of S.pages) if (!p.blank && !order.includes(p.src)) order.push(p.src);
    const i = order.indexOf(id);
    if (b.dataset.f === 'sel') { const us = S.pages.filter(p => p.src === id).map(p => p.uid); setSel(us, us[0]); }
    else if (b.dataset.f === 'up' && i > 0) { moveFile(id, order[i - 1], false); focusChip(id, 'up'); }
    else if (b.dataset.f === 'down' && i < order.length - 1) { moveFile(id, order[i + 1], true); focusChip(id, 'down'); }
    else if (b.dataset.f === 'rm') removeSource(id);
    else if (b.dataset.f === 'exact') exactConvert(id);
  });
  function focusChip(id, f) {
    const b = $('files').querySelector('[data-src="' + id + '"] [data-f=' + f + ']');
    if (b && !b.disabled) b.focus(); else { const n = $('files').querySelector('[data-src="' + id + '"] .nm'); if (n) n.focus(); }
  }

  // ============================================================ Podgląd strony (dialog z przewijaniem)
  const pvUrls = [];
  let pvObserver = null;
  function openPreview(u) {
    const dlg = $('preview');
    const sc = $('pv-scroll');
    sc.innerHTML = '';
    pvUrls.splice(0).forEach(x => URL.revokeObjectURL(x));
    const W = Math.min(860, sc.clientWidth || window.innerWidth - 60);
    S.pages.forEach((p, i) => {
      const sz = visualSize(p) || { w: 595, h: 842 };
      const div = document.createElement('div');
      div.className = 'pv-page';
      div.dataset.uid = p.uid;
      div.dataset.i = i;
      div.style.aspectRatio = sz.w + ' / ' + sz.h;
      div.innerHTML = '<span class="pv-n">' + esc(t('pageN', { n: i + 1 })) + '</span>';
      sc.appendChild(div);
    });
    if (pvObserver) pvObserver.disconnect();
    pvObserver = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting && !e.target.dataset.done) { e.target.dataset.done = '1'; renderPv(e.target, W); }
      updatePvTitle();
    }, { root: sc, rootMargin: '300px 0px' });
    $$('.pv-page', sc).forEach(el => pvObserver.observe(el));
    if (!dlg.open) dlg.showModal();
    const target = sc.querySelector('[data-uid="' + u + '"]');
    if (target) target.scrollIntoView({ block: 'start' });
    updatePvTitle();
    sc.focus({ preventScroll: true });
  }
  async function renderPv(div, W) {
    const p = S.pages.find(x => x.uid === div.dataset.uid);
    if (!p || p.blank) return;
    const px = Math.round(W * Math.min(2, window.devicePixelRatio || 1));
    try {
      const blob = await pageBlob(p, { maxPx: px * 1.42 }, 'image/jpeg', 0.9);
      const url = URL.createObjectURL(blob);
      pvUrls.push(url);
      const img = new Image();
      img.alt = '';
      img.src = url;
      div.appendChild(img);
    } catch (e) { console.warn('podgląd', e && e.message); }
  }
  function currentPv() {
    const sc = $('pv-scroll');
    const mid = sc.getBoundingClientRect().top + sc.clientHeight / 3;
    let cur = 0;
    $$('.pv-page', sc).forEach((el, i) => { if (el.getBoundingClientRect().top <= mid) cur = i; });
    return cur;
  }
  function updatePvTitle() { $('pv-title').textContent = t('pvTitle', { n: currentPv() + 1, total: S.pages.length }); }
  function pvGo(d) {
    const sc = $('pv-scroll');
    const els = $$('.pv-page', sc);
    const i = Math.max(0, Math.min(els.length - 1, currentPv() + d));
    if (els[i]) els[i].scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  $('pv-scroll').addEventListener('scroll', () => updatePvTitle(), { passive: true });
  $('pv-prev').addEventListener('click', () => pvGo(-1));
  $('pv-next').addEventListener('click', () => pvGo(1));
  $('preview').addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); pvGo(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); pvGo(1); }
  });
  $('preview').addEventListener('close', () => {
    if (pvObserver) pvObserver.disconnect();
    $('pv-scroll').innerHTML = '';
    pvUrls.splice(0).forEach(x => URL.revokeObjectURL(x));
    grid.focus({ preventScroll: true });
  });
  $$('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));

  // ============================================================ Pobieranie i udostępnianie
  function outName(suffix) {
    let n = C.ensureExt($('out-name').value || C.outputFileName(firstSourceName()));
    if (suffix) n = n.replace(/\.pdf$/i, '') + suffix + '.pdf';
    return n;
  }
  // wm: znak wodny „na zaznaczonych” – zaznaczenie z chwili pobierania
  const pagesPayload = list => list.map(p => ({ src: p.src, index: p.index, rot: p.rot, blank: p.blank, wm: S.sel.has(p.uid) }));
  function exportOptions() {
    const o = { images: Object.assign({}, S.img), meta: Object.assign({}, S.meta) };
    if (S.num) o.numbers = Object.assign({ lang: LANG }, S.num);
    if (S.wm && S.wm.text.trim()) o.watermark = Object.assign({ all: S.wm.scope !== 'sel' }, S.wm);
    return o;
  }

  async function buildBlob(list) {
    const bytes = await withBusy(t('building'), () => rpc('build', Object.assign({ pages: pagesPayload(list) }, exportOptions())));
    return new Blob([bytes], { type: 'application/pdf' });
  }
  function reportError(e) {
    console.error(e);
    if (e && e.code === 'encrypted') notice(t('restricted', { name: esc(e.info || '') }), 'bad');
    else notice(esc(t('failed', { msg: (e && e.message) || e })), 'bad');
  }

  async function download(selectedOnly) {
    const list = selectedOnly ? S.pages.filter(p => S.sel.has(p.uid)) : S.pages;
    if (!list.length) { toast(selectedOnly ? t('noSel') : t('emptyBench')); return; }
    try {
      const name = outName(selectedOnly ? (LANG === 'en' ? '-selected' : '-zaznaczone') : '');
      saveBlob(await buildBlob(list), name);
      toast(t('downloaded', { name }));
    } catch (e) { reportError(e); }
  }

  async function share() {
    if (!S.pages.length) return;
    const name = outName('');
    let blob;
    try { blob = await buildBlob(S.pages); } catch (e) { reportError(e); return; }
    const file = new File([blob], name, { type: 'application/pdf' });
    try { await navigator.share({ files: [file], title: name }); }
    catch (e) { if (e && e.name !== 'AbortError') { saveBlob(blob, name); toast(t('shareFail')); } }
  }

  // ============================================================ Dzielenie i wyodrębnianie
  const splitMode = () => (document.querySelector('input[name=split]:checked') || {}).value || 'every';
  /** Aktualny plan podziału albo { error } – do podglądu pod formularzem i do samego podziału. */
  function currentSplit() {
    const total = S.pages.length;
    const mode = splitMode();
    if (mode === 'every') {
      const n = Number($('split-n').value);
      if (!Number.isInteger(n) || n < 1) return { error: t('splitNBad'), field: 'split-n' };
      return { groups: C.splitPlan('every', total, { n }) };
    }
    if (mode === 'single') return { groups: C.splitPlan('single', total) };
    const r = C.parseRanges($('split-r').value, total);
    if (!r.ok) {
      const code = r.error.code;
      const key = { empty: 'rangeEmpty', syntax: 'rangeSyntax', zero: 'rangeZero', range: 'rangeRange', reversed: 'rangeReversed' }[code];
      return { error: t(key, { token: r.error.token, total, pagesW: pl(total, 'pages') }), field: 'split-r', quiet: code === 'empty' };
    }
    return { groups: C.splitPlan('ranges', total, { ranges: r.ranges }) };
  }
  function renderSplit(showErrors) {
    const mode = splitMode();
    $('split-n-f').hidden = mode !== 'every';
    $('split-r-f').hidden = mode !== 'ranges';
    const plan = currentSplit();
    ['split-n', 'split-r'].forEach(id => $(id).removeAttribute('aria-invalid'));
    if (plan.error) {
      $('split-err').textContent = plan.quiet && !showErrors ? '' : plan.error;
      if (!plan.quiet || showErrors) $(plan.field).setAttribute('aria-invalid', 'true');
      $('split-plan').textContent = '';
      return plan;
    }
    $('split-err').textContent = '';
    const n = plan.groups.length;
    $('split-plan').textContent = n ? t('splitPlan', { n, filesW: pl(n, 'files'), list: C.describeGroups(plan.groups) }) + (n > 1 ? t('splitPlanZip') : '') : '';
    return plan;
  }
  async function doSplit() {
    if (!S.pages.length) { toast(t('emptyBench')); return; }
    const plan = renderSplit(true);
    if (plan.error) { $(plan.field).focus(); return; }
    const base = $('out-name').value.replace(/\.pdf$/i, '') || C.baseName(firstSourceName());
    const names = C.splitNames(base, plan.groups, S.pages.length);
    try {
      const res = await withBusy(t('splitting', { i: 0, n: plan.groups.length }), () =>
        rpc('split', Object.assign({ pages: pagesPayload(S.pages), groups: plan.groups, names }, exportOptions()), [], p => {
          $('busy-t').textContent = p.step === 'zip' ? t('zipping', { p: p.percent }) : t('splitting', { i: p.i, n: p.n });
        }));
      if (res.single) { saveBlob(new Blob([res.single.bytes], { type: 'application/pdf' }), res.single.name); toast(t('downloaded', { name: res.single.name })); }
      else { const zn = C.ensureExt(base, 'zip'); saveBlob(new Blob([res.zip], { type: 'application/zip' }), zn); toast(t('downloaded', { name: zn })); }
    } catch (e) { reportError(e); }
  }
  async function extract() {
    const list = S.pages.filter(p => S.sel.has(p.uid));
    if (!list.length) { toast(t('noSel')); return; }
    try {
      const name = outName(LANG === 'en' ? '-extracted' : '-wyodrebnione');
      saveBlob(await buildBlob(list), name);
      toast(t('extracted', { n: list.length, pagesW: pl(list.length, 'pages') }));
      if ($('extract-rm').checked) removePages(list.map(p => p.uid));
    } catch (e) { reportError(e); }
  }
  $('split-mode').addEventListener('change', () => renderSplit(false));
  $('split-n').addEventListener('input', () => renderSplit(true));
  $('split-r').addEventListener('input', () => renderSplit(false));
  $('split-r').addEventListener('blur', () => renderSplit(true));
  $('split-r').addEventListener('keydown', e => { if (e.key === 'Enter') doSplit(); });
  $('split-go').addEventListener('click', doSplit);
  $('extract-go').addEventListener('click', extract);
  $('extract').addEventListener('click', extract);
  document.addEventListener('ownpdf:render', () => renderSplit(false));
  document.addEventListener('ownpdf:lang', () => renderSplit(false));

  // ============================================================ Zdjęcia → PDF (ustawienia stron ze zdjęciami)
  const radio = name => (document.querySelector('input[name=' + name + ']:checked') || {}).value;
  function renderImgPanel() {
    const imgs = [...new Set(S.pages.filter(p => !p.blank && S.sources.get(p.src).kind === 'image').map(p => p.src))].map(id => S.sources.get(id));
    $('img-orient').disabled = S.img.page === 'fit';
    if (!imgs.length) { $('img-est').textContent = t('imgEstNone'); return; }
    const list = imgs.map(s => ({ size: s.size, w: s.img.w, h: s.img.h }));
    const est = C.estimateImagesSize(list, S.img.quality);
    const orig = list.reduce((a, b) => a + b.size, 0);
    $('img-est').innerHTML = t('imgEst', { n: imgs.length, est: C.formatBytes(est, LANG), orig: C.formatBytes(orig, LANG) });
  }
  ['img-page', 'img-orient', 'img-margin', 'img-quality'].forEach(id => $(id).addEventListener('change', () => {
    S.img = { page: radio('imgpage'), orient: radio('imgorient'), margin: radio('imgmargin'), quality: radio('imgquality') };
    render(); // miniatury stron ze zdjęciami pokazują nowy układ
  }));
  document.addEventListener('ownpdf:render', renderImgPanel);
  document.addEventListener('ownpdf:lang', renderImgPanel);

  // ============================================================ PDF → obrazy
  async function toImages() {
    const scope = radio('tiscope');
    const list = scope === 'sel' ? S.pages.filter(p => S.sel.has(p.uid)) : S.pages;
    if (!list.length) { toast(scope === 'sel' ? t('noSel') : t('emptyBench')); return; }
    const ext = radio('tiformat');
    const dpi = Number(radio('tidpi'));
    const type = ext === 'png' ? 'image/png' : 'image/jpeg';
    const base = $('out-name').value.replace(/\.pdf$/i, '') || C.baseName(firstSourceName());
    const positions = list.map(p => pageIndex(p.uid) + 1);
    const names = C.imageNames(base, positions, S.pages.length, ext);
    try {
      await withBusy(t('rendering', { i: 0, n: list.length }), async () => {
        const files = [];
        for (let i = 0; i < list.length; i++) {
          $('busy-t').textContent = t('rendering', { i: i + 1, n: list.length });
          const blob = await pageBlob(list[i], { dpi }, type, 0.92);
          files.push({ name: names[i], bytes: new Uint8Array(await blob.arrayBuffer()) });
        }
        if (files.length === 1) { saveBlob(new Blob([files[0].bytes], { type }), files[0].name); toast(t('downloaded', { name: files[0].name })); return; }
        const zip = await rpc('zip', { files }, files.map(f => f.bytes.buffer), p => { $('busy-t').textContent = t('zipping', { p: p.percent }); });
        const zn = C.ensureExt(base + (LANG === 'en' ? '-images' : '-obrazy'), 'zip');
        saveBlob(new Blob([zip], { type: 'application/zip' }), zn);
        toast(t('downloaded', { name: zn }));
      });
    } catch (e) { reportError(e); }
  }
  $('ti-go').addEventListener('click', toImages);

  // ============================================================ Dodatki: numery stron, znak wodny, metadane
  function readExtras() {
    S.num = $('num-on').checked ? {
      pos: radio('numpos'), format: radio('numfmt'), size: Number(radio('numsize')),
      from: Math.max(1, parseInt($('num-from').value, 10) || 1), first: $('num-first').value === '' ? 1 : parseInt($('num-first').value, 10) || 0
    } : null;
    S.wm = $('wm-on').checked ? {
      text: $('wm-text').value, angle: Number($('wm-angle').value), opacity: Number($('wm-opacity').value) / 100,
      size: Number($('wm-size').value), color: $('wm-color').value, scope: radio('wmscope')
    } : null;
    S.meta = $('meta-strip').checked ? { strip: true } : { title: $('meta-title').value.trim(), author: $('meta-author').value.trim() };
    $('num-opts').disabled = !S.num;
    $('wm-opts').disabled = !S.wm;
    $('meta-title').disabled = $('meta-author').disabled = !!S.meta.strip;
    $('wm-angle-o').textContent = $('wm-angle').value + '°';
    $('wm-opacity-o').textContent = $('wm-opacity').value + '%';
    $('wm-size-o').textContent = $('wm-size').value + ' pt';
  }

  /** Opis aktywnych dodatków pod przyciskiem „Pobierz” – żeby nie zaskoczyły w pobranym pliku. */
  function renderExtras() {
    const parts = [];
    if (S.num) parts.push(t('exNum'));
    if (S.wm && S.wm.text.trim()) parts.push(S.wm.scope === 'sel' ? t('exWmSel', { n: S.sel.size }) : t('exWm'));
    if (S.meta.strip) parts.push(t('exStrip'));
    else if (S.meta.title || S.meta.author) parts.push(t('exMeta'));
    const el = $('dl-extras');
    el.hidden = !parts.length;
    if (parts.length) el.innerHTML = esc(t('exList', { list: parts.join(' · ') })) + '<button type="button" data-goto="extra">' + esc(t('exChange')) + '</button>';
    if (S.num) {
      const n = S.pages.length, plan = C.numberPlan(n, S.num);
      const firstIdx = plan.findIndex(Boolean);
      $('num-plan').textContent = firstIdx < 0 ? t('numPlanNone', { n }) :
        t('numPlan', { from: firstIdx + 1, a: C.numberLabel(S.num.format, plan[firstIdx].n, plan[firstIdx].total, LANG), b: C.numberLabel(S.num.format, plan[n - 1].n, plan[n - 1].total, LANG) });
    } else $('num-plan').textContent = '';
    schedulePreview();
  }
  $('dl-extras').addEventListener('click', e => { if (e.target.closest('[data-goto]')) { selectTab('extra'); $('tab-extra').focus(); } });

  // podgląd jednej strony z numerem i znakiem wodnym (te same wzory położenia co w PDF)
  let pvTimer = null, pvToken = 0;
  function schedulePreview() { clearTimeout(pvTimer); pvTimer = setTimeout(drawStampPreview, 150); }
  async function drawStampPreview() {
    const box = $('stamp-pv');
    const wmOn = S.wm && S.wm.text.trim();
    if ($('p-extra').hidden || !S.pages.length || (!S.num && !wmOn)) { box.hidden = true; return; }
    const token = ++pvToken;
    // pokazujemy pierwszą zaznaczoną stronę, a gdy nic nie zaznaczono – pierwszą ponumerowaną
    const plan = S.num ? C.numberPlan(S.pages.length, S.num) : [];
    let i = S.pages.findIndex(p => S.sel.has(p.uid));
    if (i < 0) i = Math.max(0, plan.findIndex(Boolean));
    const p = S.pages[i];
    let cv;
    try {
      await document.fonts.load('20px "OwnPDF Noto"');
      cv = await rasterize(p, { maxPx: 560 });
    } catch (e) { console.warn(e); return; }
    if (token !== pvToken) return;
    const vis = pageVisualSize(p);
    const k = cv.width / vis.w; // px na pt
    const ctx = cv.getContext('2d');
    ctx.textBaseline = 'alphabetic';
    const drawAt = (text, vx, vy, size, angle, color, alpha) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.font = size * k + 'px "OwnPDF Noto", sans-serif';
      ctx.translate(vx * k, (vis.h - vy) * k);
      ctx.rotate((-angle * Math.PI) / 180);
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    const width = (text, size) => { ctx.font = size + 'px "OwnPDF Noto", sans-serif'; return ctx.measureText(text).width; };
    const wmHere = wmOn && (S.wm.scope !== 'sel' || S.sel.has(p.uid));
    if (wmHere) {
      const text = S.wm.text.replace(/\s+/g, ' ').trim();
      const s = C.watermarkSpot(vis.w, vis.h, width(text, S.wm.size), S.wm.size, S.wm.angle);
      drawAt(text, s.vx, s.vy, s.size, S.wm.angle, S.wm.color, S.wm.opacity);
    }
    const label = plan[i] ? C.numberLabel(S.num.format, plan[i].n, plan[i].total, LANG) : '';
    if (label) {
      const s = C.numberSpot(S.num.pos, vis.w, vis.h, width(label, S.num.size), S.num.size);
      drawAt(label, s.vx, s.vy, S.num.size, 0, '#29292e', 1);
    }
    const out = $('stamp-pv-c');
    out.width = cv.width; out.height = cv.height;
    out.getContext('2d').drawImage(cv, 0, 0);
    cv.width = cv.height = 0;
    $('stamp-pv-d').textContent = t('stampPvD', { n: i + 1, num: label || '—', wm: wmHere ? t('yes') : t('no') });
    box.hidden = false;
  }
  /** Rozmiar strony tak, jak ją widać (pt, po obrocie). */
  function pageVisualSize(p) {
    let w, h, r = p.rot || 0;
    if (p.blank) { w = p.blank.w; h = p.blank.h; }
    else {
      const src = S.sources.get(p.src);
      if (src.kind === 'image') { const L = imgLayout(src); w = L.pageW; h = L.pageH; }
      else { const z = src.sizes[p.index]; w = z.w; h = z.h; r += z.rot || 0; }
    }
    return C.rotatedSize(w, h, r);
  }

  $('p-extra').addEventListener('input', () => { readExtras(); renderExtras(); });
  $('p-extra').addEventListener('change', () => { readExtras(); renderExtras(); });
  $('wm-on').addEventListener('change', () => {
    if ($('wm-on').checked && !$('wm-text').value.trim()) { $('wm-text').value = C.watermarkSuggestion(LANG); readExtras(); renderExtras(); }
    if ($('wm-on').checked) { $('wm-text').focus(); $('wm-text').select(); }
  });
  document.addEventListener('ownpdf:sel', renderExtras); // także po render() – zaznaczenie zmienia podgląd i opis
  document.addEventListener('ownpdf:lang', renderExtras);

  // skan dokumentu tożsamości → podpowiedź znaku wodnego (raz na sesję)
  let wmHinted = false;
  document.addEventListener('ownpdf:images-added', () => {
    if (wmHinted || S.wm) return;
    wmHinted = true;
    notice(esc(t('wmHint')), 'info', [{
      label: t('wmHintBtn'),
      run: () => { $('wm-on').checked = true; $('wm-on').dispatchEvent(new Event('change', { bubbles: true })); selectTab('extra'); $('wm-text').focus(); $('wm-text').select(); }
    }]);
  });

  // ============================================================ Panel narzędzi (zakładki)
  function selectTab(name) {
    $$('#ptabs [role=tab]').forEach(b => {
      const on = b.dataset.tab === name;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      $(b.getAttribute('aria-controls')).hidden = !on;
    });
    if (name === 'extra') schedulePreview();
  }
  $('ptabs').addEventListener('click', e => { const b = e.target.closest('[role=tab]'); if (b) selectTab(b.dataset.tab); });
  $('ptabs').addEventListener('keydown', e => {
    const tabs = $$('#ptabs [role=tab]');
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
    if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') j = 0;
    if (e.key === 'End') j = tabs.length - 1;
    if (j !== null) { e.preventDefault(); tabs[j].focus(); selectTab(tabs[j].dataset.tab); }
  });

  // ============================================================ Zdarzenia: przyciski, klawiatura, upuszczanie, wklejanie
  const pick = () => $('file').click();
  $('pick').addEventListener('click', pick);
  $('add').addEventListener('click', pick);
  $('file').addEventListener('change', e => { const fl = Array.from(e.target.files); e.target.value = ''; addFiles(fl); });
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  $('sel-all').addEventListener('click', selectAll);
  $('sel-odd').addEventListener('click', () => selectParity('odd'));
  $('sel-even').addEventListener('click', () => selectParity('even'));
  $('sel-none').addEventListener('click', () => setSel([]));
  $('rot-l').addEventListener('click', () => rotate(-90));
  $('rot-r').addEventListener('click', () => rotate(90));
  $('rot-180').addEventListener('click', () => rotate(180));
  $('dup').addEventListener('click', duplicate);
  $('del').addEventListener('click', () => removePages(targetUids()));
  $('blank').addEventListener('click', () => insertBlank('neighbour'));
  $('clear').addEventListener('click', clearBench);
  $('dl-all').addEventListener('click', () => download(false));
  $('dl-sel').addEventListener('click', () => download(true));
  $('share').addEventListener('click', share);
  $('out-name').addEventListener('input', () => { nameDirty = true; });
  $('keys-open').addEventListener('click', () => $('keys').showModal());
  $('selbar').addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'rot-r') rotate(90);
    else if (a === 'dup') duplicate();
    else if (a === 'dl-sel') download(true);
    else if (a === 'del') removePages(targetUids());
    else if (a === 'sel-none') setSel([]);
  });
  $('tiles').addEventListener('click', e => {
    const b = e.target.closest('[data-tool]');
    if (!b) return;
    pendingTool = b.dataset.tool;
    pick();
  });
  try {
    const probe = new File([new Uint8Array(1)], 'x.pdf', { type: 'application/pdf' });
    $('share').hidden = !(navigator.canShare && navigator.canShare({ files: [probe] }));
  } catch (e) { /* brak Web Share */ }

  document.addEventListener('keydown', e => {
    if (isTyping(e.target) || document.querySelector('dialog[open]')) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (ctrl && (k === 'z' || k === 'Z') && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (ctrl && (k === 'y' || k === 'Y' || ((k === 'z' || k === 'Z') && e.shiftKey))) { e.preventDefault(); redo(); return; }
    if (k === '?') { e.preventDefault(); $('keys').showModal(); return; }
    if (!S.pages.length) return;
    if (ctrl && (k === 'a' || k === 'A')) { e.preventDefault(); selectAll(); return; }
    if (ctrl && (k === 'd' || k === 'D')) { e.preventDefault(); duplicate(); return; }
    if (ctrl || e.altKey) return;
    if (k === 'Delete' || (k === 'Backspace' && document.activeElement === grid)) { e.preventDefault(); removePages(targetUids()); return; }
    if (k === 'r' || k === 'R') { e.preventDefault(); rotate(e.shiftKey ? -90 : 90); return; }
    if (k === 'Escape' && S.sel.size) { setSel([]); }
  });

  // przeciąganie plików z systemu
  let dragDepth = 0;
  const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('drop-overlay').hidden = false; });
  window.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('drop-overlay').hidden = true; } });
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $('drop-overlay').hidden = true;
    addFiles(e.dataTransfer.files);
  });

  // wklejanie (Ctrl+V): zdjęcia i pliki ze schowka
  document.addEventListener('paste', e => {
    if (isTyping(e.target)) return;
    const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
    const files = items.filter(it => it.kind === 'file').map(it => it.getAsFile()).filter(Boolean).map((f, i) => {
      if (f.name && f.name !== 'image.png' && C.detectKind(f.name, f.type).kind) return f;
      const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const d = new Date();
      const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' +
        String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0') + String(d.getSeconds()).padStart(2, '0');
      return new File([f], (LANG === 'en' ? 'pasted-' : 'wklejone-') + stamp + (i ? '-' + (i + 1) : '') + '.' + ext, { type: f.type });
    });
    if (files.length) { e.preventDefault(); addFiles(files); }
  });

  // ============================================================ Tłumaczenie strony
  const PL = { text: new Map(), al: new Map(), title: new Map(), ph: new Map() };
  function captureLang() {
    $$('[data-i18n]').forEach(el => PL.text.set(el, el.innerHTML));
    $$('[data-i18n-al]').forEach(el => PL.al.set(el, el.getAttribute('aria-label')));
    $$('[data-i18n-title]').forEach(el => PL.title.set(el, el.getAttribute('title')));
    $$('[data-i18n-ph]').forEach(el => PL.ph.set(el, el.getAttribute('placeholder')));
    PL.docTitle = document.title;
    const md = document.querySelector('meta[name=description]');
    PL.desc = md ? md.getAttribute('content') : '';
  }
  function applyLang() {
    const en = LANG === 'en';
    document.documentElement.lang = LANG;
    $$('.lang a').forEach(a => { if (a.dataset.l === LANG) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    for (const [el, v] of PL.text) el.innerHTML = en && I.EN[el.dataset.i18n] != null ? I.EN[el.dataset.i18n] : v;
    for (const [el, v] of PL.al) el.setAttribute('aria-label', en && I.EN[el.dataset.i18nAl] != null ? I.EN[el.dataset.i18nAl] : v);
    for (const [el, v] of PL.title) el.setAttribute('title', en && I.EN[el.dataset.i18nTitle] != null ? I.EN[el.dataset.i18nTitle] : v);
    for (const [el, v] of PL.ph) el.setAttribute('placeholder', en && I.EN[el.dataset.i18nPh] != null ? I.EN[el.dataset.i18nPh] : v);
    document.title = en ? I.EN.title : PL.docTitle;
    const md = document.querySelector('meta[name=description]');
    if (md) md.setAttribute('content', en ? I.EN.desc : PL.desc);
    if (S.pages.length) render();
    document.dispatchEvent(new CustomEvent('ownpdf:lang'));
  }
  $$('.lang a').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    LANG = a.dataset.l;
    try { localStorage.setItem('ownpdf-lang', LANG); } catch (err) { /* tryb prywatny */ }
    const u = new URL(location.href);
    u.searchParams.set('lang', LANG);
    history.replaceState(null, '', u);
    applyLang();
  }));

  // ============================================================ Start
  captureLang();
  applyLang();
  render();

  // Dostęp dla testów w przeglądarce (tools/smoke.mjs) i dla kolejnych modułów.
  // ============================================================ Service Worker: offline + izolacja dla LibreOffice
  /*
    Pierwsza wizyta: SW przejmuje stronę dopiero po instalacji, a nagłówki COOP/COEP działają od następnego
    wczytania. Jeśli stół jest jeszcze pusty, przeładowujemy raz po cichu – później dokładna konwersja działa od razu.
  */
  if ('serviceWorker' in navigator && window.isSecureContext && !/[?&]nosw\b/.test(location.search)) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        if (!window.crossOriginIsolated && !S.pages.length && !sessionStorage.getItem('ownpdf-coi-reload')) {
          try { sessionStorage.setItem('ownpdf-coi-reload', '1'); } catch (e) { /* tryb prywatny */ }
          location.reload();
        }
      } else notice(esc(t('swUpdated')), 'info');
    });
    try {
      if (sessionStorage.getItem('ownpdf-reload-for-lo')) {
        sessionStorage.removeItem('ownpdf-reload-for-lo');
        notice(esc(t('loReady')), 'info');
      }
    } catch (e) { /* tryb prywatny */ }
  }

  window.OwnPDF = { S, t, rpc, addFiles, addPdf, render, notice, toast, withBusy, saveBlob, pdfjs, PDFJS_OPTS, rasterize, selectTab, commit, snapshot, uid, lang: () => LANG };
})();
