// Składa folder vendor/ – biblioteki strony z przypiętymi wersjami i plikami licencji.
// Użycie: npm install && npm run vendor
// Źródła: node_modules (pdf-lib, fontkit, pdf.js, JSZip, docx-to-pdf-wasm) oraz – przez sieć, tylko przy budowaniu
// tego folderu – SheetJS CE (cdn.sheetjs.com), małe skrypty LibreOffice WASM (unpkg) i czcionki OFL (GitHub).
// Strona nie pobiera nic z tych adresów; jedyny wyjątek to duże pliki silnika LibreOffice (patrz lib/libreoffice.js).
import { mkdir, copyFile, writeFile, readdir, rm, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NM = join(ROOT, 'node_modules');
const V = join(ROOT, 'vendor');
export const LO_VERSION = '2.7.2';
const SHEETJS = '0.20.3';

async function cp(from, to) { await mkdir(dirname(to), { recursive: true }); await copyFile(from, to); }
async function dl(url, to) {
  try { await access(to); return; } catch (e) { /* brak – pobieramy */ }
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
  await mkdir(dirname(to), { recursive: true });
  await writeFile(to, Buffer.from(await r.arrayBuffer()));
  console.log('  pobrano', url);
}

// pdf-lib (MIT) + fontkit (MIT)
await cp(join(NM, 'pdf-lib/dist/pdf-lib.min.js'), join(V, 'pdf-lib/pdf-lib.min.js'));
await cp(join(NM, 'pdf-lib/LICENSE.md'), join(V, 'pdf-lib/LICENSE.md'));
await cp(join(NM, '@pdf-lib/fontkit/dist/fontkit.umd.min.js'), join(V, 'fontkit/fontkit.umd.min.js'));
// @pdf-lib/fontkit (fork Hopding/fontkit) nie ma pliku licencji – package.json: MIT; tekst z oryginału foliojs/fontkit.
await dl('https://raw.githubusercontent.com/foliojs/fontkit/master/LICENSE', join(V, 'fontkit/LICENSE'));

// pdf.js (Apache 2.0) – wersja „legacy” (działa też na starszych telefonach), bez map źródłowych.
const PJ = join(NM, 'pdfjs-dist');
await rm(join(V, 'pdfjs'), { recursive: true, force: true });
await cp(join(PJ, 'legacy/build/pdf.min.mjs'), join(V, 'pdfjs/pdf.min.mjs'));
await cp(join(PJ, 'legacy/build/pdf.worker.min.mjs'), join(V, 'pdfjs/pdf.worker.min.mjs'));
await cp(join(PJ, 'LICENSE'), join(V, 'pdfjs/LICENSE'));
for (const dir of ['standard_fonts', 'cmaps', 'iccs']) {
  for (const f of await readdir(join(PJ, dir))) await cp(join(PJ, dir, f), join(V, 'pdfjs', dir, f));
}
// dekodery obrazów JPX / JBIG2 i zarządzanie kolorem (wasm); bez QuickJS (skrypty w PDF – nie wykonujemy ich)
for (const f of await readdir(join(PJ, 'wasm'))) {
  if (/quickjs/i.test(f)) continue;
  await cp(join(PJ, 'wasm', f), join(V, 'pdfjs/wasm', f));
}

// JSZip (MIT lub GPLv3 – korzystamy z MIT)
await cp(join(NM, 'jszip/dist/jszip.min.js'), join(V, 'jszip/jszip.min.js'));
await cp(join(NM, 'jszip/LICENSE.markdown'), join(V, 'jszip/LICENSE.markdown'));

// docx-to-pdf-wasm (MIT; w środku czcionki Liberation – OFL 1.1)
await cp(join(NM, 'docx-to-pdf-wasm/build/docx-to-pdf.opt.wasm'), join(V, 'docx-to-pdf/docx-to-pdf.wasm'));
await cp(join(NM, 'docx-to-pdf-wasm/LICENSE'), join(V, 'docx-to-pdf/LICENSE'));

// SheetJS Community Edition (Apache 2.0) – z oficjalnego CDN SheetJS (wersja z npm jest przestarzała)
await dl(`https://cdn.sheetjs.com/xlsx-${SHEETJS}/package/dist/xlsx.full.min.js`, join(V, 'sheetjs/xlsx.full.min.js'));
await dl(`https://cdn.sheetjs.com/xlsx-${SHEETJS}/package/LICENSE`, join(V, 'sheetjs/LICENSE'));

// LibreOffice WASM (MPL-2.0) – tylko małe skrypty; soffice.wasm i soffice.data (~247 MB) są ładowane z unpkg na żądanie.
const LO = `https://unpkg.com/@matbee/libreoffice-converter@${LO_VERSION}/`;
for (const f of ['dist/browser.js', 'dist/browser.worker.global.js', 'wasm/soffice.js', 'wasm/soffice.worker.js']) {
  await dl(LO + f, join(V, 'libreoffice', f.split('/')[1]));
}
await dl('https://www.mozilla.org/media/MPL/2.0/index.f75d2927d3c1.txt', join(V, 'libreoffice/LICENSE-MPL-2.0.txt'));

// Czcionki (SIL OFL 1.1): Noto Sans – numery stron i znak wodny; Carlito/Caladea/Liberation – zamienniki
// Calibri/Cambria/Arial/Times o tych samych wymiarach (szybka konwersja arkuszy i prezentacji).
const GF = 'https://raw.githubusercontent.com/google/fonts/main/ofl/';
const NOTO = 'https://raw.githubusercontent.com/notofonts/notofonts.github.io/main/fonts/NotoSans/hinted/ttf/';
const fonts = {
  'NotoSans-Regular.ttf': NOTO + 'NotoSans-Regular.ttf', 'NotoSans-Bold.ttf': NOTO + 'NotoSans-Bold.ttf',
  'OFL-NotoSans.txt': 'https://raw.githubusercontent.com/notofonts/latin-greek-cyrillic/main/OFL.txt',
  'Caladea-Regular.ttf': GF + 'caladea/Caladea-Regular.ttf', 'Caladea-Bold.ttf': GF + 'caladea/Caladea-Bold.ttf', 'OFL-Caladea.txt': GF + 'caladea/OFL.txt'
};
for (const [name, url] of Object.entries(fonts)) await dl(url, join(V, 'fonts', name));

// Carlito: oryginalne wydanie tyPoland 2013 (to samo co w Debianie i LibreOffice). Wersja z google/fonts ma w Carlito-Regular
// uszkodzony kod hintingu (glif 28) – sanitizer czcionek Chrome (OTS) odrzuca ją w pdf.js, a podzbiór z pdf-lib gubi litery.
// „Carlito” to zastrzeżona nazwa (OFL RFN), więc nie poprawiamy pliku, tylko bierzemy wydanie, które działa.
const CARLITO = 'https://deb.debian.org/debian/pool/main/f/fonts-crosextra-carlito/fonts-crosextra-carlito_20130920.orig.tar.gz';
const CARLITO_SHA256 = '4bd12b6cbc321c1cf16da76e2c585c925ce956a08067ae6f6c64eff6ccfdaf5a';
try { await access(join(V, 'fonts', 'OFL-Carlito.txt')); } catch (e) {
  const { createHash } = await import('node:crypto');
  const { execFileSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const r = await fetch(CARLITO);
  if (!r.ok) throw new Error(CARLITO + ' → HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (createHash('sha256').update(buf).digest('hex') !== CARLITO_SHA256) throw new Error('Carlito: zła suma SHA-256');
  const tmp = join(tmpdir(), 'ownpdf-carlito-' + Date.now());
  await mkdir(tmp, { recursive: true });
  await writeFile(join(tmp, 'c.tar.gz'), buf);
  execFileSync('tar', ['-xzf', join(tmp, 'c.tar.gz'), '-C', tmp]);
  const src = join(tmp, 'crosextrafonts-carlito-20130920');
  for (const f of ['Carlito-Regular.ttf', 'Carlito-Bold.ttf']) await cp(join(src, f), join(V, 'fonts', f));
  await cp(join(src, 'LICENSE'), join(V, 'fonts', 'OFL-Carlito.txt'));
  await rm(tmp, { recursive: true, force: true });
  console.log('  pobrano', CARLITO);
}
// Liberation Sans/Serif 2.1.5 – z paczki wydania (liberation-fonts-ttf-2.1.5.tar.gz); tu tylko sprawdzamy, że są.
for (const f of ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf', 'LiberationSerif-Regular.ttf', 'LiberationSerif-Bold.ttf', 'LICENSE-Liberation.txt']) {
  try { await access(join(V, 'fonts', f)); } catch (e) { console.warn('  BRAK vendor/fonts/' + f + ' – pobierz z https://github.com/liberationfonts/liberation-fonts/releases (2.1.5)'); }
}
console.log('vendor/ gotowe');
