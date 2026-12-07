// Prima del disegno della pagina: tema (chiaro o scuro) e modalità (libera o verifica).
(function () {
  var t = null;
  try { t = localStorage.getItem('pyccolo:tema'); } catch (e) { }
  if (t !== 'chiaro' && t !== 'scuro') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'scuro' : 'chiaro';
  document.documentElement.dataset.tema = t;
  document.documentElement.dataset.modo = /^\/verifica(\/|\.html)?$/.test(location.pathname) ? 'verifica' : 'libero';
})();
