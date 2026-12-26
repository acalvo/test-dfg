/*
 * Tema claro u oscuro. Se carga en el <head>, antes de pintar la página, para que
 * no haya un destello blanco al abrirla en oscuro. En ES5, como app.js.
 *
 * Sin elección guardada se sigue el tema del sistema (y sus cambios en vivo). El
 * interruptor de la barra superior fuerza el otro tema en este dispositivo; al
 * volver al que tiene el sistema se borra la elección y se sigue otra vez al sistema.
 */
(function () {
  'use strict';

  var KEY = 'tdfg:theme';
  var root = document.documentElement;
  var query = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var forced = read(); // 'light', 'dark' o null (el del sistema)

  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY));
      return v === 'light' || v === 'dark' ? v : null;
    } catch (e) { return null; }
  }

  function save() {
    try {
      if (forced) { localStorage.setItem(KEY, JSON.stringify(forced)); } else { localStorage.removeItem(KEY); }
    } catch (e) { /* modo privado: vale hasta recargar */ }
  }

  function system() { return query && query.matches ? 'dark' : 'light'; }
  function current() { return forced || system(); }

  function apply() {
    var dark = current() === 'dark';
    if (dark) { root.classList.add('theme-dark'); } else { root.classList.remove('theme-dark'); }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) { meta.setAttribute('content', dark ? '#1b212b' : '#ffffff'); }
    var btn = document.getElementById('themeSwitch');
    if (btn) {
      btn.setAttribute('aria-checked', dark ? 'true' : 'false');
      btn.setAttribute('title', (dark ? 'Cambiar al tema claro' : 'Cambiar al tema oscuro') +
        (forced ? '' : ' (ahora, el del sistema)'));
    }
  }

  function toggle() {
    var next = current() === 'dark' ? 'light' : 'dark';
    forced = next === system() ? null : next;
    save();
    apply();
  }

  apply();
  if (query) {
    // Safari anterior al 14 solo tiene addListener
    if (query.addEventListener) { query.addEventListener('change', apply); } else { query.addListener(apply); }
  }
  // Cambio hecho en otra pestaña
  window.addEventListener('storage', function (ev) {
    if (ev.key === KEY || ev.key === null) { forced = read(); apply(); }
  });
  document.addEventListener('DOMContentLoaded', function () {
    document.getElementById('themeSwitch').addEventListener('click', toggle);
    apply();
  });
})();
