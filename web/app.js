"use strict";
/*
  Pyccolo: quaderno Python nel browser (stile Colab/Jupyter), file .ipynb.
  Python gira su questo dispositivo con Pyodide, servito dallo stesso sito.
  Due modalità: "/" libera, "/verifica" con nome, cognome, classe e fila e registro nel file.
*/
const VERSIONE = '1.0.0';
const PYODIDE = '/pyodide/0.29.5/';
const LIMITE_SECONDI = 30;
const VERIFICA = document.documentElement.dataset.modo === 'verifica';
const CLASSI_VERIFICA = ['3A', '3B'];
const FILE_VERIFICA = ['A', 'B', 'C', 'D'];
const ESEMPIO = '/esempi/benvenuto.ipynb';
const ID_VERIFICA = 'verifica';

/* ===================== utilità ===================== */
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nuovoId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
const ridisegna = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
const GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const due = n => String(n).padStart(2, '0');
function isoLocale(d = new Date()) {
  const off = -d.getTimezoneOffset(), s = off >= 0 ? '+' : '-', a = Math.abs(off);
  return `${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())}T${due(d.getHours())}:${due(d.getMinutes())}:${due(d.getSeconds())}${s}${due(a / 60 | 0)}:${due(a % 60)}`;
}
function dataItaliana(iso) {
  const d = new Date(iso);
  return `${GIORNI[d.getDay()]} ${due(d.getDate())}/${due(d.getMonth() + 1)}/${d.getFullYear()} alle ${due(d.getHours())}:${due(d.getMinutes())}:${due(d.getSeconds())}`;
}
const oraBreve = iso => { const d = new Date(iso); return `${due(d.getHours())}:${due(d.getMinutes())}`; };
const testoSorgente = s => Array.isArray(s) ? s.join('') : (s || '');
function righe(s) { // stringa -> lista di righe come in nbformat
  if (!s) return [];
  const r = s.split('\n');
  return r.map((x, i) => i < r.length - 1 ? x + '\n' : x).filter((x, i) => !(i === r.length - 1 && x === ''));
}
function sistemaNome(s) {
  return s.trim().replace(/\s+/g, ' ').split(' ').map(p => p.charAt(0).toLocaleUpperCase('it') + p.slice(1)).join(' ');
}
const perFile = s => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, '_');
const senzaEstensione = n => n.replace(/\.ipynb$/i, '');

/* ===================== memoria del browser (IndexedDB) ===================== */
const DB = (() => {
  let p = null;
  const apri = () => p || (p = new Promise((ok, no) => {
    const r = indexedDB.open('pyccolo', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const tx = async (modo, fn) => {
    const db = await apri();
    return new Promise((ok, no) => {
      const t = db.transaction('kv', modo); const req = fn(t.objectStore('kv'));
      t.oncomplete = () => ok(req ? req.result : undefined); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
    });
  };
  const sicuro = f => (...a) => f(...a).catch(e => { console.warn('memoria del browser', e); return undefined; });
  return { get: sicuro(k => tx('readonly', s => s.get(k))), set: sicuro((k, v) => tx('readwrite', s => s.put(v, k))), del: sicuro(k => tx('readwrite', s => s.delete(k))) };
})();

/* ===================== stato ===================== */
const S = {
  attivo: false,           // si può lavorare (in verifica: dopo la finestra iniziale)
  studente: null,          // verifica: {nome, cognome, classe, fila}
  titolo: 'Senza titolo',  // modalità libera: nome del file senza .ipynb
  quaderno: '',            // nome del file aperto
  celle: [],               // {id, tipo:'code'|'markdown', sorgente, uscite, conta, metadata, modifica}
  metaOriginale: {},
  eventi: [],              // registro (verifica)
  selezionata: null,
  contatore: 0,
  sporco: false,
  ultimoSalvataggio: null,
  maniglia: null,          // file scelto con "Salva" (Chrome/Edge da computer)
  py: null, pronto: false,
  fileCaricati: [],        // file presenti nella cartella di Python
  dati: {},                // file di dati caricati dall'utente: nome -> Uint8Array (per riprenderli)
};
let filePrescelto = null;  // verifica: .ipynb scelto nella finestra iniziale

/* ===================== evidenziazione Python ===================== */
const KW = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'.split(' '));
const BI = new Set('print len range sum min max round int float str list dict set tuple sorted abs input type enumerate zip open map filter any all isinstance reversed format bool display help'.split(' '));
const TOKEN = /(#[^\n]*)|([rRbBfFuU]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*(?:"|$)|'(?:\\.|[^'\\\n])*(?:'|$)))|(\b\d[\d_]*(?:\.\d*)?(?:[eE][+-]?\d+)?\b)|([A-Za-z_À-ÿ][\wÀ-ÿ]*)|([^\w\s])/g;
function evidenzia(code) {
  let out = '', ultimo = 0, prima = '', m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(code))) {
    if (m[0] === '') { TOKEN.lastIndex++; continue; }
    out += esc(code.slice(ultimo, m.index));
    const t = esc(m[0]);
    if (m[1]) out += `<span class="tk-com">${t}</span>`;
    else if (m[2]) out += `<span class="tk-str">${t}</span>`;
    else if (m[3]) out += `<span class="tk-num">${t}</span>`;
    else if (m[4]) {
      if (KW.has(m[4])) out += `<span class="tk-kw">${t}</span>`;
      else if (prima === 'def' || prima === 'class') out += `<span class="tk-def">${t}</span>`;
      else if (BI.has(m[4])) out += `<span class="tk-bi">${t}</span>`;
      else out += t;
      prima = m[4];
    } else out += `<span class="tk-op">${t}</span>`;
    if (!m[4]) prima = '';
    ultimo = TOKEN.lastIndex;
  }
  out += esc(code.slice(ultimo));
  return out + '\n';   // la riga vuota finale tiene l'altezza giusta
}

/* ===================== markdown essenziale ===================== */
function inlineMd(s) {
  const codici = [];
  s = s.replace(/`([^`]+)`/g, (m, c) => { codici.push(c); return '\u0000' + (codici.length - 1) + '\u0000'; });
  s = s.replace(/&lt;br\s*\/?&gt;/gi, '<br>');
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*(?![\s*])(.+?)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[\s(])_(?![\s_])(.+?)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  s = s.replace(/\u0000(\d+)\u0000/g, (m, i) => '<code>' + codici[i] + '</code>');
  return s;
}
function markdown(src) {
  const L = esc(src).split('\n'), out = [];
  let i = 0, par = [];
  const chiudiPar = () => { if (par.length) { out.push('<p>' + par.map((r, k) => inlineMd(r.trim()) + (k < par.length - 1 && /\s{2}$/.test(r) ? '<br>' : '')).join(' ') + '</p>'); par = []; } };
  while (i < L.length) {
    const r = L[i];
    let m;
    if (/^\s*```/.test(r)) {
      chiudiPar(); const cod = []; i++;
      while (i < L.length && !/^\s*```/.test(L[i])) cod.push(L[i++]);
      out.push('<pre><code>' + cod.join('\n') + '</code></pre>'); i++; continue;
    }
    if ((m = r.match(/^(#{1,6})\s+(.*)$/))) { chiudiPar(); out.push(`<h${m[1].length}>${inlineMd(m[2])}</h${m[1].length}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(r)) { chiudiPar(); out.push('<hr>'); i++; continue; }
    if (/^&gt;\s?/.test(r)) {
      chiudiPar(); const q = [];
      while (i < L.length && /^&gt;\s?/.test(L[i])) q.push(L[i++].replace(/^&gt;\s?/, ''));
      out.push('<blockquote>' + markdown(q.join('\n').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&')) + '</blockquote>'); continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(r)) {
      chiudiPar(); const ord = /^\s*\d/.test(r), voci = [];
      while (i < L.length && /^\s*([-*+]|\d+[.)])\s+/.test(L[i])) {
        let v = L[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, '');
        while (i < L.length && /^\s{2,}\S/.test(L[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(L[i])) v += ' ' + L[i++].trim();
        voci.push('<li>' + inlineMd(v) + '</li>');
      }
      out.push((ord ? '<ol>' : '<ul>') + voci.join('') + (ord ? '</ol>' : '</ul>')); continue;
    }
    if (/^\s*\|.*\|\s*$/.test(r) && i + 1 < L.length && /^\s*\|?\s*:?-{2,}/.test(L[i + 1])) {
      chiudiPar();
      const celle = x => x.trim().replace(/^\||\|$/g, '').split('|').map(c => inlineMd(c.trim()));
      let h = '<table><thead><tr>' + celle(r).map(c => `<th>${c}</th>`).join('') + '</tr></thead><tbody>';
      i += 2;
      while (i < L.length && /^\s*\|.*\|\s*$/.test(L[i])) h += '<tr>' + celle(L[i++]).map(c => `<td>${c}</td>`).join('') + '</tr>';
      out.push(h + '</tbody></table>'); continue;
    }
    if (!r.trim()) { chiudiPar(); i++; continue; }
    par.push(r); i++;
  }
  chiudiPar();
  return out.join('\n');
}

/* ===================== celle: dati ===================== */
function nuovaCella(tipo = 'code', sorgente = '') {
  return { id: nuovoId(), tipo, sorgente, uscite: [], conta: null, metadata: {}, modifica: tipo === 'markdown' && !sorgente };
}
const indice = id => S.celle.findIndex(c => c.id === id);
const cellaDa = id => S.celle.find(c => c.id === id);

// In verifica la frase con le istruzioni di Colab diventa quella per questo sito.
const ISTRUZIONI_COLAB = /Alla fine: Esegui tutto \(Ctrl\+F9\).*?Classroom\./s;
const ISTRUZIONI_NUOVE = 'Alla fine: «Esegui tutto» (in alto), controllare che non ci siano errori, poi **Salva** (il dischetto blu in alto) e caricare su Classroom il file che viene salvato (Cognome_Nome_fila_X.ipynb).';

function caricaNotebook(nb, nome) {
  if (!nb || !Array.isArray(nb.cells)) throw new Error('Questo file non sembra un quaderno .ipynb.');
  const celle = [];
  for (const c of nb.cells) {
    if (c.metadata && c.metadata.registro_verifica) continue;     // il registro si rifà da solo
    if (c.cell_type !== 'code' && c.cell_type !== 'markdown' && c.cell_type !== 'raw') continue;
    let src = testoSorgente(c.source);
    if (VERIFICA && c.cell_type === 'markdown') src = src.replace(ISTRUZIONI_COLAB, ISTRUZIONI_NUOVE);
    const n = nuovaCella(c.cell_type === 'code' ? 'code' : 'markdown', src);
    n.id = (typeof c.id === 'string' && c.id) ? c.id : n.id;
    n.metadata = c.metadata || {};
    n.modifica = false;
    if (c.cell_type === 'code') { n.uscite = Array.isArray(c.outputs) ? c.outputs : []; n.conta = c.execution_count ?? null; }
    celle.push(n);
  }
  if (!celle.length) celle.push(nuovaCella());
  const meta = nb.metadata || {};
  const reg = meta.registro_verifica;
  S.metaOriginale = JSON.parse(JSON.stringify(meta));
  delete S.metaOriginale.registro_verifica;
  S.celle = celle;
  S.quaderno = nome || (reg && reg.quaderno) || '';
  S.selezionata = celle[0].id;
  S.contatore = 0;
  return reg;
}

/* ===================== celle: disegno ===================== */
const elementi = new Map();
const contenitore = () => $('celle');
const ICONA_PLAY = '<svg width="13" height="13" viewBox="0 0 12 12"><path d="M3 1.5v9l7.5-4.5z" fill="currentColor"/></svg>';
const ICONA_CESTINO = '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.6 6.5v5M9.4 6.5v5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function creaElemento(c) {
  const el = document.createElement('div');
  el.className = 'cella ' + (c.tipo === 'code' ? 'codice' : 'testo');
  el.dataset.id = c.id;
  el.tabIndex = -1;
  el.innerHTML = `
    <div class="gutter">${c.tipo === 'code' ? `<button class="esegui" title="Eseguire la cella (Maiusc+Invio)" aria-label="Esegui">${ICONA_PLAY}</button><div class="conta"></div>` : ''}</div>
    <div class="corpo"></div>
    <div class="strumenti-cella">
      <button data-az="su" title="Sposta su">▲</button><button data-az="giu" title="Sposta giù">▼</button>
      <button data-az="tipo" class="tipo" title="Cambia tipo di cella">${c.tipo === 'code' ? 'in Testo' : 'in Codice'}</button>
      ${c.tipo === 'markdown' ? '<button data-az="modifica" class="tipo" title="Modifica il testo">Modifica</button>' : ''}
      <button data-az="cancella" title="Cancella la cella">${ICONA_CESTINO}</button>
    </div>`;
  el.addEventListener('mousedown', () => seleziona(c.id, false));
  el.addEventListener('touchstart', () => seleziona(c.id, false), { passive: true });
  el.querySelector('.strumenti-cella').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    ({ su: () => sposta(c.id, -1), giu: () => sposta(c.id, 1), tipo: () => cambiaTipo(c.id), modifica: () => modificaTesto(c.id), cancella: () => cancella(c.id) })[b.dataset.az]();
  });
  if (c.tipo === 'code') el.querySelector('.esegui').addEventListener('click', () => accoda(c.id));
  const ins = document.createElement('div');
  ins.className = 'inserisci';
  ins.innerHTML = '<button data-t="code">+ Codice</button><button data-t="markdown">+ Testo</button>';
  ins.addEventListener('click', e => { const b = e.target.closest('button'); if (b) inserisciDopo(c.id, b.dataset.t); });
  const r = { el, ins };
  elementi.set(c.id, r);
  disegnaCorpo(c);
  disegnaUscite(c);
  return r;
}

function disegnaCorpo(c) {
  const corpo = elementi.get(c.id).el.querySelector('.corpo');
  corpo.innerHTML = '';
  if (c.tipo === 'code') {
    const ed = document.createElement('div'); ed.className = 'editor';
    const pre = document.createElement('pre'); pre.setAttribute('aria-hidden', 'true');
    const ta = document.createElement('textarea');
    ta.spellcheck = false; ta.autocapitalize = 'off'; ta.setAttribute('autocomplete', 'off'); ta.setAttribute('autocorrect', 'off');
    ta.setAttribute('aria-label', 'Codice Python'); ta.readOnly = !S.attivo;
    ta.value = c.sorgente; pre.innerHTML = evidenzia(c.sorgente);
    ta.addEventListener('input', () => { c.sorgente = ta.value; pre.innerHTML = evidenzia(ta.value); segnaModifica(); });
    ta.addEventListener('keydown', e => tastiEditor(e, c, ta));
    ta.addEventListener('focus', () => seleziona(c.id, false));
    ed.append(pre, ta);
    const out = document.createElement('div'); out.className = 'uscite';
    corpo.append(ed, out);
  } else if (c.modifica) {
    const ta = document.createElement('textarea'); ta.className = 'md-edit'; ta.spellcheck = true;
    ta.value = c.sorgente; ta.placeholder = 'Scrivere qui il testo (Maiusc+Invio per vederlo formattato)';
    const alza = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; };
    ta.addEventListener('input', () => { c.sorgente = ta.value; alza(); segnaModifica(); });
    ta.addEventListener('keydown', e => tastiEditor(e, c, ta));
    ta.addEventListener('focus', () => seleziona(c.id, false));
    corpo.append(ta); requestAnimationFrame(alza);
  } else {
    const d = document.createElement('div');
    d.className = 'md' + (c.sorgente.trim() ? '' : ' vuoto');
    d.innerHTML = c.sorgente.trim() ? markdown(c.sorgente) : 'Cella di testo vuota: doppio clic per scrivere';
    d.title = 'Doppio clic per modificare';
    d.addEventListener('dblclick', () => modificaTesto(c.id));
    corpo.append(d);
  }
}

function disegnaUscite(c) {
  if (c.tipo !== 'code') return;
  const r = elementi.get(c.id);
  r.el.querySelector('.conta').textContent = c.inCorso ? '[*]' : (c.inCoda ? '[ ]' : (c.conta != null ? `[${c.conta}]` : ''));
  r.el.querySelector('.esegui').classList.toggle('in-corso', !!c.inCorso);
  const box = r.el.querySelector('.uscite');
  box.innerHTML = '';
  for (const o of c.uscite) {
    const d = document.createElement('div'); d.className = 'out';
    if (o.output_type === 'stream') { d.textContent = testoSorgente(o.text); if (o.name === 'stderr') d.classList.add('stderr'); }
    else if (o.output_type === 'error') { d.classList.add('errore'); d.textContent = (o.traceback || []).join('\n').replace(/\x1b\[[0-9;]*m/g, '') || `${o.ename}: ${o.evalue}`; }
    else if (o.data) {
      const dt = o.data;
      if (dt['image/png']) { const img = new Image(); img.src = 'data:image/png;base64,' + testoSorgente(dt['image/png']).replace(/\s/g, ''); img.alt = 'grafico'; d.append(img); }
      else if (dt['text/html']) { d.classList.add('html'); d.innerHTML = testoSorgente(dt['text/html']); d.querySelectorAll('script, iframe, object, embed').forEach(s => s.remove()); }
      else if (dt['image/svg+xml']) { const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(testoSorgente(dt['image/svg+xml'])); img.alt = 'immagine'; d.append(img); }
      else if (dt['text/plain']) d.textContent = testoSorgente(dt['text/plain']);
      else continue;
    } else continue;
    box.append(d);
  }
}

function disegnaTutto() {
  const box = contenitore();
  const vivi = new Set(S.celle.map(c => c.id));
  for (const [id, r] of elementi) if (!vivi.has(id)) { r.el.remove(); r.ins.remove(); elementi.delete(id); }
  if (!box.querySelector('.inserisci.cima')) {
    const ins = document.createElement('div'); ins.className = 'inserisci cima';
    ins.innerHTML = '<button data-t="code">+ Codice</button><button data-t="markdown">+ Testo</button>';
    ins.addEventListener('click', e => { const b = e.target.closest('button'); if (b) inserisciIn(0, b.dataset.t); });
    box.prepend(ins);
  }
  for (const c of S.celle) {
    const r = elementi.get(c.id) || creaElemento(c);
    box.append(r.el, r.ins);
  }
  aggiornaSelezione();
  disegnaRegistro();
}
function ridisegnaDaCapo() {
  elementi.forEach(r => { r.el.remove(); r.ins.remove(); }); elementi.clear();
  S.celle.forEach(c => { if (c.tipo === 'markdown') c.modifica = false; });
  disegnaTutto();
}

function aggiornaSelezione() {
  for (const [id, r] of elementi) r.el.classList.toggle('selezionata', id === S.selezionata);
}
function seleziona(id, conFocus = true) {
  if (S.selezionata !== id) {
    const prima = cellaDa(S.selezionata);
    S.selezionata = id; aggiornaSelezione();
    if (prima && prima.tipo === 'markdown' && prima.modifica && prima.sorgente.trim()) mostraTesto(prima);
  }
  if (conFocus) {
    const r = elementi.get(id); if (!r) return;
    const ta = r.el.querySelector('textarea');
    if (ta) ta.focus(); else r.el.scrollIntoView({ block: 'nearest' });
  }
}
function focusEditor(id, inFondo = false) {
  const r = elementi.get(id); if (!r) return;
  const ta = r.el.querySelector('textarea');
  if (ta) { ta.focus({ preventScroll: true }); if (inFondo) ta.setSelectionRange(ta.value.length, ta.value.length); }
  else { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); r.el.focus({ preventScroll: true }); }
  r.el.scrollIntoView({ block: 'nearest' });
}

/* ===================== celle: operazioni ===================== */
function inserisciIn(pos, tipo = 'code') {
  if (!S.attivo) return;
  const c = nuovaCella(tipo);
  S.celle.splice(pos, 0, c);
  S.selezionata = c.id; disegnaTutto(); segnaModifica();
  focusEditor(c.id);
  return c;
}
function inserisciDopo(id, tipo = 'code') { const i = indice(id); return inserisciIn(i < 0 ? S.celle.length : i + 1, tipo); }
function sposta(id, d) {
  if (!S.attivo) return;
  const i = indice(id), j = i + d;
  if (i < 0 || j < 0 || j >= S.celle.length) return;
  [S.celle[i], S.celle[j]] = [S.celle[j], S.celle[i]];
  disegnaTutto(); segnaModifica();
}
let ultimaCancellata = null;
function cancella(id) {
  if (!S.attivo) return;
  const i = indice(id); if (i < 0) return;
  const [c] = S.celle.splice(i, 1);
  ultimaCancellata = { c, i };
  if (!S.celle.length) S.celle.push(nuovaCella());
  S.selezionata = S.celle[Math.min(i, S.celle.length - 1)].id;
  disegnaTutto(); segnaModifica();
  toast('Cella cancellata.', 'Annulla', () => {
    if (!ultimaCancellata) return;
    S.celle.splice(Math.min(ultimaCancellata.i, S.celle.length), 0, ultimaCancellata.c);
    elementi.delete(ultimaCancellata.c.id);
    S.selezionata = ultimaCancellata.c.id; ultimaCancellata = null; disegnaTutto(); segnaModifica();
  });
}
function cambiaTipo(id, verso) {
  if (!S.attivo) return;
  const c = cellaDa(id); if (!c) return;
  const nuovo = verso || (c.tipo === 'code' ? 'markdown' : 'code');
  if (nuovo === c.tipo) return;
  c.tipo = nuovo; c.uscite = []; c.conta = null; c.modifica = nuovo === 'markdown';
  const r = elementi.get(id); r.el.remove(); r.ins.remove(); elementi.delete(id);
  disegnaTutto(); segnaModifica(); focusEditor(id);
}
function modificaTesto(id) {
  const c = cellaDa(id); if (!c || c.tipo !== 'markdown' || !S.attivo) return;
  c.modifica = true; disegnaCorpo(c); seleziona(id); focusEditor(id, true);
}
function mostraTesto(c) { if (!elementi.get(c.id)) return; c.modifica = false; disegnaCorpo(c); }

function prossima(id, crea) {
  const i = indice(id);
  if (i < S.celle.length - 1) { const n = S.celle[i + 1]; seleziona(n.id, false); focusEditor(n.id); return; }
  if (crea) inserisciDopo(id, 'code');
}

/* ===================== tastiera ===================== */
function inserisciTesto(ta, testo) {
  ta.focus();
  if (!document.execCommand('insertText', false, testo)) {
    const a = ta.selectionStart, b = ta.selectionEnd;
    ta.setRangeText(testo, a, b, 'end'); ta.dispatchEvent(new Event('input'));
  }
}
function tastiEditor(e, c, ta) {
  if (e.key === 'Enter' && (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey)) {
    e.preventDefault();
    if (c.tipo === 'markdown') { mostraTesto(c); if (e.shiftKey) prossima(c.id, true); else if (e.altKey) inserisciDopo(c.id); return; }
    accoda(c.id);
    if (e.shiftKey) prossima(c.id, true);
    else if (e.altKey) inserisciDopo(c.id, 'code');
    return;
  }
  if (e.key === 'Escape') { e.preventDefault(); if (c.tipo === 'markdown') mostraTesto(c); ta.blur(); return; }
  if (c.tipo !== 'code' || e.isComposing) return;
  if (e.key === 'Tab') {
    e.preventDefault();
    const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    const inizio = v.lastIndexOf('\n', a - 1) + 1;
    if (e.shiftKey) {
      const tolti = (v.slice(inizio).match(/^ {1,4}/) || [''])[0].length;
      if (tolti) { ta.setSelectionRange(inizio, inizio + tolti); inserisciTesto(ta, ''); ta.setSelectionRange(Math.max(inizio, a - tolti), Math.max(inizio, b - tolti)); }
    } else if (a !== b && v.slice(a, b).includes('\n')) {
      const fine = b; const blocco = v.slice(inizio, fine).replace(/^/gm, '    ');
      ta.setSelectionRange(inizio, fine); inserisciTesto(ta, blocco); ta.setSelectionRange(inizio, inizio + blocco.length);
    } else inserisciTesto(ta, '    ');
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const v = ta.value, a = ta.selectionStart;
    const riga = v.slice(v.lastIndexOf('\n', a - 1) + 1, a);
    let rientro = riga.match(/^\s*/)[0];
    if (/:\s*(#.*)?$/.test(riga)) rientro += '    ';
    inserisciTesto(ta, '\n' + rientro);
    return;
  }
  if (e.key === 'Backspace' && ta.selectionStart === ta.selectionEnd) {
    const v = ta.value, a = ta.selectionStart, inizio = v.lastIndexOf('\n', a - 1) + 1;
    const prima = v.slice(inizio, a);
    if (prima.length >= 4 && /^ +$/.test(prima)) {
      e.preventDefault(); const n = prima.length % 4 || 4;
      ta.setSelectionRange(a - n, a); inserisciTesto(ta, '');
    }
  }
}
let ultimoD = 0;
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); if (S.attivo) salva(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === 'F9') { e.preventDefault(); if (S.attivo) eseguiTutto(); return; }
  if (e.key === 'Escape' && !$('velo-aiuto').hidden) { $('velo-aiuto').hidden = true; return; }
  const dentro = e.target.closest && e.target.closest('textarea, input, select');
  if (dentro || !S.attivo || !S.selezionata || document.querySelector('.velo:not([hidden])')) return;
  if (e.ctrlKey || e.metaKey || e.altKey) {
    if (e.key === 'Enter') { e.preventDefault(); const c = cellaDa(S.selezionata); if (c && c.tipo === 'code') accoda(c.id); }
    return;
  }
  const id = S.selezionata, c = cellaDa(id);
  if (!c) return;
  const k = e.key.toLowerCase();
  if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) { if (c.tipo === 'code') accoda(id); prossima(id, true); } else if (c.tipo === 'markdown') modificaTesto(id); else focusEditor(id); }
  else if (k === 'a') { e.preventDefault(); inserisciIn(indice(id), 'code'); }
  else if (k === 'b') { e.preventDefault(); inserisciDopo(id, 'code'); }
  else if (k === 'm') cambiaTipo(id, 'markdown');
  else if (k === 'y') cambiaTipo(id, 'code');
  else if (k === 'd') { const t = Date.now(); if (t - ultimoD < 600) { cancella(id); ultimoD = 0; } else ultimoD = t; }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault(); const i = indice(id) + (e.key === 'ArrowUp' ? -1 : 1);
    if (S.celle[i]) { S.selezionata = S.celle[i].id; aggiornaSelezione(); elementi.get(S.celle[i].id).el.scrollIntoView({ block: 'nearest' }); }
  }
});

/* ===================== Python (Pyodide) ===================== */
const CODICE_PY = String.raw`
import sys, os, io, ast, time, json, base64, traceback, linecache, builtins, types
os.environ['MPLBACKEND'] = 'AGG'

class _Stato:
    uscite = None
    caratteri = 0
    ns = None
    aiuti = True
    caricati = []
_stato = _Stato()
_MAX_TESTO = 200000

def _nuovo_ns():
    _stato.ns = {'__name__': '__main__', '__builtins__': builtins}
_nuovo_ns()

def _flusso(nome, testo):
    if _stato.uscite is None or not testo:
        return
    if _stato.caratteri > _MAX_TESTO:
        return
    _stato.caratteri += len(testo)
    if _stato.caratteri > _MAX_TESTO:
        testo = testo[:max(0, len(testo) - (_stato.caratteri - _MAX_TESTO))] + '\n... (output troppo lungo: tagliato)\n'
    u = _stato.uscite
    if u and u[-1]['output_type'] == 'stream' and u[-1]['name'] == nome:
        u[-1]['text'] += testo
    else:
        u.append({'output_type': 'stream', 'name': nome, 'text': testo})

class _Scrittore(io.TextIOBase):
    def __init__(self, nome):
        self.nome = nome
    def writable(self):
        return True
    def write(self, s):
        _flusso(self.nome, str(s))
        return len(s)
    def flush(self):
        pass

def _pacchetto(obj):
    data = {}
    try:
        data['text/plain'] = repr(obj)
    except Exception as e:
        data['text/plain'] = '<repr non riuscito: %s>' % e
    if not isinstance(obj, type):
        h = getattr(obj, '_repr_html_', None)
        if callable(h):
            try:
                v = h()
                if v:
                    data['text/html'] = v
            except Exception:
                pass
    return data

def _e_figura(o):
    m = sys.modules.get('matplotlib.figure')
    return m is not None and isinstance(o, m.Figure)

def _mostra_figura(f):
    buf = io.BytesIO()
    f.savefig(buf, format='png', dpi=100, bbox_inches='tight', facecolor='white')
    _stato.uscite.append({'output_type': 'display_data',
                          'data': {'image/png': base64.b64encode(buf.getvalue()).decode('ascii'),
                                   'text/plain': '<Figure size %dx%d>' % tuple(int(x) for x in f.get_size_inches() * f.dpi)},
                          'metadata': {}})

def _figure_aperte():
    plt = sys.modules.get('matplotlib.pyplot')
    if plt is None or _stato.uscite is None:
        return
    for n in plt.get_fignums():
        _mostra_figura(plt.figure(n))
    plt.close('all')

def display(*oggetti, **kw):
    for o in oggetti:
        if _e_figura(o):
            _mostra_figura(o)
        else:
            _stato.uscite.append({'output_type': 'display_data', 'data': _pacchetto(o), 'metadata': {}})
builtins.display = display

def _input(domanda=''):
    import js
    r = js.prompt(str(domanda))
    r = '' if r is None else str(r)
    _flusso('stdout', str(domanda) + r + '\n')
    return r
builtins.input = _input

try:
    import pydoc
    pydoc.pager = lambda testo: print(pydoc.plain(testo))
except Exception:
    pass

# Come in Colab: from google.colab import files; files.upload() / files.download(nome)
def _upload():
    nomi = list(_stato.caricati)
    _stato.caricati = []
    if not nomi:
        print('Nessun file scelto. I file si possono caricare anche con «Carica dati» in alto.')
        return {}
    ris = {}
    for n in nomi:
        with open(n, 'rb') as f:
            ris[n] = f.read()
        print('Caricato %s (%d byte)' % (n, len(ris[n])))
    return ris
def _download(nome):
    import js
    if not os.path.isfile(nome):
        raise FileNotFoundError(nome)
    js.pyccoloScarica(nome)
def _mount(*a, **k):
    raise RuntimeError('Google Drive qui non c\'è: caricare i file con «Carica dati» in alto.')
_google = types.ModuleType('google'); _colab = types.ModuleType('google.colab')
_files = types.ModuleType('google.colab.files'); _drive = types.ModuleType('google.colab.drive')
_files.upload = _upload; _files.download = _download; _drive.mount = _mount
_google.colab = _colab; _colab.files = _files; _colab.drive = _drive; _google.__path__ = []; _colab.__path__ = []
sys.modules.update({'google': _google, 'google.colab': _colab, 'google.colab.files': _files, 'google.colab.drive': _drive})

try:
    import matplotlib
    matplotlib.use('agg')
    import matplotlib.pyplot as _plt
    _plt.show = lambda *a, **k: _figure_aperte()
    _plt.rcParams['figure.figsize'] = (7, 4)
except Exception:
    pass

class TempoScaduto(KeyboardInterrupt):
    pass

def _suggerimento(e):
    t = type(e).__name__
    m = str(e)
    if isinstance(e, TempoScaduto):
        return None
    if t == 'NameError':
        nome = getattr(e, 'name', None) or m
        return 'Python non conosce «%s». È scritto giusto (maiuscole comprese)? La cella dove viene creato è stata eseguita prima?' % nome
    if t == 'IndentationError' or t == 'TabError':
        return 'Rientri sbagliati: le righe dentro for, if, def vanno spostate a destra di 4 spazi (tasto Tab), tutte uguali.'
    if t == 'SyntaxError':
        return 'Errore di scrittura: controllare parentesi, virgolette, i due punti alla fine di for/if/def, e = (assegna) contro == (confronta).'
    if t == 'KeyError':
        return 'La chiave o la colonna %s non c\'è. Controllare maiuscole e spazi (le colonne di una tabella df sono in df.columns).' % m
    if t == 'FileNotFoundError':
        return 'Il file non c\'è: caricarlo con il pulsante «Carica dati» in alto e scrivere il nome esattamente uguale.'
    if t == 'ZeroDivisionError':
        return 'Divisione per zero.'
    if t == 'TypeError' and ('str' in m and ('int' in m or 'float' in m)):
        return 'Testo e numeri mescolati: per convertire si usano int(...), float(...) o str(...).'
    if t == 'AttributeError':
        return 'Questo oggetto non ha quel metodo o attributo: controllare come è scritto.'
    if t in ('ModuleNotFoundError', 'ImportError'):
        return 'Questa libreria qui non c\'è: si possono usare pandas, numpy, matplotlib, openpyxl e la libreria standard.'
    if t == 'IndexError':
        return 'Posizione fuori dalla lista: si conta da 0 e l\'ultimo è len(lista) - 1.'
    return None

def _errore(e):
    righe = ['Traceback (ultima chiamata in fondo):']
    if isinstance(e, SyntaxError):
        righe = []
        if e.lineno:
            righe.append('  %s, riga %s' % (e.filename, e.lineno))
        if e.text:
            testo = e.text.rstrip('\n')
            righe.append('    ' + testo.strip())
            if e.offset:
                tolti = len(testo) - len(testo.lstrip())
                righe.append('    ' + ' ' * max(0, e.offset - 1 - tolti) + '^')
    else:
        for f in traceback.extract_tb(e.__traceback__):
            if f.filename.startswith('<cella'):
                righe.append('  %s, riga %s%s' % (f.filename, f.lineno, '' if f.name == '<module>' else ', in ' + f.name))
                if f.line:
                    righe.append('    ' + f.line.strip())
    nome = type(e).__name__
    msg = str(e)
    if isinstance(e, SyntaxError):
        msg = e.msg
    righe.append('%s: %s' % (nome, msg) if msg else nome)
    s = _suggerimento(e) if _stato.aiuti else None
    if s:
        righe.append('')
        righe.append('Suggerimento: ' + s)
    return {'output_type': 'error', 'ename': nome, 'evalue': msg, 'traceback': righe}

def _esegui(codice, n, limite):
    _stato.uscite = []
    _stato.caratteri = 0
    nome = '<cella %s>' % n
    linecache.cache[nome] = (len(codice), None, codice.splitlines(True), nome)
    vecchi = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = _Scrittore('stdout'), _Scrittore('stderr')
    scadenza = time.monotonic() + limite
    def locale(frame, evento, arg):
        if time.monotonic() > scadenza:
            raise TempoScaduto('la cella è andata avanti più di %d secondi ed è stata fermata. Forse un ciclo che non finisce mai (while)?' % limite)
        return locale
    def globale(frame, evento, arg):
        if frame.f_code.co_filename.startswith('<cella'):
            return locale(frame, evento, arg)
        return None
    errore = False
    try:
        albero = ast.parse(codice, nome, 'exec')
        ultimo = None
        if albero.body and isinstance(albero.body[-1], ast.Expr) and not codice.rstrip().endswith(';'):
            ultimo = ast.Expression(albero.body.pop().value)
        sys.settrace(globale)
        try:
            exec(compile(albero, nome, 'exec'), _stato.ns)
            if ultimo is not None:
                v = eval(compile(ultimo, nome, 'eval'), _stato.ns)
                if v is not None:
                    if _e_figura(v):
                        _mostra_figura(v)
                        sys.modules['matplotlib.pyplot'].close(v)
                    else:
                        _stato.ns['_'] = v
                        _stato.uscite.append({'output_type': 'execute_result', 'execution_count': n,
                                              'data': _pacchetto(v), 'metadata': {}})
        finally:
            sys.settrace(None)
        _figure_aperte()
    except BaseException as e:
        try:
            _figure_aperte()
        except Exception:
            pass
        _stato.uscite.append(_errore(e))
        errore = True
    finally:
        sys.stdout, sys.stderr = vecchi
    u = _stato.uscite
    _stato.uscite = None
    return json.dumps({'uscite': u, 'errore': errore})

def _riavvia():
    _nuovo_ns()
    plt = sys.modules.get('matplotlib.pyplot')
    if plt is not None:
        plt.close('all')

def _file_presenti():
    return json.dumps(sorted(f for f in os.listdir('.') if os.path.isfile(f)))
`;

let prontoRisolvi;
const pythonPronto = new Promise(r => prontoRisolvi = r);
function statoPython(testo, classe) {
  $('stato-python').textContent = testo;
  $('chip-python').className = 'chip ' + (classe || '');
}
function progresso(p, msg) { $('prog').style.width = p + '%'; if (msg) $('msg-carica').textContent = msg; }
function caricaScript(url) {
  return new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = url;
    s.onload = ok; s.onerror = () => { s.remove(); no(new Error('non raggiungibile: ' + url)); };
    document.head.appendChild(s);
  });
}
async function avviaPython() {
  const t0 = performance.now();
  statoPython('Python: in caricamento', 'lavora');
  progresso(5, 'Python (1 di 3)… la prima volta ci vuole qualche secondo. Intanto si può già leggere il quaderno.');
  await caricaScript(PYODIDE + 'pyodide.js');
  const py = await loadPyodide({ indexURL: PYODIDE, stdout: () => {}, stderr: () => {} });
  progresso(40, 'pandas (2 di 3)…');
  await py.loadPackage(['pandas'], { messageCallback: () => {}, errorCallback: console.warn });
  progresso(70, 'matplotlib per i grafici (3 di 3)…');
  await py.loadPackage(['matplotlib'], { messageCallback: () => {}, errorCallback: console.warn });
  progresso(92, 'ultimi preparativi…');
  await ridisegna();
  py.runPython(CODICE_PY);
  py.runPython('import pandas, numpy');
  py.globals.get('_stato').aiuti = !VERIFICA;
  S.py = py;
  for (const [nome, bytes] of Object.entries(S.dati)) py.FS.writeFile(nome, bytes);
  S.pronto = true;
  aggiornaFileDaPython();
  progresso(100);
  $('avviso-carica').hidden = true;
  statoPython('Python pronto', 'pronto');
  window.PYCCOLO_AVVIO_MS = Math.round(performance.now() - t0);
  prontoRisolvi();
}
function erroreAvvio(e) {
  console.error(e);
  const a = $('avviso-carica'); a.classList.add('errore'); a.hidden = false;
  a.innerHTML = '<b>Python non è partito.</b> Controllare la connessione e <button class="link" id="b-ricarica">ricaricare la pagina</button>: il lavoro non salvato viene ripreso. Su un telefono vecchio può mancare la memoria: chiudere le altre app e riprovare.';
  $('b-ricarica').onclick = () => location.reload();
  statoPython('Python non disponibile', 'errore');
}

let extraInstallati = null;
function installaExtra() {   // openpyxl per pd.read_excel e to_excel
  if (!extraInstallati) extraInstallati = (async () => {
    const elenco = await (await fetch(PYODIDE + 'extra/extra.json')).json();
    const dove = S.py.runPython('import site; site.getsitepackages()[0]');
    for (const w of elenco) S.py.unpackArchive(await (await fetch(PYODIDE + 'extra/' + w)).arrayBuffer(), 'wheel', { extractDir: dove });
    S.py.runPython('import importlib; importlib.invalidate_caches()');
  })().catch(e => { extraInstallati = null; console.warn(e); });
  return extraInstallati;
}

async function scriviFile(nome, bytes) {
  S.dati[nome] = bytes;
  if (S.py) S.py.FS.writeFile(nome, bytes);
  if (/\.xlsx?$/i.test(nome) && S.py) await installaExtra();
  if (!S.fileCaricati.includes(nome)) S.fileCaricati.push(nome);
  disegnaFile(); salvaInLocale();
}
function disegnaFile() {
  const b = $('file-bar');
  b.innerHTML = S.fileCaricati.length ? 'File di dati: ' + S.fileCaricati.map(f => `<span class="f">${esc(f)}</span>`).join(' ') : '';
}
window.pyccoloScarica = nome => {   // files.download() di Colab
  const bytes = S.py.FS.readFile(String(nome));
  scaricaBlob(new Blob([bytes]), String(nome).split('/').pop());
};

/* ===================== esecuzione ===================== */
let coda = Promise.resolve();
function accoda(id) {
  const c = cellaDa(id);
  if (!c || c.tipo !== 'code' || !S.attivo) return coda;
  if (c.inCoda || c.inCorso) return coda;
  c.inCoda = true; disegnaUscite(c);
  coda = coda.then(() => esegui(c)).catch(e => console.error(e));
  return coda;
}
async function esegui(c) {
  if (!S.pronto) {
    statoPython('Python: in caricamento (la cella partirà da sola)', 'lavora');
    await pythonPronto;
  }
  if (indice(c.id) < 0) { c.inCoda = false; return; }
  if (/files\s*\.\s*upload\s*\(/.test(c.sorgente)) await chiediFileColab();
  c.inCoda = false; c.inCorso = true; c.uscite = []; disegnaUscite(c);
  statoPython('Python: in esecuzione', 'lavora');
  await ridisegna();
  const n = ++S.contatore;
  try { await S.py.loadPackagesFromImports(c.sorgente, { messageCallback: () => {} }); } catch (e) { /* lo dirà Python */ }
  if (/read_excel|to_excel|ExcelWriter|openpyxl/.test(c.sorgente)) await installaExtra();
  let ris;
  try {
    ris = JSON.parse(S.py.globals.get('_esegui')(c.sorgente, n, LIMITE_SECONDI));
  } catch (e) {
    ris = { errore: true, uscite: [{ output_type: 'error', ename: 'Errore', evalue: String(e), traceback: ['Errore interno: ' + String(e.message || e).slice(0, 2000)] }] };
  }
  c.inCorso = false; c.conta = n; c.uscite = ris.uscite;
  disegnaUscite(c);
  statoPython('Python pronto', 'pronto');
  aggiornaFileDaPython();
  segnaModifica();
  return !ris.errore;
}
function aggiornaFileDaPython() {
  try { const fs = JSON.parse(S.py.globals.get('_file_presenti')()); if (fs.join() !== S.fileCaricati.join()) { S.fileCaricati = fs; disegnaFile(); } } catch (e) { }
}
// files.upload() di Colab: prima di eseguire la cella si scelgono i file (serve un tocco dell'utente).
function chiediFileColab() {
  return new Promise(ok => {
    const inp = $('in-colab');
    let fatto = false, scelto = false;
    const fine = nomi => { if (fatto) return; fatto = true; S.py.globals.get('_stato').caricati = S.py.toPy(nomi); ok(); };
    inp.onchange = async () => { scelto = true;
      const files = [...inp.files]; inp.value = '';
      for (const f of files) await scriviFile(f.name, new Uint8Array(await leggiFile(f, false)));
      fine(files.map(f => f.name));
    };
    domanda('Caricare un file', 'Questa cella chiede di caricare uno o più file (come <code>files.upload()</code> in Colab).',
      [['Annulla', false], ['Scegli il file', true, true]], si => { if (si) inp.click(); }).then(si => { if (!si) fine([]); });
    inp.addEventListener('cancel', () => fine([]), { once: true });
    // browser senza l'evento "cancel": quando si torna alla pagina senza file scelti
    window.addEventListener('focus', () => setTimeout(() => { if (!scelto) fine([]); }, 1500), { once: true });
  });
}
async function eseguiTutto() {
  for (const c of S.celle) {
    if (c.tipo !== 'code') continue;
    accoda(c.id);
    const ok = await coda.then(() => c.uscite && !c.uscite.some(o => o.output_type === 'error'));
    if (!ok) { seleziona(c.id, false); elementi.get(c.id).el.scrollIntoView({ block: 'center' }); toast('Esecuzione fermata: c\'è un errore in questa cella.'); return; }
  }
}
async function riavvia() {
  const ok = await domanda('Riavviare Python?', 'Tutte le variabili vengono cancellate: dopo bisogna rieseguire le celle dall\'alto. Il testo delle celle resta.', [['Annulla', false], ['Riavvia', true, true]]);
  if (!ok) return;
  await pythonPronto;
  S.py.globals.get('_riavvia')();
  S.contatore = 0;
  for (const c of S.celle) if (c.tipo === 'code') { c.conta = null; disegnaUscite(c); }
  toast('Python riavviato.');
}

/* ===================== registro (verifica) ===================== */
function unisciEventi(reg) {   // tiene la storia di un file riaperto
  if (!reg || !Array.isArray(reg.eventi)) return;
  const visti = new Set(S.eventi.map(e => e.tipo + e.quando));
  for (const e of reg.eventi) if (!visti.has(e.tipo + e.quando)) S.eventi.push(e);
  S.eventi.sort((a, b) => new Date(a.quando) - new Date(b.quando));
}
function altroStudente(reg) {
  const a = reg && reg.studente, s = S.studente;
  if (!a || !s) return null;
  const chi = x => `${x.cognome} ${x.nome} ${x.classe}`.toLowerCase().trim();
  return chi(a) === chi(s) ? null : `${a.cognome} ${a.nome} (${a.classe})`;
}
function evento(tipo, extra = {}) { if (!VERIFICA) return; S.eventi.push({ tipo, quando: isoLocale(), ...extra }); disegnaRegistro(); salvaInLocale(); }
const NOMI_EVENTI = { apertura: 'Aperto', ripresa: 'Ripreso dal salvataggio automatico', file_aperto: 'Aperto il file', salvataggio: 'Salvato' };
function testoRegistro() {
  const s = S.studente;
  if (!s) return '';
  let t = '---\n### Registro del file (scritto in automatico)\n\n';
  t += `**Studente:** ${s.cognome} ${s.nome} · **Classe:** ${s.classe} · **Fila:** ${s.fila}`;
  if (S.quaderno) t += ` · **File:** ${S.quaderno.replace(/\|/g, '/')}`;
  t += '\n\n| # | Cosa | Quando |\n|---|---|---|\n';
  S.eventi.forEach((e, i) => { t += `| ${i + 1} | ${NOMI_EVENTI[e.tipo] || e.tipo}${e.file ? ' ' + e.file.replace(/\|/g, '/') : ''}${e.di ? ' (file di ' + e.di + ')' : ''} | ${dataItaliana(e.quando)} |\n`; });
  return t;
}
function disegnaRegistro() {
  const r = $('registro');
  r.hidden = !(VERIFICA && S.studente);
  if (!r.hidden) r.innerHTML = '<div class="md">' + markdown(testoRegistro()) + '</div><div class="piccolo" style="margin:0 0 6px">Questo riquadro viene aggiunto in fondo al file a ogni salvataggio.</div>';
}

/* ===================== salvataggio ===================== */
function serializza() {
  const cells = S.celle.map(c => {
    const base = { cell_type: c.tipo, id: c.id, metadata: c.metadata || {}, source: righe(c.sorgente) };
    if (c.tipo === 'code') { base.execution_count = c.conta ?? null; base.outputs = c.uscite || []; }
    return base;
  });
  const metadata = Object.assign({}, S.metaOriginale);
  metadata.kernelspec = metadata.kernelspec || { display_name: 'Python 3', language: 'python', name: 'python3' };
  metadata.language_info = metadata.language_info || { name: 'python' };
  if (VERIFICA && S.studente) {
    const s = S.studente;
    cells.push({ cell_type: 'markdown', id: 'registro', metadata: { registro_verifica: true, editable: false, deletable: false }, source: righe(testoRegistro()) });
    metadata.registro_verifica = {
      studente: { nome: s.nome, cognome: s.cognome, classe: s.classe }, fila: s.fila,
      quaderno: S.quaderno, origine: ID_VERIFICA, programma: 'Pyccolo ' + VERSIONE, eventi: S.eventi,
    };
  }
  return { cells, metadata, nbformat: 4, nbformat_minor: 5 };
}
function nomeFile() {
  if (VERIFICA && S.studente) { const s = S.studente; return `${perFile(s.cognome)}_${perFile(s.nome)}_fila_${s.fila}.ipynb`; }
  return (perFile(S.titolo.trim()) || 'Senza_titolo') + '.ipynb';
}
function scaricaBlob(blob, nome) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = nome; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function salva() {
  if (!S.attivo) return;
  const quando = isoLocale();
  if (VERIFICA) S.eventi.push({ tipo: 'salvataggio', quando });
  const testo = JSON.stringify(serializza(), null, 1) + '\n';
  const nome = nomeFile();
  let fatto = false, dove = 'nella cartella Download';
  if (S.maniglia && S.maniglia.name !== nome) S.maniglia = null;   // il nome è cambiato: si richiede dove
  try {
    if (window.showSaveFilePicker) {
      if (!S.maniglia) {
        S.maniglia = await window.showSaveFilePicker({
          suggestedName: nome, startIn: 'downloads',
          types: [{ description: 'Quaderno Jupyter', accept: { 'application/x-ipynb+json': ['.ipynb'] } }],
        });
      }
      const w = await S.maniglia.createWritable(); await w.write(testo); await w.close();
      fatto = true; dove = 'in ' + S.maniglia.name;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') { if (VERIFICA) { S.eventi.pop(); disegnaRegistro(); } return; }
    console.warn('Salvataggio con finestra non riuscito, uso il download', e);
    S.maniglia = null;
  }
  if (!fatto) {
    scaricaBlob(new Blob([testo], { type: 'application/x-ipynb+json' }), nome);
    dove = 'come ' + nome + ' nella cartella Download';
  }
  S.ultimoSalvataggio = quando; S.sporco = false;
  $('b-salva').classList.remove('sporco');
  $('stato-salvataggio').textContent = `Salvato alle ${oraBreve(quando)} ${dove}`;
  disegnaRegistro(); salvaInLocale();
  toast(`Salvato ${dove}.`);
}

/* ===================== salvataggio automatico (solo in questo browser) ===================== */
const chiavePer = st => `verifica:${st.cognome}|${st.nome}|${st.classe}|${st.fila}`.toLowerCase();
const chiaveLocale = () => VERIFICA ? (S.studente ? chiavePer(S.studente) : null) : 'libero';
let timerLocale = null;
function segnaModifica() {
  if (!S.attivo) return;
  S.sporco = true; $('b-salva').classList.add('sporco');
  if (S.ultimoSalvataggio) $('stato-salvataggio').textContent = `Ultimo salvataggio alle ${oraBreve(S.ultimoSalvataggio)} · ci sono modifiche non salvate`;
  clearTimeout(timerLocale); timerLocale = setTimeout(salvaInLocale, 800);
}
function salvaInLocale() {
  const k = chiaveLocale(); if (!k || !S.attivo) return;
  // i file di dati si tengono solo se non sono troppo grandi (in tutto 20 MB)
  let tot = 0; const dati = {};
  for (const [n, b] of Object.entries(S.dati)) { tot += b.length; if (tot < 20e6) dati[n] = b; }
  return DB.set(k, { nb: serializza(), titolo: S.titolo, quaderno: S.quaderno, dati, quando: isoLocale(), ultimoSalvataggio: S.ultimoSalvataggio, sporco: S.sporco });
}
window.addEventListener('beforeunload', e => {
  if (S.attivo) salvaInLocale();
  if (VERIFICA && S.sporco) { e.preventDefault(); e.returnValue = ''; }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && S.attivo) salvaInLocale(); });

/* ===================== finestre ===================== */
function domanda(titolo, testoHtml, scelte, alClic) {
  return new Promise(ok => {
    $('d-titolo').textContent = titolo; $('d-testo').innerHTML = testoHtml;
    const box = $('d-scelte'); box.innerHTML = '';
    for (const [et, val, primario] of scelte) {
      const b = document.createElement('button'); b.textContent = et; if (primario) b.className = 'primario';
      b.onclick = () => { $('velo-domanda').hidden = true; if (alClic) alClic(val); ok(val); }; box.append(b);
    }
    $('velo-domanda').hidden = false;
    (box.querySelector('.primario') || box.firstChild).focus();
  });
}
let timerToast = null;
function toast(msg, azione, fn) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status');
  const s = document.createElement('span'); s.textContent = msg; t.append(s);
  if (azione) { const b = document.createElement('button'); b.textContent = azione; b.onclick = () => { t.remove(); fn(); }; t.append(b); }
  document.body.append(t); clearTimeout(timerToast); timerToast = setTimeout(() => t.remove(), azione ? 7000 : 3500);
}
function leggiFile(file, comeTesto = true) {
  return new Promise((ok, no) => {
    const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error);
    comeTesto ? r.readAsText(file, 'utf-8') : r.readAsArrayBuffer(file);
  });
}
async function leggiIpynb(f) {
  try { const nb = JSON.parse(await leggiFile(f)); if (!Array.isArray(nb.cells)) throw 0; return nb; }
  catch (x) { toast('Questo file non è un quaderno .ipynb valido.'); return null; }
}

/* ===================== aprire e creare quaderni ===================== */
function abilita() {
  S.attivo = true;
  ['b-salva', 'b-codice', 'b-testo', 'b-tutto', 'b-riavvia', 'b-dati', 'b-apri', 'b-nuovo'].forEach(b => $(b).disabled = false);
  document.querySelectorAll('.editor textarea').forEach(t => t.readOnly = false);
}
function impostaTitolo(t) {
  S.titolo = t || 'Senza titolo';
  $('nome-file').value = S.titolo; allargaTitolo();
  document.title = VERIFICA ? 'Verifica · Pyccolo' : `${S.titolo} · Pyccolo`;
}
const allargaTitolo = () => { $('nome-file').size = Math.max(6, Math.min(40, $('nome-file').value.length + 1)); };
function dopoApertura() {
  S.maniglia = null; S.sporco = false; S.ultimoSalvataggio = null;
  $('b-salva').classList.remove('sporco');
  $('stato-salvataggio').textContent = 'Non ancora salvato';
  ridisegnaDaCapo();
  const primaCodice = S.celle.find(c => c.tipo === 'code');
  if (primaCodice) { S.selezionata = primaCodice.id; aggiornaSelezione(); }
  window.scrollTo(0, 0);
}
async function apriFile(f) {
  const nb = await leggiIpynb(f); if (!nb) return;
  const ok = await domanda('Aprire questo file?', `Il quaderno sullo schermo viene sostituito da <b>${esc(f.name)}</b>.${S.sporco ? '<br><br><b>Attenzione:</b> ci sono modifiche non salvate.' : ''}`, [['Annulla', false], ['Apri', true, true]]);
  if (!ok) return;
  const reg = caricaNotebook(nb, f.name);
  if (VERIFICA) {
    unisciEventi(reg);
    const di = altroStudente(reg);
    evento('file_aperto', di ? { file: f.name, di } : { file: f.name });
  } else impostaTitolo(senzaEstensione(f.name));
  $('sottotitolo').textContent = VERIFICA ? S.quaderno : 'Python nel browser';
  dopoApertura(); salvaInLocale();
}
async function nuovo() {
  if (S.sporco) {
    const ok = await domanda('Nuovo quaderno?', 'Il quaderno sullo schermo viene sostituito da uno vuoto. <b>Ci sono modifiche non salvate.</b>', [['Annulla', false], ['Nuovo', true, true]]);
    if (!ok) return;
  }
  S.celle = [nuovaCella('code', '')]; S.metaOriginale = {}; S.quaderno = ''; S.contatore = 0;
  impostaTitolo('Senza titolo');
  dopoApertura(); salvaInLocale();
  focusEditor(S.celle[0].id);
}
async function apriEsempio() {
  $('velo-aiuto').hidden = true;
  if (S.sporco) {
    const ok = await domanda('Aprire l\'esempio?', 'Il quaderno sullo schermo viene sostituito dal quaderno di esempio. <b>Ci sono modifiche non salvate.</b>', [['Annulla', false], ['Apri', true, true]]);
    if (!ok) return;
  }
  await caricaEsempio(); dopoApertura(); salvaInLocale();
}
async function caricaEsempio() {
  try { caricaNotebook(await (await fetch(ESEMPIO)).json(), ''); impostaTitolo('Benvenuto'); }
  catch (e) { S.celle = [nuovaCella('markdown', '# Il mio quaderno'), nuovaCella('code', '')]; impostaTitolo('Senza titolo'); }
}

/* ===================== avvio: modalità libera ===================== */
async function avviaLibero() {
  $('box-nome-file').hidden = false; $('b-nuovo').hidden = false;
  const vecchio = await DB.get('libero');
  if (vecchio && vecchio.nb) {
    try {
      caricaNotebook(vecchio.nb, vecchio.quaderno);
      impostaTitolo(vecchio.titolo);
      S.dati = vecchio.dati || {};
      S.fileCaricati = Object.keys(S.dati); disegnaFile();
      if (S.pronto) for (const [n, b] of Object.entries(S.dati)) S.py.FS.writeFile(n, b);
      S.ultimoSalvataggio = vecchio.ultimoSalvataggio || null;
    } catch (e) { console.warn(e); await caricaEsempio(); }
  } else await caricaEsempio();
  S.celle.forEach(c => c.modifica = false);
  abilita();
  disegnaTutto();
  if (vecchio && vecchio.nb) {
    if (vecchio.sporco) { S.sporco = true; $('b-salva').classList.add('sporco'); }
    if (S.ultimoSalvataggio) $('stato-salvataggio').textContent = `Ultimo salvataggio alle ${oraBreve(S.ultimoSalvataggio)}`;
    toast('Riaperto il quaderno dell\'ultima volta.', 'Nuovo', nuovo);
  }
  const primaCodice = S.celle.find(c => c.tipo === 'code');
  if (primaCodice) { S.selezionata = primaCodice.id; aggiornaSelezione(); }
  $('nome-file').addEventListener('input', () => { S.titolo = $('nome-file').value.trim() || 'Senza titolo'; document.title = `${S.titolo} · Pyccolo`; allargaTitolo(); segnaModifica(); });
  $('nome-file').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('nome-file').blur(); } });
  $('nome-file').addEventListener('blur', () => impostaTitolo($('nome-file').value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim()));
}

/* ===================== avvio: verifica ===================== */
function preparaVerifica() {
  $('titolo-fisso').hidden = false;
  $('sottotitolo').textContent = 'Python nel browser';
  $('aiuto-libero').hidden = true;
  $('piede').hidden = true;
  document.title = 'Verifica · Pyccolo';
  $('f-classi').innerHTML = CLASSI_VERIFICA.map(c => `<label><input type="radio" name="classe" value="${esc(c)}"><span>${esc(c)}</span></label>`).join('');
  $('f-file').innerHTML = FILE_VERIFICA.map(c => `<label><input type="radio" name="fila" value="${esc(c)}"><span>${esc(c)}</span></label>`).join('');
  S.celle = [nuovaCella('markdown', 'Scrivere nome, cognome, classe e fila e scegliere il file della verifica.')];
  disegnaTutto();
  $('velo-chi').hidden = false;
  setTimeout(() => $('f-nome').focus(), 50);
  $('b-scegli-file').onclick = () => { $('in-ipynb').dataset.dove = 'inizio'; $('in-ipynb').click(); };
  const zona = $('zona-file');
  zona.addEventListener('dragover', e => { e.preventDefault(); zona.classList.add('sopra'); });
  zona.addEventListener('dragleave', () => zona.classList.remove('sopra'));
  zona.addEventListener('drop', async e => { e.preventDefault(); e.stopPropagation(); zona.classList.remove('sopra'); const f = e.dataTransfer.files[0]; if (f) await scegliFileIniziale(f); });
  $('b-senza-file').onclick = () => cominciaVerifica(true);
  $('form-chi').addEventListener('submit', e => { e.preventDefault(); cominciaVerifica(false); });
}
async function scegliFileIniziale(f) {
  const nb = await leggiIpynb(f); if (!nb) return;
  filePrescelto = { nb, nome: f.name };
  $('file-scelto').textContent = '✔ ' + f.name;
  // se il nome del file dice la fila, la si propone
  const m = f.name.match(/fila[_\s-]?([A-D])\b/i);
  if (m && !document.querySelector('input[name=fila]:checked')) { const r = document.querySelector(`input[name=fila][value=${m[1].toUpperCase()}]`); if (r) r.checked = true; }
}
async function cominciaVerifica(senzaFile) {
  const nome = sistemaNome($('f-nome').value), cognome = sistemaNome($('f-cognome').value);
  const classe = (document.querySelector('input[name=classe]:checked') || {}).value;
  const fila = (document.querySelector('input[name=fila]:checked') || {}).value;
  const err = msg => { $('errore-chi').textContent = msg; };
  if (nome.length < 2) return err('Scrivere il nome.');
  if (cognome.length < 2) return err('Scrivere il cognome.');
  if (!classe) return err('Scegliere la classe.');
  if (!fila) return err('Scegliere la fila.');
  if (!senzaFile && !filePrescelto) return err('Scegliere il file della verifica (.ipynb).');
  err('');
  if (!senzaFile) {
    const m = filePrescelto.nome.match(/fila[_\s-]?([A-D])\b/i);
    if (m && m[1].toUpperCase() !== fila) {
      const ok = await domanda('Fila giusta?', `È stata scelta la <b>fila ${fila}</b>, ma il file <b>${esc(filePrescelto.nome)}</b> sembra della <b>fila ${m[1].toUpperCase()}</b>.`, [['Correggo', false, true], ['Continua così', true]]);
      if (!ok) return;
    }
  }
  const studente = { nome, cognome, classe, fila };
  let regPrecedente = null;
  if (!senzaFile) { try { regPrecedente = caricaNotebook(filePrescelto.nb, filePrescelto.nome); } catch (x) { return err(x.message); } }
  else { S.celle = [nuovaCella('code', '')]; S.quaderno = ''; }
  $('velo-chi').hidden = true;
  // c'è un salvataggio automatico di questa persona in questo browser?
  let ripreso = false;
  const d = await DB.get(chiavePer(studente));
  if (d && d.nb) {
    const si = await domanda('Riprendere il lavoro?', `In questo browser c'è un lavoro di <b>${esc(cognome)} ${esc(nome)} (${esc(classe)}, fila ${esc(fila)})</b> salvato in automatico ${esc(dataItaliana(d.quando))}.<br><br>Riprenderlo da lì?`, [['No, ricomincio', false], ['Sì, riprendi', true, true]]);
    if (si) {
      const reg = caricaNotebook(d.nb, d.quaderno);
      S.eventi = (reg && reg.eventi) || [];
      S.ultimoSalvataggio = d.ultimoSalvataggio || null;
      S.dati = d.dati || {};
      if (S.pronto) for (const [n, b] of Object.entries(S.dati)) S.py.FS.writeFile(n, b);
      ripreso = true;
    }
  }
  S.studente = studente;
  if (!ripreso && regPrecedente) unisciEventi(regPrecedente);
  abilita();
  if (ripreso) evento('ripresa');
  else { evento('apertura'); if (!senzaFile) { const di = altroStudente(regPrecedente); evento('file_aperto', di ? { file: filePrescelto.nome, di } : { file: filePrescelto.nome }); } }
  $('chip-studente').hidden = false;
  $('nome-studente').textContent = `${cognome} ${nome} · ${classe} · fila ${fila}`;
  $('sottotitolo').textContent = S.quaderno || 'Python nel browser';
  if (S.ultimoSalvataggio) $('stato-salvataggio').textContent = `Ultimo salvataggio alle ${oraBreve(S.ultimoSalvataggio)}`;
  ridisegnaDaCapo();
  salvaInLocale();
  const primaCodice = S.celle.find(c => c.tipo === 'code');
  if (primaCodice) { S.selezionata = primaCodice.id; aggiornaSelezione(); }
}

/* ===================== pulsanti, file, trascinamento ===================== */
$('in-ipynb').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if ($('in-ipynb').dataset.dove === 'inizio') { $('in-ipynb').dataset.dove = ''; await scegliFileIniziale(f); return; }
  await apriFile(f);
});
async function caricaDati(files) {
  if (!files.length) return;
  for (const f of files) await scriviFile(f.name, new Uint8Array(await leggiFile(f, false)));
  toast(files.length === 1 ? `Caricato ${files[0].name}: si legge con pd.read_${/\.xlsx?$/i.test(files[0].name) ? 'excel' : 'csv'}("${files[0].name}")` : `Caricati ${files.length} file.`);
}
$('in-dati').addEventListener('change', async e => { const files = [...e.target.files]; e.target.value = ''; await caricaDati(files); });

let contaTrascina = 0;
document.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files') && S.attivo) { contaTrascina++; $('trascina').hidden = false; } });
document.addEventListener('dragleave', () => { if (--contaTrascina <= 0) { contaTrascina = 0; $('trascina').hidden = true; } });
document.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
document.addEventListener('drop', async e => {
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault(); contaTrascina = 0; $('trascina').hidden = true;
  if (!S.attivo) return;
  const files = [...e.dataTransfer.files];
  const nb = files.find(f => /\.ipynb$/i.test(f.name));
  const altri = files.filter(f => f !== nb);
  if (altri.length) await caricaDati(altri);
  if (nb) await apriFile(nb);
});

$('b-salva').onclick = salva;
$('b-nuovo').onclick = nuovo;
$('b-codice').onclick = () => inserisciDopo(S.selezionata, 'code');
$('b-testo').onclick = () => inserisciDopo(S.selezionata, 'markdown');
$('b-tutto').onclick = eseguiTutto;
$('b-riavvia').onclick = riavvia;
$('b-dati').onclick = () => $('in-dati').click();
$('b-apri').onclick = () => { $('in-ipynb').dataset.dove = ''; $('in-ipynb').click(); };
$('b-aiuto').onclick = () => { $('velo-aiuto').hidden = false; };
$('b-chiudi-aiuto').onclick = () => { $('velo-aiuto').hidden = true; };
$('b-esempio').onclick = apriEsempio;
$('b-tema').onclick = () => {
  const t = document.documentElement.dataset.tema === 'scuro' ? 'chiaro' : 'scuro';
  document.documentElement.dataset.tema = t;
  try { localStorage.setItem('pyccolo:tema', t); } catch (e) { }
};
$('versione').textContent = 'Pyccolo ' + VERSIONE;

avviaPython().catch(erroreAvvio);
if (VERIFICA) preparaVerifica(); else avviaLibero();

// per le prove automatiche
window.NB = { S, serializza, salva, accoda, eseguiTutto, caricaNotebook, ridisegnaDaCapo, pythonPronto, nomeFile, apriFile, caricaDati };
