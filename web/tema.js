// Prima del disegno della pagina: tema, dimensione del codice, larghezza e modalità (libera o verifica).
(function () {
  var imp = {};
  try { imp = JSON.parse(localStorage.getItem('pyccolo:impostazioni') || '{}') || {}; } catch (e) { }
  var t = imp.tema;
  if (!t) { try { t = localStorage.getItem('pyccolo:tema'); } catch (e) { } }
  if (t !== 'chiaro' && t !== 'scuro') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'scuro' : 'chiaro';
  var h = document.documentElement;
  h.dataset.tema = t;
  h.dataset.codice = imp.codice || 'normale';
  h.dataset.larghezza = imp.larghezza || 'normale';
  h.dataset.modo = /^\/verifica(\/|\.html)?$/.test(location.pathname) ? 'verifica' : 'libero';
})();
