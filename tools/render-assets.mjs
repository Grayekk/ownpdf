// Tworzy ikony (PNG 180/192/512 + maskowalna) i obraz do udostępniania og.png 1200×630 z logo.svg – przeglądarką.
// Użycie: npm run assets  (pliki są w repozytorium – wystarczy po zmianie logo)
import { chromium } from 'playwright-core';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT } from './serve.mjs';

const svg = await readFile(join(ROOT, 'logo.svg'), 'utf8');
const logo = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch (e) { /* następna */ } }
browser = browser || await chromium.launch();
await mkdir(join(ROOT, 'icons'), { recursive: true });

async function shot(w, h, html, file) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:' + w + 'px;height:' + h + 'px;overflow:hidden}</style></head><body>' + html + '</body></html>');
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(ROOT, file), omitBackground: true });
  await page.close();
  console.log(file);
}

for (const [size, file] of [[180, 'icons/apple-touch-icon.png'], [192, 'icons/icon-192.png'], [512, 'icons/icon-512.png']]) {
  // apple-touch-icon: pełny kwadrat (iOS sam zaokrągla rogi)
  const bg = size === 180 ? 'background:#ff7a1a;' : '';
  await shot(size, size, '<div style="' + bg + 'width:100%;height:100%"><img src="' + logo + '" width="' + size + '" height="' + size + '"></div>', file);
}
// maskowalna: tło do krawędzi, logo w bezpiecznej strefie (80%)
await shot(512, 512, '<div style="width:512px;height:512px;background:#ff7a1a;display:grid;place-items:center"><img src="' + logo + '" width="400" height="400"></div>', 'icons/icon-maskable-512.png');

await shot(1200, 630, `<div style="width:1200px;height:630px;box-sizing:border-box;padding:70px 80px;background:linear-gradient(135deg,#fff7ef 0%,#ffe3cc 100%);font-family:'Segoe UI',system-ui,sans-serif;color:#1d1208;display:flex;flex-direction:column;justify-content:space-between">
  <div style="display:flex;align-items:center;gap:26px"><img src="${logo}" width="120" height="120"><span style="font-size:76px;font-weight:800;letter-spacing:-1px">OwnPDF</span></div>
  <div>
    <div style="font-size:58px;font-weight:800;line-height:1.1;letter-spacing:-.5px">Połącz, podziel i przekształć PDF<br>— w 100% w przeglądarce</div>
    <div style="margin-top:26px;font-size:30px;color:#5c4636">Pliki nie opuszczają urządzenia · bez konta · bez limitów · offline</div>
  </div>
  <div style="font-size:26px;font-weight:700;color:#b8430a">grayekk.github.io/ownpdf</div>
</div>`, 'og.png');
await browser.close();
