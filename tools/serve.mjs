// Mały serwer statyczny do testów (tylko lokalnie): node tools/serve.mjs [port]
// Nie ustawia nagłówków COOP/COEP – tak jak GitHub Pages; izolację zapewnia service worker (sw.js).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
  '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.json': 'application/json', '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream', '.icc': 'application/octet-stream'
};

export function serve(port = 0) {
  const server = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(ROOT, p));
    if (!file.startsWith(ROOT) || /node_modules|[\\/]\.git|[\\/]test[\\/]output/.test(file)) { res.writeHead(403); return res.end(); }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(body);
    } catch (e) { res.writeHead(404); res.end('404'); }
  });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r({ server, url: 'http://127.0.0.1:' + server.address().port + '/' })));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const { url } = await serve(+process.argv[2] || 8080);
  console.log('OwnPDF: ' + url);
}
