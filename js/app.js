/*
 * Test DFG — aplicación de tests.
 *
 * Escrito en ES5 para que funcione en navegadores antiguos: sin let/const, funciones
 * flecha, plantillas, clases, fetch ni módulos. Usa XMLHttpRequest y Promise
 * (disponible desde iOS 8).
 *
 * Las preguntas NO están en este repositorio: se leen de una hoja de cálculo de
 * Google compartida solo con las cuentas autorizadas. El inicio de sesión es el
 * flujo OAuth 2.0 de Google por redirección (no requiere librerías de Google).
 */
(function () {
  'use strict';

  var CFG = window.CONFIG || {};
  var SCOPES = 'openid email https://www.googleapis.com/auth/spreadsheets';
  var AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
  var USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
  var REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
  var SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
  var BANK_SHEET = 'preguntas';
  var FAIL_SHEET = 'falladas';
  var BANK_HEADER = ['id', 'carpeta', 'test', 'orden', 'tipo', 'num', 'texto', 'opciones', 'respuesta', 'explicacion', 'explicaciones'];
  var FAIL_HEADER = ['email', 'id', 'carpeta', 'test', 'num', 'estado', 'veces', 'primera', 'ultima', 'pregunta'];
  var ANS_SHEET = 'respuestas';
  var ANS_HEADER = ['email', 'id', 'fecha', 'resultado'];
  var NOTE_SHEET = 'anotaciones';
  var NOTE_HEADER = ['email', 'id', 'fecha', 'texto'];
  var NOTE_MAX = 20000; // una celda de Google Sheets admite 50 000 caracteres
  var MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];
  // Modo demostración solo en local: http://localhost:8000/?demo (lee build/preguntas.json)
  var DEMO = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /[?&]demo\b/.test(location.search);

  var state = {
    user: null,      // {email, name}
    bank: null,      // banco de preguntas construido desde la hoja
    loadError: '',
    session: null,   // test o repaso en curso
    failedKeep: [],  // falladas quitadas en esta visita (siguen visibles para poder deshacer)
    charts: [],      // gráficos de la página actual (se redibujan al cambiar el ancho)
    routed: false    // ya se ha mostrado la primera página (para recuperar la posición al recargar)
  };

  /* =====================================================================
   * Utilidades
   * ===================================================================== */

  function $(id) { return document.getElementById(id); }

  function each(list, fn) {
    for (var i = 0; i < list.length; i++) { fn(list[i], i); }
  }

  function closestAttr(node, attr) {
    while (node && node !== document) {
      if (node.getAttribute && node.getAttribute(attr) !== null) { return node; }
      node = node.parentNode;
    }
    return null;
  }

  function hasClass(node, cls) {
    return (' ' + node.className + ' ').indexOf(' ' + cls + ' ') >= 0;
  }

  function setClass(node, cls, on) {
    if (on) { node.classList.add(cls); } else { node.classList.remove(cls); }
  }

  // Crea un elemento DOM. Todo el texto se inserta como texto (nunca HTML).
  function el(tag, attrs, kids) {
    var node = document.createElement(tag);
    var k;
    if (attrs) {
      for (k in attrs) {
        if (!attrs.hasOwnProperty(k) || attrs[k] === null || attrs[k] === undefined || attrs[k] === false) { continue; }
        if (k === 'class') { node.className = attrs[k]; }
        else if (k === 'text') { node.textContent = attrs[k]; }
        else { node.setAttribute(k, attrs[k] === true ? '' : attrs[k]); }
      }
    }
    if (kids !== undefined && kids !== null) {
      if (Object.prototype.toString.call(kids) !== '[object Array]') { kids = [kids]; }
      each(kids, function (kid) {
        if (kid === null || kid === undefined || kid === false) { return; }
        node.appendChild(typeof kid === 'object' ? kid : document.createTextNode(String(kid)));
      });
    }
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) { node.removeChild(node.firstChild); }
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function nowStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1] : (s || '');
  }

  function parseDay(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }

  function dayKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

  function today() { var t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); }

  function shortDay(d) { return d.getDate() + ' ' + MONTHS_SHORT[d.getMonth()]; }

  // "hoy", "ayer", "hace 5 días"
  function agoText(s) {
    var d = parseDay(s);
    if (!d) { return ''; }
    var n = Math.round((today() - d) / 86400000);
    if (n <= 0) { return 'hoy'; }
    if (n === 1) { return 'ayer'; }
    return 'hace ' + n + ' días';
  }

  function pct(v, total) { return total ? v * 100 / total : 0; }

  function enc(s) { return encodeURIComponent(s); }

  function toQuery(obj) {
    var out = [];
    for (var k in obj) {
      if (obj.hasOwnProperty(k)) { out.push(enc(k) + '=' + enc(obj[k])); }
    }
    return out.join('&');
  }

  function parseQuery(str) {
    var out = {};
    each(str.split('&'), function (part) {
      if (!part) { return; }
      var i = part.indexOf('=');
      var k = i < 0 ? part : part.slice(0, i);
      var v = i < 0 ? '' : part.slice(i + 1);
      try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { /* ignorar */ }
    });
    return out;
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function randomToken() {
    var s = '';
    try {
      var a = new Uint8Array(16);
      window.crypto.getRandomValues(a);
      for (var i = 0; i < a.length; i++) { s += (a[i] < 16 ? '0' : '') + a[i].toString(16); }
    } catch (e) {
      for (var j = 0; j < 4; j++) { s += Math.random().toString(36).slice(2); }
    }
    return s;
  }

  /* ---------- almacenamiento local (iOS en modo privado lanza excepciones) ---------- */

  var memStore = {};
  function storeGet(kind, key, def) {
    var full = 'tdfg:' + key;
    try {
      var v = window[kind].getItem(full);
      if (v !== null) { return JSON.parse(v); }
    } catch (e) { /* ignorar */ }
    return memStore.hasOwnProperty(kind + full) ? memStore[kind + full] : def;
  }
  function storeSet(kind, key, val) {
    var full = 'tdfg:' + key;
    memStore[kind + full] = val;
    try { window[kind].setItem(full, JSON.stringify(val)); } catch (e) { /* sin espacio o modo privado */ }
  }
  function storeDel(kind, key) {
    var full = 'tdfg:' + key;
    delete memStore[kind + full];
    try { window[kind].removeItem(full); } catch (e) { /* ignorar */ }
  }
  function lsGet(k, d) { return storeGet('localStorage', k, d); }
  function lsSet(k, v) { storeSet('localStorage', k, v); }
  function lsDel(k) { storeDel('localStorage', k); }
  function ssGet(k, d) { return storeGet('sessionStorage', k, d); }
  function ssSet(k, v) { storeSet('sessionStorage', k, v); }
  function ssDel(k) { storeDel('sessionStorage', k); }

  /* ---------- copia del banco de preguntas en IndexedDB (no cabe en sessionStorage) ----------
   * Solo la usan las recargas: cada pestaña guarda en sessionStorage cuándo descargó el banco,
   * y una pestaña nueva, que no tiene esa marca, lo descarga otra vez. Así las correcciones de
   * la hoja llegan al abrir la web. Si IndexedDB falla, se descarga siempre. */

  var BankCache = {
    // Ejecuta fn(almacén) en una transacción. Se resuelve con el resultado de la petición que devuelve fn.
    run: function (mode, fn) {
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () { reject(new Error('IndexedDB no responde')); }, 4000);
        function fail() { clearTimeout(timer); reject(new Error('IndexedDB no disponible')); }
        var open = window.indexedDB.open('tdfg', 1); // si no existe, la excepción rechaza la promesa
        open.onupgradeneeded = function () { open.result.createObjectStore('bank'); };
        open.onerror = fail;
        open.onsuccess = function () {
          var db = open.result;
          try {
            var tx = db.transaction('bank', mode);
            var req = fn(tx.objectStore('bank'));
            tx.oncomplete = function () { clearTimeout(timer); db.close(); resolve(req.result); };
            tx.onabort = function () { db.close(); fail(); };
          } catch (e) { db.close(); fail(); }
        };
      });
    },

    // Filas guardadas, o null si hay que descargarlas
    get: function (id) {
      var at = ssGet('bankAt:' + id, 0);
      if (!at) { return Promise.resolve(null); }
      return BankCache.run('readonly', function (st) { return st.get(id); }).then(function (e) {
        // otra pestaña puede haber guardado una copia más reciente: también vale
        return e && e.at >= at && e.rows && e.rows.length ? e.rows : null;
      }).then(null, function () { return null; });
    },

    put: function (id, rows) {
      var at = Date.now();
      BankCache.run('readwrite', function (st) { return st.put({ at: at, rows: rows }, id); }).then(function () {
        ssSet('bankAt:' + id, at);
      }, function () { /* sin copia: la próxima recarga lo descarga */ });
    },

    // La pestaña vuelve a descargar el banco en la próxima recarga
    expire: function (id) { ssDel('bankAt:' + id); },

    // Borra las preguntas del dispositivo (al salir)
    clear: function () {
      BankCache.run('readwrite', function (st) { return st.clear(); }).then(null, function () { /* ignorar */ });
    }
  };

  /* ---------- peticiones HTTP ---------- */

  function xhr(method, url, body, token) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open(method, url, true);
      if (token) { x.setRequestHeader('Authorization', 'Bearer ' + token); }
      if (body !== undefined && body !== null) { x.setRequestHeader('Content-Type', 'application/json'); }
      x.onload = function () {
        var data = null;
        try { data = x.responseText ? JSON.parse(x.responseText) : null; } catch (e) { data = null; }
        if (x.status >= 200 && x.status < 300) { resolve(data); return; }
        var msg = 'Error HTTP ' + x.status;
        if (data && data.error) {
          msg = typeof data.error === 'string' ? (data.error_description || data.error) : (data.error.message || msg);
        }
        reject({ status: x.status, message: msg });
      };
      x.onerror = function () { reject({ status: 0, message: 'No hay conexión con el servidor' }); };
      x.send(body !== undefined && body !== null ? JSON.stringify(body) : null);
    });
  }

  var NEVER = { then: function () { return NEVER; } }; // promesa que nunca se resuelve (redirección en curso)

  /* =====================================================================
   * Autenticación con Google (OAuth 2.0, flujo implícito por redirección)
   * ===================================================================== */

  var Auth = {
    redirectUri: function () {
      return location.protocol + '//' + location.host + location.pathname.replace(/index\.html$/, '');
    },

    // silent=true intenta renovar la sesión sin mostrar nada (prompt=none)
    // forceConsent=true vuelve a mostrar la pantalla de permisos de Google
    start: function (silent, forceChooser, forceConsent) {
      if (silent && Date.now() - lsGet('silentAt', 0) < 30000) { silent = false; } // evita bucles
      if (silent) { lsSet('silentAt', Date.now()); }
      var st = randomToken();
      lsSet('oauthState', st);
      var h = location.hash;
      if (h && h.length > 1 && !/access_token=|error=/.test(h)) { lsSet('returnTo', h); }
      var p = {
        client_id: CFG.GOOGLE_CLIENT_ID,
        redirect_uri: Auth.redirectUri(),
        response_type: 'token',
        scope: SCOPES,
        state: st,
        include_granted_scopes: 'true'
      };
      if (silent) { p.prompt = 'none'; }
      else if (forceConsent) { p.prompt = 'consent'; }
      else if (forceChooser) { p.prompt = 'select_account'; }
      var hint = lsGet('email', '');
      if (hint && !forceChooser) { p.login_hint = hint; }
      saveScroll();
      location.href = AUTH_URL + '?' + toQuery(p);
      return NEVER;
    },

    // Procesa la vuelta desde Google (#access_token=... o #error=...)
    handleRedirect: function () {
      var h = location.hash.replace(/^#/, '');
      if (!/(^|&)(access_token|error)=/.test(h)) { return null; }
      var p = parseQuery(h);
      var expected = lsGet('oauthState', '');
      var back = lsGet('returnTo', '#/');
      lsDel('oauthState');
      lsDel('returnTo');
      history.replaceState(null, document.title, location.pathname + location.search + back);
      if (!expected || p.state !== expected) { return { error: 'state' }; }
      if (p.error) { return { error: p.error }; }
      var secs = parseInt(p.expires_in, 10) || 3600;
      lsSet('token', { v: p.access_token, exp: Date.now() + secs * 1000, scope: p.scope || '' });
      lsDel('silentAt');
      return { ok: true };
    },

    token: function () {
      var t = lsGet('token', null);
      if (!t || !t.v || Date.now() > t.exp - 60000) { return null; }
      return t.v;
    },

    // Google permite desmarcar permisos en su pantalla de consentimiento: comprueba
    // que se ha concedido el de Hojas de cálculo (si Google no lo indica, se asume que sí).
    hasSheetsScope: function () {
      var t = lsGet('token', null);
      if (!t || !t.scope) { return true; }
      return /(^|\s)https:\/\/www\.googleapis\.com\/auth\/spreadsheets(\s|$)/.test(t.scope);
    },

    clear: function () {
      lsDel('token');
      lsDel('user');
    }
  };

  // Llamada autenticada a las APIs de Google. Si el token ha caducado renueva la
  // sesión (redirección); las respuestas y fallos pendientes están guardados localmente.
  function api(method, url, body) {
    var tok = Auth.token();
    if (!tok) { return Auth.start(true); }
    return xhr(method, url, body, tok).then(null, function (err) {
      if (err.status === 401) {
        Auth.clear();
        return Auth.start(true);
      }
      if (err.status === 403 && /insufficient authentication scopes|insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(err.message)) {
        showScreen('scope');
        return NEVER;
      }
      throw err;
    });
  }

  // SHA-256 en ES5 puro (los navegadores antiguos no tienen una implementación utilizable). Devuelve hex.
  function sha256(str) {
    var K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var bytes = unescape(encodeURIComponent(str)); // UTF-8
    var len = bytes.length;
    var words = [];
    var i, j;
    for (i = 0; i < len; i++) { words[i >> 2] |= (bytes.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8); }
    words[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
    var nWords = (((len + 8) >> 6) + 1) * 16;
    for (i = 0; i < nWords; i++) { words[i] = words[i] | 0; }
    words[nWords - 1] = len * 8;
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    var w = [];
    for (i = 0; i < nWords; i += 16) {
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (j = 0; j < 64; j++) {
        if (j < 16) { w[j] = words[i + j]; }
        else {
          var s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
          var s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
          w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
        }
        var t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0;
        var t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = '';
    for (i = 0; i < 8; i++) { out += ('00000000' + (H[i] >>> 0).toString(16)).slice(-8); }
    return out;
  }

  function isAllowed(email) {
    email = String(email || '').trim().toLowerCase();
    if (!email) { return false; }
    var hash = sha256(email);
    var hashes = CFG.ALLOWED_EMAIL_HASHES || [];
    var plain = CFG.ALLOWED_EMAILS || [];
    var i;
    for (i = 0; i < hashes.length; i++) {
      if (String(hashes[i]).toLowerCase() === hash) { return true; }
    }
    for (i = 0; i < plain.length; i++) {
      if (String(plain[i]).toLowerCase() === email) { return true; }
    }
    return false;
  }

  function loadUser() {
    var tok = lsGet('token', null);
    var cached = lsGet('user', null);
    if (cached && tok && cached.tk === tok.v.slice(-16)) { return Promise.resolve(cached); }
    return api('GET', USERINFO_URL).then(function (u) {
      var user = {
        email: String(u.email || '').toLowerCase(),
        verified: u.email_verified !== false,
        name: u.given_name || u.name || '',
        tk: tok.v.slice(-16)
      };
      lsSet('user', user);
      lsSet('email', user.email);
      return user;
    });
  }

  /* =====================================================================
   * Banco de preguntas
   * ===================================================================== */

  function sheetId() {
    return lsGet('sheetIdLocal', '') || CFG.SPREADSHEET_ID || '';
  }

  function valuesUrl(id, range) {
    return SHEETS_API + '/' + enc(id) + '/values/' + enc(range);
  }

  // Filas (objetos) del fichero build/preguntas.json -> filas de la hoja (arrays)
  function jsonToRows(json) {
    if (!json || Object.prototype.toString.call(json.rows) !== '[object Array]') {
      throw new Error('El fichero no tiene el formato esperado (falta "rows").');
    }
    var out = [];
    each(json.rows, function (r) {
      var vals = [r.id, r.path, r.test, r.order, r.type, r.n, r.text, r.options, r.answer, r.explanation, r.explanations];
      out.push(vals.map(function (v) { return v === null || v === undefined ? '' : v; }));
    });
    return out;
  }

  function parseOptions(text) {
    var opts = [];
    each(String(text || '').split('\n'), function (line) {
      var m = /^\s*([a-zA-Z])\s*\)\s*([\s\S]*)$/.exec(line);
      if (m) { opts.push({ letter: m[1].toLowerCase(), text: m[2].trim() }); }
      else if (opts.length && line.trim()) { opts[opts.length - 1].text += ' ' + line.trim(); }
    });
    return opts;
  }

  // Explicación de cada opción: una línea por opción, "a) texto" (columna explicaciones)
  function parseOptionNotes(text) {
    var notes = {};
    each(parseOptions(text), function (o) { if (o.text) { notes[o.letter] = o.text; } });
    return notes;
  }

  function newFolder(name, path) {
    return { name: name, path: path, folders: [], tests: [], qCount: 0, testCount: 0 };
  }

  function folderFor(bank, path) {
    if (bank.folders.hasOwnProperty(path)) { return bank.folders[path]; }
    var idx = path.lastIndexOf('/');
    var parent = idx < 0 ? bank.root : folderFor(bank, path.slice(0, idx));
    var f = newFolder(idx < 0 ? path : path.slice(idx + 1), path);
    parent.folders.push(f);
    bank.folders[path] = f;
    return f;
  }

  function buildBank(rows) {
    var groups = [];
    var byKey = {};
    each(rows || [], function (r, i) {
      function c(k) { var v = r[k]; return v === null || v === undefined ? '' : String(v); }
      var rec = {
        id: c(0).trim(), path: c(1).trim().replace(/^\/+|\/+$/g, ''), test: c(2).trim(),
        order: parseFloat(c(3)) || 0, type: c(4).trim().toLowerCase(), n: c(5).trim(),
        text: c(6).trim(), options: c(7), answer: c(8).trim(), explanation: c(9).trim(), explanations: c(10), idx: i
      };
      if (!rec.test || !rec.type) { return; }
      var key = rec.path + '\u0001' + rec.test;
      var g = byKey[key];
      if (!g) { g = byKey[key] = { path: rec.path, name: rec.test, recs: [] }; groups.push(g); }
      g.recs.push(rec);
    });

    var bank = { root: newFolder('', ''), folders: {}, tests: {}, testList: [], questions: {}, qList: [] };
    bank.folders[''] = bank.root;

    each(groups, function (g) {
      g.recs.sort(function (a, b) { return (a.order - b.order) || (a.idx - b.idx); });
      var t = { id: '', path: g.path, name: g.name, title: '', subtitle: '', items: [], questions: [] };
      var ctx = [];
      each(g.recs, function (r) {
        if (r.type === 'titulo') {
          t.id = t.id || r.id;
          t.title = r.text;
          t.subtitle = String(r.options || '').trim();
        } else if (r.type === 'contexto') {
          var cItem = { kind: 'ctx', id: r.id, text: r.text };
          t.items.push(cItem);
          // un bloque que empieza por «Supongamos» amplía el supuesto anterior;
          // cualquier otro empieza un supuesto nuevo y sustituye a los anteriores
          ctx = /^supongamos\b/i.test(r.text) ? ctx.concat([cItem]) : [cItem];
        } else if (r.type === 'pregunta') {
          if (!r.id || bank.questions.hasOwnProperty(r.id)) { return; }
          var ans = r.answer.toLowerCase();
          var opts = parseOptions(r.options);
          var valid = false;
          each(opts, function (o) { if (o.letter === ans) { valid = true; } });
          var q = {
            kind: 'q', id: r.id, n: r.n, text: r.text, options: opts,
            answer: valid ? ans : null, explanation: r.explanation, optExpl: parseOptionNotes(r.explanations), test: t, ctx: ctx,
            idx: bank.qList.length
          };
          q.label = /^r/i.test(q.n) ? 'Reserva' : 'Pregunta ' + q.n;
          t.items.push(q);
          t.questions.push(q);
          bank.questions[q.id] = q;
          bank.qList.push(q);
        }
      });
      if (!t.id) { t.id = ((g.recs[0] && g.recs[0].id) || '').split('-')[0] || ('t' + bank.testList.length); }
      while (bank.tests.hasOwnProperty(t.id)) { t.id += '_'; }
      bank.tests[t.id] = t;
      bank.testList.push(t);
      var f = folderFor(bank, t.path);
      f.tests.push(t);
      // contadores acumulados en las carpetas
      var p = t.path;
      while (true) {
        var fo = bank.folders[p];
        fo.qCount += t.questions.length;
        fo.testCount += 1;
        if (p === '') { break; }
        var cut = p.lastIndexOf('/');
        p = cut < 0 ? '' : p.slice(0, cut);
      }
    });
    return bank;
  }

  /* =====================================================================
   * Preguntas falladas (hoja "falladas")
   *
   * Columnas: email | id | carpeta | test | num | estado | veces | primera | ultima | pregunta
   * Las filas nunca se borran: "dominada" marca las quitadas de la lista, así los
   * números de fila no cambian aunque las dos personas escriban a la vez.
   * Los cambios se guardan primero en una cola local y luego se envían a la hoja.
   * ===================================================================== */

  var Failed = {
    map: {},          // id -> {row, estado, veces, primera, ultima}

    pendingKey: function () { return 'pending:' + (state.user ? state.user.email : ''); },

    load: function (rows, email) {
      var map = {};
      each(rows || [], function (r, i) {
        if (String(r[0] || '').toLowerCase() !== email) { return; }
        var id = String(r[1] || '');
        if (!id || map.hasOwnProperty(id)) { return; }
        map[id] = {
          row: DEMO ? null : i + 2,
          estado: String(r[5] || 'activa'),
          veces: isNaN(parseInt(r[6], 10)) ? 1 : parseInt(r[6], 10),
          primera: String(r[7] || ''),
          ultima: String(r[8] || '')
        };
      });
      Failed.map = map;
      // aplica los cambios que quedaron sin enviar (p. ej. por una renovación de sesión)
      each(lsGet(Failed.pendingKey(), []), function (op) { Failed.apply(op); });
    },

    apply: function (op) {
      var e = Failed.map[op.id];
      if (op.t === 'fail') {
        if (!e) { e = Failed.map[op.id] = { row: null, estado: 'activa', veces: 0, primera: op.at, ultima: op.at }; }
        e.veces += 1;
        e.ultima = op.at;
        e.estado = 'activa';
      } else if (op.t === 'add') {
        // acertada, pero la persona quiere repasarla: entra en la lista sin contar como fallo
        if (!e) { e = Failed.map[op.id] = { row: null, estado: 'activa', veces: 0, primera: op.at, ultima: op.at }; }
        e.estado = 'activa';
      } else if (e && op.t === 'master') {
        e.estado = 'dominada';
      } else if (e && op.t === 'restore') {
        e.estado = 'activa';
      }
    },

    push: function (t, id) {
      var op = { t: t, id: id, at: nowStr() };
      Failed.apply(op);
      var key = Failed.pendingKey();
      var list = lsGet(key, []);
      list.push(op);
      lsSet(key, list);
      updateBadges();
    },

    fail: function (id) { Failed.push('fail', id); },
    add: function (id) { Failed.push('add', id); },
    master: function (id) { Failed.push('master', id); },
    restore: function (id) { Failed.push('restore', id); },

    isActive: function (id) {
      var e = Failed.map[id];
      return !!(e && e.estado === 'activa');
    },

    activeQuestions: function () {
      var out = [];
      if (!state.bank) { return out; }
      each(state.bank.qList, function (q) { if (Failed.isActive(q.id)) { out.push(q); } });
      return out;
    },

    rowValues: function (id) {
      var e = Failed.map[id];
      var q = state.bank && state.bank.questions[id];
      var snippet = q ? q.text.slice(0, 140) : '';
      return [state.user.email, id, q ? q.test.path : '', q ? q.test.name : '', q ? q.n : '',
        e.estado, e.veces, e.primera, e.ultima, snippet];
    },

    // Envía la cola de cambios a la hoja (la llama syncAll)
    send: function () {
      var key = Failed.pendingKey();
      var ops = lsGet(key, []);
      if (!ops.length) { return Promise.resolve(); }
      var finish = function () { lsSet(key, lsGet(key, []).slice(ops.length)); };
      if (DEMO) { Failed.saveDemo(); finish(); return Promise.resolve(); }

      var seen = {};
      var updates = [];
      var appends = [];
      var appendIds = [];
      each(ops, function (op) {
        if (seen[op.id] || !Failed.map[op.id]) { return; }
        seen[op.id] = true;
        var e = Failed.map[op.id];
        var vals = Failed.rowValues(op.id);
        if (e.row) { updates.push({ range: FAIL_SHEET + '!A' + e.row + ':J' + e.row, values: [vals] }); }
        else { appends.push(vals); appendIds.push(op.id); }
      });

      var id = sheetId();
      var p = Promise.resolve();
      if (updates.length) {
        p = p.then(function () {
          return api('POST', SHEETS_API + '/' + enc(id) + '/values:batchUpdate',
            { valueInputOption: 'RAW', data: updates });
        });
      }
      if (appends.length) {
        p = p.then(function () {
          return api('POST', valuesUrl(id, FAIL_SHEET + '!A:J') +
            ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { values: appends });
        }).then(function (res) {
          var range = (res && res.updates && res.updates.updatedRange) || '';
          var m = /![A-Z]+(\d+)/.exec(range);
          if (m) {
            var start = parseInt(m[1], 10);
            each(appendIds, function (qid, i) { Failed.map[qid].row = start + i; });
          }
        });
      }
      return p.then(finish);
    },

    saveDemo: function () {
      var rows = [];
      for (var id in Failed.map) {
        if (Failed.map.hasOwnProperty(id)) { rows.push(Failed.rowValues(id)); }
      }
      lsSet('demoFailed', rows);
    }
  };

  /* =====================================================================
   * Registro de respuestas (hoja "respuestas")
   *
   * Columnas: email | id | fecha | resultado (acierto / fallo)
   * Una fila por pregunta corregida, solo se añaden filas (nunca se modifican).
   * Las preguntas sin contestar y las anuladas no se registran.
   * ===================================================================== */

  var Answers = {
    log: [],          // [{id, at, ok}] de la persona, en el orden de la hoja
    byId: {},         // id -> {ok, ko, last, lastOk}
    missingSheet: false,

    pendingKey: function () { return 'pendingAns:' + (state.user ? state.user.email : ''); },

    load: function (rows, email) {
      Answers.log = [];
      Answers.byId = {};
      each(rows || [], function (r) {
        if (String(r[0] || '').toLowerCase() !== email) { return; }
        var res = String(r[3] || '');
        var op = { id: String(r[1] || ''), at: String(r[2] || ''), ok: res === 'acierto' };
        if (op.id && op.at && (res === 'acierto' || res === 'fallo')) { Answers.apply(op); }
      });
      each(lsGet(Answers.pendingKey(), []), function (op) { Answers.apply(op); });
    },

    apply: function (op) {
      Answers.log.push(op);
      var h = Answers.byId[op.id];
      if (!h) { h = Answers.byId[op.id] = { ok: 0, ko: 0, last: '', lastOk: false }; }
      if (op.ok) { h.ok++; } else { h.ko++; }
      if (op.at >= h.last) { h.last = op.at; h.lastOk = op.ok; }
    },

    record: function (id, ok) {
      var op = { id: id, at: nowStr(), ok: ok };
      Answers.apply(op);
      var key = Answers.pendingKey();
      var list = lsGet(key, []);
      list.push(op);
      lsSet(key, list);
    },

    // El registro ordenado por fecha (dos dispositivos pueden intercalar filas)
    sorted: function () {
      var a = Answers.log.map(function (e, i) { return { e: e, i: i }; });
      a.sort(function (x, y) { return x.e.at < y.e.at ? -1 : (x.e.at > y.e.at ? 1 : x.i - y.i); });
      return a.map(function (x) { return x.e; });
    },

    send: function () {
      var key = Answers.pendingKey();
      var ops = lsGet(key, []);
      if (!ops.length) { return Promise.resolve(); }
      var rows = ops.map(function (op) { return [state.user.email, op.id, op.at, op.ok ? 'acierto' : 'fallo']; });
      var finish = function () { lsSet(key, lsGet(key, []).slice(ops.length)); };
      if (DEMO) {
        lsSet('demoAnswers', lsGet('demoAnswers', []).concat(rows));
        finish();
        return Promise.resolve();
      }
      return appendRows(Answers, ANS_SHEET, ANS_HEADER, rows).then(finish);
    }
  };

  /* =====================================================================
   * Anotaciones (hoja "anotaciones")
   *
   * Columnas: email | id | fecha | texto
   * Cada vez que se guarda una anotación se añade una fila (nunca se modifican): vale la
   * más reciente de cada pregunta. Una fila con el texto vacío la borra.
   * ===================================================================== */

  var Notes = {
    map: {},          // id -> {text, at}
    missingSheet: false,

    pendingKey: function () { return 'pendingNotes:' + (state.user ? state.user.email : ''); },

    load: function (rows, email) {
      Notes.map = {};
      each(rows || [], function (r) {
        if (String(r[0] || '').toLowerCase() !== email || !r[1]) { return; }
        Notes.apply({ id: String(r[1]), at: String(r[2] || ''), text: String(r[3] || '') });
      });
      each(lsGet(Notes.pendingKey(), []), function (op) { Notes.apply(op); });
    },

    apply: function (op) {
      var e = Notes.map[op.id];
      if (!e || op.at >= e.at) { Notes.map[op.id] = { text: op.text, at: op.at }; }
    },

    text: function (id) { return Notes.map[id] ? Notes.map[id].text : ''; },

    record: function (id, text) {
      var e = Notes.map[id];
      var at = nowStr();
      if (e && e.at > at) { at = e.at; } // guardada en otro dispositivo con el reloj adelantado
      var op = { id: id, at: at, text: text };
      Notes.apply(op);
      var key = Notes.pendingKey();
      var list = lsGet(key, []);
      list.push(op);
      lsSet(key, list);
    },

    send: function () {
      var key = Notes.pendingKey();
      var ops = lsGet(key, []);
      if (!ops.length) { return Promise.resolve(); }
      var rows = ops.map(function (op) { return [state.user.email, op.id, op.at, op.text]; });
      var finish = function () { lsSet(key, lsGet(key, []).slice(ops.length)); };
      if (DEMO) {
        lsSet('demoNotes', lsGet('demoNotes', []).concat(rows));
        finish();
        return Promise.resolve();
      }
      return appendRows(Notes, NOTE_SHEET, NOTE_HEADER, rows).then(finish);
    }
  };

  /* ---------- pestañas en las que solo se añaden filas (respuestas y anotaciones) ---------- */

  function headerRange(sheet, header) { return sheet + '!A1:' + String.fromCharCode(64 + header.length) + '1'; }

  // Añade filas a una pestaña y, si no existe (hoja creada antes de que existiera), la crea
  function appendRows(store, sheet, header, rows) {
    var id = sheetId();
    var append = function () {
      return api('POST', valuesUrl(id, sheet + '!A:' + String.fromCharCode(64 + header.length)) +
        ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { values: rows });
    };
    var p = store.missingSheet ? addTab(id, sheet, header).then(append) : append().then(null, function (err) {
      if (err && err.status === 400 && /Unable to parse range/i.test(err.message)) {
        return addTab(id, sheet, header).then(append);
      }
      throw err;
    });
    return p.then(function () { store.missingSheet = false; });
  }

  function addTab(id, sheet, header) {
    return api('POST', SHEETS_API + '/' + enc(id) + ':batchUpdate', {
      requests: [{ addSheet: sheetProps(sheet, 1000, header.length) }]
    }).then(function () {
      return api('PUT', valuesUrl(id, headerRange(sheet, header)) + '?valueInputOption=RAW', { values: [header] });
    }, function (err) {
      // la ha creado la otra persona entre tanto
      if (err && err.status === 400 && /already exists|ya existe/i.test(err.message)) { return; }
      throw err;
    });
  }

  // Lo que se sabe de una pregunta: aciertos, fallos y última vez que se respondió.
  // Los fallos anteriores al registro de respuestas solo constan en "falladas" (veces),
  // así que se toma el mayor de los dos contadores.
  function questionHistory(id) {
    var h = Answers.byId[id];
    var f = Failed.map[id];
    var out = { ok: h ? h.ok : 0, ko: h ? h.ko : 0, last: h ? h.last : '', lastOk: h ? h.lastOk : null };
    if (f && f.veces > out.ko) { out.ko = f.veces; }
    if (f && f.veces > 0 && f.ultima > out.last) { out.last = f.ultima; out.lastOk = false; }
    return out;
  }

  /* ---------- Curva del olvido ----------
   * Un test se completa el día en que se responde por primera vez la última de sus
   * preguntas no anuladas. Desde ese día se proponen repasos a los 2, 7, 15 y 30 días.
   * Un repaso cuenta cuando, desde el día en que tocaba, se han vuelto a responder todas
   * sus preguntas (en una o varias veces). Si se salta un repaso, queda pendiente el
   * último que ya toca y los anteriores se dan por saltados. */

  var REVIEW_DAYS = [2, 7, 15, 30];

  function forgettingPlan() {
    var first = {};
    var last = {};
    function note(id, at) {
      var d = String(at || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { return; }
      if (!first[id] || d < first[id]) { first[id] = d; }
      if (!last[id] || d > last[id]) { last[id] = d; }
    }
    each(Answers.log, function (op) { note(op.id, op.at); });
    for (var fid in Failed.map) {
      if (Failed.map.hasOwnProperty(fid) && Failed.map[fid].veces > 0) {
        note(fid, Failed.map[fid].primera);
        note(fid, Failed.map[fid].ultima);
      }
    }
    var todayKey = dayKey(today());
    var plan = { due: [], upcoming: [], finished: [], completed: 0 };
    each(state.bank.testList, function (t) {
      var done = '';   // día en que se completó
      var since = '';  // desde este día se han vuelto a responder todas
      var n = 0;
      for (var i = 0; i < t.questions.length; i++) {
        var q = t.questions[i];
        if (!q.answer) { continue; }
        if (!first[q.id]) { return; }
        n++;
        if (first[q.id] > done) { done = first[q.id]; }
        if (!since || last[q.id] < since) { since = last[q.id]; }
      }
      if (!n) { return; }
      plan.completed++;
      var d0 = parseDay(done);
      var item = { test: t, done: done, stages: [], pending: null, next: null };
      each(REVIEW_DAYS, function (days) {
        var due = dayKey(addDays(d0, days));
        var st = { days: days, due: due, ok: since >= due };
        item.stages.push(st);
        if (due <= todayKey && !st.ok) { item.pending = st; }
        if (due > todayKey && !item.next) { item.next = st; }
      });
      if (item.pending) { plan.due.push(item); }
      else if (item.next) { plan.upcoming.push(item); }
      else { plan.finished.push(item); }
    });
    plan.due.sort(function (a, b) { return a.pending.due < b.pending.due ? -1 : (a.pending.due > b.pending.due ? 1 : 0); });
    plan.upcoming.sort(function (a, b) { return a.next.due < b.next.due ? -1 : (a.next.due > b.next.due ? 1 : 0); });
    return plan;
  }

  /* ---------- envío de las colas (falladas, respuestas y anotaciones) ---------- */

  var Sync = { busy: false, again: false, timer: null };

  function hasPending() {
    return lsGet(Failed.pendingKey(), []).length > 0 || lsGet(Answers.pendingKey(), []).length > 0 ||
      lsGet(Notes.pendingKey(), []).length > 0;
  }

  function syncAll() {
    if (!state.user) { return; }
    if (Sync.busy) { Sync.again = true; return; }
    if (!hasPending()) { return; }
    Sync.busy = true;
    Sync.again = false;
    setSync('saving');
    Failed.send().then(function () { return Answers.send(); }).then(function () { return Notes.send(); }).then(function () {
      Sync.busy = false;
      setSync('ok');
      if (Sync.again || hasPending()) { syncAll(); }
    }, function (err) {
      Sync.busy = false;
      setSync('error', err && err.message);
      clearTimeout(Sync.timer);
      Sync.timer = setTimeout(syncAll, 30000);
    });
  }

  /* =====================================================================
   * Carga inicial
   * ===================================================================== */

  function loadRemote() {
    var id = sheetId();
    return BankCache.get(id).then(function (cached) { return fetchRemote(id, cached); });
  }

  // cached: filas del banco si ya se tienen (entonces no se piden)
  function fetchRemote(id, cached) {
    function get() {
      var ranges = [FAIL_SHEET + '!A2:J'];
      if (!Answers.missingSheet) { ranges.push(ANS_SHEET + '!A2:D'); }
      if (!Notes.missingSheet) { ranges.push(NOTE_SHEET + '!A2:D'); }
      if (!cached) { ranges.unshift(BANK_SHEET + '!A2:K'); }
      var url = SHEETS_API + '/' + enc(id) + '/values:batchGet?' +
        ranges.map(function (r) { return 'ranges=' + enc(r); }).join('&');
      return api('GET', url).then(function (res) {
        var vr = (res && res.valueRanges) || [];
        // los resultados llegan en el orden en que se han pedido
        function next() { return (vr.shift() || {}).values || []; }
        var bankRows = cached || next();
        if (!cached && bankRows.length) { BankCache.put(id, bankRows); }
        return {
          bankRows: bankRows,
          failRows: next(),
          ansRows: Answers.missingSheet ? [] : next(),
          noteRows: Notes.missingSheet ? [] : next()
        };
      });
    }
    // Hoja creada antes de que existieran las pestañas "respuestas" o "anotaciones": se pide
    // sin la que falta, que se creará al guardar
    function retry(err) {
      if (err && err.status === 400 && /Unable to parse range/i.test(err.message)) {
        var store = null;
        if (err.message.indexOf(ANS_SHEET) >= 0) { store = Answers; }
        else if (err.message.indexOf(NOTE_SHEET) >= 0) { store = Notes; }
        if (store && !store.missingSheet) {
          store.missingSheet = true;
          return get().then(null, retry);
        }
      }
      throw err;
    }
    return get().then(null, retry);
  }

  function loadData() {
    showScreen('loading', { text: 'Cargando preguntas…' });
    return loadRemote().then(function (d) {
      state.bank = buildBank(d.bankRows);
      state.loadError = d.bankRows.length ? '' : 'La hoja no contiene preguntas todavía. Impórtalas desde Administración.';
      Failed.load(d.failRows, state.user.email);
      Answers.load(d.ansRows, state.user.email);
      Notes.load(d.noteRows, state.user.email);
      enterApp();
      syncAll();
    }, function (err) {
      state.bank = buildBank([]);
      if (err.status === 403) {
        state.loadError = 'Tu cuenta (' + state.user.email + ') no tiene acceso a la hoja de preguntas. ' +
          'Pide a su propietario que la comparta contigo como Editor.';
      } else if (err.status === 404) {
        state.loadError = 'No se encuentra la hoja de preguntas. Revisa SPREADSHEET_ID en js/config.js.';
      } else if (err.status === 400 && /Unable to parse range/i.test(err.message)) {
        state.loadError = 'A la hoja le faltan las pestañas "' + BANK_SHEET + '" y "' + FAIL_SHEET + '". Vuelve a importar desde Administración.';
      } else {
        state.loadError = 'No se han podido cargar las preguntas: ' + err.message;
      }
      Failed.map = {};
      Answers.load([], state.user.email);
      Notes.load([], state.user.email);
      enterApp();
    });
  }

  function startDemo() {
    state.user = { email: 'demo@localhost', name: 'Demo' };
    showScreen('loading', { text: 'Cargando build/preguntas.json…' });
    xhr('GET', 'build/preguntas.json?' + Date.now()).then(function (json) {
      state.bank = buildBank(jsonToRows(json));
      Failed.load(lsGet('demoFailed', []), state.user.email);
      Answers.load(lsGet('demoAnswers', []), state.user.email);
      Notes.load(lsGet('demoNotes', []), state.user.email);
      enterApp();
      syncAll();
    }, function (err) {
      showScreen('message', { title: 'Modo demo', text: 'No se ha podido leer build/preguntas.json: ' + err.message });
    });
  }

  function init() {
    if (!window.Promise || !window.XMLHttpRequest || !document.body.classList) {
      showScreen('message', { title: 'Navegador no compatible', text: 'Actualiza el navegador para usar esta web.' });
      return;
    }
    bindEvents();
    if (CFG.APP_TITLE) { $('brand').textContent = CFG.APP_TITLE; document.title = CFG.APP_TITLE; }
    if (DEMO) { startDemo(); return; }
    if (!CFG.GOOGLE_CLIENT_ID) {
      showScreen('message', {
        title: 'Falta configuración',
        text: 'Indica GOOGLE_CLIENT_ID en js/config.js (ver README.md).'
      });
      return;
    }

    var r = Auth.handleRedirect();
    if (r && r.error) {
      var msgs = {
        access_denied: 'Has cancelado el acceso con Google.',
        state: 'La respuesta de Google no es válida. Vuelve a intentarlo.'
      };
      showLogin(msgs[r.error] || '');
      return;
    }
    if (!Auth.token()) {
      // Ya había iniciado sesión antes: renovación silenciosa sin pulsar nada
      if (lsGet('email', '') && !r) { Auth.start(true); return; }
      showLogin('');
      return;
    }

    if (!Auth.hasSheetsScope()) { showScreen('scope'); return; }

    showScreen('loading', { text: 'Comprobando la cuenta…' });
    loadUser().then(function (u) {
      if (!u.verified || !isAllowed(u.email)) {
        revokeToken();
        Auth.clear();
        lsDel('email');
        showScreen('denied', { email: u.email });
        return;
      }
      state.user = u;
      if (!sheetId()) {
        state.bank = buildBank([]);
        enterApp();
        if (!/^#\/admin/.test(location.hash)) { location.hash = '#/admin'; }
        return;
      }
      return loadData();
    }).then(null, function (err) {
      showScreen('message', { title: 'Error', text: (err && err.message) || String(err), retry: true });
    });
  }

  function revokeToken() {
    var t = lsGet('token', null);
    if (t && t.v) {
      xhr('POST', REVOKE_URL + '?token=' + enc(t.v)).then(null, function () { /* ignorar */ });
    }
  }

  /* =====================================================================
   * Pantallas completas (login, carga, errores)
   * ===================================================================== */

  function showScreen(kind, o) {
    o = o || {};
    document.body.className = 'state-screen';
    var box = el('div', { 'class': 'screen-box' });
    if (kind === 'loading') {
      box.appendChild(el('div', { 'class': 'spinner' }));
      box.appendChild(el('p', { text: o.text || 'Cargando…' }));
    } else if (kind === 'login') {
      box.appendChild(el('div', { 'class': 'logo', text: 'T' }));
      box.appendChild(el('h1', { text: CFG.APP_TITLE || 'Test DFG' }));
      box.appendChild(el('p', { text: 'Acceso restringido. Entra con tu cuenta de Google autorizada.' }));
      if (o.error) { box.appendChild(el('p', { 'class': 'error', text: o.error })); }
      if (o.note) { box.appendChild(el('p', { text: o.note })); }
      box.appendChild(el('button', { type: 'button', 'class': 'btn', 'data-act': 'login' }, 'Entrar con Google'));
    } else if (kind === 'scope') {
      box.appendChild(el('h1', { text: 'Falta un permiso' }));
      box.appendChild(el('p', { text: 'Google no ha dado permiso a la web para usar Hojas de cálculo, que es donde están las preguntas.' }));
      box.appendChild(el('p', { text: 'Pulsa el botón y, en la pantalla de Google, marca la casilla de «Ver, editar, crear y eliminar todas tus hojas de cálculo de Google» antes de pulsar Continuar.' }));
      box.appendChild(el('button', { type: 'button', 'class': 'btn', 'data-act': 'login-consent' }, 'Dar el permiso'));
    } else if (kind === 'denied') {
      box.appendChild(el('h1', { text: 'Acceso denegado' }));
      box.appendChild(el('p', { text: 'La cuenta ' + (o.email || '') + ' no tiene permiso para usar esta web.' }));
      box.appendChild(el('button', { type: 'button', 'class': 'btn', 'data-act': 'login-other' }, 'Entrar con otra cuenta'));
    } else {
      box.appendChild(el('h1', { text: o.title || '' }));
      box.appendChild(el('p', { text: o.text || '' }));
      if (o.retry) {
        box.appendChild(el('button', { type: 'button', 'class': 'btn', 'data-act': 'reload-page' }, 'Reintentar'));
      }
    }
    var screen = $('screen');
    clearNode(screen);
    screen.appendChild(box);
  }

  function showLogin(error) { showScreen('login', { error: error }); }

  /* =====================================================================
   * Estructura principal
   * ===================================================================== */

  function enterApp() {
    document.body.className = 'state-app';
    applyNavCollapsed();
    var ub = $('userBox');
    clearNode(ub);
    ub.appendChild(el('span', { 'class': 'email', text: state.user.email }));
    if (!DEMO) {
      ub.appendChild(el('button', { type: 'button', 'class': 'btn ghost small', 'data-act': 'logout' }, 'Salir'));
    } else {
      ub.appendChild(el('span', { 'class': 'pill' }, 'DEMO'));
    }
    renderSidebar();
    route();
  }

  function setSync(kind, msg) {
    var s = $('sync');
    clearNode(s);
    s.className = 'sync ' + (kind || '');
    if (kind === 'saving') { s.appendChild(document.createTextNode('Guardando…')); }
    else if (kind === 'ok') { s.appendChild(document.createTextNode('Guardado ✓')); }
    else if (kind === 'error') {
      s.setAttribute('title', msg || '');
      s.appendChild(document.createTextNode('Sin guardar'));
      s.appendChild(el('button', { type: 'button', 'class': 'btn small secondary', 'data-act': 'retry-sync' }, 'Reintentar'));
    }
  }

  function navLink(href, label, nav, badge) {
    var a = el('a', { href: href, 'class': 'nav-link', 'data-nav': nav }, label);
    if (badge !== undefined) { a.appendChild(badge); }
    return a;
  }

  function renderSidebar() {
    var nav = $('sidebar');
    clearNode(nav);
    nav.appendChild(navLink('#/', 'Inicio', 'home'));
    nav.appendChild(navLink('#/falladas', 'Preguntas falladas', 'falladas',
      el('span', { 'class': 'badge', id: 'failBadge' }, '0')));
    nav.appendChild(navLink('#/olvido', 'Curva del olvido', 'olvido',
      el('span', { 'class': 'badge', id: 'reviewBadge' }, '0')));
    nav.appendChild(navLink('#/estadisticas', 'Estadísticas', 'estadisticas'));
    nav.appendChild(el('div', { 'class': 'nav-sep', text: 'Temario' }));
    if (state.bank) { nav.appendChild(renderTree(state.bank.root)); }
    nav.appendChild(el('div', { 'class': 'nav-sep', text: 'Opciones' }));
    nav.appendChild(navLink('#/admin', 'Administración', 'admin'));
    updateBadges();
    refreshTreeStatus();
  }

  function renderTree(folder) {
    var open = lsGet('openFolders', {});
    var ul = el('ul', { 'class': 'tree' });
    each(folder.folders, function (f) {
      var li = el('li', { 'class': 'tf' + (open[f.path] ? ' open' : ''), 'data-folder': f.path });
      li.appendChild(el('div', { 'class': 'tf-row' }, [
        el('button', { type: 'button', 'class': 'tf-toggle', 'data-act': 'toggle', 'data-arg': f.path, 'aria-label': 'Abrir o cerrar ' + f.name }),
        el('a', { href: '#/c/' + enc(f.path), 'class': 'tf-name', 'data-nav': 'c:' + f.path }, f.name)
      ]));
      li.appendChild(renderTree(f));
      ul.appendChild(li);
    });
    each(folder.tests, function (t) {
      ul.appendChild(el('li', { 'class': 'tt' }, el('a', { href: '#/t/' + t.id, 'data-nav': 't:' + t.id }, [
        el('span', { 'class': 'tt-ico', 'data-tid': t.id }), t.name])));
    });
    return ul;
  }

  // Estado de un test para el menú: 'done' si se han respondido alguna vez todas sus
  // preguntas no anuladas (en una o varias veces, en cualquier dispositivo), 'started'
  // si solo algunas o si hay respuestas en curso sin corregir en este dispositivo.
  function testStatus(t) {
    var total = 0;
    var seen = 0;
    each(t.questions, function (q) {
      if (!q.answer) { return; }
      total++;
      var h = questionHistory(q.id);
      if (h.ok + h.ko > 0) { seen++; }
    });
    if (total && seen === total) { return 'done'; }
    if (seen) { return 'started'; }
    var saved = lsGet('st:' + state.user.email + ':' + t.id, null);
    for (var k in (saved && saved.sel) || {}) {
      if (saved.sel.hasOwnProperty(k)) { return 'started'; }
    }
    return '';
  }

  var STATUS_ICONS = {
    done: { title: 'Hecho entero al menos una vez', svg: [['path', { d: 'M3.5 8.5l3 3 6-7', fill: 'none', 'class': 's-mastered', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]] },
    started: { title: 'Empezado, sin terminar', svg: [
      ['circle', { cx: '8', cy: '8', r: '6', fill: 'none', 'class': 's-started', 'stroke-width': '1.6' }],
      ['path', { d: 'M8 4.8V8l2.2 1.6', fill: 'none', 'class': 's-started', 'stroke-width': '1.6', 'stroke-linecap': 'round' }]] }
  };

  function refreshTreeStatus() {
    var nav = $('sidebar');
    if (!nav || !state.bank || !state.user) { return; }
    var icons = nav.querySelectorAll('.tt-ico');
    for (var i = 0; i < icons.length; i++) {
      var box = icons[i];
      var t = state.bank.tests[box.getAttribute('data-tid')];
      var st = t ? testStatus(t) : '';
      if ((box.getAttribute('data-st') || '') === st) { continue; }
      box.setAttribute('data-st', st);
      clearNode(box);
      var def = STATUS_ICONS[st];
      if (def) {
        var svg = svgEl('svg', { width: '14', height: '14', viewBox: '0 0 16 16', 'aria-hidden': 'true' });
        each(def.svg, function (d) { svg.appendChild(svgEl(d[0], d[1])); });
        box.appendChild(svg);
        box.appendChild(el('span', { 'class': 'sr-only', text: def.title + ': ' }));
      }
      box.setAttribute('title', def ? def.title : '');
      box.className = 'tt-ico' + (st ? ' is-' + st : '');
    }
  }

  function toggleFolder(path, forceOpen) {
    var open = lsGet('openFolders', {});
    var lis = $('sidebar').querySelectorAll('li.tf');
    for (var i = 0; i < lis.length; i++) {
      if (lis[i].getAttribute('data-folder') === path) {
        var isOpen = forceOpen ? true : !hasClass(lis[i], 'open');
        setClass(lis[i], 'open', isOpen);
        if (isOpen) { open[path] = true; } else { delete open[path]; }
      }
    }
    lsSet('openFolders', open);
  }

  function markActiveNav(key, folderPath) {
    var links = $('sidebar').querySelectorAll('[data-nav]');
    for (var i = 0; i < links.length; i++) {
      setClass(links[i], 'active', links[i].getAttribute('data-nav') === key);
    }
    // despliega las carpetas que contienen la página actual
    if (folderPath !== undefined && folderPath !== null) {
      var parts = folderPath ? folderPath.split('/') : [];
      for (var j = 1; j <= parts.length; j++) { toggleFolder(parts.slice(0, j).join('/'), true); }
    }
  }

  function updateBadges() {
    var b = $('failBadge');
    if (!b) { return; }
    var n = Failed.activeQuestions().length;
    b.textContent = String(n);
    b.className = 'badge' + (n ? '' : ' zero');
    var r = $('reviewBadge');
    if (r && state.bank) {
      var due = forgettingPlan().due.length;
      r.textContent = String(due);
      r.className = 'badge review' + (due ? '' : ' zero');
    }
  }

  function closeMenu() { document.body.classList.remove('nav-open'); }

  // En escritorio el menú lateral se puede ocultar para dejar más sitio a los tests;
  // la elección se recuerda en el dispositivo. En el móvil el botón abre y cierra el menú.
  function isDesktop() { return !window.matchMedia || window.matchMedia('(min-width: 900px)').matches; }

  function applyNavCollapsed() {
    var collapsed = !!lsGet('navCollapsed', false);
    setClass(document.body, 'nav-collapsed', collapsed);
    var btn = document.querySelector('.menu-btn');
    if (btn && isDesktop()) {
      btn.setAttribute('aria-label', collapsed ? 'Mostrar menú' : 'Ocultar menú');
      btn.setAttribute('title', collapsed ? 'Mostrar menú' : 'Ocultar menú');
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    }
  }

  function toggleMenu() {
    if (isDesktop()) {
      lsSet('navCollapsed', !lsGet('navCollapsed', false));
      applyNavCollapsed();
    } else {
      document.body.classList.toggle('nav-open');
    }
  }

  /* =====================================================================
   * Rutas
   * ===================================================================== */

  function route() {
    if (!state.user || !state.bank || hasClass(document.body, 'state-screen')) { return; }
    var h = location.hash.replace(/^#\/?/, '');
    var slash = h.indexOf('/');
    var head = slash < 0 ? h : h.slice(0, slash);
    var rest = slash < 0 ? '' : h.slice(slash + 1);
    var arg = '';
    try { arg = decodeURIComponent(rest); } catch (e) { arg = rest; }
    state.session = null;
    state.charts = [];
    if (head !== 'falladas') { state.failedKeep = []; }
    var main = $('main');
    removeNoteModal();
    clearNode(main);
    closeMenu();
    refreshTreeStatus();  // p. ej. tras «Volver a empezar» o borrar las respuestas en curso
    if (head === 'c') { viewFolder(main, arg); }
    else if (head === 't') { viewTest(main, arg); }
    else if (head === 'falladas') { viewFailed(main, arg); }
    else if (head === 'olvido') { viewForgetting(main); }
    else if (head === 'estadisticas') { viewStats(main, arg, false); }
    else if (head === 'estadisticas-test') { viewStats(main, arg, true); }
    else if (head === 'admin') { viewAdmin(main); }
    else { viewHome(main); }
    // Al cargar la página (p. ej. al volver de renovar la sesión con Google, que obliga a
    // recargar) se vuelve a la posición en la que se estaba; al navegar, arriba del todo.
    var y = 0;
    var firstLoad = !state.routed;
    if (firstLoad) {
      var sc = ssGet('scroll', null);
      if (sc && sc.h === location.hash) { y = sc.y || 0; }
      state.routed = true;
    }
    if (!y) { y = firstPendingY(); }
    window.scrollTo(0, y);
    // si la página se ha recargado mientras se escribía una anotación, se sigue donde estaba
    var draft = firstLoad && ssGet('noteDraft', null);
    if (draft && state.session && state.session.cards[draft.id]) { openNote(draft.id); }
  }

  // En un test a medias, posición de la primera pregunta sin contestar (0 si no está a medias)
  function firstPendingY() {
    var s = state.session;
    if (!s || s.mode !== 'test') { return 0; }
    var started = false;
    var pending = null;
    each(s.qs, function (q) {
      if (s.sel[q.id] || s.done[q.id]) { started = true; } else if (!pending) { pending = q; }
    });
    var node = started && pending && document.getElementById('q-' + pending.id);
    if (!node) { return 0; }
    return Math.max(0, node.getBoundingClientRect().top + (window.pageYOffset || 0) - 70);
  }

  // Posición de la página, por pestaña (sessionStorage sobrevive a recargas y redirecciones)
  function saveScroll() {
    if (state.routed) { ssSet('scroll', { h: location.hash, y: window.pageYOffset || 0 }); }
  }

  function crumbs(path, extra) {
    var box = el('div', { 'class': 'crumbs' });
    box.appendChild(el('a', { href: '#/' }, 'Inicio'));
    var parts = path ? path.split('/') : [];
    each(parts, function (p, i) {
      box.appendChild(el('span', { 'class': 'sep' }, '›'));
      box.appendChild(el('a', { href: '#/c/' + enc(parts.slice(0, i + 1).join('/')) }, p));
    });
    if (extra) {
      box.appendChild(el('span', { 'class': 'sep' }, '›'));
      box.appendChild(el('span', null, extra));
    }
    return box;
  }

  function errorBanner(main) {
    if (state.loadError) {
      main.appendChild(el('div', { 'class': 'banner error' }, [
        state.loadError + ' ',
        el('a', { href: '#/admin' }, 'Ir a Administración')
      ]));
    }
  }

  /* ---------- Inicio y carpetas ---------- */

  function folderCards(main, folder) {
    var box = el('div', { 'class': 'cards' });
    each(folder.folders, function (f) {
      box.appendChild(el('a', { 'class': 'card folder', href: '#/c/' + enc(f.path) }, [
        el('div', { 'class': 'card-title', text: f.name }),
        el('div', { 'class': 'meta', text: plural(f.testCount, 'test', 'tests') + ' · ' + plural(f.qCount, 'pregunta', 'preguntas') })
      ]));
    });
    each(folder.tests, function (t) {
      var res = lsGet('res:' + state.user.email + ':' + t.id, null);
      var failedN = 0;
      each(t.questions, function (q) { if (Failed.isActive(q.id)) { failedN++; } });
      var meta = el('div', { 'class': 'meta' }, plural(t.questions.length, 'pregunta', 'preguntas'));
      if (res) {
        meta.appendChild(el('span', { 'class': 'pill ' + (res.ok >= res.total / 2 ? 'ok' : 'ko') },
          'Último: ' + res.ok + '/' + res.total));
      }
      if (failedN) { meta.appendChild(el('span', { 'class': 'pill ko' }, plural(failedN, 'fallada', 'falladas'))); }
      box.appendChild(el('a', { 'class': 'card', href: '#/t/' + t.id }, [
        el('div', { 'class': 'card-title', text: t.name }),
        t.subtitle ? el('div', { 'class': 'meta', text: t.subtitle }) : null,
        meta
      ]));
    });
    if (!folder.folders.length && !folder.tests.length) {
      box.appendChild(el('p', { 'class': 'empty', text: 'Esta carpeta está vacía.' }));
    }
    main.appendChild(box);
  }

  function viewHome(main) {
    markActiveNav('home', null);
    main.appendChild(el('h1', { text: 'Hola' + (state.user.name ? ', ' + state.user.name : '') }));
    main.appendChild(el('p', { 'class': 'subtitle', text: 'Elige un test del temario o repasa las preguntas que has fallado.' }));
    errorBanner(main);
    var n = Failed.activeQuestions().length;
    var st = scopeStats(state.bank.qList, Answers.sorted());
    var reviewN = forgettingPlan().due.length;
    main.appendChild(el('div', { 'class': 'cards' }, [
      el('a', { 'class': 'card failed-card', href: '#/falladas' }, [
        el('div', { 'class': 'card-title', text: 'Preguntas falladas' }),
        el('div', { 'class': 'meta', text: n ? plural(n, 'pregunta pendiente', 'preguntas pendientes') + ' de repasar' : 'No tienes preguntas falladas pendientes.' })
      ]),
      el('a', { 'class': 'card review-card', href: '#/olvido' }, [
        el('div', { 'class': 'card-title', text: 'Curva del olvido' }),
        el('div', { 'class': 'meta', text: reviewN ? plural(reviewN, 'test', 'tests') + ' para repasar hoy' :
          'Ningún test para repasar hoy.' })
      ]),
      el('a', { 'class': 'card stats-card', href: '#/estadisticas' }, [
        el('div', { 'class': 'card-title', text: 'Estadísticas' }),
        el('div', { 'class': 'meta', text: st.practiced ? plural(st.practiced, 'pregunta practicada', 'preguntas practicadas') + ' de ' + st.total +
          ' · ' + plural(st.mastered, 'dominada', 'dominadas') : 'Tu progresión en cada tema.' })
      ])
    ]));
    main.appendChild(el('h2', { text: 'Temario' }));
    folderCards(main, state.bank.root);
  }

  function viewFolder(main, path) {
    var f = state.bank.folders[path];
    if (!f) { main.appendChild(el('p', { 'class': 'empty', text: 'No existe esta carpeta.' })); return; }
    markActiveNav('c:' + path, path);
    var parent = path.lastIndexOf('/') < 0 ? '' : path.slice(0, path.lastIndexOf('/'));
    main.appendChild(crumbs(parent, f.name));
    main.appendChild(el('h1', { text: f.name }));
    main.appendChild(el('p', { 'class': 'meta' }, [plural(f.testCount, 'test', 'tests') + ' · ' + plural(f.qCount, 'pregunta', 'preguntas') + ' · ',
      el('a', { href: '#/estadisticas/' + enc(path) }, 'Estadísticas de esta carpeta')]));
    folderCards(main, f);
  }

  /* ---------- Bloques de texto, supuestos y calendarios ---------- */

  function renderCalendars(spec) {
    var wrap = el('div', { 'class': 'cals' });
    var any = false;
    each(spec.split(';'), function (part) {
      var m = /(\d{4})-(\d{1,2})(?:\s+festivos\s+([\d,\s]+))?/.exec(part);
      if (!m) { return; }
      any = true;
      var y = parseInt(m[1], 10);
      var mo = parseInt(m[2], 10) - 1;
      var hol = {};
      if (m[3]) { each(m[3].split(','), function (d) { d = parseInt(d, 10); if (d) { hol[d] = true; } }); }
      var table = el('table', { 'class': 'cal' });
      table.appendChild(el('caption', { text: MONTHS[mo] + ' ' + y }));
      var thead = el('tr');
      each(['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'], function (d) { thead.appendChild(el('th', { text: d })); });
      table.appendChild(thead);
      var first = (new Date(y, mo, 1).getDay() + 6) % 7;
      var days = new Date(y, mo + 1, 0).getDate();
      var tr = el('tr');
      var col;
      for (col = 0; col < first; col++) { tr.appendChild(el('td')); }
      for (var d = 1; d <= days; d++) {
        var cls = (hol[d] ? 'hol' : '') + (col >= 5 ? ' we' : '');
        tr.appendChild(el('td', { 'class': cls.trim() || null, text: String(d) }));
        col++;
        if (col === 7) { table.appendChild(tr); tr = el('tr'); col = 0; }
      }
      if (col > 0) {
        for (; col < 7; col++) { tr.appendChild(el('td')); }
        table.appendChild(tr);
      }
      wrap.appendChild(table);
    });
    if (!any) { return el('p', { text: spec }); }
    var box = el('div');
    box.appendChild(wrap);
    box.appendChild(el('div', { 'class': 'cal-legend' }, [
      el('span', { 'class': 'sw-hol' }), 'Festivo',
      el('span', { 'class': 'sw-we' }), 'Sábado y domingo'
    ]));
    return box;
  }

  function renderText(text, container) {
    each(String(text || '').split(/\n\s*\n/), function (par) {
      par = par.trim();
      if (!par) { return; }
      var m = /^\[calendario\]\s*([\s\S]*)$/.exec(par);
      container.appendChild(m ? renderCalendars(m[1]) : el('p', { text: par }));
    });
  }

  function ctxBlock(c) {
    var short = c.text.length < 60 && c.text.indexOf('\n') < 0;
    var box = el('div', { 'class': 'ctx' + (short ? ' short' : '') });
    if (!short) { box.appendChild(el('div', { 'class': 'ctx-label', text: 'Supuesto' })); }
    renderText(c.text, box);
    return box;
  }

  /* =====================================================================
   * Sesión de preguntas (un test o el repaso de falladas)
   * ===================================================================== */

  function startSession(key, qs, mode) {
    var saved = lsGet(key, null) || {};
    state.session = {
      key: key, qs: qs, mode: mode,
      sel: saved.sel || {}, done: saved.done || {}, removed: {},
      cards: {}, summaryEl: null, progressEl: null
    };
    return state.session;
  }

  function saveSession() {
    var s = state.session;
    if (s) { lsSet(s.key, { sel: s.sel, done: s.done }); }
    refreshTreeStatus();
    updateBadges();
  }

  function questionCard(q, s) {
    var root = el('div', { 'class': 'q', id: 'q-' + q.id });
    var status = el('span', { 'class': 'q-status' });
    var tag = el('span', { 'class': 'q-tag hidden' });
    var noteBtn = el('button', { type: 'button', 'class': 'note-btn', 'data-act': 'note', 'data-arg': q.id });
    root.appendChild(el('div', { 'class': 'q-head' }, [
      el('div', { 'class': 'q-info' }, [el('span', { 'class': 'q-num', text: q.label }), tag, status]),
      el('div', { 'class': 'q-actions' }, [
        el('button', { type: 'button', 'class': 'copy-btn', 'data-act': 'copy-context', 'data-arg': q.id, title: 'Copia la pregunta para pegarla donde quieras' }, 'Copiar contexto'),
        noteBtn
      ])
    ]));
    var hist = el('div', { 'class': 'q-hist' });
    root.appendChild(hist);

    if (s.mode === 'failed' && q.ctx.length) {
      if (('/' + q.test.path + '/').indexOf('/Supuestos prácticos/') >= 0) {
        // en los supuestos prácticos el enunciado se muestra entero antes de cada pregunta
        each(q.ctx, function (c) { root.appendChild(ctxBlock(c)); });
      } else {
        var tbox = el('div', { 'class': 'ctx-toggle-box' });
        tbox.appendChild(el('button', { type: 'button', 'class': 'btn ghost small', 'data-act': 'ctx' }, 'Ver enunciado del supuesto'));
        each(q.ctx, function (c) { tbox.appendChild(ctxBlock(c)); });
        root.appendChild(tbox);
      }
    }
    root.appendChild(el('div', { 'class': 'q-text', text: q.text }));

    var optsBox = el('div', { 'class': 'opts' });
    var labels = {};
    each(q.options, function (o) {
      var input = el('input', { type: 'radio', name: 'r-' + q.id, value: o.letter, 'data-qid': q.id });
      var lab = el('label', { 'class': 'opt' }, [
        input,
        el('span', { 'class': 'opt-letter', text: o.letter }),
        el('span', { 'class': 'opt-text', text: o.text })
      ]);
      labels[o.letter] = { label: lab, input: input };
      optsBox.appendChild(lab);
    });
    root.appendChild(optsBox);

    var foot = el('div', { 'class': 'q-foot' });
    var checkBtn = el('button', { type: 'button', 'class': 'btn small', 'data-act': 'check', 'data-arg': q.id }, 'Corregir');
    foot.appendChild(checkBtn);
    var hint = el('span', { 'class': 'q-hint hidden', text: 'Elige una respuesta' });
    foot.appendChild(hint);
    var masterBtn = null;
    var reviewBtn = null;
    if (s.mode === 'test') {
      reviewBtn = el('button', { type: 'button', 'class': 'btn small secondary hidden', 'data-act': 'review-add', 'data-arg': q.id }, 'Añadir a falladas para repasar');
      foot.appendChild(reviewBtn);
    }
    if (s.mode === 'failed') {
      masterBtn = el('button', { type: 'button', 'class': 'btn small secondary', 'data-act': 'master', 'data-arg': q.id }, 'Ya la domino: quitar de falladas');
      foot.appendChild(masterBtn);
    }
    var ai = el('span', { 'class': 'ai-links' });
    if (CFG.CLAUDE_PROJECT_ID) { ai.appendChild(aiLink('Claude', q.id, claudeUrl(), isMobile())); }
    ai.appendChild(aiLink('Gemini', q.id, GEMINI_URL, true));
    foot.appendChild(ai);
    root.appendChild(foot);
    var feedback = el('div', { 'class': 'q-feedback' });
    root.appendChild(feedback);

    s.cards[q.id] = {
      root: root, labels: labels, status: status, checkBtn: checkBtn, hint: hint,
      feedback: feedback, tag: tag, masterBtn: masterBtn, reviewBtn: reviewBtn, hist: hist, noteBtn: noteBtn
    };
    return root;
  }

  function refreshTag(q) {
    var c = state.session && state.session.cards[q.id];
    if (!c || state.session.mode !== 'test') { return; }
    var e = Failed.map[q.id];
    if (e && e.estado === 'activa') {
      c.tag.textContent = 'En falladas' + (e.veces > 1 ? ' ×' + e.veces : '');
      setClass(c.tag, 'hidden', false);
    } else {
      setClass(c.tag, 'hidden', true);
    }
  }

  // Última vez que se respondió y número de aciertos y fallos
  function refreshHist(q) {
    var s = state.session;
    var c = s && s.cards[q.id];
    if (!c) { return; }
    clearNode(c.hist);
    var h = questionHistory(q.id);
    var f = Failed.map[q.id];
    if (s.mode === 'failed' && f && f.veces === 0) {
      c.hist.appendChild(document.createTextNode('Añadida para repasar el ' + fmtDate(f.primera) + ' · '));
    }
    if (!h.last) {
      c.hist.appendChild(document.createTextNode(q.answer ? 'Nunca respondida' : 'Anulada: no cuenta'));
      return;
    }
    c.hist.appendChild(document.createTextNode('Última vez: '));
    c.hist.appendChild(el('b', { text: fmtDate(h.last) }));
    c.hist.appendChild(document.createTextNode(' (' + agoText(h.last) + ') · '));
    c.hist.appendChild(el('span', { 'class': 'h-ok', text: '✓ ' + plural(h.ok, 'acierto', 'aciertos') }));
    c.hist.appendChild(document.createTextNode(' · '));
    c.hist.appendChild(el('span', { 'class': 'h-ko', text: '✗ ' + plural(h.ko, 'fallo', 'fallos') }));
  }

  function refreshSelection(q) {
    var s = state.session;
    var c = s.cards[q.id];
    for (var letter in c.labels) {
      if (c.labels.hasOwnProperty(letter)) {
        var on = s.sel[q.id] === letter;
        c.labels[letter].input.checked = on;
        setClass(c.labels[letter].label, 'selected', on && !s.done[q.id]);
      }
    }
  }

  function resultOf(q) {
    var s = state.session;
    if (!s.done[q.id]) { return null; }
    if (!q.answer) { return 'na'; }
    if (!s.sel[q.id]) { return 'blank'; }
    return s.sel[q.id] === q.answer ? 'ok' : 'ko';
  }

  function optionText(q, letter) {
    for (var i = 0; i < q.options.length; i++) {
      if (q.options[i].letter === letter) { return q.options[i].text; }
    }
    return '';
  }

  function showResult(q) {
    var s = state.session;
    var c = s.cards[q.id];
    var res = resultOf(q);
    setClass(c.root, 'done', !!res);
    for (var letter in c.labels) {
      if (c.labels.hasOwnProperty(letter)) {
        var lab = c.labels[letter];
        lab.input.disabled = !!res;
        setClass(lab.label, 'is-correct', !!res && letter === q.answer);
        setClass(lab.label, 'is-wrong', !!res && letter === s.sel[q.id] && letter !== q.answer);
      }
    }
    refreshSelection(q);
    setClass(c.checkBtn, 'hidden', !!res);
    setClass(c.hint, 'hidden', true);
    clearNode(c.feedback);
    c.status.className = 'q-status' + (res ? ' ' + res : '');
    c.status.textContent = res ? { ok: 'Correcta', ko: 'Incorrecta', blank: 'Sin contestar', na: 'Anulada' }[res] : '';
    if (!res) { return; }
    if (res === 'na') {
      c.feedback.appendChild(el('div', { 'class': 'muted', text: 'Esta pregunta no tiene una respuesta válida en las soluciones (anulada). No cuenta en la nota.' }));
    } else if (res !== 'ok') {
      c.feedback.appendChild(el('div', { 'class': 'q-answer' }, [
        'Respuesta correcta: ', el('b', { text: q.answer + ') ' }), optionText(q, q.answer)
      ]));
    }
    if (q.explanation) { c.feedback.appendChild(el('div', { 'class': 'q-expl', text: q.explanation })); }
    var sel = s.sel[q.id];
    if (res === 'ko' && q.optExpl[sel]) { c.feedback.appendChild(optionNote(sel, q.optExpl[sel], false)); }
    if (res !== 'na' && q.optExpl[q.answer]) { c.feedback.appendChild(optionNote(q.answer, q.optExpl[q.answer], true)); }
  }

  // Por qué una opción es correcta o incorrecta
  function optionNote(letter, text, correct) {
    return el('div', { 'class': 'q-note ' + (correct ? 'ok' : 'ko') }, [
      el('b', { text: (correct ? 'Por qué la ' + letter + ') es correcta: ' : 'Por qué la ' + letter + ') es incorrecta: ') }),
      text
    ]);
  }

  function refreshMaster(q) {
    var s = state.session;
    var c = s.cards[q.id];
    if (!c || !c.masterBtn) { return; }
    var removed = !Failed.isActive(q.id);
    setClass(c.root, 'mastered', removed);
    c.masterBtn.setAttribute('data-act', removed ? 'restore' : 'master');
    c.masterBtn.textContent = removed ? 'Deshacer: volver a falladas' : 'Ya la domino: quitar de falladas';
  }

  // En los tests, una pregunta acertada se puede añadir igualmente a falladas
  // (por si se ha acertado por casualidad) y volver a quitar.
  function refreshReview(q) {
    var s = state.session;
    var c = s && s.cards[q.id];
    if (!c || !c.reviewBtn) { return; }
    var show = resultOf(q) === 'ok';
    setClass(c.reviewBtn, 'hidden', !show);
    if (!show) { return; }
    var active = Failed.isActive(q.id);
    c.reviewBtn.setAttribute('data-act', active ? 'review-remove' : 'review-add');
    c.reviewBtn.textContent = active ? 'Quitar de falladas' : 'Añadir a falladas para repasar';
  }

  function toggleReview(qid, add) {
    var q = state.bank.questions[qid];
    if (!q) { return; }
    if (add) { Failed.add(qid); } else { Failed.master(qid); }
    refreshTag(q);
    refreshReview(q);
    syncAll();
  }

  /* ---------- Anotaciones de las preguntas ---------- */

  var noteModal = null; // {id, root, box, input}; input solo existe mientras se edita

  function refreshNote(qid) {
    var c = state.session && state.session.cards[qid];
    if (!c) { return; }
    var has = !!Notes.text(qid);
    setClass(c.noteBtn, 'has-note', has);
    c.noteBtn.textContent = has ? 'Ver anotación' : 'Añadir anotación';
  }

  function openNote(qid) {
    if (!state.bank.questions[qid]) { return; }
    removeNoteModal();
    var box = el('div', { 'class': 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'noteTitle', tabindex: '-1' });
    var root = el('div', { 'class': 'modal-back', 'data-act': 'note-back' }, box);
    noteModal = { id: qid, root: root, box: box, input: null };
    $('layout').appendChild(root);
    document.body.classList.add('modal-open');
    var draft = ssGet('noteDraft', null); // texto sin guardar de una recarga
    if (draft && draft.id === qid) { renderNote(true, draft.text); }
    else { renderNote(!Notes.text(qid), Notes.text(qid)); }
  }

  function renderNote(editing, text) {
    var m = noteModal;
    var q = state.bank.questions[m.id];
    var saved = Notes.text(m.id);
    clearNode(m.box);
    m.input = null;
    m.box.appendChild(el('h2', { id: 'noteTitle', text: !editing ? 'Anotación' : (saved ? 'Editar anotación' : 'Añadir anotación') }));
    m.box.appendChild(el('p', { 'class': 'meta', text: q.label + ' · ' + q.test.name }));
    if (editing) {
      m.input = el('textarea', { id: 'noteText', rows: '8', maxlength: String(NOTE_MAX), 'aria-labelledby': 'noteTitle', placeholder: 'Escribe aquí tu anotación…' });
      m.input.value = text;
      m.box.appendChild(m.input);
      if (saved) { m.box.appendChild(el('p', { 'class': 'meta', text: 'Para borrarla, deja el texto vacío y guarda.' })); }
    } else {
      m.box.appendChild(el('div', { 'class': 'note-text', text: text }));
      m.box.appendChild(el('p', { 'class': 'meta', text: 'Guardada el ' + fmtDate(Notes.map[m.id].at) }));
    }
    m.box.appendChild(el('div', { 'class': 'btn-row' }, [
      el('button', { type: 'button', 'class': 'btn', 'data-act': editing ? 'note-save' : 'note-edit' }, editing ? 'Guardar' : 'Editar'),
      el('button', { type: 'button', 'class': 'btn secondary', 'data-act': 'note-close' }, editing ? 'Cancelar' : 'Cerrar')
    ]));
    if (m.input) {
      m.input.focus();
      m.input.setSelectionRange(text.length, text.length);
    } else {
      m.box.focus();
    }
  }

  // Quita la ventana. El borrador, si lo hay, se conserva (p. ej. al ir atrás en el navegador)
  function removeNoteModal() {
    if (!noteModal) { return; }
    noteModal.root.parentNode.removeChild(noteModal.root);
    noteModal = null;
    document.body.classList.remove('modal-open');
  }

  function closeNote() {
    var m = noteModal;
    if (!m) { return; }
    if (m.input) {
      if (m.input.value !== Notes.text(m.id) && !window.confirm('¿Descartar los cambios de la anotación?')) { return; }
      ssDel('noteDraft');
    }
    removeNoteModal();
    var c = state.session && state.session.cards[m.id];
    if (c) { c.noteBtn.focus(); }
  }

  function saveNote() {
    var m = noteModal;
    if (!m || !m.input) { return; }
    var text = m.input.value.trim();
    var saved = Notes.text(m.id);
    if (!text && !saved) { m.input.focus(); return; }
    if (!text && !window.confirm('¿Borrar la anotación de esta pregunta?')) { return; }
    if (text !== saved) {
      Notes.record(m.id, text);
      refreshNote(m.id);
    }
    m.input = null; // ya no hay cambios que descartar
    ssDel('noteDraft');
    closeNote();
    syncAll();
  }

  // Escape cierra la ventana y el tabulador no sale de ella
  function noteKeydown(ev) {
    if (!noteModal) { return; }
    if (ev.keyCode === 27) { ev.preventDefault(); closeNote(); return; }
    if (ev.keyCode !== 9) { return; }
    var items = noteModal.box.querySelectorAll('textarea, button');
    var first = items[0];
    var last = items[items.length - 1];
    var cur = document.activeElement;
    if (ev.shiftKey && (cur === first || cur === noteModal.box)) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && cur === last) { ev.preventDefault(); first.focus(); }
  }

  /* ---------- Preguntar a Claude o a Gemini ----------
   * Los enlaces no pueden llevar el texto (Claude solo lo admite en chats nuevos, fuera de
   * proyectos, y Gemini no lo admite): se copia al portapapeles para pegarlo allí. */

  // Google declara /chat como enlace de sus apps (iPhone, Mac y Android): el sistema abre la app
  // si está instalada y, si no, la web. Con la dirección habitual, /app, el iPhone y el Mac no
  // la abren. Ver gemini.google.com/.well-known/apple-app-site-association
  var GEMINI_URL = 'https://gemini.google.com/chat';

  // Logotipos (trazados de simpleicons.org, 24 x 24); los colores están en app.css
  var AI_ICONS = {
    Claude: 'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z',
    Gemini: 'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81'
  };

  function aiLink(name, qid, url, newTab) {
    var svg = svgEl('svg', { width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    svg.appendChild(svgEl('path', { d: AI_ICONS[name] }));
    return el('a', {
      'class': 'ai-link', 'data-act': 'ask-ai', 'data-arg': qid, 'data-ai': name,
      href: url, target: newTab ? '_blank' : null, rel: 'noopener',
      title: 'Preguntar a ' + name + ': copia la pregunta y lo abre', 'aria-label': 'Preguntar a ' + name
    }, svg);
  }

  function isMobile() {
    return /iPhone|iPad|iPod|Android/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); // iPad
  }

  // En el ordenador, Claude Desktop; en el móvil, la dirección web
  function claudeUrl() {
    return (isMobile() ? 'https' : 'claude') + '://claude.ai/project/' + enc(CFG.CLAUDE_PROJECT_ID);
  }

  function aiText(q) {
    var res = resultOf(q);
    var sel = state.session.sel[q.id];
    var out = ['Tengo una duda sobre esta pregunta de test de mi oposición.',
      'Test: ' + q.test.path.split('/').concat([q.test.name]).join(' › ') + ' (' + q.label + ')'];
    if (q.ctx.length) { out.push('Supuesto:\n' + q.ctx.map(function (c) { return c.text; }).join('\n\n')); }
    out.push('Pregunta:\n' + q.text);
    out.push(q.options.map(function (o) { return o.letter + ') ' + o.text; }).join('\n'));
    if (!res) {
      // sin corregir no se incluye la solución
      out.push('Todavía no la he corregido: no me digas cuál es la correcta si no te lo pido.');
    } else {
      out.push((sel ? 'Mi respuesta: ' + sel + ')' : 'La he dejado sin contestar.') + '\n' +
        (q.answer ? 'Respuesta oficial: ' + q.answer + ')' : 'La pregunta está anulada: no tiene respuesta oficial.'));
      var notes = q.explanation ? [q.explanation] : [];
      each(q.options, function (o) { if (q.optExpl[o.letter]) { notes.push(o.letter + ') ' + q.optExpl[o.letter]); } });
      if (notes.length) { out.push('Explicación:\n' + notes.join('\n')); }
    }
    out.push('Mi duda: ');
    return out.join('\n\n');
  }

  // Copia en el momento del clic: después, el foco pasa a la otra aplicación y el navegador ya no deja
  function copyText(text) {
    var prev = document.activeElement;
    var ta = el('textarea', { 'class': 'copy-buffer', readonly: true, 'aria-hidden': 'true' });
    var ok = false;
    ta.value = text;
    document.body.appendChild(ta);
    ta.focus();
    ta.setSelectionRange(0, text.length);
    try { ok = document.execCommand('copy'); } catch (e) { /* no permitido */ }
    document.body.removeChild(ta);
    if (prev && prev.focus) { prev.focus(); }
    return ok;
  }

  // Copia el contexto de la pregunta y avisa con el mensaje indicado
  function copyContext(qid, msg) {
    var ok = copyText(aiText(state.bank.questions[qid]));
    showToast(ok ? msg : 'El navegador no ha dejado copiar la pregunta: cópiala a mano.');
  }

  function askAi(qid, name) {
    var how = isMobile() ? '' : ' con ' + (/Mac/.test(navigator.userAgent) ? '⌘V' : 'Ctrl+V');
    copyContext(qid, 'Pregunta copiada. Pégala en ' + name + how + ' y escribe tu duda.');
  }

  var toastTimer = null;
  function showToast(msg) {
    var t = $('toast');
    if (!t) {
      t = el('div', { id: 'toast', 'class': 'toast', role: 'status' });
      $('layout').appendChild(t);
    }
    t.textContent = msg;
    setClass(t, 'hidden', false);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { setClass(t, 'hidden', true); }, 8000);
  }

  // Corrige una pregunta. Devuelve true si se ha corregido.
  function checkQuestion(qid, fromAll) {
    var s = state.session;
    var q = state.bank.questions[qid];
    if (!s || !q || s.done[qid]) { return false; }
    if (!s.sel[qid] && !fromAll) {
      setClass(s.cards[qid].hint, 'hidden', false);
      return false;
    }
    s.done[qid] = true;
    if (s.sel[qid] && q.answer) {
      var ok = s.sel[qid] === q.answer;
      Answers.record(qid, ok);
      if (!ok) { Failed.fail(qid); }
    }
    showResult(q);
    refreshHist(q);
    refreshTag(q);
    refreshMaster(q);
    refreshReview(q);
    return true;
  }

  function counts() {
    var s = state.session;
    var r = { total: 0, answered: 0, done: 0, ok: 0, ko: 0, blank: 0, nul: 0 };
    each(s.qs, function (q) {
      if (q.answer) { r.total++; }
      if (s.sel[q.id]) { r.answered++; }
      var res = resultOf(q);
      if (res) { r.done++; }
      if (res === 'ok') { r.ok++; } else if (res === 'ko') { r.ko++; } else if (res === 'blank') { r.blank++; } else if (res === 'na') { r.nul++; }
    });
    return r;
  }

  function updateProgress() {
    var s = state.session;
    if (!s || !s.progressEl) { return; }
    var c = counts();
    var txt = 'Contestadas ' + c.answered + ' de ' + s.qs.length;
    if (c.done) { txt += ' · ✓ ' + c.ok + ' · ✗ ' + c.ko; }
    s.progressEl.textContent = txt;
    var allDone = c.done === s.qs.length && s.qs.length > 0;
    each(s.checkAllBtns, function (b) { b.disabled = allDone; });
    renderSummary();
  }

  function renderSummary() {
    var s = state.session;
    var box = s.summaryEl;
    if (!box) { return; }
    clearNode(box);
    var c = counts();
    if (!s.qs.length || c.done < s.qs.length) { return; }
    var pct = c.total ? Math.round(c.ok * 100 / c.total) : 0;
    box.appendChild(el('h2', { text: 'Resultado: ' + c.ok + ' de ' + c.total + ' (' + pct + ' %)' }));
    var stats = el('div', { 'class': 'stats' }, [
      el('div', { 'class': 'stat ok' }, [el('b', { text: String(c.ok) }), el('span', { text: 'Aciertos' })]),
      el('div', { 'class': 'stat ko' }, [el('b', { text: String(c.ko) }), el('span', { text: 'Fallos' })]),
      el('div', { 'class': 'stat blank' }, [el('b', { text: String(c.blank) }), el('span', { text: 'Sin contestar' })])
    ]);
    if (c.nul) { stats.appendChild(el('div', { 'class': 'stat' }, [el('b', { text: String(c.nul) }), el('span', { text: 'Anuladas' })])); }
    box.appendChild(stats);
    if (s.mode === 'test') {
      box.appendChild(el('p', { 'class': 'meta', text: c.ko ? 'Las preguntas falladas se han añadido a "Preguntas falladas".' : '¡Ninguna pregunta fallada!' }));
    } else {
      var removable = 0;
      each(s.qs, function (q) { if (resultOf(q) === 'ok' && Failed.isActive(q.id)) { removable++; } });
      if (removable) {
        box.appendChild(el('div', { 'class': 'btn-row' }, el('button', { type: 'button', 'class': 'btn', 'data-act': 'master-correct' },
          'Quitar de falladas las ' + plural(removable, 'acertada', 'acertadas'))));
      }
    }
    box.appendChild(el('div', { 'class': 'btn-row' }, el('button', { type: 'button', 'class': 'btn secondary', 'data-act': 'reset' }, 'Volver a empezar')));
  }

  function checkAll() {
    var s = state.session;
    if (!s) { return; }
    each(s.qs, function (q) { checkQuestion(q.id, true); });
    saveSession();
    updateProgress();
    syncAll();
    if (s.mode === 'test') {
      var c = counts();
      lsSet('res:' + state.user.email + ':' + s.testId, { ok: c.ok, total: c.total, at: nowStr() });
    }
    if (s.summaryEl) { window.scrollTo(0, Math.max(0, s.summaryEl.getBoundingClientRect().top + (window.pageYOffset || 0) - 70)); }
  }

  function resetSession() {
    var s = state.session;
    if (!s) { return; }
    lsDel(s.key);
    route();
  }

  function sessionToolbar(s) {
    var btn = el('button', { type: 'button', 'class': 'btn', 'data-act': 'check-all' }, 'Corregir todas');
    var reset = el('button', { type: 'button', 'class': 'btn secondary', 'data-act': 'reset' }, 'Reiniciar');
    var bottomBtn = el('button', { type: 'button', 'class': 'btn small', 'data-act': 'check-all' }, 'Corregir todas');
    s.checkAllBtns = [btn, bottomBtn];
    s.progressEl = el('span', { 'class': 'progress' });
    return {
      top: el('div', { 'class': 'toolbar' }, [btn, reset]),
      bottom: el('div', { 'class': 'bottombar' }, [s.progressEl, bottomBtn])
    };
  }

  function finishSessionRender(s) {
    each(s.qs, function (q) {
      refreshSelection(q);
      showResult(q);
      refreshHist(q);
      refreshTag(q);
      refreshMaster(q);
      refreshReview(q);
      refreshNote(q.id);
    });
    updateProgress();
  }

  /* ---------- Vista de test ---------- */

  function viewTest(main, id) {
    var t = state.bank.tests[id];
    if (!t) { main.appendChild(el('p', { 'class': 'empty', text: 'No existe este test.' })); return; }
    markActiveNav('t:' + id, t.path);
    var s = startSession('st:' + state.user.email + ':' + id, t.questions, 'test');
    s.testId = id;

    main.appendChild(crumbs(t.path, null));
    var head = el('div', { 'class': 'test-head' }, [el('h1', { text: t.name })]);
    if (t.title) { head.appendChild(el('div', { 'class': 'subtitle', text: t.title })); }
    if (t.subtitle) { head.appendChild(el('div', { 'class': 'subtitle' }, el('i', { text: t.subtitle }))); }
    head.appendChild(el('div', { 'class': 'meta' }, [plural(t.questions.length, 'pregunta', 'preguntas') + ' · ',
      el('a', { href: '#/estadisticas-test/' + id }, 'Estadísticas de este test')]));
    main.appendChild(head);

    var bars = sessionToolbar(s);
    main.appendChild(bars.top);
    s.summaryEl = el('div', { 'class': 'summary' });
    main.appendChild(s.summaryEl);

    each(t.items, function (it) {
      main.appendChild(it.kind === 'ctx' ? ctxBlock(it) : questionCard(it, s));
    });
    if (!t.questions.length) { main.appendChild(el('p', { 'class': 'empty', text: 'Este test no tiene preguntas.' })); }
    main.appendChild(bars.bottom);
    finishSessionRender(s);
  }

  /* ---------- Curva del olvido ---------- */

  function daysBetween(a, b) { return Math.round((parseDay(b) - parseDay(a)) / 86400000); }

  // «hoy», «mañana», «en 3 días»
  function inDaysText(key) {
    var n = daysBetween(dayKey(today()), key);
    return n <= 0 ? 'hoy' : (n === 1 ? 'mañana' : 'en ' + n + ' días');
  }

  function stageDots(item) {
    var box = el('span', { 'class': 'stages' });
    each(item.stages, function (st) {
      var cls = st.ok ? 'is-ok' : (item.pending === st ? 'is-due' : (item.pending && st.days < item.pending.days ? 'is-skip' : ''));
      var title = st.days + ' días: ' + (st.ok ? 'repasado' : (cls === 'is-due' ? 'toca repasarlo' : (cls === 'is-skip' ? 'no se repasó' : 'el ' + fmtDate(st.due))));
      box.appendChild(el('span', { 'class': 'stage ' + cls, title: title }, String(st.days)));
    });
    return box;
  }

  function reviewCard(item, meta) {
    var t = item.test;
    return el('a', { 'class': 'card', href: '#/t/' + t.id, 'data-act': 'review-test', 'data-arg': t.id }, [
      el('div', { 'class': 'card-title', text: t.name }),
      el('div', { 'class': 'meta', text: t.path }),
      el('div', { 'class': 'meta' }, [stageDots(item), meta])
    ]);
  }

  function viewForgetting(main) {
    markActiveNav('olvido', null);
    main.appendChild(crumbs('', 'Curva del olvido'));
    main.appendChild(el('h1', { text: 'Curva del olvido' }));
    main.appendChild(el('p', { 'class': 'subtitle', text: 'Para no olvidar lo estudiado, repasa cada test a los 2, 7, 15 y 30 días de completarlo. ' +
      'Un repaso cuenta cuando vuelves a contestar todas sus preguntas.' }));
    errorBanner(main);
    var plan = forgettingPlan();
    if (!plan.completed) {
      main.appendChild(el('div', { 'class': 'empty' }, el('p', { text: 'Todavía no has completado ningún test. Cuando contestes todas las preguntas de uno, aparecerá aquí para repasarlo a los 2, 7, 15 y 30 días.' })));
      return;
    }

    main.appendChild(el('h2', { text: 'Para repasar hoy' + (plan.due.length ? ' (' + plan.due.length + ')' : '') }));
    if (!plan.due.length) {
      main.appendChild(el('p', { 'class': 'empty', text: 'Hoy no te toca repasar ningún test.' }));
    }
    each(REVIEW_DAYS, function (days) {
      var group = [];
      each(plan.due, function (it) { if (it.pending.days === days) { group.push(it); } });
      if (!group.length) { return; }
      main.appendChild(el('h3', { 'class': 'review-group', text: 'Repaso de los ' + days + ' días' }));
      var box = el('div', { 'class': 'cards' });
      each(group, function (it) {
        var late = daysBetween(it.pending.due, dayKey(today()));
        box.appendChild(reviewCard(it, ' Completado el ' + fmtDate(it.done) + ' (' + agoText(it.done) + ')' +
          (late > 0 ? ' · tocaba el ' + fmtDate(it.pending.due) : '')));
      });
      main.appendChild(box);
    });

    if (plan.upcoming.length) {
      main.appendChild(el('h2', { text: 'Próximos repasos' }));
      var up = el('div', { 'class': 'cards' });
      each(plan.upcoming, function (it) {
        up.appendChild(reviewCard(it, ' Repaso de los ' + it.next.days + ' días: ' + inDaysText(it.next.due) + ' (' + fmtDate(it.next.due) + ')'));
      });
      main.appendChild(up);
    }

    if (plan.finished.length) {
      main.appendChild(el('h2', { text: 'Ciclo terminado' }));
      var fin = el('div', { 'class': 'cards' });
      each(plan.finished, function (it) {
        fin.appendChild(reviewCard(it, ' Completado el ' + fmtDate(it.done)));
      });
      main.appendChild(fin);
    }
  }

  // Al abrir un test para repasarlo, si en este dispositivo quedó corregido entero
  // de la vez anterior, se empieza de cero; si estaba a medias, se continúa.
  function clearFinishedSession(id) {
    var t = state.bank && state.bank.tests[id];
    var key = 'st:' + state.user.email + ':' + id;
    var saved = lsGet(key, null);
    if (!t || !saved || !saved.done) { return; }
    for (var i = 0; i < t.questions.length; i++) {
      if (!saved.done[t.questions[i].id]) { return; }
    }
    lsDel(key);
  }

  /* ---------- Vista de preguntas falladas ---------- */

  function viewFailed(main, filter) {
    markActiveNav('falladas', null);
    var all = Failed.activeQuestions();
    var qs = [];
    each(all, function (q) {
      if (!filter || q.test.path === filter || q.test.path.indexOf(filter + '/') === 0) { qs.push(q); }
    });
    // las que se acaban de quitar en esta visita siguen visibles (para poder deshacer)
    var keep = state.failedKeep;
    each(keep, function (id) {
      var q = state.bank.questions[id];
      if (q && !Failed.isActive(id) && (!filter || q.test.path === filter || q.test.path.indexOf(filter + '/') === 0)) { qs.push(q); }
    });
    qs.sort(function (a, b) { return a.idx - b.idx; });

    main.appendChild(crumbs('', 'Preguntas falladas'));
    main.appendChild(el('h1', { text: 'Preguntas falladas' }));
    main.appendChild(el('p', { 'class': 'subtitle', text: 'Las preguntas que fallas se añaden aquí automáticamente. Cuando ya domines una, quítala de la lista.' }));
    errorBanner(main);

    // filtro por carpeta
    var countBy = {};
    each(all, function (q) {
      var parts = q.test.path ? q.test.path.split('/') : [];
      for (var i = 1; i <= parts.length; i++) {
        var p = parts.slice(0, i).join('/');
        countBy[p] = (countBy[p] || 0) + 1;
      }
    });
    var sel = el('select', { 'data-filter': '1', 'aria-label': 'Filtrar por carpeta' });
    sel.appendChild(el('option', { value: '' }, 'Todas las carpetas (' + all.length + ')'));
    function addOpts(folder, depth) {
      each(folder.folders, function (f) {
        if (!countBy[f.path]) { return; }
        var o = el('option', { value: f.path }, new Array(depth + 1).join('   ') + f.name + ' (' + countBy[f.path] + ')');
        if (f.path === filter) { o.selected = true; }
        sel.appendChild(o);
        addOpts(f, depth + 1);
      });
    }
    addOpts(state.bank.root, 0);
    if (filter && !countBy[filter]) {
      var o2 = el('option', { value: filter }, filter + ' (0)');
      o2.selected = true;
      sel.appendChild(o2);
    }
    var bar = el('div', { 'class': 'toolbar' }, sel);
    var visible = activeInFolder(filter);
    if (visible.length) {
      bar.appendChild(el('button', { type: 'button', 'class': 'btn danger small clear-failed', 'data-act': 'master-visible', 'data-arg': filter || '' },
        filter ? 'Quitar de falladas ' + (visible.length === 1 ? 'la de esta carpeta' : 'las ' + visible.length + ' de esta carpeta')
          : 'Vaciar la lista de falladas (' + visible.length + ')'));
    }
    main.appendChild(bar);

    if (!qs.length) {
      main.appendChild(el('div', { 'class': 'empty' }, [
        el('p', { text: all.length ? 'No hay preguntas falladas en esta carpeta.' : 'No tienes preguntas falladas. ¡Buen trabajo!' })
      ]));
      return;
    }

    var s = startSession('st:' + state.user.email + ':falladas', qs, 'failed');
    var bars = sessionToolbar(s);
    main.appendChild(bars.top);
    s.summaryEl = el('div', { 'class': 'summary' });
    main.appendChild(s.summaryEl);

    var lastTest = null;
    each(qs, function (q) {
      if (q.test !== lastTest) {
        lastTest = q.test;
        main.appendChild(el('h3', { 'class': 'group-title' }, el('a', { href: '#/t/' + q.test.id }, q.test.path + ' › ' + q.test.name)));
      }
      main.appendChild(questionCard(q, s));
    });
    main.appendChild(bars.bottom);
    finishSessionRender(s);
  }

  // Falladas activas de una carpeta (o todas si no hay filtro)
  function activeInFolder(filter) {
    var out = [];
    each(Failed.activeQuestions(), function (q) {
      if (!filter || q.test.path === filter || q.test.path.indexOf(filter + '/') === 0) { out.push(q); }
    });
    return out;
  }

  // Quita de falladas todas las visibles con el filtro actual
  function masterVisible(filter) {
    var qs = activeInFolder(filter);
    if (!qs.length) { return; }
    var msg = filter
      ? '¿Quitar de falladas ' + (qs.length === 1 ? 'la pregunta' : 'las ' + qs.length + ' preguntas') + ' de «' + filter + '»?'
      : '¿Vaciar la lista de falladas? Se quitarán ' + plural(qs.length, 'pregunta', 'preguntas') + '.';
    if (!window.confirm(msg)) { return; }
    each(qs, function (q) { Failed.master(q.id); });
    state.failedKeep = [];
    syncAll();
    route();
  }

  function setMastered(qid, mastered) {
    var s = state.session;
    if (mastered) {
      Failed.master(qid);
      if (state.failedKeep.indexOf(qid) < 0) { state.failedKeep.push(qid); }
    } else {
      Failed.restore(qid);
    }
    var q = state.bank.questions[qid];
    if (q) { refreshMaster(q); }
    syncAll();
    updateProgress();
  }

  /* =====================================================================
   * Estadísticas
   *
   * Salen del registro de respuestas (Answers.log). "Practicadas": preguntas
   * respondidas al menos una vez. "Dominadas": preguntas cuya última respuesta
   * fue correcta. Los porcentajes se calculan sobre las preguntas no anuladas.
   * ===================================================================== */

  var SVGNS = 'http://www.w3.org/2000/svg';
  // Los colores de los gráficos y de los iconos están en app.css (clases s-* para el
  // trazo y f-* para el relleno), para que cambien con el tema claro u oscuro.

  function svgEl(tag, attrs, text) {
    var n = document.createElementNS(SVGNS, tag);
    for (var k in attrs) {
      if (attrs.hasOwnProperty(k)) { n.setAttribute(k, attrs[k]); }
    }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  function folderQuestions(path) {
    var out = [];
    each(state.bank.qList, function (q) {
      if (!path || q.test.path === path || q.test.path.indexOf(path + '/') === 0) { out.push(q); }
    });
    return out;
  }

  // Resumen de un conjunto de preguntas a partir del registro ordenado
  function scopeStats(qs, sorted) {
    var inScope = {};
    var st = { total: 0, ok: 0, ko: 0, practiced: 0, mastered: 0, last: '', events: [] };
    each(qs, function (q) { if (q.answer) { inScope[q.id] = true; st.total++; } });
    var per = {};
    each(sorted, function (e) {
      if (!inScope[e.id]) { return; }
      st.events.push(e);
      var p = per[e.id];
      if (!p) { p = per[e.id] = { lastOk: false }; st.practiced++; }
      if (p.lastOk && !e.ok) { st.mastered--; } else if (!p.lastOk && e.ok) { st.mastered++; }
      p.lastOk = e.ok;
      if (e.ok) { st.ok++; } else { st.ko++; }
      st.last = e.at;
    });
    return st;
  }

  // Periodos del gráfico: por días, o por semanas si hay más de 45 días de datos.
  // Empieza un periodo antes de la primera respuesta, para que la progresión parta de cero.
  function makeBuckets(firstAt) {
    var end = today();
    var first = parseDay(firstAt) || end;
    if (first > end) { first = end; }
    var step = Math.round((end - first) / 86400000) > 45 ? 7 : 1;
    var start = step === 7 ? addDays(first, -((first.getDay() + 6) % 7)) : first;
    start = addDays(start, -step);
    var out = [];
    for (var d = start; d <= end; d = addDays(d, step)) {
      out.push({
        to: dayKey(addDays(d, step - 1)),
        short: shortDay(d),
        label: (step === 7 ? 'Semana del ' : '') + shortDay(d) + ' ' + d.getFullYear()
      });
    }
    return { list: out, step: step };
  }

  // Valores de cada periodo: aciertos y fallos del periodo, y practicadas y
  // dominadas acumuladas al final del periodo.
  function replay(events, buckets) {
    var per = {};
    var practiced = 0;
    var mastered = 0;
    var j = 0;
    var out = [];
    each(buckets, function (b) {
      var ok = 0;
      var ko = 0;
      while (j < events.length && events[j].at.slice(0, 10) <= b.to) {
        var e = events[j++];
        var p = per[e.id];
        if (!p) { p = per[e.id] = { lastOk: false }; practiced++; }
        if (p.lastOk && !e.ok) { mastered--; } else if (!p.lastOk && e.ok) { mastered++; }
        p.lastOk = e.ok;
        if (e.ok) { ok++; } else { ko++; }
      }
      out.push({ ok: ok, ko: ko, practiced: practiced, mastered: mastered });
    });
    return out;
  }

  // Con muchas preguntas los porcentajes pequeños importan: un decimal por debajo del 10 %
  function fmtPct(v) {
    if (v > 0 && v < 10) { return (Math.round(v * 10) / 10).toFixed(1).replace('.', ',') + ' %'; }
    return Math.round(v) + ' %';
  }

  // Eje de porcentajes: el tope redondo más pequeño que cubre el máximo, y su paso
  var PCT_AXES = [[1, 0.25], [2, 0.5], [5, 1], [10, 2], [20, 5], [40, 10], [60, 20], [80, 20], [100, 25]];
  function pctAxis(v) {
    for (var i = 0; i < PCT_AXES.length; i++) { if (v <= PCT_AXES[i][0]) { return PCT_AXES[i]; } }
    return PCT_AXES[PCT_AXES.length - 1];
  }

  /* ---------- gráficos (SVG, con tooltip al pasar el ratón o tocar) ---------- */

  function chartTip(box) {
    var tip = el('div', { 'class': 'chart-tip hidden' });
    box.appendChild(tip);
    return {
      show: function (lines, x, y) {
        clearNode(tip);
        each(lines, function (l, i) {
          var row = el('div', i === 0 ? { 'class': 'tip-title' } : null);
          if (l.color) { row.appendChild(el('span', { 'class': 'tip-key ' + l.color })); }
          row.appendChild(document.createTextNode(l.text));
          tip.appendChild(row);
        });
        setClass(tip, 'hidden', false);
        var w = tip.offsetWidth;
        var left = Math.max(0, Math.min(x + 12, box.clientWidth - w));
        if (x + 12 + w > box.clientWidth && x - 12 - w >= 0) { left = x - 12 - w; }
        tip.style.left = left + 'px';
        tip.style.top = Math.max(0, y - 10) + 'px';
      },
      hide: function () { setClass(tip, 'hidden', true); }
    };
  }

  // Llama a fn(x relativo al SVG) al mover el ratón o el dedo; hide al salir.
  function onPointer(node, svg, fn, hide) {
    function at(ev) {
      var pt = ev.touches && ev.touches.length ? ev.touches[0] : ev;
      var r = svg.getBoundingClientRect();
      fn(pt.clientX - r.left, pt.clientY - r.top);
    }
    node.addEventListener('mousemove', at);
    node.addEventListener('touchstart', at);
    node.addEventListener('touchmove', function (ev) { at(ev); });
    node.addEventListener('mouseleave', hide);
  }

  function xTicks(svg, buckets, xOf, y, width) {
    var n = buckets.length;
    var fit = Math.max(2, Math.min(6, Math.floor(width / 60))); // etiquetas que caben sin pisarse
    var every = Math.max(1, Math.ceil(n / fit));
    for (var i = n - 1; i >= 0; i -= every) {
      svg.appendChild(svgEl('text', { x: xOf(i), y: y, 'text-anchor': 'middle', 'class': 'tick' }, buckets[i].short));
    }
  }

  function chartSize(box, h) {
    return { W: Math.max(260, box.clientWidth || 600), H: h };
  }

  // Progresión: % de preguntas practicadas y dominadas (un solo eje, 0-100 %)
  function drawProgress(box, buckets, rows, total) {
    clearNode(box);
    var sz = chartSize(box, 230);
    var W = sz.W, H = sz.H, L = 44, R = 50, T = 12, B = 28;
    var pw = W - L - R, ph = H - T - B, n = buckets.length;
    var top = 0;
    each(rows, function (r) { top = Math.max(top, pct(r.practiced, total)); });
    var axis = pctAxis(top);
    top = axis[0];
    var xOf = function (i) { return L + (n === 1 ? pw / 2 : i * pw / (n - 1)); };
    var yOf = function (v) { return T + ph - v / top * ph; };
    var svg = svgEl('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, 'class': 'chart-svg',
      role: 'img', 'aria-label': 'Progresión de las preguntas practicadas y dominadas' });
    for (var v = 0; v <= top + 1e-9; v += axis[1]) {
      svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: yOf(v), y2: yOf(v), 'class': v ? 's-grid' : 's-axis', 'stroke-width': 1, 'shape-rendering': 'crispEdges' }));
      svg.appendChild(svgEl('text', { x: L - 6, y: yOf(v) + 4, 'text-anchor': 'end', 'class': 'tick' }, String(Math.round(v * 100) / 100).replace('.', ',') + ' %'));
    }
    xTicks(svg, buckets, xOf, H - 8, pw);
    var defs = [
      { key: 'practiced', name: 'Practicadas' },
      { key: 'mastered', name: 'Dominadas' }
    ];
    var ends = [];
    each(defs, function (d) {
      var pts = rows.map(function (r, i) { return xOf(i).toFixed(1) + ',' + yOf(pct(r[d.key], total)).toFixed(1); });
      svg.appendChild(svgEl('polyline', { points: pts.join(' '), fill: 'none', 'class': 's-' + d.key, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      ends.push(pct(rows[n - 1][d.key], total));
    });
    // valor final de cada línea, solo si no se pisan
    var far = Math.abs(yOf(ends[0]) - yOf(ends[1])) >= 14;
    each(defs, function (d, i) {
      svg.appendChild(svgEl('circle', { cx: xOf(n - 1), cy: yOf(ends[i]), r: 4, 'class': 'dot f-' + d.key, 'stroke-width': 2 }));
      if (far || i === 0) {
        var ly = yOf(ends[i]) + 4 + (!far ? -10 : 0);
        svg.appendChild(svgEl('text', { x: xOf(n - 1) + 9, y: ly, 'class': 'end-label' }, fmtPct(ends[i])));
      }
    });
    var cross = svgEl('line', { y1: T, y2: T + ph, 'class': 's-axis', 'stroke-width': 1, visibility: 'hidden' });
    svg.appendChild(cross);
    var dots = defs.map(function (d) {
      var c = svgEl('circle', { r: 4, 'class': 'dot f-' + d.key, 'stroke-width': 2, visibility: 'hidden' });
      svg.appendChild(c);
      return c;
    });
    var hit = svgEl('rect', { x: L - 6, y: 0, width: pw + 12, height: H, fill: '#fff', 'fill-opacity': 0 });
    svg.appendChild(hit);
    box.appendChild(svg);
    var tip = chartTip(box);
    onPointer(hit, svg, function (px) {
      var i = n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round((px - L) / (pw / (n - 1)))));
      var x = xOf(i);
      cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
      var lines = [{ text: buckets[i].label }];
      each(defs, function (d, k) {
        var v = rows[i][d.key];
        dots[k].setAttribute('cx', x); dots[k].setAttribute('cy', yOf(pct(v, total))); dots[k].setAttribute('visibility', 'visible');
        lines.push({ color: d.key, text: d.name + ': ' + v + ' de ' + total + ' (' + fmtPct(pct(v, total)) + ')' });
      });
      tip.show(lines, x, T);
    }, function () {
      cross.setAttribute('visibility', 'hidden');
      each(dots, function (dt) { dt.setAttribute('visibility', 'hidden'); });
      tip.hide();
    });
  }

  function niceMax(v) {
    if (v <= 4) { return 4; }
    var steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
    for (var i = 0; i < steps.length; i++) {
      if (steps[i] * 4 >= v) { return steps[i] * 4; }
    }
    return Math.ceil(v / 1000) * 1000;
  }

  // Rectángulo con las esquinas de arriba redondeadas (extremo de la barra)
  function roundTopPath(x, y, w, h, r) {
    r = Math.min(r, h, w / 2);
    return 'M' + x + ',' + (y + h) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
      'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + h) + 'Z';
  }

  // Respuestas de cada periodo: aciertos (abajo) y fallos (arriba)
  function drawAnswers(box, buckets, rows) {
    clearNode(box);
    var sz = chartSize(box, 200);
    var W = sz.W, H = sz.H, L = 44, R = 50, T = 12, B = 28;
    var pw = W - L - R, ph = H - T - B, n = buckets.length;
    var max = 0;
    each(rows, function (r) { max = Math.max(max, r.ok + r.ko); });
    max = niceMax(max);
    var band = pw / n;
    var bw = Math.max(2, Math.min(24, band * 0.6));
    var xOf = function (i) { return L + band * (i + 0.5); };
    var yOf = function (v) { return T + ph - v / max * ph; };
    var svg = svgEl('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, 'class': 'chart-svg',
      role: 'img', 'aria-label': 'Aciertos y fallos por periodo' });
    for (var k = 0; k <= 4; k++) {
      var v = max * k / 4;
      svg.appendChild(svgEl('line', { x1: L, x2: W - R, y1: yOf(v), y2: yOf(v), 'class': k ? 's-grid' : 's-axis', 'stroke-width': 1, 'shape-rendering': 'crispEdges' }));
      svg.appendChild(svgEl('text', { x: L - 6, y: yOf(v) + 4, 'text-anchor': 'end', 'class': 'tick' }, String(v)));
    }
    xTicks(svg, buckets, xOf, H - 8, pw);
    var base = yOf(0);
    each(rows, function (r, i) {
      var x = xOf(i) - bw / 2;
      var okH = r.ok / max * ph;
      var koH = r.ko / max * ph;
      if (r.ok) {
        svg.appendChild(r.ko ? svgEl('rect', { x: x, y: base - okH, width: bw, height: okH, 'class': 'f-ok' })
          : svgEl('path', { d: roundTopPath(x, base - okH, bw, okH, 4), 'class': 'f-ok' }));
      }
      if (r.ko) {
        var gap = r.ok ? 2 : 0;
        var h = Math.max(1, koH - gap);
        svg.appendChild(svgEl('path', { d: roundTopPath(x, base - okH - gap - h, bw, h, 4), 'class': 'f-ko' }));
      }
    });
    var hit = svgEl('rect', { x: L, y: 0, width: pw, height: H, fill: '#fff', 'fill-opacity': 0 });
    svg.appendChild(hit);
    box.appendChild(svg);
    var tip = chartTip(box);
    onPointer(hit, svg, function (px) {
      var i = Math.max(0, Math.min(n - 1, Math.floor((px - L) / band)));
      var r = rows[i];
      var tot = r.ok + r.ko;
      tip.show([
        { text: buckets[i].label },
        { color: 'ok', text: plural(r.ok, 'acierto', 'aciertos') },
        { color: 'ko', text: plural(r.ko, 'fallo', 'fallos') },
        { text: tot ? 'Acierto: ' + fmtPct(pct(r.ok, tot)) : 'Sin respuestas' }
      ], xOf(i), yOf(r.ok + r.ko) - 20);
    }, function () { tip.hide(); });
  }

  // Minigráfico de la progresión (dominadas) para las tablas; escala propia de cada fila
  function sparkline(rows, total) {
    var W = 96, H = 26, P = 4;
    var n = rows.length;
    var top = 0;
    each(rows, function (r) { top = Math.max(top, pct(r.mastered, total)); });
    top = pctAxis(Math.max(top, 1))[0];
    var xOf = function (i) { return P + (n === 1 ? (W - 2 * P) / 2 : i * (W - 2 * P) / (n - 1)); };
    var yOf = function (r) { return H - P - pct(r.mastered, total) / top * (H - 2 * P); };
    var svg = svgEl('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, 'class': 'spark', 'aria-hidden': 'true' });
    svg.appendChild(svgEl('line', { x1: P, x2: W - P, y1: H - P, y2: H - P, 'class': 's-grid', 'stroke-width': 1 }));
    svg.appendChild(svgEl('polyline', {
      points: rows.map(function (r, i) { return xOf(i).toFixed(1) + ',' + yOf(r).toFixed(1); }).join(' '),
      fill: 'none', 'class': 's-mastered', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round'
    }));
    svg.appendChild(svgEl('circle', { cx: xOf(n - 1), cy: yOf(rows[n - 1]), r: 3, 'class': 'dot f-mastered', 'stroke-width': 1.5 }));
    return svg;
  }

  function addChart(main, title, sub, legend, draw) {
    var panel = el('div', { 'class': 'panel chart-panel' });
    panel.appendChild(el('h2', { text: title }));
    if (sub) { panel.appendChild(el('p', { 'class': 'meta', text: sub })); }
    if (legend) {
      var lg = el('div', { 'class': 'chart-legend' });
      each(legend, function (l) {
        lg.appendChild(el('span', { 'class': 'lg-item' }, [el('span', { 'class': 'tip-key ' + l[0] }), l[1]]));
      });
      panel.appendChild(lg);
    }
    var box = el('div', { 'class': 'chart' });
    panel.appendChild(box);
    main.appendChild(panel);
    var c = { box: box, w: 0, draw: function () { c.w = box.clientWidth; draw(box); } };
    state.charts.push(c);
    c.draw();
    return panel;
  }

  function statTile(label, value, sub) {
    return el('div', { 'class': 'tile' }, [
      el('div', { 'class': 'tile-label', text: label }),
      el('div', { 'class': 'tile-value', text: value }),
      sub ? el('div', { 'class': 'tile-sub', text: sub }) : null
    ]);
  }

  function meter(v, total) {
    var bar = el('span', { 'class': 'meter' });
    var fill = el('span', { 'class': 'meter-fill' });
    fill.style.width = Math.round(pct(v, total)) + '%';
    bar.appendChild(fill);
    return bar;
  }

  function statsCrumbs(path, last) {
    var box = el('div', { 'class': 'crumbs' });
    box.appendChild(el('a', { href: '#/' }, 'Inicio'));
    box.appendChild(el('span', { 'class': 'sep' }, '›'));
    box.appendChild(el('a', { href: '#/estadisticas' }, 'Estadísticas'));
    var parts = path ? path.split('/') : [];
    each(parts, function (p, i) {
      box.appendChild(el('span', { 'class': 'sep' }, '›'));
      box.appendChild(el('a', { href: '#/estadisticas/' + enc(parts.slice(0, i + 1).join('/')) }, p));
    });
    if (last) {
      box.appendChild(el('span', { 'class': 'sep' }, '›'));
      box.appendChild(el('span', null, last));
    }
    return box;
  }

  function td(content, cls) { return el('td', cls ? { 'class': cls } : null, content); }

  function viewStats(main, arg, isTest) {
    markActiveNav('estadisticas', null);
    var t = isTest ? state.bank.tests[arg] : null;
    var f = isTest ? null : state.bank.folders[arg || ''];
    if (isTest ? !t : !f) {
      main.appendChild(el('p', { 'class': 'empty', text: isTest ? 'No existe este test.' : 'No existe esta carpeta.' }));
      return;
    }
    var qs = isTest ? t.questions : folderQuestions(f.path);
    if (isTest) {
      main.appendChild(statsCrumbs(t.path, t.name));
    } else if (f.path) {
      var parent = f.path.lastIndexOf('/') < 0 ? '' : f.path.slice(0, f.path.lastIndexOf('/'));
      main.appendChild(statsCrumbs(parent, f.name));
    } else {
      main.appendChild(crumbs('', 'Estadísticas'));
    }
    main.appendChild(el('h1', { text: isTest ? t.name : (f.path ? f.name : 'Estadísticas') }));
    main.appendChild(el('p', { 'class': 'subtitle', text: 'Cuentan las preguntas corregidas («Corregir» o «Corregir todas»); las que se dejan sin contestar no cuentan. ' +
      'Dominadas: preguntas cuya última respuesta fue correcta.' }));
    if (isTest) {
      main.appendChild(el('div', { 'class': 'btn-row' }, el('a', { 'class': 'btn secondary small', href: '#/t/' + t.id }, 'Ir al test')));
    }
    errorBanner(main);

    var sorted = Answers.sorted();
    var st = scopeStats(qs, sorted);
    var answered = st.ok + st.ko;
    main.appendChild(el('div', { 'class': 'tiles' }, [
      statTile('Practicadas', st.practiced + ' de ' + st.total, fmtPct(pct(st.practiced, st.total)) + ' de las preguntas'),
      statTile('Dominadas', String(st.mastered), fmtPct(pct(st.mastered, st.total)) + ' de las preguntas'),
      statTile('Acierto', answered ? fmtPct(pct(st.ok, answered)) : '—',
        answered ? plural(st.ok, 'acierto', 'aciertos') + ' · ' + plural(st.ko, 'fallo', 'fallos') : 'Sin respuestas'),
      statTile('Última vez', st.last ? fmtDate(st.last) : '—', st.last ? agoText(st.last) : 'Nunca')
    ]));

    var bk = makeBuckets(st.events.length ? st.events[0].at : '');
    if (!st.events.length) {
      main.appendChild(el('p', { 'class': 'empty', text: 'Todavía no has corregido ninguna pregunta de ' + (isTest ? 'este test' : (f.path ? 'esta carpeta' : 'ningún test')) + '.' }));
    } else {
      var rows = replay(st.events, bk.list);
      var per = bk.step === 7 ? 'semana' : 'día';
      addChart(main, 'Progresión', 'Porcentaje de las ' + st.total + ' preguntas, al final de cada ' + per + '.',
        [['practiced', 'Practicadas'], ['mastered', 'Dominadas']],
        function (box) { drawProgress(box, bk.list, rows, st.total); });
      var p2 = addChart(main, 'Respuestas por ' + per, null, [['ok', 'Aciertos'], ['ko', 'Fallos']],
        function (box) { drawAnswers(box, bk.list, rows); });
      p2.appendChild(dataTable(bk.list, rows, st.total));
    }

    if (isTest) { questionTable(main, t); } else { childTable(main, f, sorted, bk.list); }
  }

  // Tabla con los datos de los gráficos (se despliega)
  function dataTable(buckets, rows, total) {
    var wrap = el('div', { 'class': 'data-toggle' });
    wrap.appendChild(el('button', { type: 'button', 'class': 'btn ghost small', 'data-act': 'toggle-data' }, 'Ver los datos'));
    var table = el('table', { 'class': 'stats-table' });
    table.appendChild(el('tr', null, [el('th', { text: 'Periodo' }), el('th', { 'class': 'num', text: 'Aciertos' }),
      el('th', { 'class': 'num', text: 'Fallos' }), el('th', { 'class': 'num', text: 'Acierto' }),
      el('th', { 'class': 'num', text: 'Practicadas' }), el('th', { 'class': 'num', text: 'Dominadas' })]));
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      var tot = r.ok + r.ko;
      table.appendChild(el('tr', null, [td(buckets[i].label), td(String(r.ok), 'num'), td(String(r.ko), 'num'),
        td(tot ? fmtPct(pct(r.ok, tot)) : '—', 'num'),
        td(r.practiced + ' (' + fmtPct(pct(r.practiced, total)) + ')', 'num'),
        td(r.mastered + ' (' + fmtPct(pct(r.mastered, total)) + ')', 'num')]));
    }
    wrap.appendChild(el('div', { 'class': 'table-wrap' }, table));
    return wrap;
  }

  // Una fila por subcarpeta (tema) y por test, con su minigráfico de progresión
  function childTable(main, f, sorted, buckets) {
    var items = [];
    each(f.folders, function (sub) { items.push({ name: sub.name, href: '#/estadisticas/' + enc(sub.path), qs: folderQuestions(sub.path), folder: true }); });
    each(f.tests, function (t) { items.push({ name: t.name, href: '#/estadisticas-test/' + t.id, qs: t.questions, folder: false }); });
    if (!items.length) { return; }
    main.appendChild(el('h2', { text: f.folders.length ? 'Por tema' : 'Por test' }));
    var table = el('table', { 'class': 'stats-table by-topic' });
    table.appendChild(el('tr', null, [el('th', { text: 'Nombre' }), el('th', { text: 'Practicadas' }),
      el('th', { 'class': 'num', text: 'Acierto' }), el('th', { 'class': 'num', text: 'Dominadas' }),
      el('th', { text: 'Progresión' }), el('th', { text: 'Última vez' })]));
    each(items, function (it) {
      var st = scopeStats(it.qs, sorted);
      var answered = st.ok + st.ko;
      var spark = st.events.length ? sparkline(replay(st.events, buckets), st.total) : null;
      table.appendChild(el('tr', null, [
        td(el('a', { href: it.href, 'class': it.folder ? 'is-folder' : null }, it.name), 'name'),
        td([meter(st.practiced, st.total), el('span', { 'class': 'meter-text', text: st.practiced + '/' + st.total })], 'nowrap'),
        td(answered ? fmtPct(pct(st.ok, answered)) : '—', 'num'),
        td(st.events.length ? fmtPct(pct(st.mastered, st.total)) : '—', 'num'),
        td(spark || el('span', { 'class': 'muted', text: '—' })),
        td(st.last ? fmtDate(st.last) : el('span', { 'class': 'muted', text: 'Nunca' }), 'nowrap')
      ]));
    });
    main.appendChild(el('div', { 'class': 'table-wrap' }, table));
  }

  // En un test: una fila por pregunta
  function questionTable(main, t) {
    if (!t.questions.length) { return; }
    main.appendChild(el('h2', { text: 'Por pregunta' }));
    var table = el('table', { 'class': 'stats-table by-question' });
    table.appendChild(el('tr', null, [el('th', { text: 'Pregunta' }), el('th', { 'class': 'num', text: 'Aciertos' }),
      el('th', { 'class': 'num', text: 'Fallos' }), el('th', { text: 'Última vez' }), el('th', { text: 'Última respuesta' })]));
    each(t.questions, function (q) {
      var h = questionHistory(q.id);
      var lastRes = h.lastOk === null ? el('span', { 'class': 'muted', text: q.answer ? '—' : 'Anulada' })
        : el('span', { 'class': h.lastOk ? 'h-ok' : 'h-ko', text: h.lastOk ? '✓ Acierto' : '✗ Fallo' });
      var text = q.text.length > 110 ? q.text.slice(0, 107) + '…' : q.text;
      table.appendChild(el('tr', null, [
        td([el('b', { text: q.label + '. ' }), text], 'name'),
        td(String(h.ok), 'num'),
        td(String(h.ko), 'num'),
        td(h.last ? fmtDate(h.last) : el('span', { 'class': 'muted', text: 'Nunca' }), 'nowrap'),
        td(lastRes, 'nowrap')
      ]));
    });
    main.appendChild(el('div', { 'class': 'table-wrap' }, table));
  }

  /* ---------- Administración ---------- */

  function viewAdmin(main) {
    markActiveNav('admin', null);
    main.appendChild(crumbs('', 'Administración'));
    main.appendChild(el('h1', { text: 'Administración' }));

    var id = sheetId();
    var st = el('div', { 'class': 'panel' });
    st.appendChild(el('h2', { text: 'Estado' }));
    st.appendChild(el('p', { 'class': 'kv' }, [el('b', { text: 'Cuenta' }), state.user.email]));
    var sheetLine = el('p', { 'class': 'kv' }, [el('b', { text: 'Hoja de cálculo' })]);
    if (DEMO) { sheetLine.appendChild(document.createTextNode('modo demo (build/preguntas.json)')); }
    else if (id) {
      sheetLine.appendChild(el('a', { href: 'https://docs.google.com/spreadsheets/d/' + enc(id) + '/edit', target: '_blank', rel: 'noopener' }, id));
      if (lsGet('sheetIdLocal', '')) {
        sheetLine.appendChild(el('span', { 'class': 'muted', text: ' (guardada solo en este dispositivo) ' }));
        sheetLine.appendChild(el('button', { type: 'button', 'class': 'btn ghost small', 'data-act': 'forget-sheet' }, 'Olvidar'));
      }
    } else { sheetLine.appendChild(el('span', { 'class': 'muted', text: 'sin configurar' })); }
    st.appendChild(sheetLine);
    if (state.bank) {
      st.appendChild(el('p', { 'class': 'kv' }, [el('b', { text: 'Preguntas' }),
        plural(state.bank.testList.length, 'test', 'tests') + ' · ' + plural(state.bank.qList.length, 'pregunta', 'preguntas')]));
    }
    if (state.loadError) { st.appendChild(el('div', { 'class': 'banner error', text: state.loadError })); }
    if (!DEMO && id) {
      st.appendChild(el('div', { 'class': 'btn-row' }, el('button', { type: 'button', 'class': 'btn secondary', 'data-act': 'reload-bank' }, 'Recargar preguntas desde la hoja')));
    }
    main.appendChild(st);

    if (!id && !DEMO) {
      main.appendChild(el('div', { 'class': 'banner' },
        'Primer uso: genera build/preguntas.json con tools/parse_pdfs.py, selecciónalo abajo y pulsa "Crear hoja nueva". ' +
        'Después copia el ID en SPREADSHEET_ID (js/config.js) y comparte la hoja con la otra cuenta como Editor.'));
    }

    var imp = el('div', { 'class': 'panel' });
    imp.appendChild(el('h2', { text: 'Importar preguntas' }));
    imp.appendChild(el('p', { text: 'Selecciona el fichero build/preguntas.json generado a partir de los PDFs con tools/parse_pdfs.py. ' +
      'Reemplazar las preguntas no borra las preguntas falladas.' }));
    var input = el('input', { type: 'file', accept: '.json,application/json', id: 'importFile' });
    imp.appendChild(input);
    var info = el('div', { 'class': 'log', id: 'importInfo' });
    imp.appendChild(info);
    var row = el('div', { 'class': 'btn-row' });
    row.appendChild(el('button', { type: 'button', 'class': 'btn is-disabled', 'data-act': 'create-sheet', id: 'btnCreate', disabled: true }, 'Crear hoja nueva con estas preguntas'));
    if (id) {
      row.appendChild(el('button', { type: 'button', 'class': 'btn danger is-disabled', 'data-act': 'replace-sheet', id: 'btnReplace', disabled: true }, 'Reemplazar las preguntas de la hoja actual'));
    }
    imp.appendChild(row);
    imp.appendChild(el('div', { 'class': 'log', id: 'importLog' }));
    if (DEMO) {
      input.disabled = true;
      info.textContent = 'No disponible en modo demo.';
    }
    main.appendChild(imp);

    var dev = el('div', { 'class': 'panel' });
    dev.appendChild(el('h2', { text: 'Este dispositivo' }));
    dev.appendChild(el('p', { text: 'Las respuestas que estás contestando se guardan en el dispositivo para no perderlas al recargar la página.' }));
    dev.appendChild(el('button', { type: 'button', 'class': 'btn secondary', 'data-act': 'clear-local' }, 'Borrar respuestas en curso de este dispositivo'));
    main.appendChild(dev);
  }

  var importRows = null;

  function onImportFile(input) {
    var info = $('importInfo');
    importRows = null;
    setImportButtons(false);
    var file = input.files && input.files[0];
    if (!file) { return; }
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var rows = jsonToRows(JSON.parse(reader.result));
        var b = buildBank(rows);
        importRows = rows;
        info.textContent = 'Fichero válido: ' + plural(b.testList.length, 'test', 'tests') + ', ' +
          plural(b.qList.length, 'pregunta', 'preguntas') + ' (' + rows.length + ' filas).';
        setImportButtons(true);
      } catch (e) {
        info.textContent = 'Fichero no válido: ' + e.message;
      }
    };
    reader.onerror = function () { info.textContent = 'No se ha podido leer el fichero.'; };
    reader.readAsText(file, 'utf-8');
  }

  function setImportButtons(on) {
    each(['btnCreate', 'btnReplace'], function (bid) {
      var b = $(bid);
      if (b) { b.disabled = !on; setClass(b, 'is-disabled', !on); }
    });
  }

  function importLog(msg) {
    var l = $('importLog');
    if (l) { l.textContent = msg; }
  }

  function sheetProps(title, rows, cols) {
    return { properties: { title: title, gridProperties: { rowCount: rows, columnCount: cols || BANK_HEADER.length, frozenRowCount: 1 } } };
  }

  function writeBankValues(id, rows) {
    return api('POST', SHEETS_API + '/' + enc(id) + '/values:batchUpdate', {
      valueInputOption: 'RAW',
      data: [{ range: BANK_SHEET + '!A1', values: [BANK_HEADER].concat(rows) }]
    });
  }

  function createSheet(rows) {
    var body = {
      properties: { title: (CFG.APP_TITLE || 'Test DFG') + ' - preguntas', locale: 'es_ES' },
      sheets: [sheetProps(BANK_SHEET, rows.length + 50), sheetProps(FAIL_SHEET, 200), sheetProps(ANS_SHEET, 1000, ANS_HEADER.length),
        sheetProps(NOTE_SHEET, 1000, NOTE_HEADER.length)]
    };
    var newId;
    return api('POST', SHEETS_API, body).then(function (ss) {
      newId = ss.spreadsheetId;
      importLog('Hoja creada. Escribiendo ' + rows.length + ' filas…');
      return writeBankValues(newId, rows);
    }).then(function () {
      return api('PUT', valuesUrl(newId, FAIL_SHEET + '!A1:J1') + '?valueInputOption=RAW', { values: [FAIL_HEADER] });
    }).then(function () {
      return api('PUT', valuesUrl(newId, ANS_SHEET + '!A1:D1') + '?valueInputOption=RAW', { values: [ANS_HEADER] });
    }).then(function () {
      return api('PUT', valuesUrl(newId, headerRange(NOTE_SHEET, NOTE_HEADER)) + '?valueInputOption=RAW', { values: [NOTE_HEADER] });
    }).then(function () { return newId; });
  }

  function replaceSheet(id, rows) {
    var hadFailed = true;
    var hadAnswers = true;
    var hadNotes = true;
    return api('GET', SHEETS_API + '/' + enc(id) + '?fields=sheets.properties').then(function (ss) {
      var props = {};
      each((ss && ss.sheets) || [], function (sh) { props[sh.properties.title] = sh.properties; });
      var reqs = [];
      if (props[BANK_SHEET]) {
        var grid = props[BANK_SHEET].gridProperties || {};
        reqs.push({
          updateSheetProperties: {
            properties: {
              sheetId: props[BANK_SHEET].sheetId,
              gridProperties: {
                rowCount: Math.max(grid.rowCount || 0, rows.length + 50),
                columnCount: Math.max(grid.columnCount || 0, BANK_HEADER.length)
              }
            },
            fields: 'gridProperties.rowCount,gridProperties.columnCount'
          }
        });
      } else {
        reqs.push({ addSheet: sheetProps(BANK_SHEET, rows.length + 50) });
      }
      if (!props[FAIL_SHEET]) {
        hadFailed = false;
        reqs.push({ addSheet: sheetProps(FAIL_SHEET, 200) });
      }
      if (!props[ANS_SHEET]) {
        hadAnswers = false;
        reqs.push({ addSheet: sheetProps(ANS_SHEET, 1000, ANS_HEADER.length) });
      }
      if (!props[NOTE_SHEET]) {
        hadNotes = false;
        reqs.push({ addSheet: sheetProps(NOTE_SHEET, 1000, NOTE_HEADER.length) });
      }
      return api('POST', SHEETS_API + '/' + enc(id) + ':batchUpdate', { requests: reqs });
    }).then(function () {
      importLog('Borrando las preguntas anteriores…');
      return api('POST', valuesUrl(id, BANK_SHEET + '!A:K') + ':clear', {});
    }).then(function () {
      importLog('Escribiendo ' + rows.length + ' filas…');
      return writeBankValues(id, rows);
    }).then(function () {
      if (!hadFailed) {
        return api('PUT', valuesUrl(id, FAIL_SHEET + '!A1:J1') + '?valueInputOption=RAW', { values: [FAIL_HEADER] });
      }
    }).then(function () {
      if (!hadAnswers) {
        Answers.missingSheet = false;
        return api('PUT', valuesUrl(id, ANS_SHEET + '!A1:D1') + '?valueInputOption=RAW', { values: [ANS_HEADER] });
      }
    }).then(function () {
      if (!hadNotes) {
        Notes.missingSheet = false;
        return api('PUT', valuesUrl(id, headerRange(NOTE_SHEET, NOTE_HEADER)) + '?valueInputOption=RAW', { values: [NOTE_HEADER] });
      }
    });
  }

  function doCreateSheet() {
    if (!importRows) { return; }
    setImportButtons(false);
    importLog('Creando la hoja de cálculo…');
    createSheet(importRows).then(function (newId) {
      lsSet('sheetIdLocal', newId);
      BankCache.expire(newId);
      importLog('Hoja creada.\n\nID: ' + newId + '\n\nPasos siguientes:\n' +
        '1. Pon este ID en SPREADSHEET_ID dentro de js/config.js y publica el cambio.\n' +
        '2. Abre la hoja en Google Drive y compártela como Editor con la otra cuenta autorizada.\n\n' +
        'Mientras tanto, este dispositivo ya usa la hoja nueva. Recargando…');
      setTimeout(function () { location.hash = '#/'; location.reload(); }, 2500);
    }, function (err) {
      setImportButtons(true);
      importLog('Error al crear la hoja: ' + err.message);
    });
  }

  function doReplaceSheet() {
    var id = sheetId();
    if (!importRows || !id) { return; }
    if (!window.confirm('Se sustituirán todas las preguntas de la hoja por las del fichero. Las preguntas falladas y las anotaciones se conservan. ¿Continuar?')) { return; }
    setImportButtons(false);
    importLog('Preparando la hoja…');
    replaceSheet(id, importRows).then(function () {
      BankCache.expire(id);
      importLog('Preguntas reemplazadas. Recargando…');
      setTimeout(function () { location.reload(); }, 1200);
    }, function (err) {
      setImportButtons(true);
      importLog('Error al reemplazar las preguntas: ' + err.message);
    });
  }

  function clearLocalAnswers() {
    if (!window.confirm('¿Borrar las respuestas en curso y los últimos resultados guardados en este dispositivo?')) { return; }
    var toDel = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (/^tdfg:(st|res):/.test(k)) { toDel.push(k); }
      }
      each(toDel, function (k) { localStorage.removeItem(k); });
    } catch (e) { /* ignorar */ }
    for (var mk in memStore) {
      if (memStore.hasOwnProperty(mk) && /tdfg:(st|res):/.test(mk)) { delete memStore[mk]; }
    }
    route();
  }

  function logout() {
    revokeToken();
    Auth.clear();
    lsDel('email');
    try { sessionStorage.clear(); } catch (e) { /* ignorar */ }
    BankCache.clear();
    state.user = null;
    state.bank = null;
    history.replaceState(null, document.title, location.pathname + location.search);
    showScreen('login', { note: 'Has cerrado la sesión.' });
  }

  /* =====================================================================
   * Eventos
   * ===================================================================== */

  function bindEvents() {
    document.addEventListener('click', function (ev) {
      var t = closestAttr(ev.target, 'data-act');
      if (!t || t.disabled) { return; }
      var act = t.getAttribute('data-act');
      var arg = t.getAttribute('data-arg');
      switch (act) {
        case 'login': Auth.start(false, false); break;
        case 'login-other': Auth.start(false, true); break;
        case 'login-consent': Auth.start(false, false, true); break;
        case 'logout': logout(); break;
        case 'reload-page': location.reload(); break;
        case 'menu': toggleMenu(); break;
        case 'menu-close': closeMenu(); break;
        case 'toggle': toggleFolder(arg); break;
        case 'check':
          if (checkQuestion(arg, false)) { saveSession(); updateProgress(); syncAll(); }
          break;
        case 'check-all': checkAll(); break;
        case 'reset': resetSession(); break;
        case 'review-test': clearFinishedSession(arg); break;
        case 'master': setMastered(arg, true); break;
        case 'restore': setMastered(arg, false); break;
        case 'review-add': toggleReview(arg, true); break;
        case 'review-remove': toggleReview(arg, false); break;
        case 'ask-ai': askAi(arg, t.getAttribute('data-ai')); break; // y el enlace abre Claude o Gemini
        case 'copy-context': copyContext(arg, 'Contexto copiado.'); break;
        case 'note': openNote(arg); break;
        case 'note-edit': renderNote(true, Notes.text(noteModal.id)); break;
        case 'note-save': saveNote(); break;
        case 'note-close': closeNote(); break;
        case 'note-back': // clic fuera de la ventana: solo cierra si no se está escribiendo
          if (ev.target === t && !noteModal.input) { closeNote(); }
          break;
        case 'master-visible': masterVisible(arg || ''); break;
        case 'master-correct':
          if (state.session) {
            each(state.session.qs, function (q) {
              if (resultOf(q) === 'ok' && Failed.isActive(q.id)) { setMastered(q.id, true); }
            });
          }
          break;
        case 'toggle-data': setClass(t.parentNode, 'open', !hasClass(t.parentNode, 'open'));
          t.textContent = hasClass(t.parentNode, 'open') ? 'Ocultar los datos' : 'Ver los datos';
          break;
        case 'ctx': setClass(t.parentNode, 'open', !hasClass(t.parentNode, 'open'));
          t.textContent = hasClass(t.parentNode, 'open') ? 'Ocultar enunciado del supuesto' : 'Ver enunciado del supuesto';
          break;
        case 'retry-sync': syncAll(); break;
        case 'reload-bank': BankCache.expire(sheetId()); location.reload(); break;
        case 'create-sheet': doCreateSheet(); break;
        case 'replace-sheet': doReplaceSheet(); break;
        case 'forget-sheet': lsDel('sheetIdLocal'); location.reload(); break;
        case 'clear-local': clearLocalAnswers(); break;
      }
    });

    document.addEventListener('change', function (ev) {
      var t = ev.target;
      if (!t) { return; }
      var qid = t.getAttribute && t.getAttribute('data-qid');
      if (qid && t.type === 'radio' && state.session && !state.session.done[qid]) {
        state.session.sel[qid] = t.value;
        var q = state.bank.questions[qid];
        if (q) { refreshSelection(q); setClass(state.session.cards[qid].hint, 'hidden', true); }
        saveSession();
        updateProgress();
      } else if (t.getAttribute && t.getAttribute('data-filter')) {
        location.hash = '#/falladas' + (t.value ? '/' + enc(t.value) : '');
      } else if (t.id === 'importFile') {
        onImportFile(t);
      }
    });

    document.addEventListener('input', function (ev) {
      if (noteModal && ev.target === noteModal.input) { ssSet('noteDraft', { id: noteModal.id, text: ev.target.value }); }
    });
    document.addEventListener('keydown', noteKeydown);

    window.addEventListener('hashchange', route);
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        each(state.charts, function (c) { if (c.box.clientWidth !== c.w) { c.draw(); } });
      }, 150);
    });
    window.addEventListener('online', function () { syncAll(); });
    var scrollTimer = null;
    window.addEventListener('scroll', function () {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(saveScroll, 200);
    });
    window.addEventListener('pagehide', saveScroll);
    window.addEventListener('beforeunload', saveScroll);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
