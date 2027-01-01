// Prueba el flujo real (OAuth + Sheets API) contra un Google falso interceptado por Playwright.
const { webkit, chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const serve = require('./server');
const PORT = 8766;
const BASE = 'http://127.0.0.1:' + PORT + '/';
const JSON_PATH = path.join(__dirname, '..', 'build', 'preguntas.json');
// Cuentas ficticias: las reales no se escriben en el repositorio (es público).
const TEST_HASHES = ['usuario1@example.com', 'usuario2@example.com'].map(e => require('crypto').createHash('sha256').update(e).digest('hex'));
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('  ok -', m); };

const bankJson = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
const bankRows = bankJson.rows.map(r => [r.id, r.path, r.test, r.order, r.type, r.n, r.text, r.options, r.answer, r.explanation, r.explanations].map(v => v == null ? '' : String(v)));
const FULL_SCOPE = 'email openid https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email';
const NO_SHEETS_SCOPE = 'email openid https://www.googleapis.com/auth/userinfo.email';

function makeGoogle(opts) {
  const g = { email: opts.email, sheets: {}, log: [], authCalls: [] };
  g.sheets.SHEET1 = {
    preguntas: [['id']].concat(bankRows),
    falladas: [['email', 'id'],
      ['otra@x.com', bankRows[5][0], '', '', '', 'activa', '3'],
      ['usuario1@example.com', 'ffffff-404', '', '', '', 'activa', '1']], // id inexistente: se ignora
  };
  g.cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS' };
  g.json = (route, status, body) => route.fulfill({ status, headers: Object.assign({ 'Content-Type': 'application/json' }, g.cors), body: JSON.stringify(body) });
  g.rangeRows = (range) => { const m = /^'?([^'!]+)'?!?([A-Z]+)?(\d+)?/.exec(range); return [m[1], m[3] ? parseInt(m[3], 10) : 1]; };
  return g;
}

async function wire(ctx, g, cfg) {
  await ctx.route('**/js/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: 'var CONFIG = ' + JSON.stringify(Object.assign({
      GOOGLE_CLIENT_ID: 'cid-test', SPREADSHEET_ID: 'SHEET1', APP_TITLE: 'Test DFG',
      ALLOWED_EMAIL_HASHES: TEST_HASHES
    }, cfg || {})) + ';' }));
  await ctx.route('https://accounts.google.com/**', r => {
    const p = Object.fromEntries(new URL(r.request().url()).searchParams);
    g.authCalls.push(p);
    const frag = p.prompt === 'none' && g.silentFails ? 'error=login_required&state=' + p.state
      : 'access_token=TOK' + g.authCalls.length + '&token_type=Bearer&expires_in=3599&state=' + p.state +
        '&scope=' + encodeURIComponent(g.dropSheetsOnce ? NO_SHEETS_SCOPE : FULL_SCOPE);
    g.dropSheetsOnce = false;
    r.fulfill({ status: 200, contentType: 'text/html', body: '<script>location.replace(' + JSON.stringify(p.redirect_uri + '#' + frag) + ')</script>' });
  });
  await ctx.route('https://www.googleapis.com/oauth2/v3/userinfo', r => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: g.cors });
    g.json(r, 200, { email: g.email, email_verified: true, given_name: 'Alberto' });
  });
  await ctx.route('https://oauth2.googleapis.com/**', r => r.fulfill({ status: 200, headers: g.cors, body: '{}' }));
  await ctx.route('https://sheets.googleapis.com/**', r => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: g.cors });
    const u = new URL(req.url());
    const p = decodeURIComponent(u.pathname.replace('/v4/spreadsheets', ''));
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    g.log.push(req.method() + ' ' + p + u.search);
    if (!/Bearer TOK\d+/.test(req.headers().authorization || '')) return g.json(r, 401, { error: { message: 'no auth' } });
    if (g.fail401Once) { g.fail401Once = false; return g.json(r, 401, { error: { message: 'expired' } }); }
    if (g.fail403ScopeOnce) { g.fail403ScopeOnce = false; return g.json(r, 403, { error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED' } }); }
    let m;
    if (req.method() === 'POST' && p === '') {
      const id = 'NEWSHEET'; g.sheets[id] = {}; body.sheets.forEach(s => { g.sheets[id][s.properties.title] = []; });
      return g.json(r, 200, { spreadsheetId: id });
    }
    m = /^\/([^/:]+)(.*)$/.exec(p); const rest = m[2]; const ss = g.sheets[m[1]];
    if (!ss) return g.json(r, 404, { error: { message: 'not found' } });
    if (rest === '/values:batchGet') {
      const rgs = u.searchParams.getAll('ranges');
      const bad = rgs.filter(rg => !ss[g.rangeRows(rg)[0]])[0];
      if (bad) return g.json(r, 400, { error: { code: 400, message: 'Unable to parse range: ' + bad } });
      return g.json(r, 200, { valueRanges: rgs.map(rg => { const [sh, start] = g.rangeRows(rg); return { range: rg, values: ss[sh].slice(start - 1) }; }) });
    }
    if (rest === '/values:batchUpdate') {
      body.data.forEach(d => { const [sh, start] = g.rangeRows(d.range); d.values.forEach((row, i) => { ss[sh][start - 1 + i] = row; }); });
      return g.json(r, 200, {});
    }
    if ((m = /^\/values\/(.+):append$/.exec(rest))) {
      const sh = g.rangeRows(m[1])[0];
      if (!ss[sh]) return g.json(r, 400, { error: { code: 400, message: 'Unable to parse range: ' + m[1] } });
      const start = ss[sh].length + 1;
      body.values.forEach(row => ss[sh].push(row));
      return g.json(r, 200, { updates: { updatedRange: sh + '!A' + start + ':J' + (start + body.values.length - 1) } });
    }
    if ((m = /^\/values\/(.+):clear$/.exec(rest))) { ss[g.rangeRows(m[1])[0]].length = 0; return g.json(r, 200, {}); }
    if ((m = /^\/values\/(.+)$/.exec(rest)) && req.method() === 'PUT') {
      const [sh, start] = g.rangeRows(m[1]); body.values.forEach((row, i) => { ss[sh][start - 1 + i] = row; }); return g.json(r, 200, {});
    }
    if (rest === '' && req.method() === 'GET') {
      return g.json(r, 200, { sheets: Object.keys(ss).map((t, i) => ({ properties: { title: t, sheetId: i, gridProperties: { rowCount: 1000 } } })) });
    }
    if (rest === ':batchUpdate') {
      const dup = body.requests.filter(q => q.addSheet && ss[q.addSheet.properties.title])[0];
      if (dup) return g.json(r, 400, { error: { code: 400, message: 'Invalid requests[0].addSheet: A sheet with the name "' + dup.addSheet.properties.title + '" already exists.' } });
      body.requests.forEach(q => { if (q.addSheet) ss[q.addSheet.properties.title] = []; });
      return g.json(r, 200, {});
    }
    g.json(r, 400, { error: { message: 'unhandled ' + rest } });
  });
}

const synced = () => document.body && document.body.classList.contains('state-app') &&
  document.getElementById('sync') && document.getElementById('sync').textContent.indexOf('Guardado') === 0;

(async () => {
  const srv = await serve(PORT);
  try {
    for (const [name, bt] of [['chromium', chromium], ['webkit', webkit]]) {
      console.log('== ' + name);
      const browser = await bt.launch();
      const errors = [];
      const newPage = async (g, cfg) => {
        const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
        await wire(ctx, g, cfg);
        const page = await ctx.newPage();
        page.on('pageerror', e => errors.push(e.message));
        return page;
      };

      // 1) login + carga + guardado de falladas
      const g = makeGoogle({ email: 'usuario1@example.com' });
      const page = await newPage(g);
      await page.goto(BASE + '#/');
      await page.waitForSelector('[data-act=login]');
      assert(true, 'login screen when not signed in');
      await page.click('[data-act=login]');
      await page.waitForSelector('body.state-app');
      const a = g.authCalls[0];
      assert(a.response_type === 'token' && a.client_id === 'cid-test' && a.redirect_uri === BASE && /spreadsheets/.test(a.scope), 'OAuth request params');
      assert(!/access_token/.test(page.url()), 'token removed from URL');
      assert((await page.textContent('#failBadge')) === '0', 'other user\'s and unknown failed rows ignored');
      const tid = await page.$eval('a[data-nav^="t:"]:text("CONCIERTO ECONOMICO")', el => el.getAttribute('data-nav').slice(2));
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      const q = i => page.locator('.q').nth(i);
      await q(0).locator('label.opt').nth(1).click(); await q(0).locator('[data-act=check]').click();
      await page.waitForFunction(synced);
      let fl = g.sheets.SHEET1.falladas;
      assert(fl.length === 4 && fl[3][0] === 'usuario1@example.com' && fl[3][1] === tid + '-1' && fl[3][5] === 'activa' && fl[3][6] === 1, 'append to falladas');
      let rs = g.sheets.SHEET1.respuestas;
      assert(rs && rs[0].join() === 'email,id,fecha,resultado' && rs.length === 2 && rs[1][1] === tid + '-1' && rs[1][3] === 'fallo', 'missing respuestas tab created and answer appended: ' + JSON.stringify(rs));
      await page.click('.toolbar [data-act=reset]'); await page.waitForSelector('.q');
      await q(0).locator('label.opt').nth(2).click(); await q(0).locator('[data-act=check]').click();
      await page.waitForFunction(synced);
      fl = g.sheets.SHEET1.falladas;
      assert(fl.length === 4 && fl[3][6] === 2, 'second failure updates same row (veces=2)');
      assert(g.log.some(l => l.includes('values:batchUpdate')), 'used batchUpdate for existing row');
      rs = g.sheets.SHEET1.respuestas;
      assert(rs.length === 3 && rs[2][3] === 'fallo' && g.log.filter(l => l === 'POST /SHEET1:batchUpdate').length === 1, 'second answer appended, tab created once: ' + JSON.stringify(g.log));
      assert((await q(0).locator('.q-hist').textContent()).includes('✗ 2 fallos'), 'history shows 2 failures');

      // 2) token caducado: 401 -> renovación silenciosa -> se envía el cambio pendiente
      g.fail401Once = true;
      await q(1).locator('[data-act=check]').scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollBy(0, 150));
      await q(1).locator('label.opt').nth(0).click();
      const yBefore = await page.evaluate(() => window.pageYOffset);
      const authBefore = g.authCalls.length;
      await q(1).locator('[data-act=check]').click();
      await page.waitForFunction(synced, null, { timeout: 10000 });
      assert(g.authCalls.length === authBefore + 1, 'page reloaded through Google to renew the session');
      const yAfter = await page.evaluate(() => window.pageYOffset);
      assert(yBefore > 100 && Math.abs(yAfter - yBefore) < 5, 'scroll position kept across re-auth: ' + yBefore + ' -> ' + yAfter);
      const last = g.authCalls[g.authCalls.length - 1];
      assert(last.prompt === 'none' && last.login_hint === 'usuario1@example.com', 'silent re-auth with prompt=none');
      assert(page.url().includes('#/t/' + tid), 'returned to the same test after re-auth');
      fl = g.sheets.SHEET1.falladas;
      assert(fl.length === 5 && fl[4][1] === tid + '-2', 'pending failure flushed after re-auth');
      assert((await q(1).locator('.q-status').textContent()) === 'Incorrecta', 'answer state kept across re-auth');
      assert((await page.textContent('#failBadge')) === '2', 'badge = 2');

      // 3) quitar de falladas -> "dominada"
      await page.goto(BASE + '#/falladas'); await page.waitForSelector('.q');
      await page.locator('.q').nth(0).locator('[data-act=master]').click();
      await page.waitForFunction(synced);
      assert(g.sheets.SHEET1.falladas[3][5] === 'dominada', 'master writes estado=dominada');

      // 3b) anotaciones: la pestaña se crea al guardar la primera; cada cambio añade una fila
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      assert(!g.sheets.SHEET1.anotaciones, 'no anotaciones tab until the first note');
      await q(4).locator('.note-btn').click(); await page.fill('#noteText', 'Primera'); await page.click('[data-act=note-save]');
      await page.waitForFunction(synced);
      let ns1 = g.sheets.SHEET1.anotaciones;
      assert(ns1 && ns1[0].join() === 'email,id,fecha,texto' && ns1.length === 2 && ns1[1][0] === 'usuario1@example.com' && ns1[1][1] === tid + '-5' && ns1[1][3] === 'Primera', 'tab created and note appended: ' + JSON.stringify(ns1));
      // sesión caducada al guardar: se renueva y la anotación no se pierde
      g.fail401Once = true;
      await q(4).locator('.note-btn').click(); await page.click('[data-act=note-edit]'); await page.fill('#noteText', 'Segunda');
      await Promise.all([page.waitForEvent('load'), page.click('[data-act=note-save]')]);
      await page.waitForFunction(synced, null, { timeout: 10000 });
      assert(ns1.length === 3 && ns1[2][3] === 'Segunda', 'edited note sent after re-auth: ' + JSON.stringify(ns1));
      ns1.push(['otra@x.com', tid + '-6', '2026-01-01 10:00', 'De la otra persona']);

      // 4) recarga: banco desde la caché de sesión
      g.log.length = 0;
      await page.reload(); await page.waitForSelector('body.state-app');
      assert(g.log.length === 1 && !g.log[0].includes('preguntas') && g.log[0].includes('respuestas'), 'bank cached in session, answers read');
      await page.waitForSelector('.q');
      assert((await page.locator('.note-btn.has-note').count()) === 1, 'own note loaded from the sheet, other user\'s ignored');
      await q(4).locator('.note-btn').click();
      assert((await page.textContent('.note-text')) === 'Segunda', 'latest version shown');
      await page.click('[data-act=note-close]');
      assert((await page.textContent('#failBadge')) === '1', 'badge after reload = 1');

      // una pestaña nueva descarga el banco (para tener las correcciones de la hoja)
      g.log.length = 0;
      const tab2 = await page.context().newPage();
      await tab2.goto(BASE + '#/'); await tab2.waitForSelector('body.state-app');
      assert(g.log.length === 1 && g.log[0].includes('preguntas'), 'new tab downloads the bank');
      await tab2.waitForFunction(() => Object.keys(sessionStorage).some(k => k.indexOf('tdfg:bankAt:') === 0));
      await tab2.close();
      g.log.length = 0;
      await page.reload(); await page.waitForSelector('body.state-app');
      assert(g.log.length === 1 && !g.log[0].includes('preguntas'), 'first tab can use the newer copy');

      // 4b) acertada añadida a falladas -> fila con veces=0
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      await q(2).locator('label.opt').nth(0).click(); await q(2).locator('[data-act=check]').click(); // P3 = a (correcta)
      await q(2).locator('[data-act=review-add]').click();
      await page.waitForFunction(synced);
      const addedRow = g.sheets.SHEET1.falladas.filter(r => r[1] === tid + '-3')[0];
      assert(addedRow && addedRow[0] === 'usuario1@example.com' && addedRow[5] === 'activa' && addedRow[6] === 0, 'review-add row in sheet: ' + JSON.stringify(addedRow && addedRow.slice(4, 7)));
      assert((await page.textContent('#failBadge')) === '2', 'badge = 2 after review-add');
      rs = g.sheets.SHEET1.respuestas;
      assert(rs[rs.length - 1][1] === tid + '-3' && rs[rs.length - 1][3] === 'acierto', 'correct answer appended');
      g.sheets.SHEET1.respuestas.push(['otra@x.com', tid + '-3', '2026-01-01 10:00', 'fallo']);
      await page.reload(); await page.waitForSelector('.q');
      const h0 = await q(0).locator('.q-hist').textContent();
      assert(h0.includes('✓ 0 aciertos') && h0.includes('✗ 2 fallos'), 'history loaded from sheet: ' + h0);
      assert((await q(2).locator('.q-hist').textContent()).includes('✓ 1 acierto · ✗ 0 fallos'), 'other user\'s answers ignored');
      await page.goto(BASE + '#/estadisticas'); await page.waitForSelector('.tiles');
      assert((await page.$$eval('.tile-value', els => els.map(e => e.textContent)))[0].startsWith('3 de '), 'stats: 3 practiced');

      // 5) cuenta no autorizada
      const g2 = makeGoogle({ email: 'intruso@example.com' });
      const p2 = await newPage(g2);
      await p2.goto(BASE); await p2.click('[data-act=login]');
      await p2.waitForSelector('text=Acceso denegado');
      assert(!(await p2.evaluate(() => localStorage.getItem('tdfg:token'))), 'denied: token discarded');
      assert(!g2.log.some(l => l.includes('values')), 'denied: spreadsheet never requested');

      // 6) primer uso: sin SPREADSHEET_ID -> Administración -> crear hoja
      const g3 = makeGoogle({ email: 'usuario2@example.com' });
      const p3 = await newPage(g3, { SPREADSHEET_ID: '' });
      await p3.goto(BASE); await p3.click('[data-act=login]');
      await p3.waitForSelector('#importFile');
      assert(p3.url().endsWith('#/admin'), 'redirected to admin when no sheet configured');
      await p3.setInputFiles('#importFile', JSON_PATH);
      await p3.waitForFunction(() => document.getElementById('importInfo').textContent.indexOf('válido') > 0);
      assert(/\d+ preguntas/.test(await p3.textContent('#importInfo')), 'import file validated');
      await Promise.all([p3.waitForEvent('load', { timeout: 20000 }), p3.click('#btnCreate')]); // la app recarga tras crear la hoja
      await p3.waitForFunction(() => location.hash === '#/' && document.body && document.body.classList.contains('state-app'), null, { timeout: 15000 });
      const ns = g3.sheets.NEWSHEET;
      assert(ns && ns.preguntas.length === bankRows.length + 1 && ns.falladas[0][0] === 'email' && ns.respuestas[0][2] === 'fecha' && ns.anotaciones[0][3] === 'texto', 'new sheet written');
      assert((await p3.evaluate(() => JSON.parse(localStorage.getItem('tdfg:sheetIdLocal')))) === 'NEWSHEET', 'device uses new sheet');

      // 7) reemplazar preguntas conserva falladas
      g.sheets.SHEET1.preguntas = [['id']];
      await page.goto(BASE + '#/admin'); await page.waitForSelector('#importFile');
      await page.setInputFiles('#importFile', JSON_PATH);
      await page.waitForFunction(() => !document.getElementById('btnReplace').disabled);
      page.once('dialog', d => d.accept());
      const before = g.sheets.SHEET1.falladas.length;
      const beforeAns = g.sheets.SHEET1.respuestas.length;
      await page.click('#btnReplace');
      await page.waitForFunction(() => /Recargando/.test(document.getElementById('importLog').textContent));
      assert(g.sheets.SHEET1.preguntas.length === bankRows.length + 1 && g.sheets.SHEET1.falladas.length === before && g.sheets.SHEET1.respuestas.length === beforeAns, 'replace keeps falladas and respuestas');

      // 7b) tras reemplazarlas se descargan de nuevo; al salir se borran del dispositivo
      const storedBanks = () => page.evaluate(() => new Promise((res, rej) => {
        const o = indexedDB.open('tdfg', 1);
        o.onerror = () => rej(o.error);
        o.onsuccess = () => { const c = o.result.transaction('bank').objectStore('bank').count(); c.onsuccess = () => { o.result.close(); res(c.result); }; };
      }));
      g.log.length = 0;
      await page.waitForEvent('load'); await page.waitForSelector('body.state-app');
      assert(g.log.some(l => l.includes('batchGet') && l.includes('preguntas')), 'bank downloaded again after replacing it');
      await page.waitForFunction(() => Object.keys(sessionStorage).some(k => k.indexOf('tdfg:bankAt:') === 0));
      assert((await storedBanks()) === 1, 'one copy on the device');
      await page.click('[data-act=logout]'); await page.waitForSelector('[data-act=login]');
      await page.waitForTimeout(500);
      assert((await storedBanks()) === 0, 'logging out deletes the questions from the device');

      // 7c) sin IndexedDB: funciona igual, descargando el banco en cada recarga
      const g6 = makeGoogle({ email: 'usuario1@example.com' });
      const p6 = await newPage(g6);
      await p6.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
      await p6.goto(BASE); await p6.click('[data-act=login]'); await p6.waitForSelector('body.state-app');
      await p6.reload(); await p6.waitForSelector('body.state-app');
      assert(g6.log.filter(l => l.includes('preguntas')).length >= 2 && (await p6.locator('a[data-nav^="t:"]').count()) > 0, 'works without IndexedDB');

      // 8) sesión caducada al abrir y renovación silenciosa fallida -> login (sin bucle)
      const g4 = makeGoogle({ email: 'usuario1@example.com' });
      g4.silentFails = true;
      const p4 = await newPage(g4);
      await p4.addInitScript(() => localStorage.setItem('tdfg:email', JSON.stringify('usuario1@example.com')));
      await p4.goto(BASE + '#/falladas'); await p4.waitForSelector('[data-act=login]');
      await p4.waitForTimeout(500);
      assert(g4.authCalls.length === 1 && g4.authCalls[0].prompt === 'none', 'one silent attempt, then login button (no loop)');

      // 9) permiso de Hojas desmarcado en la pantalla de Google
      const g5 = makeGoogle({ email: 'usuario1@example.com' });
      g5.dropSheetsOnce = true;
      const p5 = await newPage(g5);
      await p5.goto(BASE); await p5.click('[data-act=login]');
      await p5.waitForSelector('[data-act=login-consent]');
      assert(!g5.log.length, 'missing Sheets scope detected before any API call');
      await p5.click('[data-act=login-consent]');
      await p5.waitForFunction(() => document.body && document.body.classList.contains('state-app'));
      assert(g5.authCalls[1].prompt === 'consent', 're-consent requested with prompt=consent');
      assert((await p5.locator('a[data-nav^="t:"]').count()) > 0, 'app loads after granting');

      // 10) la API responde "insufficient authentication scopes"
      g5.fail403ScopeOnce = true;
      await p5.goto(BASE + '#/admin'); await p5.waitForSelector('#importFile');
      await p5.click('[data-act=reload-bank]');
      await p5.waitForSelector('[data-act=login-consent]');
      assert(true, 'API scope error shows the permission screen');

      assert(errors.length === 0, 'no JS errors ' + JSON.stringify(errors));
      await browser.close();
    }
  } finally { srv.close(); }
})().catch(e => { console.error(e.message || e); process.exit(1); });
