"use strict";
/*
  Pyccolo: tiene sul dispositivo quello che è già stato scaricato.
  - Python e le librerie (Pyodide da jsDelivr o da questo sito, pacchetti da PyPI): hanno un
    indirizzo con la versione dentro, quindi non cambiano mai. Si scaricano una volta sola e poi
    vengono sempre presi dalla memoria del browser, anche senza internet.
  - Le pagine del sito: prima si chiede la versione nuova, se la rete non c'è si usa la copia.
*/
const PYTHON = 'pyccolo-python-v1';   // se cambia nome, cambiarlo anche in app.js
const SITO = 'pyccolo-sito-v1';

// Impronte SHA-256 dei file di Pyodide 0.29.5 (uguali a quelli di github.com/pyodide/pyodide):
// un file arrivato da jsDelivr che non corrisponde viene rifiutato. I pacchetti invece li controlla
// Pyodide stesso con le impronte scritte in pyodide-lock.json.
const IMPRONTE = {
  'pyodide.js': 'f4MqNQJAJj2ZRqnDyHf3vNq2w31txl9yzTvlkF3KYt0=',
  'pyodide.asm.js': 'NWxC9p4WlTl+nYZwvTwuZ4JIzeduGL2uFzHoSFN7R9c=',
  'pyodide.asm.wasm': 'VDCaWiz9dXsfD9vJCTySUD97NBUAEQMp2TJIcYORJxg=',
  'python_stdlib.zip': 'gx/R5TUIS5cvh8ajUnXePSNu/VFm9ed86JSXcQY15zw=',
  'pyodide-lock.json': 'FNLC26EBJ3mZ4XE15lPY8VOJrRQ39T6uITvww83/cj0=',
};
const CDN = /^\/pyodide\/v0\.29\.5\/full\/([^/]+)$/;

const fisso = u =>
  (u.origin === 'https://cdn.jsdelivr.net' || u.origin === 'https://fastly.jsdelivr.net') && u.pathname.startsWith('/pyodide/v') ||
  u.origin === 'https://files.pythonhosted.org' ||
  u.origin === self.location.origin && u.pathname.startsWith('/pyodide/');

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('pyccolo-') && k !== PYTHON && k !== SITO) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (fisso(u)) e.respondWith(daMemoria(u));
  else if (u.origin === self.location.origin && !u.pathname.startsWith('/_')) e.respondWith(primaLaRete(r));
});

async function daMemoria(u) {
  const chiave = u.origin + u.pathname;
  const cache = await caches.open(PYTHON);
  const c = await cache.match(chiave);
  if (c) return c;
  // anche per i <script> si chiede una risposta CORS, così si può tenere in memoria senza sprechi
  const risp = await fetch(chiave, { mode: u.origin === self.location.origin ? 'same-origin' : 'cors', credentials: 'omit' });
  if (!risp.ok) return risp;
  // il file si legge una volta sola, poi una copia va in memoria e una alla pagina
  const buf = await risp.arrayBuffer();
  const m = u.origin !== self.location.origin && u.pathname.match(CDN);
  if (m && IMPRONTE[m[1]]) {
    const h = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))));
    if (h !== IMPRONTE[m[1]]) return new Response('file alterato: ' + m[1], { status: 502, statusText: 'Impronta diversa' });
  }
  const intestazioni = { 'Content-Type': risp.headers.get('Content-Type') || 'application/octet-stream' };
  await cache.put(chiave, new Response(buf, { headers: intestazioni })).catch(() => { });
  return new Response(buf, { status: 200, headers: intestazioni });
}

async function primaLaRete(r) {
  const cache = await caches.open(SITO);
  try {
    const risp = await fetch(r);
    if (risp.ok && risp.type === 'basic') cache.put(r, risp.clone()).catch(() => { });
    return risp;
  } catch (err) {
    const c = await cache.match(r, { ignoreSearch: true }) || (r.mode === 'navigate' && await cache.match('/'));
    if (c) return c;
    throw err;
  }
}
