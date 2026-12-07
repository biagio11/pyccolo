"use strict";
/*
  Pyccolo: quaderno Python nel browser (stile Colab/Jupyter), file .ipynb.
  Python gira su questo dispositivo con Pyodide: si scarica una volta da jsDelivr (o da questo
  sito, se jsDelivr non si raggiunge) e poi resta nel browser grazie a sw.js.
  Due modalità: "/" libera, con più quaderni aperti; "/verifica" con nome, cognome, classe e fila
  e registro nel file.
*/
const VERSIONE = '1.1.0';
const V_PYODIDE = '0.29.5';
const FONTI_CDN = [`https://cdn.jsdelivr.net/pyodide/v${V_PYODIDE}/full/`, `https://fastly.jsdelivr.net/pyodide/v${V_PYODIDE}/full/`];
const PYODIDE_SITO = `/pyodide/${V_PYODIDE}/`;
const VERIFICA = document.documentElement.dataset.modo === 'verifica';
const MAX_SCHEDE = 12;

/* impostazioni (come in Algory: restano in questo browser) */
const IMP = Object.assign({ tema: 'auto', codice: 'normale', larghezza: 'normale', fonte: 'auto', aiuti: true, limite: 30 },
  (() => { try { return JSON.parse(localStorage.getItem('pyccolo:impostazioni') || '{}') || {}; } catch (e) { return {}; } })());
try { const t = localStorage.getItem('pyccolo:tema'); if (!localStorage.getItem('pyccolo:impostazioni') && (t === 'chiaro' || t === 'scuro')) IMP.tema = t; } catch (e) { }   // scelta fatta con la 1.0
function salvaImpostazioni() { try { localStorage.setItem('pyccolo:impostazioni', JSON.stringify(IMP)); } catch (e) { } }
const limiteSecondi = () => VERIFICA ? 30 : (Number(IMP.limite) || 30);
const CLASSI_VERIFICA = ['3A', '3B'];
const FILE_VERIFICA = ['A', 'B', 'C', 'D'];
const ESEMPIO = '/esempi/benvenuto.ipynb';
const ID_VERIFICA = 'verifica';

/* ===================== utilità ===================== */
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nuovoId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
// lascia disegnare la pagina prima di un lavoro lungo; in una scheda nascosta i fotogrammi non arrivano, quindi al massimo 50 ms
const ridisegna = () => new Promise(r => { let fatto = false; const via = () => { if (!fatto) { fatto = true; setTimeout(r, 0); } }; requestAnimationFrame(via); setTimeout(via, 50); });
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
// Ogni quaderno aperto è una scheda; S.celle, S.titolo ecc. sono quelli della scheda sullo schermo.
function nuovaScheda() {
  return {
    id: nuovoId(),
    titolo: 'Senza titolo',  // nome del file senza .ipynb
    quaderno: '',            // nome del file aperto
    celle: [],               // {id, tipo:'code'|'markdown', sorgente, uscite, conta, metadata, modifica}
    metaOriginale: {},
    selezionata: null,
    contatore: 0,
    sporco: false,
    ultimoSalvataggio: null,
    maniglia: null,          // file scelto con "Salva" (Chrome/Edge da computer)
    scorrimento: 0,
  };
}
const S = {
  attivo: false,           // si può lavorare (in verifica: dopo la finestra iniziale)
  studente: null,          // verifica: {nome, cognome, classe, fila}
  eventi: [],              // registro (verifica)
  py: null, pronto: false,
  fileCaricati: [],        // file presenti nella cartella di Python (comune a tutti i quaderni)
  dati: {},                // file di dati caricati dall'utente: nome -> Uint8Array (per riprenderli)
  t: null,                 // scheda sullo schermo
};
for (const k of ['titolo', 'quaderno', 'celle', 'metaOriginale', 'selezionata', 'contatore', 'sporco', 'ultimoSalvataggio', 'maniglia'])
  Object.defineProperty(S, k, { get: () => S.t[k], set: v => { S.t[k] = v; }, enumerable: true });
const SCHEDE = [nuovaScheda()];
S.t = SCHEDE[0];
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
  if (!r || !S.celle.includes(c)) return;   // cella di un altro quaderno: si vedrà tornando lì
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
  if (e.key === 'Escape' && document.querySelector('.velo.chiudibile:not([hidden])')) { chiudiFinestre(); return; }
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

# ogni quaderno aperto ha le sue variabili
_spazi = {}
def _nuovo_ns():
    return {'__name__': '__main__', '__builtins__': builtins}
def _usa(scheda):
    if scheda not in _spazi:
        _spazi[scheda] = _nuovo_ns()
    _stato.ns = _spazi[scheda]
_usa('')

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

# matplotlib si scarica solo quando serve: appena c'è, i grafici finiscono nella cella
_mpl_pronto = False
def _prepara_mpl():
    global _mpl_pronto
    if _mpl_pronto:
        return
    import importlib.util
    if importlib.util.find_spec('matplotlib') is None:
        return
    _mpl_pronto = True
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
    if t == 'ModuleNotFoundError' and (getattr(e, 'name', '') or '').split('.')[0] in ('torch', 'torchvision', 'tensorflow', 'keras', 'jax'):
        return 'PyTorch e TensorFlow nel browser non funzionano. Per l\'apprendimento automatico qui c\'è scikit-learn (import sklearn); per PyTorch serve Colab o Python installato sul computer.'
    if t in ('ModuleNotFoundError', 'ImportError'):
        return 'Questa libreria non c\'è. Molte si scaricano da sole con import (numpy, pandas, matplotlib, scipy, sklearn, statsmodels, sympy, networkx...); le altre si installano con %pip install nome in una cella.'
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

def _esegui(codice, n, limite, scheda):
    _usa(scheda)
    _prepara_mpl()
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

def _riavvia(scheda):
    _spazi[scheda] = _nuovo_ns()
    _usa(scheda)
    plt = sys.modules.get('matplotlib.pyplot')
    if plt is not None:
        plt.close('all')

def _chiudi(scheda):
    _spazi.pop(scheda, None)

def _file_presenti():
    return json.dumps(sorted(f for f in os.listdir('.') if os.path.isfile(f)))

def _anteprima_excel(percorso, foglio):
    import pandas as pd, openpyxl
    libro = openpyxl.load_workbook(percorso, read_only=True, data_only=True)
    fogli = libro.sheetnames
    f = foglio if foglio in fogli else fogli[0]
    totale = libro[f].max_row
    libro.close()
    df = pd.read_excel(percorso, sheet_name=f, nrows=20)
    righe = [['' if pd.isna(v) else str(v) for v in r] for r in df.itertuples(index=False)]
    return json.dumps({'fogli': fogli, 'foglio': f, 'colonne': [str(c) for c in df.columns], 'righe': righe,
                       'totale': max(0, (totale or 1) - 1)})
`;

let prontoRisolvi;
const pythonPronto = new Promise(r => prontoRisolvi = r);
let FONTE = null;   // indirizzo da cui è arrivato Python
const nomeFonte = f => !f ? 'non ancora scaricato' : f.startsWith('/') ? 'questo sito' : 'jsDelivr';
function statoPython(testo, classe) {
  $('stato-python').textContent = testo;
  $('chip-python').className = 'chip ' + (classe || '');
}
function progresso(p, msg) { $('prog').style.width = p + '%'; if (msg) $('msg-carica').textContent = msg; }
const attesa = ms => new Promise(r => setTimeout(r, ms));
function caricaScript(url, ms = 15000) {
  return new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = url; s.crossOrigin = 'anonymous';
    const t = setTimeout(() => { s.remove(); no(new Error('troppo lento: ' + url)); }, ms);
    s.onload = () => { clearTimeout(t); ok(); };
    s.onerror = () => { clearTimeout(t); s.remove(); no(new Error('non raggiungibile: ' + url)); };
    document.head.appendChild(s);
  });
}
// sw.js tiene sul dispositivo Python e le librerie già scaricate
async function registraSW() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  try {
    await navigator.serviceWorker.register('/sw.js');
    if (!navigator.serviceWorker.controller)
      await Promise.race([new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })), attesa(4000)]);
  } catch (e) { console.warn('memoria per Python non disponibile', e); }
}
// jsDelivr sempre per primo, così il sito non paga il traffico; se l'ultima volta era bloccato,
// lo si aspetta poco (da quel momento Python resta comunque nella memoria del dispositivo)
function fontiDaProvare() {
  if (IMP.fonte === 'sito') return [[PYODIDE_SITO, 20000]];
  let ok = null; try { ok = localStorage.getItem('pyccolo:fonte-ok'); } catch (e) { }
  const breve = ok === PYODIDE_SITO;
  return [[FONTI_CDN[0], breve ? 4000 : 12000], [FONTI_CDN[1], breve ? 3000 : 8000], [PYODIDE_SITO, 20000]];
}
async function avviaPython() {
  const t0 = performance.now();
  statoPython('Python: in caricamento', 'lavora');
  progresso(5, 'Python si scarica una volta sola (circa 5 MB) e poi resta su questo dispositivo. Intanto si può già leggere il quaderno.');
  await registraSW();
  let py = null, ultimo = null;
  for (const [f, ms] of fontiDaProvare()) {
    try {
      await caricaScript(f + 'pyodide.js', ms);
      progresso(25);
      py = await loadPyodide({ indexURL: f, stdout: () => { }, stderr: () => { } });
      FONTE = f; break;
    } catch (e) { ultimo = e; console.warn('Python da ' + f + ' non riuscito', e); }
  }
  if (!py) throw ultimo || new Error('Python non disponibile');
  try { localStorage.setItem('pyccolo:fonte-ok', FONTE); } catch (e) { }
  progresso(90, 'ultimi preparativi…');
  await ridisegna();
  py.runPython(CODICE_PY);
  S.py = py;
  impostaAiuti();
  for (const [nome, bytes] of Object.entries(S.dati)) py.FS.writeFile(nome, bytes);
  S.pronto = true;
  aggiornaFileDaPython();
  progresso(100);
  $('avviso-carica').hidden = true;
  statoPython('Python pronto', 'pronto');
  window.PYCCOLO_AVVIO_MS = Math.round(performance.now() - t0);
  prontoRisolvi();
  precarica(S.t);
}
function impostaAiuti() { if (S.py) S.py.globals.get('_stato').aiuti = !VERIFICA && IMP.aiuti !== false; }
function erroreAvvio(e) {
  console.error(e);
  const a = $('avviso-carica'); a.classList.add('errore'); a.hidden = false;
  a.innerHTML = '<b>Python non è partito.</b> Controllare la connessione e <button class="link" id="b-ricarica">ricaricare la pagina</button>: il lavoro non salvato viene ripreso. Su un telefono vecchio può mancare la memoria: chiudere le altre app e riprovare.';
  $('b-ricarica').onclick = () => location.reload();
  statoPython('Python non disponibile', 'errore');
}

/* ===================== librerie: si scaricano quando servono ===================== */
const OPZ_PACCHETTI = { messageCallback: () => { }, errorCallback: e => console.warn(e) };
// openpyxl (per read_excel e to_excel) non è in Pyodide: arriva da PyPI, o da questo sito se PyPI non risponde
const EXTRA = [
  ['https://files.pythonhosted.org/packages/c0/da/977ded879c29cbd04de313843e76868e6e13408a94ed6b987245dc7c8506/openpyxl-3.1.5-py2.py3-none-any.whl', '5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2'],
  ['https://files.pythonhosted.org/packages/c1/8b/5fe2cc11fee489817272089c4203e679c63b570a5aaeb18d852ae3cbba6a/et_xmlfile-2.0.0-py3-none-any.whl', '7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa'],
];
async function sha256(buf) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join(''); }
let extraInstallati = null;
function installaExtra() {
  if (!extraInstallati) extraInstallati = (async () => {
    const dove = S.py.runPython('import site; site.getsitepackages()[0]');
    for (const [url, impronta] of EXTRA) {
      const nome = url.split('/').pop();
      let buf = null;
      for (const u of [url, PYODIDE_SITO + 'extra/' + nome]) {
        try { const r = await fetch(u); if (r.ok) { const b = await r.arrayBuffer(); if (await sha256(b) === impronta) { buf = b; break; } } } catch (e) { }
      }
      if (!buf) throw new Error('non scaricato: ' + nome);
      S.py.unpackArchive(buf, 'wheel', { extractDir: dove });
    }
    S.py.runPython('import importlib; importlib.invalidate_caches()');
  })().catch(e => { extraInstallati = null; console.warn(e); });
  return extraInstallati;
}
let lock = null;   // nome usato in import -> pacchetto di Pyodide
function pacchettoPer(nome) {
  if (!lock) lock = fetch(FONTE + 'pyodide-lock.json').then(r => r.json()).then(j => {
    const m = {}; for (const [n, p] of Object.entries(j.packages || {})) for (const i of p.imports || []) m[i] = p.name || n; return m;
  }).catch(() => ({}));
  return lock.then(m => m[nome] || null);
}
async function caricaLibrerie(src) {
  if (!S.py || !src.trim()) return;
  try { await S.py.loadPackagesFromImports(src, OPZ_PACCHETTI); } catch (e) { /* lo dirà Python */ }
  const extra = [];
  if (/\.(plot|hist|boxplot)\s*\(|\.plot\.|\bplotting\b/.test(src)) extra.push('matplotlib');   // pandas disegna con matplotlib
  if (/\.style\b/.test(src)) extra.push('jinja2');
  if (extra.length) { try { await S.py.loadPackage(extra, OPZ_PACCHETTI); } catch (e) { console.warn(e); } }
  if (/read_excel|to_excel|ExcelWriter|openpyxl/.test(src)) await installaExtra();
}
// all'apertura di un quaderno si scaricano subito le librerie di base che usa (le altre, più pesanti,
// solo quando si esegue la cella che le importa)
async function precarica(t) {
  if (!S.pronto || !t) return;
  const src = t.celle.filter(c => c.tipo === 'code').map(c => c.sorgente).join('\n');
  const base = [...new Set([...src.matchAll(/^\s*(?:import|from)\s+(numpy|pandas|matplotlib)\b/gm)].map(m => m[1]))];
  if (!base.length) return;
  if (!S.inEsecuzione) statoPython('Python: scarica ' + base.join(', '), 'lavora');
  try { await S.py.loadPackage(base, OPZ_PACCHETTI); } catch (e) { console.warn(e); }
  if (/read_excel|to_excel|ExcelWriter|openpyxl/.test(src)) await installaExtra();
  if (!S.inEsecuzione) statoPython('Python pronto', 'pronto');
}

/* comandi di Jupyter e Colab: %pip install, !pip install, %matplotlib inline */
const IGNORATI = /^%*(matplotlib|config|load_ext|reload_ext|autoreload|time|timeit|capture|env|precision)$/;
function magie(src) {
  const pip = [], altri = [];
  const codice = src.split('\n').map(r => {
    const m = r.match(/^(\s*)([%!])\s*(\S+)(.*)$/);
    if (!m) return r;
    const [, rientro, , cmd, resto] = m;
    if (/^%?(pip3?|conda|mamba)$/.test(cmd)) {
      const p = resto.trim().split(/\s+/);
      if (p[0] === 'install') pip.push(...p.slice(1).filter(x => x && !x.startsWith('-')));
      else altri.push(r.trim());
    } else if (!IGNORATI.test(cmd)) altri.push(r.trim());
    return rientro + 'pass';
  }).join('\n');
  return { codice, pip, altri };
}
const SENZA_BROWSER = /^(torch|torchvision|torchaudio|tensorflow|tensorflow-cpu|tf-nightly|keras|jax|jaxlib)([<>=!~\[].*)?$/i;
async function pipInstalla(nomi) {
  const testo = [], errori = [];
  const no = nomi.filter(n => SENZA_BROWSER.test(n)), si = nomi.filter(n => !SENZA_BROWSER.test(n));
  if (no.length) errori.push(`${no.join(', ')}: nel browser non funziona (servono programmi compilati per il computer, che Pyodide non ha). Per l'apprendimento automatico qui c'è scikit-learn (import sklearn); per PyTorch e TensorFlow serve Colab o Python installato sul computer.`);
  if (si.length) {
    if (FONTE === PYODIDE_SITO) errori.push('%pip qui non è disponibile: Python è stato scaricato da questo sito perché jsDelivr non risponde (per esempio è bloccato dalla rete). Le librerie installabili sono numpy, pandas, matplotlib e openpyxl.');
    else {
      try {
        await S.py.loadPackage('micropip', OPZ_PACCHETTI);
        const ns = S.py.toPy({ _nomi: si });
        await S.py.runPythonAsync('import micropip\nawait micropip.install(_nomi)', { globals: ns });
        ns.destroy();
        testo.push(`Installato: ${si.join(', ')}\n`);
      } catch (e) {
        const m = String(e.message || e).split('\n').filter(x => x.trim()).pop() || String(e);
        errori.push(/pure Python 3 wheel|Can't find a pure/i.test(m)
          ? `Non si trova una versione di ${si.join(', ')} che funzioni nel browser: deve essere scritta solo in Python oppure già pronta per Pyodide.\n(${m})`
          : /fetch|network|Failed to fetch|NetworkError/i.test(m) ? `PyPI (pypi.org) non risponde: senza internet o con la rete che lo blocca non si possono installare librerie nuove.\n(${m})` : m);
      }
    }
  }
  return { testo: testo.join(''), errore: errori.join('\n\n') };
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
  b.innerHTML = S.fileCaricati.length ? 'File di dati: ' + S.fileCaricati.map(f => VERIFICA ? `<span class="f">${esc(f)}</span>` : `<button class="f" data-nome="${esc(f)}" title="Vedere il contenuto">${esc(f)}</button>`).join(' ') : '';
}
window.pyccoloScarica = nome => {   // files.download() di Colab
  const bytes = S.py.FS.readFile(String(nome));
  scaricaBlob(new Blob([bytes]), String(nome).split('/').pop());
};

/* ===================== esecuzione ===================== */
let coda = Promise.resolve();
function accoda(id, t = S.t) {
  const c = t.celle.find(x => x.id === id);
  if (!c || c.tipo !== 'code' || !S.attivo) return coda;
  if (c.inCoda || c.inCorso) return coda;
  c.inCoda = true; disegnaUscite(c);
  coda = coda.then(() => esegui(c, t)).catch(e => console.error(e));
  return coda;
}
async function esegui(c, t) {
  if (!S.pronto) {
    statoPython('Python: in caricamento (la cella partirà da sola)', 'lavora');
    await pythonPronto;
  }
  if (!t.celle.includes(c) || !SCHEDE.includes(t)) { c.inCoda = false; return; }
  if (/files\s*\.\s*upload\s*\(/.test(c.sorgente)) await chiediFileColab();
  c.inCoda = false; c.inCorso = true; c.uscite = []; disegnaUscite(c);
  S.inEsecuzione = true;
  statoPython('Python: in esecuzione', 'lavora');
  await ridisegna();
  const n = ++t.contatore;
  const { codice, pip, altri } = magie(c.sorgente);
  const prima = [];
  if (altri.length) prima.push({ output_type: 'stream', name: 'stderr', text: altri.map(a => `${a}: qui non c'è un terminale, la riga è stata saltata.\n`).join('') });
  if (pip.length) {
    statoPython('Python: installa ' + pip.join(', '), 'lavora');
    const r = await pipInstalla(pip);
    if (r.testo) prima.push({ output_type: 'stream', name: 'stdout', text: r.testo });
    if (r.errore) prima.push({ output_type: 'stream', name: 'stderr', text: r.errore + '\n' });
    statoPython('Python: in esecuzione', 'lavora');
  }
  await caricaLibrerie(codice);
  let ris;
  try {
    ris = JSON.parse(S.py.globals.get('_esegui')(codice, n, limiteSecondi(), t.id));
  } catch (e) {
    ris = { errore: true, uscite: [{ output_type: 'error', ename: 'Errore', evalue: String(e), traceback: ['Errore interno: ' + String(e.message || e).slice(0, 2000)] }] };
  }
  // una libreria che c'è in Pyodide ma non era nel codice (per esempio chiesta da pandas): la si scarica
  const err = ris.uscite.find(o => o.output_type === 'error' && o.ename === 'ModuleNotFoundError');
  if (err) {
    const m = String(err.evalue).match(/No module named '([^'.]+)/);
    const p = m && FONTE && await pacchettoPer(m[1]);
    if (p) {
      try {
        await S.py.loadPackage(p, OPZ_PACCHETTI);
        ris.uscite.push({ output_type: 'stream', name: 'stdout', text: `\nLa libreria ${p} è stata scaricata adesso: eseguire di nuovo la cella.\n` });
      } catch (e) { console.warn(e); }
    }
  }
  c.inCorso = false; c.conta = n; c.uscite = prima.concat(ris.uscite);
  S.inEsecuzione = false;
  disegnaUscite(c);
  statoPython('Python pronto', 'pronto');
  aggiornaFileDaPython();
  segnaModifica(t);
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
  const t = S.t;
  for (const c of t.celle) {
    if (c.tipo !== 'code') continue;
    accoda(c.id, t);
    const ok = await coda.then(() => c.uscite && !c.uscite.some(o => o.output_type === 'error'));
    if (!ok) {
      if (t === S.t) { seleziona(c.id, false); elementi.get(c.id).el.scrollIntoView({ block: 'center' }); }
      toast('Esecuzione fermata: c\'è un errore in una cella.'); return;
    }
  }
}
async function riavvia() {
  const ok = await domanda('Riavviare Python?', `Le variabili ${VERIFICA ? '' : 'di questo quaderno '}vengono cancellate: dopo bisogna rieseguire le celle dall'alto. Il testo delle celle resta.`, [['Annulla', false], ['Riavvia', true, true]]);
  if (!ok) return;
  await pythonPronto;
  S.py.globals.get('_riavvia')(S.t.id);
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
function serializza(t = S.t) {
  const cells = t.celle.map(c => {
    const base = { cell_type: c.tipo, id: c.id, metadata: c.metadata || {}, source: righe(c.sorgente) };
    if (c.tipo === 'code') { base.execution_count = c.conta ?? null; base.outputs = c.uscite || []; }
    return base;
  });
  const metadata = Object.assign({}, t.metaOriginale);
  metadata.kernelspec = metadata.kernelspec || { display_name: 'Python 3', language: 'python', name: 'python3' };
  metadata.language_info = metadata.language_info || { name: 'python' };
  if (VERIFICA && S.studente) {
    const s = S.studente;
    cells.push({ cell_type: 'markdown', id: 'registro', metadata: { registro_verifica: true, editable: false, deletable: false }, source: righe(testoRegistro()) });
    metadata.registro_verifica = {
      studente: { nome: s.nome, cognome: s.cognome, classe: s.classe }, fila: s.fila,
      quaderno: t.quaderno, origine: ID_VERIFICA, programma: 'Pyccolo ' + VERSIONE, eventi: S.eventi,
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
  const t = S.t;
  const quando = isoLocale();
  if (VERIFICA) S.eventi.push({ tipo: 'salvataggio', quando });
  const testo = JSON.stringify(serializza(t), null, 1) + '\n';
  const nome = nomeFile();
  let fatto = false, dove = 'nella cartella Download';
  if (t.maniglia && t.maniglia.name !== nome) t.maniglia = null;   // il nome è cambiato: si richiede dove
  try {
    if (window.showSaveFilePicker) {
      if (!t.maniglia) {
        t.maniglia = await window.showSaveFilePicker({
          suggestedName: nome, startIn: 'downloads',
          types: [{ description: 'Quaderno Jupyter', accept: { 'application/x-ipynb+json': ['.ipynb'] } }],
        });
      }
      const w = await t.maniglia.createWritable(); await w.write(testo); await w.close();
      fatto = true; dove = 'in ' + t.maniglia.name;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') { if (VERIFICA) { S.eventi.pop(); disegnaRegistro(); } return; }
    console.warn('Salvataggio con finestra non riuscito, uso il download', e);
    t.maniglia = null;
  }
  if (!fatto) {
    scaricaBlob(new Blob([testo], { type: 'application/x-ipynb+json' }), nome);
    dove = 'come ' + nome + ' nella cartella Download';
  }
  t.ultimoSalvataggio = quando; t.sporco = false;
  if (t === S.t) {
    $('b-salva').classList.remove('sporco');
    $('stato-salvataggio').textContent = `Salvato alle ${oraBreve(quando)} ${dove}`;
  }
  disegnaRegistro(); disegnaSchede(); salvaInLocale();
  toast(`Salvato ${dove}.`);
}
function mostraStatoSalvataggio() {
  $('b-salva').classList.toggle('sporco', S.sporco);
  $('stato-salvataggio').textContent = S.ultimoSalvataggio
    ? `Ultimo salvataggio alle ${oraBreve(S.ultimoSalvataggio)}${S.sporco ? ' · ci sono modifiche non salvate' : ''}`
    : 'Non ancora salvato';
}

/* ===================== salvataggio automatico (solo in questo browser) ===================== */
const chiavePer = st => `verifica:${st.cognome}|${st.nome}|${st.classe}|${st.fila}`.toLowerCase();
const chiaveLocale = () => VERIFICA ? (S.studente ? chiavePer(S.studente) : null) : 'libero';
let timerLocale = null;
function segnaModifica(t = S.t) {
  if (!S.attivo) return;
  const prima = t.sporco;
  t.sporco = true;
  if (t === S.t) {
    $('b-salva').classList.add('sporco');
    if (t.ultimoSalvataggio) $('stato-salvataggio').textContent = `Ultimo salvataggio alle ${oraBreve(t.ultimoSalvataggio)} · ci sono modifiche non salvate`;
  }
  if (!prima) disegnaSchede();
  clearTimeout(timerLocale); timerLocale = setTimeout(salvaInLocale, 800);
}
function salvaInLocale() {
  const k = chiaveLocale(); if (!k || !S.attivo) return;
  // i file di dati si tengono solo se non sono troppo grandi (in tutto 20 MB)
  let tot = 0; const dati = {};
  for (const [n, b] of Object.entries(S.dati)) { tot += b.length; if (tot < 20e6) dati[n] = b; }
  if (VERIFICA) return DB.set(k, { nb: serializza(), titolo: S.titolo, quaderno: S.quaderno, dati, quando: isoLocale(), ultimoSalvataggio: S.ultimoSalvataggio, sporco: S.sporco });
  return DB.set(k, {
    versione: 2, attiva: S.t.id, dati, quando: isoLocale(),
    schede: SCHEDE.map(t => ({ id: t.id, nb: serializza(t), titolo: t.titolo, quaderno: t.quaderno, ultimoSalvataggio: t.ultimoSalvataggio, sporco: t.sporco })),
  });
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
  catch (x) { toast(`${f.name}: non è un quaderno .ipynb valido.`); return null; }
}
// Dati, Impostazioni e Aiuto: pannelli che scorrono da destra (dal basso sul telefono), come in Algory
function apriPannello(id) { const v = $(id); clearTimeout(v._chiude); v.classList.remove('chiude'); v.hidden = false; }
function chiudiPannello(id) {
  const v = $(id); if (v.hidden || v.classList.contains('chiude')) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { v.hidden = true; return; }
  v.classList.add('chiude');
  v._chiude = setTimeout(() => { v.hidden = true; v.classList.remove('chiude'); }, 190);
}
const chiudiFinestre = () => document.querySelectorAll('.velo.chiudibile:not([hidden])').forEach(v => v.querySelector('.chiudi').click());
document.querySelectorAll('.velo.laterale').forEach(v => v.addEventListener('mousedown', e => { if (e.target === v) v.querySelector('.chiudi').click(); }));

/* ===================== schede (più quaderni aperti, non in verifica) ===================== */
function disegnaSchede() {
  if (VERIFICA) return;
  const n = $('schede'); n.hidden = false;
  n.innerHTML = SCHEDE.map(t => `<div class="scheda${t === S.t ? ' attiva' : ''}" data-id="${t.id}" title="${esc(t.titolo)}.ipynb${t.sporco ? ' (modifiche non salvate nel file)' : ''}">` +
    `<button class="nome-scheda" data-az="vai">${esc(t.titolo)}${t.sporco ? '<span class="mod" aria-label="modifiche non salvate"></span>' : ''}</button>` +
    `<button class="chiudi-scheda" data-az="chiudi" title="Chiudere il quaderno" aria-label="Chiudi ${esc(t.titolo)}">×</button></div>`).join('') +
    '<button class="nuova-scheda" data-az="nuova" title="Nuovo quaderno" aria-label="Nuovo quaderno">+</button>';
  const a = n.querySelector('.scheda.attiva'); if (a) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function vaiScheda(t) {
  if (!t || t === S.t) return;
  S.t.scorrimento = window.scrollY;
  S.t = t;
  impostaTitolo(t.titolo);
  mostraStatoSalvataggio();
  ridisegnaDaCapo();
  disegnaSchede();
  window.scrollTo(0, t.scorrimento || 0);
  salvaInLocale();
}
const quadernoVuoto = t => !t.sporco && t.celle.every(c => !c.sorgente.trim()) && !t.quaderno;
// apre un quaderno in una scheda nuova (o in quella vuota sullo schermo)
async function inNuovaScheda(prepara) {
  const prima = S.t, riusa = quadernoVuoto(prima);
  if (!riusa && SCHEDE.length >= MAX_SCHEDE) { toast(`Al massimo ${MAX_SCHEDE} quaderni aperti: chiuderne qualcuno.`); return false; }
  const t = nuovaScheda();
  prima.scorrimento = window.scrollY;
  S.t = t;
  try { await prepara(); }
  catch (e) { S.t = prima; impostaTitolo(prima.titolo); toast(e.message || String(e)); return false; }
  if (riusa) { SCHEDE[SCHEDE.indexOf(prima)] = t; if (S.py) S.py.globals.get('_chiudi')(prima.id); }
  else SCHEDE.push(t);
  dopoApertura(); disegnaSchede(); salvaInLocale(); precarica(t);
  return true;
}
async function chiudiScheda(t) {
  if (t.sporco) {
    const ok = await domanda('Chiudere il quaderno?', `<b>${esc(t.titolo)}</b> ha modifiche che non sono state salvate nel file .ipynb: chiudendolo si perdono.`, [['Annulla', false], ['Chiudi', true, true]]);
    if (!ok) return;
  }
  const i = SCHEDE.indexOf(t); if (i < 0) return;
  SCHEDE.splice(i, 1);
  if (S.py) S.py.globals.get('_chiudi')(t.id);
  if (!SCHEDE.length) { const n = nuovaScheda(); n.celle = [nuovaCella('code', '')]; SCHEDE.push(n); }
  if (t === S.t) vaiScheda(SCHEDE[Math.min(i, SCHEDE.length - 1)]);
  else { disegnaSchede(); salvaInLocale(); }
}
$('schede').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.az === 'nuova') return nuovo();
  const t = SCHEDE.find(x => x.id === b.closest('.scheda').dataset.id);
  if (b.dataset.az === 'chiudi') chiudiScheda(t); else vaiScheda(t);
});
$('schede').addEventListener('auxclick', e => {   // clic con la rotellina: chiude
  const s = e.target.closest('.scheda'); if (e.button === 1 && s) { e.preventDefault(); chiudiScheda(SCHEDE.find(x => x.id === s.dataset.id)); }
});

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
  mostraStatoSalvataggio();
  ridisegnaDaCapo();
  const primaCodice = S.celle.find(c => c.tipo === 'code');
  if (primaCodice) { S.selezionata = primaCodice.id; aggiornaSelezione(); }
  window.scrollTo(0, 0);
}
async function apriFile(f) {
  const nb = await leggiIpynb(f); if (!nb) return;
  if (!VERIFICA) return inNuovaScheda(() => { caricaNotebook(nb, f.name); impostaTitolo(senzaEstensione(f.name)); });
  const ok = await domanda('Aprire questo file?', `Il quaderno sullo schermo viene sostituito da <b>${esc(f.name)}</b>.${S.sporco ? '<br><br><b>Attenzione:</b> ci sono modifiche non salvate.' : ''}`, [['Annulla', false], ['Apri', true, true]]);
  if (!ok) return;
  const reg = caricaNotebook(nb, f.name);
  unisciEventi(reg);
  const di = altroStudente(reg);
  evento('file_aperto', di ? { file: f.name, di } : { file: f.name });
  $('sottotitolo').textContent = S.quaderno;
  dopoApertura(); salvaInLocale(); precarica(S.t);
}
async function nuovo() {
  if (VERIFICA) return;
  const ok = await inNuovaScheda(() => { S.celle = [nuovaCella('code', '')]; impostaTitolo(nomeLibero('Senza titolo')); });
  if (ok) focusEditor(S.celle[0].id);
}
function nomeLibero(base) {   // "Senza titolo", "Senza titolo 2", ...
  const usati = new Set(SCHEDE.map(t => t.titolo));
  if (!usati.has(base)) return base;
  let i = 2; while (usati.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}
async function apriEsempio() {
  chiudiFinestre();
  await inNuovaScheda(caricaEsempio);
}
async function caricaEsempio() {
  try { caricaNotebook(await (await fetch(ESEMPIO)).json(), ''); impostaTitolo(nomeLibero('Benvenuto')); }
  catch (e) { S.celle = [nuovaCella('markdown', '# Il mio quaderno'), nuovaCella('code', '')]; impostaTitolo('Senza titolo'); }
}

/* ===================== avvio: modalità libera ===================== */
async function avviaLibero() {
  $('box-nome-file').hidden = false; $('b-nuovo').hidden = false; $('b-imp').hidden = false;
  const vecchio = await DB.get('libero');
  let ripreso = false;
  try {
    const elenco = vecchio && (vecchio.schede || (vecchio.nb ? [vecchio] : null));   // il formato 1.0 aveva un quaderno solo
    if (elenco && elenco.length) {
      SCHEDE.length = 0;
      for (const v of elenco.slice(0, MAX_SCHEDE)) {
        const t = nuovaScheda(); if (v.id) t.id = v.id;
        S.t = t;
        caricaNotebook(v.nb, v.quaderno);
        t.titolo = v.titolo || 'Senza titolo';
        t.ultimoSalvataggio = v.ultimoSalvataggio || null;
        t.sporco = !!v.sporco;
        SCHEDE.push(t);
      }
      S.t = SCHEDE.find(t => t.id === vecchio.attiva) || SCHEDE[0];
      S.dati = vecchio.dati || {};
      S.fileCaricati = Object.keys(S.dati); disegnaFile();
      if (S.pronto) for (const [n, b] of Object.entries(S.dati)) S.py.FS.writeFile(n, b);
      ripreso = true;
    }
  } catch (e) { console.warn(e); SCHEDE.length = 0; SCHEDE.push(S.t = nuovaScheda()); ripreso = false; }
  if (!ripreso) await caricaEsempio();
  impostaTitolo(S.titolo);
  SCHEDE.forEach(t => t.celle.forEach(c => c.modifica = false));
  abilita();
  disegnaTutto(); disegnaSchede(); mostraStatoSalvataggio();
  if (ripreso) toast(SCHEDE.length > 1 ? `Riaperti i ${SCHEDE.length} quaderni dell'ultima volta.` : 'Riaperto il quaderno dell\'ultima volta.', 'Nuovo', nuovo);
  const primaCodice = S.celle.find(c => c.tipo === 'code');
  if (primaCodice) { S.selezionata = primaCodice.id; aggiornaSelezione(); }
  if (S.pronto) precarica(S.t);
  $('nome-file').addEventListener('input', () => { S.titolo = $('nome-file').value.trim() || 'Senza titolo'; document.title = `${S.titolo} · Pyccolo`; allargaTitolo(); segnaModifica(); disegnaSchede(); });
  $('nome-file').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('nome-file').blur(); } });
  $('nome-file').addEventListener('blur', () => { impostaTitolo($('nome-file').value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim()); disegnaSchede(); });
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
  precarica(S.t);
}

/* ===================== dati: anteprima prima di caricarli ===================== */
const D = { attesa: [], scelto: null, opz: {}, excel: {} };   // attesa: [{nome, bytes}] non ancora dati a Python
const TABELLARI = /\.(csv|tsv|txt|dat)$/i, EXCEL = /\.xlsx?$/i;
const SEPARATORI = [[',', 'virgola ,'], [';', 'punto e virgola ;'], ['\t', 'tabulazione'], ['|', 'barra |']];
const dimensione = n => n < 1024 ? n + ' byte' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',') + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB';
function bytesDi(nome) {
  const a = D.attesa.find(x => x.nome === nome); if (a) return a.bytes;
  if (S.dati[nome]) return S.dati[nome];
  try { return S.py.FS.readFile(nome); } catch (e) { return null; }
}
function decodifica(bytes, cod) {
  const pezzo = bytes.length > 5e6 ? bytes.subarray(0, 5e6) : bytes;
  if (cod === 'latin-1') return new TextDecoder('windows-1252').decode(pezzo);
  return new TextDecoder('utf-8').decode(pezzo).replace(/^﻿/, '');
}
function indovinaCodifica(bytes) {
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.length, 2e6))); return 'utf-8'; }
  catch (e) { return 'latin-1'; }
}
function leggiCsv(testo, sep, max = 21) {   // righe (al massimo max) e quante sono in tutto
  const righe = []; let riga = [], campo = '', virg = false, tot = 0;
  for (let i = 0; i < testo.length; i++) {
    const ch = testo[i];
    if (virg) {
      if (ch === '"') { if (testo[i + 1] === '"') { campo += '"'; i++; } else virg = false; }
      else campo += ch;
    } else if (ch === '"' && campo === '') virg = true;
    else if (ch === sep) { riga.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && testo[i + 1] === '\n') i++;
      riga.push(campo); campo = '';
      if (riga.length > 1 || riga[0] !== '') { tot++; if (righe.length < max) righe.push(riga); }
      riga = [];
    } else campo += ch;
  }
  if (campo !== '' || riga.length) { riga.push(campo); tot++; if (righe.length < max) righe.push(riga); }
  return { righe, tot };
}
function indovinaSeparatore(testo) {
  const prime = testo.split(/\r?\n/).filter(r => r.trim()).slice(0, 30);
  let meglio = ',', punti = -1;
  for (const [s] of SEPARATORI) {
    const conti = prime.map(r => leggiCsv(r, s, 1).righe[0]?.length || 1);
    const primo = conti[0] || 1;
    if (primo < 2) continue;
    const uguali = conti.filter(c => c === primo).length / conti.length;
    const p = uguali * 100 + primo;
    if (p > punti) { punti = p; meglio = s; }
  }
  return meglio;
}
function indovinaDecimale(righe, sep) {
  if (sep === ',') return '.';
  const celle = righe.slice(1).flat();
  const conVirgola = celle.filter(c => /^\s*-?\d{1,3}(\.\d{3})*,\d+\s*$|^\s*-?\d+,\d+\s*$/.test(c)).length;
  const conPunto = celle.filter(c => /^\s*-?\d+\.\d+\s*$/.test(c)).length;
  return conVirgola > conPunto ? ',' : '.';
}
function opzioniCsv(nome) {
  if (!D.opz[nome]) {
    const bytes = bytesDi(nome);
    const cod = indovinaCodifica(bytes);
    const testo = decodifica(bytes, cod);
    const sep = indovinaSeparatore(testo);
    D.opz[nome] = { cod, sep, dec: indovinaDecimale(leggiCsv(testo, sep).righe, sep) };
  }
  return D.opz[nome];
}
const stringaPy = s => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
function codiceLettura(nome) {
  if (EXCEL.test(nome)) {
    const e = D.excel[nome];
    return `df = pd.read_excel(${stringaPy(nome)}${e && e.fogli && e.fogli.length > 1 ? `, sheet_name=${stringaPy(e.foglio)}` : ''})`;
  }
  const o = opzioniCsv(nome), a = [stringaPy(nome)];
  if (o.sep !== ',') a.push(`sep=${o.sep === '\t' ? '"\\t"' : stringaPy(o.sep)}`);
  if (o.dec === ',') a.push('decimal=","');
  if (o.cod === 'latin-1') a.push('encoding="latin-1"');
  return `df = pd.read_csv(${a.join(', ')})`;
}
function tabellaHtml(colonne, righe) {
  return '<div class="tab-anteprima"><table><thead><tr>' + colonne.map(c => `<th>${esc(c)}</th>`).join('') + '</tr></thead><tbody>' +
    righe.map(r => '<tr>' + colonne.map((_, i) => `<td>${esc(r[i] ?? '')}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>';
}
function apriDati(nuovi = [], scegli = null) {
  if (VERIFICA) { if (nuovi.length) caricaDati(nuovi); else $('in-dati').click(); return; }
  apriPannello('velo-dati');
  if (nuovi.length) aggiungiInAttesa(nuovi);
  else { D.scelto = scegli || (D.scelto && bytesDi(D.scelto) ? D.scelto : (D.attesa[0] || {}).nome || S.fileCaricati[0] || null); disegnaDati(); }
}
async function aggiungiInAttesa(files) {
  const ipynb = files.filter(f => /\.ipynb$/i.test(f.name));
  for (const f of files) {
    if (ipynb.includes(f)) continue;
    const bytes = new Uint8Array(await leggiFile(f, false));
    D.attesa = D.attesa.filter(x => x.nome !== f.name).concat([{ nome: f.name, bytes }]);
    delete D.opz[f.name]; delete D.excel[f.name];
    D.scelto = f.name;
  }
  for (const f of ipynb) await apriFile(f);
  if (D.attesa.length) { apriPannello('velo-dati'); disegnaDati(); }
  else if (!$('velo-dati').hidden) disegnaDati();
}
function disegnaDati() {
  const tutti = [...new Set([...D.attesa.map(x => x.nome), ...S.fileCaricati])];
  if (D.scelto && !tutti.includes(D.scelto)) D.scelto = tutti[0] || null;
  $('lista-dati').innerHTML = tutti.map(n => {
    const nuovo = D.attesa.some(x => x.nome === n), b = bytesDi(n);
    return `<button class="fd${n === D.scelto ? ' sel' : ''}${nuovo ? ' nuovo' : ''}" data-nome="${esc(n)}">${esc(n)}<small>${nuovo ? 'da caricare · ' : ''}${b ? dimensione(b.length) : ''}</small></button>`;
  }).join('');
  disegnaAnteprima();
  const inAttesa = D.attesa.length > 0, s = D.scelto, caricato = s && !D.attesa.some(x => x.nome === s);
  const sc = $('scelte-dati'); sc.innerHTML = '';
  const bottone = (testo, fn, cls) => { const b = document.createElement('button'); b.textContent = testo; if (cls) b.className = cls; b.onclick = fn; sc.append(b); return b; };
  if (caricato) {
    bottone('Togliere il file', () => togliFile(s), 'secondario');
    bottone('Scaricare', () => scaricaBlob(new Blob([bytesDi(s)]), s), 'secondario');
  }
  if (inAttesa) {
    bottone('Annullare', () => { D.attesa = []; disegnaDati(); if (!S.fileCaricati.length) chiudiPannello('velo-dati'); });
    bottone(D.attesa.length > 1 ? `Caricare i ${D.attesa.length} file` : 'Caricare', () => confermaDati(false));
    if (s && leggibile(s)) bottone('Caricare e scrivere il codice', () => confermaDati(true), 'primario');
  } else {
    if (s && leggibile(s)) bottone('Scrivere il codice in una cella', () => scriviCodice(s));
    bottone('Chiudere', () => { chiudiPannello('velo-dati'); }, 'primario');
  }
}
const leggibile = n => TABELLARI.test(n) || /\.xlsx$/i.test(n);
async function disegnaAnteprima() {
  const box = $('anteprima-dati'), n = D.scelto;
  if (!n) { box.innerHTML = '<p class="vuoto-dati">Nessun file ancora. Trascinare qui un file di dati (csv, xlsx, txt) o usare «Scegliere i file».</p>'; return; }
  const bytes = bytesDi(n);
  if (!bytes) { box.innerHTML = ''; return; }
  if (TABELLARI.test(n)) {
    const o = opzioniCsv(n);
    const { righe, tot } = leggiCsv(decodifica(bytes, o.cod), o.sep);
    const sel = (id, voci, val) => `<select id="${id}">${voci.map(([v, et]) => `<option value="${esc(v)}"${v === val ? ' selected' : ''}>${esc(et)}</option>`).join('')}</select>`;
    const colonne = righe[0] || [];
    box.innerHTML = `<div class="opz-dati">
        <label>Separatore ${sel('o-sep', SEPARATORI, o.sep)}</label>
        <label>Decimali ${sel('o-dec', [['.', 'punto 1.5'], [',', 'virgola 1,5']], o.dec)}</label>
        <label>Codifica ${sel('o-cod', [['utf-8', 'UTF-8'], ['latin-1', 'Latin-1 (Excel vecchio)']], o.cod)}</label>
      </div>
      <div class="info-dati">${Math.max(0, tot - 1)} righe e ${colonne.length} colonne${tot > 21 ? ' · qui sotto le prime 20' : ''}${colonne.length < 2 ? ' · <b>una colonna sola: forse il separatore è un altro</b>' : ''}</div>
      ${tabellaHtml(colonne, righe.slice(1))}
      <pre class="codice-dati">${esc(codiceLettura(n))}</pre>`;
    for (const [id, k] of [['o-sep', 'sep'], ['o-dec', 'dec'], ['o-cod', 'cod']]) $(id).onchange = e => { o[k] = e.target.value; disegnaAnteprima(); };
  } else if (EXCEL.test(n)) {
    if (/\.xls$/i.test(n)) { box.innerHTML = '<p class="vuoto-dati">I file .xls (Excel molto vecchio) qui non si leggono: aprirlo in Excel e salvarlo come .xlsx o .csv.</p>'; return; }
    const e = D.excel[n];
    if (!e || e.errore || e.inCorso) {
      box.innerHTML = `<p class="vuoto-dati">${e && e.errore ? esc(e.errore) : (S.pronto ? 'Anteprima in preparazione…' : 'L\'anteprima arriva quando Python è pronto…')}</p>`;
      if (!e) anteprimaExcel(n);
      return;
    }
    box.innerHTML = `<div class="opz-dati">${e.fogli.length > 1 ? `<label>Foglio <select id="o-foglio">${e.fogli.map(f => `<option${f === e.foglio ? ' selected' : ''}>${esc(f)}</option>`).join('')}</select></label>` : `<span>Foglio: ${esc(e.foglio)}</span>`}</div>
      <div class="info-dati">${e.totale} righe e ${e.colonne.length} colonne${e.totale > 20 ? ' · qui sotto le prime 20' : ''}</div>
      ${tabellaHtml(e.colonne, e.righe)}
      <pre class="codice-dati">${esc(codiceLettura(n))}</pre>`;
    if ($('o-foglio')) $('o-foglio').onchange = ev => anteprimaExcel(n, ev.target.value);
  } else {
    const testo = new TextDecoder('utf-8').decode(bytes.subarray(0, 4000));
    box.innerHTML = `<div class="info-dati">${dimensione(bytes.length)}${bytes.length > 4000 ? ' · qui sotto l\'inizio' : ''}</div><pre class="testo-dati">${esc(testo)}</pre>`;
  }
}
async function anteprimaExcel(n, foglio = '') {
  D.excel[n] = { inCorso: true };
  if (D.scelto === n) disegnaAnteprima();
  await pythonPronto;
  try {
    await S.py.loadPackage(['pandas'], OPZ_PACCHETTI);
    await installaExtra();
    S.py.FS.writeFile('/tmp/_anteprima.xlsx', bytesDi(n));
    D.excel[n] = JSON.parse(S.py.globals.get('_anteprima_excel')('/tmp/_anteprima.xlsx', foglio));
  } catch (e) {
    console.warn(e);
    D.excel[n] = { errore: 'Questo file Excel non si riesce a leggere.' };
  }
  if (D.scelto === n && !$('velo-dati').hidden) disegnaAnteprima();
}
async function confermaDati(conCodice) {
  const s = D.scelto, lista = D.attesa; D.attesa = [];
  for (const x of lista) await scriviFile(x.nome, x.bytes);
  chiudiPannello('velo-dati');
  if (conCodice && s) scriviCodice(s);
  else toast(lista.length === 1 ? `Caricato ${lista[0].nome}.` : `Caricati ${lista.length} file.`);
}
function scriviCodice(nome) {
  chiudiPannello('velo-dati');
  const conPandas = S.celle.some(c => c.tipo === 'code' && /import\s+pandas/.test(c.sorgente));
  const c = inserisciDopo(S.selezionata, 'code'); if (!c) return;
  c.sorgente = (conPandas ? '' : 'import pandas as pd\n') + codiceLettura(nome) + '\ndf.head()';
  disegnaCorpo(c); focusEditor(c.id, true); segnaModifica();
}
async function togliFile(nome) {
  const ok = await domanda('Togliere il file?', `<b>${esc(nome)}</b> viene tolto dalla cartella di Python. Il file sul computer resta.`, [['Annulla', false], ['Togli', true, true]]);
  if (!ok) return;
  delete S.dati[nome]; delete D.opz[nome]; delete D.excel[nome];
  try { S.py && S.py.FS.unlink(nome); } catch (e) { }
  S.fileCaricati = S.fileCaricati.filter(f => f !== nome);
  disegnaFile(); salvaInLocale(); disegnaDati();
}
$('lista-dati').addEventListener('click', e => { const b = e.target.closest('.fd'); if (b) { D.scelto = b.dataset.nome; disegnaDati(); } });
$('file-bar').addEventListener('click', e => { const b = e.target.closest('button.f'); if (b) apriDati([], b.dataset.nome); });
$('b-scegli-dati').onclick = () => $('in-dati').click();
$('b-chiudi-dati').onclick = () => { if (D.attesa.length) D.attesa = []; chiudiPannello('velo-dati'); };

/* ===================== impostazioni ===================== */
function applicaImpostazioni() {
  const h = document.documentElement;
  h.dataset.tema = IMP.tema === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'scuro' : 'chiaro') : IMP.tema;
  h.dataset.codice = IMP.codice; h.dataset.larghezza = IMP.larghezza;
  impostaAiuti();
  document.querySelectorAll('#velo-imp .segmenti').forEach(g => g.querySelectorAll('button').forEach(b => b.classList.toggle('attivo', String(IMP[g.dataset.imp]) === b.dataset.v)));
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (IMP.tema === 'auto') applicaImpostazioni(); });
async function aggiornaSpazio() {
  let testo = `Python arriva da: ${nomeFonte(FONTE)}.`;
  try {
    const n = (await (await caches.open('pyccolo-python-v1')).keys()).length;
    const st = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
    testo += n ? ` Su questo dispositivo ci sono ${n} file di Python e librerie` + (st ? ` (in tutto Pyccolo occupa ${dimensione(st.usage || 0)}).` : '.') : ' Su questo dispositivo non c\'è ancora niente.';
  } catch (e) { }
  $('spazio').textContent = testo;
}
function apriImpostazioni() { applicaImpostazioni(); aggiornaSpazio(); apriPannello('velo-imp'); }
$('velo-imp').addEventListener('click', e => {
  const b = e.target.closest('.segmenti button'); if (!b) return;
  const k = b.closest('.segmenti').dataset.imp;
  const v = k === 'limite' ? Number(b.dataset.v) : k === 'aiuti' ? b.dataset.v === 'true' : b.dataset.v;
  const prima = IMP[k]; IMP[k] = v; salvaImpostazioni(); applicaImpostazioni();
  if (k === 'fonte' && prima !== v) toast('Vale dalla prossima apertura della pagina.', 'Ricaricare ora', () => location.reload());
});
$('b-scarica-base').onclick = async () => {
  const b = $('b-scarica-base'); b.disabled = true; b.textContent = 'Scarico…';
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
    await pythonPronto;
    await S.py.loadPackage(FONTE === PYODIDE_SITO ? ['numpy', 'pandas', 'matplotlib'] : ['numpy', 'pandas', 'matplotlib', 'micropip'], OPZ_PACCHETTI);
    await installaExtra();
    toast('Fatto: Python, pandas e matplotlib sono su questo dispositivo.');
  } catch (e) { toast('Non riuscito: controllare la connessione.'); }
  b.disabled = false; b.textContent = 'Scaricare ora pandas e matplotlib'; aggiornaSpazio();
};
$('b-libera').onclick = async () => {
  const ok = await domanda('Liberare spazio?', 'Python e le librerie vengono tolti da questo dispositivo: alla prossima apertura si riscaricano. I quaderni restano.', [['Annulla', false], ['Libera', true, true]]);
  if (!ok) return;
  await caches.delete('pyccolo-python-v1'); aggiornaSpazio(); toast('Fatto.');
};
$('b-cancella-tutto').onclick = async () => {
  const ok = await domanda('Cancellare tutti i dati?', 'Su questo dispositivo vengono cancellati i quaderni aperti, i file di dati, le impostazioni, i salvataggi automatici (anche quelli delle verifiche) e Python scaricato. I file .ipynb salvati sul computer restano. Non si può annullare.', [['Annulla', false], ['Cancella tutto', true, true]]);
  if (!ok) return;
  S.attivo = false;
  try { localStorage.clear(); } catch (e) { }
  try { for (const k of await caches.keys()) await caches.delete(k); } catch (e) { }
  await new Promise(r => { const q = indexedDB.deleteDatabase('pyccolo'); q.onsuccess = q.onerror = q.onblocked = r; });
  location.reload();
};
$('b-chiudi-imp').onclick = () => chiudiPannello('velo-imp');

/* ===================== pulsanti, file, trascinamento ===================== */
$('in-ipynb').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  if ($('in-ipynb').dataset.dove === 'inizio') { $('in-ipynb').dataset.dove = ''; await scegliFileIniziale(files[0]); return; }
  for (const f of VERIFICA ? files.slice(0, 1) : files) await apriFile(f);
});
async function caricaDati(files) {   // verifica: senza anteprima
  if (!files.length) return;
  for (const f of files) await scriviFile(f.name, new Uint8Array(await leggiFile(f, false)));
  toast(files.length === 1 ? `Caricato ${files[0].name}.` : `Caricati ${files.length} file.`);
}
$('in-dati').addEventListener('change', async e => { const files = [...e.target.files]; e.target.value = ''; if (VERIFICA) await caricaDati(files); else await aggiungiInAttesa(files); });

let contaTrascina = 0;
document.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files') && S.attivo) { contaTrascina++; $('trascina').hidden = false; } });
document.addEventListener('dragleave', () => { if (--contaTrascina <= 0) { contaTrascina = 0; $('trascina').hidden = true; } });
document.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
document.addEventListener('drop', async e => {
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault(); contaTrascina = 0; $('trascina').hidden = true;
  if (!S.attivo) return;
  const files = [...e.dataTransfer.files];
  if (!VERIFICA) return aggiungiInAttesa(files);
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
$('b-dati').onclick = () => apriDati();
$('b-apri').onclick = () => { $('in-ipynb').dataset.dove = ''; $('in-ipynb').multiple = !VERIFICA; $('in-ipynb').click(); };
$('b-aiuto').onclick = () => apriPannello('velo-aiuto');
$('b-chiudi-aiuto').onclick = () => chiudiPannello('velo-aiuto');
$('b-capito').onclick = () => chiudiPannello('velo-aiuto');
$('b-esempio').onclick = apriEsempio;
$('b-imp').onclick = apriImpostazioni;
$('b-tema').onclick = () => {
  IMP.tema = document.documentElement.dataset.tema === 'scuro' ? 'chiaro' : 'scuro';
  salvaImpostazioni(); applicaImpostazioni();
};
$('versione').textContent = 'Pyccolo ' + VERSIONE;
$('versione-imp').textContent = 'Pyccolo ' + VERSIONE;

avviaPython().catch(erroreAvvio);
if (VERIFICA) preparaVerifica(); else avviaLibero();

// per le prove automatiche
window.NB = { S, SCHEDE, serializza, salva, accoda, eseguiTutto, caricaNotebook, ridisegnaDaCapo, pythonPronto, nomeFile, apriFile, caricaDati, aggiungiInAttesa, vaiScheda, chiudiScheda, nuovo, IMP, magie, fonte: () => FONTE };
