// Tworzy test/fixtures/photo.jpg (160×80, niebieskie tło, czerwony kwadrat w lewym górnym rogu) przeglądarką,
// bo Node nie ma enkodera JPEG. Po czerwonym rogu testy sprawdzają, czy orientacja EXIF została zastosowana.
// Użycie: node tools/make-fixtures.mjs  (plik jest w repozytorium – wystarczy uruchomić raz)
import { chromium } from 'playwright-core';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT } from './serve.mjs';

let browser;
for (const channel of ['chrome', 'msedge']) { try { browser = await chromium.launch({ channel }); break; } catch (e) { /* następna */ } }
browser = browser || await chromium.launch();
const page = await browser.newPage();
const b64 = await page.evaluate(() => {
  const c = document.createElement('canvas');
  c.width = 160; c.height = 80;
  const x = c.getContext('2d');
  x.fillStyle = '#1f5fd6'; x.fillRect(0, 0, 160, 80);
  x.fillStyle = '#e01b1b'; x.fillRect(0, 0, 40, 40);
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
});
await mkdir(join(ROOT, 'test/fixtures'), { recursive: true });
await writeFile(join(ROOT, 'test/fixtures/photo.jpg'), Buffer.from(b64, 'base64'));
await browser.close();
console.log('test/fixtures/photo.jpg gotowe');
