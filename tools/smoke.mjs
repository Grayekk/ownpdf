// Test dymny w prawdziwej przeglądarce (Chrome/Edge z systemu przez playwright-core):
// strona bez błędów w konsoli, brak zapytań poza stronę, dodawanie plików → miniatury, operacje, pobieranie, klawiatura,
// przeciąganie myszą i dotykiem, wersja angielska.
// Użycie: npm run smoke [-- katalog-na-zrzuty]
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { serve, ROOT } from './serve.mjs';

const require = createRequire(import.meta.url);
const H = require('../test/helpers.js');
const JSZip = require('jszip');
const SHOTS = process.argv[2] || null;
if (SHOTS) await mkdir(SHOTS, { recursive: true });
const FIX = join(H.OUT, 'smoke');
await mkdir(FIX, { recursive: true });

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✔ ' : '  ✖ ') + msg); if (!cond) failed++; };

async function launch() {
  for (const channel of ['chrome', 'msedge']) {
    try { return await chromium.launch({ channel }); } catch (e) { /* następna */ }
  }
  return chromium.launch();
}

// pliki testowe
const fA = join(FIX, 'Umowa najmu.pdf'), fB = join(FIX, 'aneks.pdf'), fBig = join(FIX, 'duzy-220.pdf');
await writeFile(fA, await H.makePdf(3, { label: 'A' }));
await writeFile(fB, await H.makePdf(2, { label: 'B', size: [842, 595] }));
await writeFile(fBig, await H.makePdf(220, { label: 'Duzy' }));
const Core = require('../lib/core.js');
const fPhoto = join(FIX, 'IMG_2041.jpg'); // zdjęcie z telefonu: zapisane poziomo, EXIF 6 = obróć w prawo
await writeFile(fPhoto, require('../test/fixtures.js').withExifOrientation(H.fixture('photo.jpg'), 6));
const FX = require('../test/fixtures.js');
const fDocx = join(FIX, 'Umowa najmu.docx'), fXlsx = join(FIX, 'Budżet 2026.xlsx'), fPptx = join(FIX, 'Raport.pptx'), fOdt = join(FIX, 'notatka.odt');
await writeFile(fDocx, await FX.makeDocx());
await writeFile(fXlsx, await FX.makeXlsx());
await writeFile(fPptx, await FX.makePptx());
await writeFile(fOdt, 'nie-prawdziwy-odt');

const browser = await launch();
const { server, url } = await serve();
const consoleErrors = [], external = [];
const allowedExternal = [];

async function newPage(opts = {}) {
  const ctx = await browser.newContext(Object.assign({ acceptDownloads: true, serviceWorkers: 'block' }, opts));
  const page = await ctx.newPage();
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/blocked by Playwright/.test(m.text())) consoleErrors.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
  page.on('request', r => { const u = r.url(); if (!u.startsWith(url) && !/^(data|blob):/.test(u) && !allowedExternal.some(a => u.startsWith(a))) external.push(u); });
  return page;
}
const thumbsDone = (page, n) => page.waitForFunction(n => document.querySelectorAll('#grid .tile .thumb img').length >= n, n, { timeout: 30000 });
const order = page => page.$$eval('#grid .tile .cap .src', els => els.map(e => e.textContent));
async function downloadTexts(page, sel) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
  const bytes = await readFile(await dl.path());
  return { name: dl.suggestedFilename(), texts: await H.pageTexts(bytes), info: await H.pageInfo(bytes) };
}

try {
  // ---------------------------------------------------------------- PL, komputer
  console.log('PL – komputer');
  const page = await newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(url + '?lang=pl');
  ok((await page.title()).startsWith('Połącz PDF, podziel PDF'), 'tytuł strony po polsku');
  ok(await page.locator('#drop').isVisible() && await page.locator('#tiles').isVisible(), 'pusty stół: strefa upuszczania i kafelki');

  await page.setInputFiles('#file', [fA, fB]);
  await thumbsDone(page, 5);
  ok(await page.locator('#grid .tile').count() === 5, 'dwa PDF-y → 5 miniatur');
  ok(await page.locator('#files .chip').count() === 2, 'lista plików: 2 pliki z kolorami');
  ok(/5<\/b> stron · <b>2<\/b> pliki/.test(await page.locator('#status-t').innerHTML()), 'pasek stanu: 5 stron · 2 pliki');
  ok(await page.inputValue('#out-name') === 'Umowa najmu-ownpdf.pdf', 'domyślna nazwa: pierwszy plik + -ownpdf');
  const colors = await page.$$eval('#grid .tile', els => [...new Set(els.map(e => e.style.getPropertyValue('--c')))]);
  ok(colors.length === 2, 'strony z różnych plików mają różne kolory');

  // pobranie całości
  let r = await downloadTexts(page, '#dl-all');
  ok(r.name === 'Umowa najmu-ownpdf.pdf' && r.texts.join('|') === 'A 1|A 2|A 3|B 1|B 2', 'pobranie: połączony PDF w kolejności stołu');

  // zaznaczanie: klik, Ctrl, Shift
  const tile = i => page.locator('#grid .tile').nth(i);
  await tile(0).click();
  await tile(2).click({ modifiers: ['Control'] });
  ok(await page.locator('#grid .tile[aria-selected=true]').count() === 2, 'Ctrl+klik dodaje do zaznaczenia');
  await tile(1).click();
  await tile(3).click({ modifiers: ['Shift'] });
  ok(await page.locator('#grid .tile[aria-selected=true]').count() === 3, 'Shift+klik zaznacza zakres');
  await page.click('#sel-even');
  ok(await page.locator('#grid .tile[aria-selected=true]').count() === 2, 'zaznacz parzyste');

  // obrót klawiszem R, usunięcie Delete, cofnij/ponów
  await page.keyboard.press('r');
  ok(await page.locator('#grid .tile .rot-badge').count() === 2, 'R obraca zaznaczone (znaczek 90°)');
  await page.keyboard.press('Delete');
  ok(await page.locator('#grid .tile').count() === 3, 'Delete usuwa zaznaczone');
  await page.keyboard.press('Control+z');
  ok(await page.locator('#grid .tile').count() === 5, 'Ctrl+Z przywraca');
  await page.keyboard.press('Control+y');
  ok(await page.locator('#grid .tile').count() === 3, 'Ctrl+Y ponawia');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  ok(await page.locator('#grid .tile .rot-badge').count() === 0, 'cofnięty także obrót');

  // klawiatura: strzałki, spacja, Ctrl+strzałka
  await page.click('#sel-none');
  await page.focus('#grid');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press(' ');
  ok(await page.locator('#grid .tile').nth(1).getAttribute('aria-selected') === 'true', 'strzałka + spacja zaznacza stronę');
  await page.keyboard.press('Control+ArrowRight');
  ok((await order(page))[2] === 'Umowa najmu.pdf · s. 2', 'Ctrl+→ przesuwa stronę');
  ok(await page.getAttribute('#grid', 'aria-activedescendant') !== null, 'aria-activedescendant wskazuje stronę');
  await page.keyboard.press('Control+z');

  // przeciąganie myszą: ostatnia strona na początek
  await page.click('#sel-none');
  const src = await tile(4).boundingBox(), dst = await tile(0).boundingBox();
  await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await page.mouse.down();
  await page.mouse.move(src.x + src.width / 2 - 20, src.y + src.height / 2, { steps: 4 });
  await page.mouse.move(dst.x + 10, dst.y + dst.height / 2, { steps: 12 });
  await page.mouse.up();
  ok((await order(page))[0] === 'aneks.pdf · s. 2', 'przeciąganie myszą zmienia kolejność');

  // przeciąganie całego pliku (chip) – aneks przed umowę
  await page.keyboard.press('Control+z');
  const chipB = page.locator('#files .chip').nth(1), chipA = page.locator('#files .chip').nth(0);
  const cb = await chipB.boundingBox(), ca = await chipA.boundingBox();
  await page.mouse.move(cb.x + 30, cb.y + cb.height / 2);
  await page.mouse.down();
  await page.mouse.move(cb.x + 10, cb.y + cb.height / 2, { steps: 3 });
  await page.mouse.move(ca.x + 5, ca.y + ca.height / 2, { steps: 10 });
  await page.mouse.up();
  ok((await order(page)).slice(0, 2).join('|') === 'aneks.pdf · s. 1|aneks.pdf · s. 2', 'przeciąganie całego pliku');
  await page.click('#files .chip:nth-child(1) [data-f=down]');
  ok((await order(page))[0] === 'Umowa najmu.pdf · s. 1', 'przycisk „przesuń plik dalej” (klawiatura)');

  // duplikat i pusta strona
  await tile(0).click();
  await page.keyboard.press('Control+d');
  ok(await page.locator('#grid .tile').count() === 6, 'Ctrl+D duplikuje');
  await page.click('#blank');
  ok(await page.locator('#grid .tile .thumb .blank').count() === 1, 'wstawiona pusta strona');
  await tile(1).click();
  await page.click('#rot-r');
  r = await downloadTexts(page, '#dl-all');
  ok(r.texts.length === 7 && r.texts[1] === 'A 1' && r.texts[2] === '' && r.info[1].rot === 90, 'pobranie: duplikat obrócony, pusta strona');
  ok(r.info[2].w === 595 && r.info[2].h === 842, 'pusta strona ma rozmiar sąsiedniej');

  // pobierz zaznaczone
  await tile(3).click();
  await tile(4).click({ modifiers: ['Shift'] });
  r = await downloadTexts(page, '#dl-sel');
  ok(r.texts.length === 2 && /zaznaczone\.pdf$/.test(r.name), 'pobierz zaznaczone: 2 strony, nazwa z „-zaznaczone”');

  // dzielenie: zakresy z walidacją → ZIP
  await page.click('#tab-split');
  await page.check('input[name=split][value=ranges]', { force: true });
  await page.fill('#split-r', '1-3, 9');
  await page.locator('#split-r').blur();
  ok(/tylko 7 stron/.test(await page.locator('#split-err').textContent()) && await page.getAttribute('#split-r', 'aria-invalid') === 'true', 'podział: błąd „na stole jest tylko 7 stron”');
  await page.fill('#split-r', '1-3, 5');
  ok(/Wynik: 2 pliki \(1–3, 5\)/.test(await page.locator('#split-plan').textContent()), 'podział: podgląd planu');
  let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#split-go')]);
  const zip = await JSZip.loadAsync(await readFile(await dl.path()));
  const names = Object.keys(zip.files).sort();
  ok(/\.zip$/.test(dl.suggestedFilename()) && names.length === 2 && names[0] === 'Umowa najmu-ownpdf-1-3.pdf', 'podział: ZIP z 2 plikami (' + names.join(', ') + ')');
  ok((await H.pageTexts(await zip.file(names[0]).async('uint8array'))).join('|') === 'A 1|A 1|', 'podział: pierwszy plik ma strony 1–3 (A 1, jej duplikat, pusta)');
  await page.check('input[name=split][value=every]', { force: true });
  await page.fill('#split-n', '7');
  [dl] = await Promise.all([page.waitForEvent('download'), page.click('#split-go')]);
  ok(/\.pdf$/.test(dl.suggestedFilename()), 'podział na 1 plik → zwykły PDF zamiast ZIP');
  // wyodrębnij zaznaczone i usuń ze stołu
  await tile(5).click();
  await tile(6).click({ modifiers: ['Shift'] });
  await page.check('#extract-rm');
  r = await (async () => { const [d] = await Promise.all([page.waitForEvent('download'), page.click('#extract-go')]); return { name: d.suggestedFilename(), texts: await H.pageTexts(await readFile(await d.path())) }; })();
  ok(r.texts.join('|') === 'B 1|B 2' && /wyodrebnione\.pdf$/.test(r.name) && await page.locator('#grid .tile').count() === 5, 'wyodrębnij: nowy PDF z 2 stronami, usunięte ze stołu');
  await page.keyboard.press('Control+z');
  await page.click('#tab-dl');

  // podgląd
  await tile(0).dblclick();
  await page.waitForSelector('#preview[open] .pv-page img');
  ok(/Strona 1 z 7/.test(await page.locator('#pv-title').textContent()), 'podgląd: tytuł „Strona 1 z 7”');
  await page.click('#pv-next');
  await page.waitForTimeout(600);
  ok(/Strona 2 z 7/.test(await page.locator('#pv-title').textContent()), 'podgląd: następna strona');
  await page.keyboard.press('Escape');
  ok(!(await page.locator('#preview').evaluate(d => d.open)), 'podgląd zamyka się Esc');

  // skróty „?”
  await page.keyboard.press('?');
  ok(await page.locator('#keys').evaluate(d => d.open), '„?” otwiera listę skrótów');
  await page.keyboard.press('Escape');

  // wyczyść stół
  await page.click('#clear');
  ok(await page.locator('#drop').isVisible(), 'wyczyść stół → pusty stan');
  await page.keyboard.press('Control+z');
  ok(await page.locator('#grid .tile').count() === 7, 'wyczyszczenie można cofnąć');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'desktop.png') });

  // duży plik: 220 stron
  await page.click('#clear');
  const t0 = Date.now();
  await page.setInputFiles('#file', fBig);
  await page.waitForFunction(() => document.querySelectorAll('#grid .tile').length === 220);
  await thumbsDone(page, 12);
  const tLoad = Date.now() - t0;
  ok(tLoad < 15000, '220 stron: stół gotowy, pierwsze miniatury w ' + tLoad + ' ms');
  const rendered = await page.locator('#grid .tile .thumb img').count();
  ok(rendered < 220, 'miniatury renderowane stopniowo (teraz ' + rendered + ' z 220)');
  await page.keyboard.press('Control+a');
  ok(await page.locator('#grid .tile[aria-selected=true]').count() === 220, 'Ctrl+A zaznacza wszystkie');
  await page.locator('#grid .tile').nth(219).scrollIntoViewIfNeeded();
  await page.waitForFunction(() => { const t = document.querySelectorAll('#grid .tile'); return t[219].querySelector('img'); }, null, { timeout: 30000 });
  ok(true, 'ostatnia miniatura renderuje się po przewinięciu');
  await page.context().close();

  // ---------------------------------------------------------------- telefon: kolumny, dotyk
  console.log('Telefon');
  const mob = await newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await mob.goto(url + '?lang=pl');
  await mob.setInputFiles('#file', [fA, fB]);
  await thumbsDone(mob, 5);
  const cols = await mob.$$eval('#grid .tile', els => new Set(els.slice(0, 4).map(e => e.offsetTop)).size === 2 ? 'ok' : els.filter(e => e.offsetTop === els[0].offsetTop).length);
  const perRow = await mob.$$eval('#grid .tile', els => els.filter(e => e.offsetTop === els[0].offsetTop).length);
  ok(perRow >= 2 && perRow <= 3, 'telefon: ' + perRow + ' kolumny miniatur');
  ok(await mob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'telefon: brak poziomego przewijania');
  await mob.locator('#grid .tile').nth(0).tap();
  await mob.locator('#grid .tile').nth(2).tap();
  ok(await mob.locator('#grid .tile[aria-selected=true]').count() === 2 && await mob.locator('#selbar').isVisible(), 'telefon: dotyk zaznacza, dolny pasek akcji');
  await mob.click('#selbar [data-act=sel-none]');
  ok(await mob.locator('#selbar').isHidden(), 'telefon: pasek znika po odznaczeniu');
  // przytrzymanie i przeciągnięcie (CDP: zdarzenia dotyku)
  const cdp = await mob.context().newCDPSession(mob);
  const b4 = await mob.locator('#grid .tile').nth(4).boundingBox();
  const b0 = await mob.locator('#grid .tile').nth(0).boundingBox();
  const tp = (x, y) => [{ x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(b4.x + b4.width / 2, b4.y + b4.height / 2) });
  await mob.waitForTimeout(550);
  for (let s = 1; s <= 10; s++) {
    const x = b4.x + b4.width / 2 + (b0.x + 8 - (b4.x + b4.width / 2)) * s / 10;
    const y = b4.y + b4.height / 2 + (b0.y + b0.height / 2 - (b4.y + b4.height / 2)) * s / 10;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(x, y) });
    await mob.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await mob.waitForTimeout(100);
  ok((await order(mob))[0] === 'aneks.pdf · s. 2', 'telefon: przytrzymanie i przeciągnięcie przenosi stronę');
  if (SHOTS) await mob.screenshot({ path: join(SHOTS, 'mobile.png') });
  await mob.context().close();

  // ---------------------------------------------------------------- zdjęcia ↔ PDF
  console.log('Zdjęcia ↔ PDF');
  const ph = await newPage({ viewport: { width: 1280, height: 900 } });
  await ph.goto(url + '?lang=pl');
  // kolor piksela strony i (rasteryzacja jak przy miniaturze / eksporcie do obrazów)
  const pixel = (i, fx, fy) => ph.evaluate(async ([i, fx, fy]) => {
    const O = window.OwnPDF;
    const cv = await O.rasterize(O.S.pages[i], { maxPx: 400 });
    const d = cv.getContext('2d').getImageData(Math.floor(cv.width * fx), Math.floor(cv.height * fy), 1, 1).data;
    return d[0] > 160 && d[1] < 90 && d[2] < 90 ? 'red' : d[2] > 150 && d[0] < 90 ? 'blue' : d[0] > 230 && d[1] > 230 && d[2] > 230 ? 'white' : [...d].slice(0, 3).join(',');
  }, [i, fx, fy]);
  await ph.setInputFiles('#file', [fA, fPhoto]);
  await thumbsDone(ph, 4);
  ok(await ph.locator('#grid .tile').count() === 4, 'PDF + zdjęcie z telefonu → 4 strony');
  ok(/Wysyłasz skan dowodu\?/.test(await ph.locator('#notices').textContent()), 'po dodaniu zdjęcia: podpowiedź „Wysyłasz skan dowodu? Dodaj znak wodny…”');
  ok(await pixel(3, 0.68, 0.1) === 'red' && await pixel(3, 0.3, 0.1) === 'blue', 'miniatura: orientacja EXIF zastosowana (czerwony róg w prawym górnym)');
  await ph.click('#tab-img');
  const est0 = await ph.locator('#img-est').textContent();
  await ph.check('input[name=imgquality][value=medium]', { force: true });
  const est1 = await ph.locator('#img-est').textContent();
  // zdjęcie testowe ma 1 KB – zmniejszanie nic nie daje, więc szacunek ma zostać taki sam (nigdy większy)
  ok(/Szacowany rozmiar/.test(est0) && est0 === est1, 'szacowany rozmiar PDF (' + est1.trim() + ')');
  await ph.check('input[name=imgquality][value=original]', { force: true });
  await ph.check('input[name=imgmargin][value=none]', { force: true });
  await ph.check('input[name=imgpage][value=letter]', { force: true });
  await ph.click('#tab-dl');
  const [dlP] = await Promise.all([ph.waitForEvent('download'), ph.click('#dl-all')]);
  const outPdf = join(FIX, 'ze-zdjeciem.pdf');
  await writeFile(outPdf, await readFile(await dlP.path()));
  const infoP = await H.pageInfo(await readFile(outPdf));
  ok(infoP.length === 4 && infoP[3].w === 612 && infoP[3].h === 792, 'eksport: zdjęcie na pionowej stronie Letter (' + infoP[3].w + '×' + infoP[3].h + ')');
  // wynik z powrotem na stół – pdf.js pokazuje go tak samo jak miniatura
  await ph.click('#clear');
  await ph.setInputFiles('#file', outPdf);
  await thumbsDone(ph, 4);
  ok(await pixel(3, 0.68, 0.1) === 'red' && await pixel(3, 0.3, 0.1) === 'blue' && await pixel(3, 0.05, 0.5) === 'white', 'gotowy PDF: zdjęcie obrócone wg EXIF, wyśrodkowane');
  // PDF → obrazy (ZIP)
  await ph.click('#tab-toimg');
  await ph.check('input[name=tidpi][value="72"]', { force: true });
  const [dlZ] = await Promise.all([ph.waitForEvent('download'), ph.click('#ti-go')]);
  const zipI = await JSZip.loadAsync(await readFile(await dlZ.path()));
  const imgNames = Object.keys(zipI.files).sort();
  const first = Core.imageInfo(await zipI.file(imgNames[0]).async('uint8array'));
  ok(/\.zip$/.test(dlZ.suggestedFilename()) && imgNames.length === 4 && /-1\.jpg$/.test(imgNames[0]) && first && first.mime === 'image/jpeg' && first.w === 595, 'PDF → JPG 72 DPI: ZIP z 4 obrazami (' + imgNames[0] + ', ' + (first && first.w + '×' + first.h) + ')');
  await ph.locator('#grid .tile').nth(1).click();
  await ph.check('input[name=tiscope][value=sel]', { force: true });
  await ph.check('input[name=tiformat][value=png]', { force: true });
  const [dlS] = await Promise.all([ph.waitForEvent('download'), ph.click('#ti-go')]);
  const one = Core.imageInfo(await readFile(await dlS.path()));
  ok(/\.png$/.test(dlS.suggestedFilename()) && one && one.mime === 'image/png', 'jedna zaznaczona strona → pojedynczy PNG (' + dlS.suggestedFilename() + ')');
  // duże zdjęcie (4000×3000, szum) – jakość „średnia” zmniejsza plik w workerze
  await ph.click('#clear');
  await ph.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 4000; c.height = 3000;
    const x = c.getContext('2d'), d = x.createImageData(4000, 3000);
    for (let i = 0; i < d.data.length; i += 4) { const v = (Math.random() * 255) | 0; d.data[i] = v; d.data[i + 1] = (i / 4000) % 255; d.data[i + 2] = 255 - v; d.data[i + 3] = 255; }
    x.putImageData(d, 0, 0);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
    await window.OwnPDF.addFiles([new File([b], 'duze.jpg', { type: 'image/jpeg' })]);
  });
  await thumbsDone(ph, 1);
  const bigPdf = async q => {
    await ph.click('#tab-img');
    await ph.check(`input[name=imgquality][value=${q}]`, { force: true });
    await ph.click('#tab-dl');
    const [d] = await Promise.all([ph.waitForEvent('download'), ph.click('#dl-all')]);
    const b = await readFile(await d.path());
    return { size: b.length, info: await H.pageInfo(b) };
  };
  const bo = await bigPdf('original'), bm = await bigPdf('medium');
  ok(bm.size < bo.size / 3 && bm.info[0].w === 792 && bm.info[0].h === 612, `jakość średnia: ${Core.formatBytes(bo.size)} → ${Core.formatBytes(bm.size)}, strona nadal pozioma (Letter)`);
  await ph.context().close();

  // ---------------------------------------------------------------- numery stron, znak wodny, metadane
  console.log('Dodatki');
  const ex = await newPage({ viewport: { width: 1280, height: 900 } });
  await ex.goto(url + '?lang=pl');
  await ex.setInputFiles('#file', [fA, fB]);
  await thumbsDone(ex, 5);
  await ex.click('#tab-extra');
  await ex.check('#num-on');
  await ex.check('input[name=numpos][value=br]', { force: true });
  await ex.check('input[name=numfmt][value=page]', { force: true });
  await ex.fill('#num-from', '2');
  ok(/od strony 2: „Strona 1 z 4” … „Strona 4 z 4”/.test(await ex.locator('#num-plan').textContent()), 'numery: opis planu (od 2. strony)');
  await ex.waitForSelector('#stamp-pv:not([hidden])');
  ok(/Strona 2 · numer: Strona 1 z 4/.test(await ex.locator('#stamp-pv-d').textContent()), 'podgląd numeru na pierwszej numerowanej stronie');
  await ex.check('#wm-on');
  ok(/^Kopia dla \[odbiorca\]/.test(await ex.inputValue('#wm-text')), 'znak wodny: propozycja tekstu z celem i datą');
  await ex.fill('#wm-text', 'Kopia dla Banku Żółć – tylko do weryfikacji');
  await ex.check('input[name=wmscope][value=sel]', { force: true });
  await ex.locator('#grid .tile').nth(3).click();
  await ex.waitForFunction(() => /znak wodny: tak/.test(document.getElementById('stamp-pv-d').textContent));
  ok(true, 'podgląd pokazuje zaznaczoną stronę ze znakiem wodnym');
  if (SHOTS) { await ex.waitForTimeout(300); await ex.locator('#panel').screenshot({ path: join(SHOTS, 'extras.png') }); }
  await ex.fill('#meta-title', 'Umowa – załącznik');
  await ex.click('#tab-dl');
  ok(/numery stron · znak wodny na zaznaczonych \(1\) · tytuł\/autor/.test(await ex.locator('#dl-extras').textContent()), 'pod „Pobierz”: lista aktywnych dodatków');
  const [dlE] = await Promise.all([ex.waitForEvent('download'), ex.click('#dl-all')]);
  const eBytes = await readFile(await dlE.path());
  const eTexts = await H.pageTexts(eBytes);
  ok(eTexts[0] === 'A 1' && eTexts[1] === 'A 2 Strona 1 z 4' && eTexts[4].endsWith('Strona 4 z 4'), 'pobrany PDF: numery „Strona N z 4” od 2. strony');
  ok(eTexts.filter(s => s.includes('Kopia dla Banku Żółć')).length === 1 && eTexts[3].includes('Żółć'), 'znak wodny z polskimi znakami tylko na zaznaczonej stronie');
  const ePos = await H.textPositions(eBytes);
  const n4 = ePos[4].items.find(i => i.str.startsWith('Strona'));
  ok(n4 && n4.x > 0.7 && n4.y > 0.93, 'numer w prawym dolnym rogu poziomej strony (' + (n4 && n4.x.toFixed(2) + ', ' + n4.y.toFixed(2)) + ')');
  ok((await H.PDFLib.PDFDocument.load(eBytes)).getTitle() === 'Umowa – załącznik', 'metadane: tytuł z polskimi znakami');
  await ex.click('#tab-extra');
  await ex.check('#meta-strip');
  ok(await ex.locator('#meta-title').isDisabled(), 'usuń metadane wyłącza pola tytułu i autora');
  await ex.uncheck('#num-on');
  await ex.uncheck('#wm-on');
  await ex.click('#tab-dl');
  const [dlM] = await Promise.all([ex.waitForEvent('download'), ex.click('#dl-all')]);
  const mStr = (await readFile(await dlM.path())).toString('latin1');
  ok(!/\/Producer|\/Title|\/Info/.test(mStr) && /bez metadanych/.test(await ex.locator('#dl-extras').textContent()), 'pobranie bez metadanych');
  await ex.context().close();

  // ---------------------------------------------------------------- Office → PDF (szybka konwersja)
  console.log('Office → PDF');
  const of = await newPage({ viewport: { width: 1280, height: 900 } });
  await of.goto(url + '?lang=pl');
  const tOff = Date.now();
  await of.setInputFiles('#file', [fDocx, fXlsx, fPptx]);
  await of.waitForFunction(() => document.querySelectorAll('#files .chip').length === 3, null, { timeout: 60000 });
  const tags = await of.$$eval('#files .chip .tag', els => els.map(e => e.textContent));
  ok(tags.join('|') === 'z DOCX – szybka konwersja|z XLSX – szybka konwersja|z PPTX – szybka konwersja', 'etykiety: „z DOCX – szybka konwersja” itd. (' + (Date.now() - tOff) + ' ms)');
  ok(await of.locator('#files .chip [data-f=exact]').count() === 3, 'przy każdym pliku: „Wygląda źle? Dokładna konwersja”');
  const notes = await of.locator('#notices').textContent();
  ok(/Word → PDF \(szybko\)/.test(notes) && /Excel → PDF/.test(notes) && /PowerPoint → PDF/.test(notes), 'uczciwa informacja o szybkiej konwersji (Word, Excel, PowerPoint)');
  const nOff = await of.locator('#grid .tile').count();
  await thumbsDone(of, Math.min(nOff, 6));
  ok(nOff >= 7, 'strony z trzech dokumentów na stole: ' + nOff);
  ok(await of.inputValue('#out-name') === 'Umowa najmu-ownpdf.pdf', 'nazwa wyniku z pierwszego dokumentu');
  const [dlO] = await Promise.all([of.waitForEvent('download'), of.click('#dl-all')]);
  const oTexts = await H.pageTexts(await readFile(await dlO.path()));
  const oAll = oTexts.join('\n');
  ok(oAll.includes('Zażółć gęślą jaźń') && oAll.includes('Łukasz Żółkiewski') && oAll.includes('Raport kwartalny – Łódź'), 'połączony PDF z DOCX, XLSX i PPTX z polskimi znakami');
  await of.setInputFiles('#file', fOdt);
  ok(/format ODT przekształca tylko dokładny silnik/.test(await of.locator('#notices').textContent()), 'ODT: propozycja dokładnej konwersji');
  if (SHOTS) await of.screenshot({ path: join(SHOTS, 'office.png') });
  await of.context().close();

  // ---------------------------------------------------------------- EN + ciemny motyw
  console.log('EN, ciemny motyw');
  const en = await newPage({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
  await en.goto(url + '?lang=en');
  ok((await en.title()).startsWith('Merge PDF, split PDF'), 'EN: tytuł');
  ok(await en.getAttribute('html', 'lang') === 'en', 'EN: <html lang="en">');
  await en.setInputFiles('#file', [fA]);
  await thumbsDone(en, 3);
  ok(/3<\/b> pages · <b>1<\/b> file/.test(await en.locator('#status-t').innerHTML()), 'EN: pasek stanu');
  await en.click('.lang a[data-l=pl]');
  ok(await en.locator('#grid .tile').count() === 3 && await en.getAttribute('html', 'lang') === 'pl', 'zmiana języka nie czyści stołu');
  ok(/3<\/b> strony/.test(await en.locator('#status-t').innerHTML()), 'po zmianie na PL: pasek stanu po polsku');
  if (SHOTS) await en.screenshot({ path: join(SHOTS, 'dark.png') });
  await en.context().close();

  // ---------------------------------------------------------------- strony docelowe, FAQ, manifest
  console.log('Strony docelowe i SEO');
  const ld = await newPage({ viewport: { width: 1280, height: 900 } });
  await ld.goto(url + 'podziel-pdf/');
  ok(/Podziel PDF/.test(await ld.locator('h1').textContent()), 'strona /podziel-pdf/ z nagłówkiem');
  await Promise.all([ld.waitForURL(/tool=split/, { waitUntil: 'load' }), ld.click('a.btn.primary')]);
  ok(/\?tool=split$/.test(ld.url()), 'przycisk prowadzi do aplikacji z ?tool=split');
  await ld.setInputFiles('#file', [fA]);
  await thumbsDone(ld, 3);
  ok(await ld.getAttribute('#tab-split', 'aria-selected') === 'true', 'po dodaniu pliku otwarta zakładka „Podziel”');
  ok(await ld.locator('.faq details').count() >= 8, 'sekcja „Pytania” (FAQ)');
  const fmtText = await ld.locator('table.fmt').textContent();
  ok(['.pdf', '.jpg', '.png', '.webp', '.docx', '.xlsx', '.xlsm', '.xls', '.ods', '.csv', '.pptx', '.txt', '.odt', '.odp', '.doc', '.ppt', '.rtf'].every(e => fmtText.includes(e)), 'tabela „Obsługiwane formaty” ze wszystkimi rozszerzeniami');
  const jsonld = JSON.parse(await ld.locator('script[type="application/ld+json"]').first().textContent());
  ok(/WebApplication/.test(JSON.stringify(jsonld)), 'dane strukturalne JSON-LD');
  const man = await (await ld.request.get(url + 'manifest.webmanifest')).json();
  ok(man.icons?.length >= 3 && man.display === 'standalone', 'manifest z ikonami');
  for (const s of ['polacz-pdf', 'word-na-pdf', 'jpg-na-pdf', 'pdf-na-jpg', 'robots.txt', 'sitemap.xml', 'og.png'])
    ok((await ld.request.get(url + s + (s.includes('.') ? '' : '/'))).ok(), s + ' dostępne');
  await ld.context().close();

  console.log('Ogólne');
  ok(consoleErrors.length === 0, 'brak błędów i ostrzeżeń w konsoli' + (consoleErrors.length ? ':\n     ' + consoleErrors.join('\n     ') : ''));
  ok(external.length === 0, 'brak zapytań poza stronę' + (external.length ? ': ' + external.join(', ') : ''));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} sprawdzeń NIE przeszło` : '\nWszystkie sprawdzenia przeszły');
process.exit(failed ? 1 : 0);
