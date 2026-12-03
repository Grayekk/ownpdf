/*
  OwnPDF – lib/xml.js: mały parser XML dla plików Office (Web Worker nie ma DOMParser).
  Wynik: drzewo { name: 'a:p', attrs: { ... }, children: [elementy i teksty] } – nazwy z prefiksami jak w pliku.
  Obsługuje: deklaracje, komentarze, CDATA, encje (&amp; &#261; &#x105;), atrybuty w ' i ".
  Nie sprawdza poprawności dokumentu – ma być szybki i wyrozumiały.
*/
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OwnPDFXml = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function decode(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      }
      return ENT[e] !== undefined ? ENT[e] : m;
    });
  }

  const ATTR = /([^\s=\/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

  function parse(xml) {
    const rootEl = { name: '#root', attrs: {}, children: [] };
    const stack = [rootEl];
    let i = 0;
    const n = xml.length;
    if (xml.charCodeAt(0) === 0xfeff) i = 1;
    while (i < n) {
      const lt = xml.indexOf('<', i);
      if (lt < 0) { pushText(stack, xml.slice(i)); break; }
      if (lt > i) pushText(stack, xml.slice(i, lt));
      if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
      if (xml.startsWith('<![CDATA[', lt)) {
        const e = xml.indexOf(']]>', lt + 9);
        stack[stack.length - 1].children.push(xml.slice(lt + 9, e < 0 ? n : e));
        i = e < 0 ? n : e + 3; continue;
      }
      if (xml[lt + 1] === '?' || xml[lt + 1] === '!') { const e = xml.indexOf('>', lt); i = e < 0 ? n : e + 1; continue; }
      const gt = findTagEnd(xml, lt);
      if (xml[lt + 1] === '/') {
        const name = xml.slice(lt + 2, gt).trim();
        // zamknij do najbliższego pasującego elementu (wyrozumiale dla błędnych plików)
        for (let k = stack.length - 1; k > 0; k--) if (stack[k].name === name) { stack.length = k; break; }
        i = gt + 1; continue;
      }
      const selfClose = xml[gt - 1] === '/';
      const body = xml.slice(lt + 1, selfClose ? gt - 1 : gt);
      const sp = body.search(/[\s]/);
      const name = sp < 0 ? body : body.slice(0, sp);
      const attrs = {};
      if (sp >= 0) {
        ATTR.lastIndex = 0;
        let m;
        const rest = body.slice(sp);
        while ((m = ATTR.exec(rest))) attrs[m[1]] = decode(m[3] !== undefined ? m[3] : m[4]);
      }
      const el = { name, attrs, children: [] };
      stack[stack.length - 1].children.push(el);
      if (!selfClose) stack.push(el);
      i = gt + 1;
    }
    return rootEl.children.find(c => typeof c !== 'string') || rootEl;
  }
  function findTagEnd(xml, from) {
    let q = null;
    for (let k = from + 1; k < xml.length; k++) {
      const c = xml[k];
      if (q) { if (c === q) q = null; }
      else if (c === '"' || c === "'") q = c;
      else if (c === '>') return k;
    }
    return xml.length;
  }
  function pushText(stack, s) {
    if (stack.length > 1) stack[stack.length - 1].children.push(decode(s));
  }

  // ------------------------------------------------------------------ wyszukiwanie
  const local = name => { const k = name.indexOf(':'); return k < 0 ? name : name.slice(k + 1); };
  /** Czy element pasuje do nazwy: pełnej („a:p”) albo lokalnej („*:p” / „p” bez prefiksu w zapytaniu). */
  function is(el, name) {
    if (!el || typeof el === 'string') return false;
    if (name.startsWith('*:')) return local(el.name) === name.slice(2);
    return el.name === name;
  }
  const kids = (el, name) => (el && el.children ? el.children.filter(c => typeof c !== 'string' && (!name || is(c, name))) : []);
  const child = (el, name) => (el && el.children ? el.children.find(c => is(c, name)) || null : null);
  /** Ścieżka dzieci: path(el, 'p:spPr', 'a:xfrm', 'a:off'). */
  function path(el, ...names) {
    let cur = el;
    for (const nm of names) { cur = child(cur, nm); if (!cur) return null; }
    return cur;
  }
  /** Wszyscy potomkowie o danej nazwie (w głąb, w kolejności dokumentu). */
  function all(el, name, out = []) {
    if (!el || !el.children) return out;
    for (const c of el.children) {
      if (typeof c === 'string') continue;
      if (is(c, name)) out.push(c);
      all(c, name, out);
    }
    return out;
  }
  /** Cały tekst w elemencie. */
  function text(el) {
    if (!el) return '';
    if (typeof el === 'string') return el;
    return el.children.map(text).join('');
  }

  return { parse, decode, is, kids, child, path, all, text, local };
});
