// Copies the part of Pyodide the notebook needs into web/pyodide/<version>/,
// so the site serves Python itself (no CDN at run time, works with a strict CSP).
// Checks every package against the sha256 in pyodide-lock.json and writes a
// trimmed lock file that lists only the packages we host.
// Usage: node tool/fetch-pyodide.mjs   (skips files that are already there)
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const VERSION = '0.29.5';
const CDN = [
  `https://cdn.jsdelivr.net/pyodide/v${VERSION}/full/`,
  `https://fastly.jsdelivr.net/pyodide/v${VERSION}/full/`,
];
// Wanted Pyodide packages; their dependencies are added from the lock file.
const WANTED = ['numpy', 'pandas', 'matplotlib'];
const CORE = ['pyodide.js', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip'];
// Pure Python wheels from PyPI that Pyodide does not ship (pandas.read_excel).
const EXTRA = [['openpyxl', '3.1.5'], ['et_xmlfile', '2.0.0']];
// Resolved through the PyPI JSON API: wheel URL and sha256 come from PyPI itself.
async function pypiWheel([name, version]) {
  const info = JSON.parse((await get([`https://pypi.org/pypi/${name}/${version}/json`])).toString('utf8'));
  const w = info.urls.find(u => u.packagetype === 'bdist_wheel' && /-none-any\.whl$/.test(u.filename));
  if (!w) throw new Error(`no pure Python wheel for ${name} ${version}`);
  return { file: w.filename, url: w.url, sha256: w.digests.sha256 };
}

const out = resolve('web/pyodide', VERSION);
mkdirSync(join(out, 'extra'), { recursive: true });
const sha = buf => createHash('sha256').update(buf).digest('hex');

async function get(urls) {
  let last;
  for (const u of urls) {
    try {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`${r.status} ${u}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) { last = e; }
  }
  throw last;
}
async function file(name, urls, hash) {
  const dest = join(out, name);
  if (existsSync(dest) && (!hash || sha(readFileSync(dest)) === hash)) return;
  const buf = await get(urls);
  if (hash && sha(buf) !== hash) throw new Error(`sha256 mismatch for ${name}`);
  writeFileSync(dest, buf);
  console.log(`  ${name} (${(buf.length / 1e6).toFixed(1)} MB)`);
}

const lock = JSON.parse((await get(CDN.map(b => b + 'pyodide-lock.json'))).toString('utf8'));
const pk = lock.packages;
const need = new Set();
const add = n => { n = n.toLowerCase(); if (need.has(n)) return; need.add(n); pk[n].depends.forEach(add); };
WANTED.forEach(add);

console.log(`Pyodide ${VERSION} -> ${out}`);
for (const f of CORE) await file(f, CDN.map(b => b + f));
for (const n of need) await file(pk[n].file_name, CDN.map(b => b + pk[n].file_name), pk[n].sha256);
const extra = [];
for (const x of EXTRA) { const w = await pypiWheel(x); await file('extra/' + w.file, [w.url], w.sha256); extra.push(w.file); }

const trimmed = { info: lock.info, packages: Object.fromEntries([...need].sort().map(n => [n, pk[n]])) };
writeFileSync(join(out, 'pyodide-lock.json'), JSON.stringify(trimmed));
writeFileSync(join(out, 'extra', 'extra.json'), JSON.stringify(extra));
console.log(`OK: ${need.size} packages, ${EXTRA.length} extra wheels`);
