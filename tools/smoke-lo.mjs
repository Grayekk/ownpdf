// Test dokładnej konwersji (LibreOffice WASM) w prawdziwej przeglądarce – od izolacji strony po pracę offline.
// Pobiera silnik z unpkg (~150 MB), więc nie jest częścią zwykłego `npm run smoke`.
// Użycie: node tools/smoke-lo.mjs [adres]   (bez adresu – lokalny serwer; np. https://grayekk.github.io/ownpdf/)
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { serve } from './serve.mjs';

const require = createRequire(import.meta.url);
const H = require('../test/helpers.js');
const FX = require('../test/fixtures.js');
const FIX = join(H.OUT, 'smoke-lo');
await mkdir(FIX, { recursive: true });
const fDocx = join(FIX, 'Umowa – trudna.docx');
await writeFile(fDocx, await FX.makeDocx());

let failed = 0;
const ok = (c, m) => { console.log((c ? '  ✔ ' : '  ✖ ') + m); if (!c) failed++; };
let local = null;
let url = process.argv[2];
if (!url) { local = await serve(); url = local.url; }
let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch (e) { /* następna */ } }
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [], external = [];
page.on('pageerror', e => errors.push(e.message));
ctx.on('request', r => { const u = r.url(); if (!u.startsWith(url) && !/^(data|blob):/.test(u) && !u.startsWith('https://unpkg.com/@matbee/libreoffice-converter@')) external.push(u); });

async function exact() {
  await page.setInputFiles('#file', fDocx);
  await page.waitForSelector('#files .chip [data-f=exact]', { timeout: 60000 });
  await page.click('#files .chip [data-f=exact]');
}
const exactDone = () => page.waitForFunction(() => /dokładna konwersja/.test(document.querySelector('#files .chip .tag')?.textContent || ''), null, { timeout: 15 * 60000, polling: 1000 });

try {
  console.log('LibreOffice – ' + url);
  await page.goto(url + '?lang=pl');
  await page.waitForFunction(() => window.crossOriginIsolated, null, { timeout: 60000 });
  ok(true, 'strona w trybie izolacji (COOP/COEP z Service Workera, ciche przeładowanie przy pustym stole)');

  await exact();
  await page.waitForSelector('#lo-dlg[open]');
  const msg = await page.locator('#lo-msg').textContent();
  ok(/Pobieram silnik LibreOffice \(ok\. 150 MB, jednorazowo, potem działa offline\)\. Twoje pliki nie są nigdzie wysyłane/.test(msg), 'okno: „Pobieram silnik LibreOffice (ok. 150 MB, jednorazowo…)”');
  // Anuluj w trakcie pobierania
  await page.click('#lo-go');
  await page.waitForFunction(() => document.getElementById('lo-bar').value > 0.5, null, { timeout: 120000 });
  await page.click('#lo-cancel');
  await page.waitForFunction(() => !document.getElementById('lo-dlg').open);
  ok(/Anulowano/.test(await page.locator('#toast').textContent()), 'Anuluj przerywa pobieranie');

  const t0 = Date.now();
  await page.click('#files .chip [data-f=exact]');
  await page.waitForSelector('#lo-dlg[open] #lo-go:not([hidden])');
  await page.click('#lo-go');
  let last = -1;
  const tick = setInterval(async () => {
    const v = await page.locator('#lo-pt').textContent().catch(() => '');
    if (v && v !== last) { last = v; process.stdout.write('\r    ' + v.padEnd(70)); }
  }, 2000);
  await exactDone();
  clearInterval(tick);
  console.log('');
  ok(true, 'pobranie + uruchomienie + konwersja: ' + Math.round((Date.now() - t0) / 1000) + ' s');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-all')]);
  const bytes = await readFile(await dl.path());
  await writeFile(join(H.OUT, 'lo-docx.pdf'), bytes);
  const text = (await H.pageTexts(bytes)).join('\n');
  ok(text.includes('Zażółć gęślą jaźń') && text.includes('Czynsz za grudzień'), 'PDF z LibreOffice: polskie znaki i tabela');
  ok(await page.locator('#files .chip').count() === 1, 'strony szybkiej konwersji zastąpione dokładnymi (w tym samym miejscu)');
  await page.keyboard.press('Control+z');
  ok(/szybka konwersja/.test(await page.locator('#files .chip .tag').textContent()), 'Ctrl+Z przywraca szybką wersję');

  // offline: silnik z Cache Storage, strona z pamięci Service Workera
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.crossOriginIsolated, null, { timeout: 30000 });
  const t1 = Date.now();
  await exact();
  await exactDone();
  ok(!(await page.locator('#lo-go').isVisible()), 'offline: bez ponownego pobierania, konwersja w ' + Math.round((Date.now() - t1) / 1000) + ' s');
  await ctx.setOffline(false);
} catch (e) {
  console.error(e);
  failed++;
}
ok(errors.length === 0, 'brak błędów strony' + (errors.length ? ': ' + errors.join(' | ') : ''));
ok(external.length === 0, 'sieć: tylko pliki silnika z unpkg' + (external.length ? ': ' + external.slice(0, 5).join(', ') : ''));
await browser.close();
if (local) local.server.close();
console.log(failed ? `\n${failed} sprawdzeń NIE przeszło` : '\nWszystkie sprawdzenia przeszły');
process.exit(failed ? 1 : 0);
