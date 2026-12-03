// node --check na wszystkich własnych plikach .js/.mjs (bez vendor/ i node_modules/).
import { readdir } from 'node:fs/promises';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', 'vendor', '.git', 'output']);
async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (/\.(m?js)$/.test(e.name)) out.push(p);
  }
  return out;
}
let bad = 0;
const files = await walk(ROOT);
for (const f of files) {
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
  catch (e) { bad++; console.error('✖ ' + relative(ROOT, f) + '\n' + e.stderr); }
}
console.log(bad ? `${bad} z ${files.length} plików z błędami składni` : `node --check: ${files.length} plików OK`);
process.exit(bad ? 1 : 0);
