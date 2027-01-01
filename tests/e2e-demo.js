// Pruebas de la interfaz en modo demo (sin Google): lee build/preguntas.json.
const { webkit, chromium, devices } = require('playwright');
const serve = require('./server');
const PORT = 8765;
const BASE = 'http://127.0.0.1:' + PORT + '/?demo';
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('  ok -', m); };
const SHOTS = process.env.SHOTS; // carpeta para capturas (opcional)

(async () => {
  const srv = await serve(PORT);
  try {
    for (const [name, bt] of [['webkit', webkit], ['chromium', chromium]]) {
      console.log('== ' + name);
      const browser = await bt.launch();
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      const shot = async (p, file) => { if (SHOTS && name === 'webkit') await p.screenshot({ path: SHOTS + '/' + file }); };

      await page.goto(BASE);
      await page.waitForSelector('body.state-app');
      assert((await page.textContent('#main h1')).startsWith('Hola'), 'home loads');
      const tops = await page.$$eval('#main .card.folder .card-title', els => els.map(e => e.textContent));
      assert(JSON.stringify(tops) === JSON.stringify(['DFG', 'GV']), 'top folders in order: ' + tops);
      await shot(page, '1-home.png');

      // test Ley 12/2002
      const tid = await page.$eval('a[data-nav^="t:"]:text("CONCIERTO ECONOMICO")', a => a.getAttribute('data-nav').slice(2));
      await page.goto(BASE + '#/t/' + tid);
      await page.waitForSelector('.q');
      const qn = await page.$$eval('.q .q-num', els => els.map(e => e.textContent));
      assert(qn.length === 30 && qn[0] === 'Pregunta 1' && qn[29] === 'Pregunta 30', '30 questions in order');
      assert((await page.textContent('.q .q-text')).startsWith('¿Qué podrán hacer'), 'q1 text');
      const letters = (await page.locator('.q').nth(0).locator('.opt-letter').allTextContents()).join('');
      assert(letters === 'abcd', 'options order abcd');
      const q1 = page.locator('.q').nth(0), q2 = page.locator('.q').nth(1);
      assert((await q1.locator('.q-hist').textContent()) === 'Nunca respondida', 'history: never answered');
      await q1.locator('label.opt').nth(1).click();
      await q1.locator('[data-act=check]').click();
      assert((await q1.locator('.q-status').textContent()) === 'Incorrecta', 'q1 marked wrong');
      assert(await q1.locator('label.opt.is-correct .opt-letter').textContent() === 'a', 'correct answer a highlighted');
      assert(await q1.locator('label.opt.is-wrong .opt-letter').textContent() === 'b', 'chosen b marked wrong');
      assert((await page.textContent('#failBadge')) === '1', 'failed badge = 1');
      const h1 = await q1.locator('.q-hist').textContent();
      assert(h1.includes('(hoy)') && h1.includes('✓ 0 aciertos') && h1.includes('✗ 1 fallo'), 'history after failing: ' + h1);
      assert(await q1.locator('.q-tag').isVisible(), 'q1 tagged En falladas');
      await q2.locator('[data-act=check]').click();
      assert(await q2.locator('.q-hint').isVisible(), 'hint shown when no answer');
      await q2.locator('label.opt').nth(2).click(); // c correcta
      assert((await q2.locator('.q-status').textContent()) === '', 'uncorrected question has no status');
      await shot(page, '2-test.png');
      await page.locator('.toolbar [data-act=check-all]').click();
      assert((await page.textContent('.summary h2')).includes('Resultado: 1 de 30'), 'summary: ' + await page.textContent('.summary h2'));
      assert((await page.textContent('#failBadge')) === '1', 'blank answers are not added to failed');
      assert((await q2.locator('.q-status').textContent()) === 'Correcta', 'q2 correct');
      assert((await q2.locator('.q-hist').textContent()).includes('✓ 1 acierto · ✗ 0 fallos'), 'history after a correct answer');
      assert((await page.locator('.q').nth(2).locator('.q-hist').textContent()) === 'Nunca respondida', 'blank answers are not recorded');
      let ans = await page.evaluate(() => JSON.parse(localStorage.getItem('tdfg:demoAnswers')));
      assert(ans.length === 2 && ans[0][1] === tid + '-1' && ans[0][3] === 'fallo' && ans[1][3] === 'acierto' && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(ans[0][2]), 'answers stored: ' + JSON.stringify(ans));
      await shot(page, '3-summary.png');
      await page.reload(); await page.waitForSelector('.q');
      assert((await page.locator('.q').nth(0).locator('.q-status').textContent()) === 'Incorrecta', 'state persists after reload');

      // preguntas falladas
      await page.goto(BASE + '#/falladas'); await page.waitForSelector('.q');
      assert((await page.locator('.q').count()) === 1, 'one failed question listed');
      const fq = page.locator('.q').nth(0);
      assert((await fq.locator('.q-hist').textContent()).includes('✗ 1 fallo'), 'failed meta');
      await fq.locator('label.opt').nth(0).click();
      await page.locator('.toolbar [data-act=check-all]').click();
      await page.locator('[data-act=master-correct]').click();
      assert((await page.textContent('#failBadge')) === '0', 'removed from failed');
      assert(await fq.evaluate(e => e.classList.contains('mastered')), 'card shows removed state');
      await shot(page, '4-failed.png');
      await fq.locator('[data-act=restore]').click();
      assert((await page.textContent('#failBadge')) === '1', 'undo restores');
      await fq.locator('[data-act=master]').click();
      assert((await page.textContent('#failBadge')) === '0', 'removed again');
      await page.goto(BASE + '#/'); await page.goto(BASE + '#/falladas'); await page.waitForSelector('.empty');
      assert((await page.textContent('.empty')).includes('No tienes'), 'list empty after leaving');
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tdfg:demoFailed')));
      assert(stored.length === 1 && stored[0][5] === 'dominada' && stored[0][6] === 1, 'storage row: ' + JSON.stringify(stored[0].slice(0, 9)));

      // acertada -> añadir a falladas para repasar
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      const r1 = page.locator('.q').nth(0), r2 = page.locator('.q').nth(1);
      assert(!(await r1.locator('[data-act^=review]').isVisible()), 'no review button on a wrong answer');
      assert(!(await page.locator('.q').nth(2).locator('[data-act^=review]').isVisible()), 'no review button on a blank answer');
      assert((await r2.locator('[data-act=review-add]').textContent()) === 'Añadir a falladas para repasar', 'review button on correct answer');
      await r2.locator('[data-act=review-add]').click();
      assert((await page.textContent('#failBadge')) === '1', 'correct question added to failed');
      assert((await r2.locator('[data-act=review-remove]').textContent()) === 'Quitar de falladas' && await r2.locator('.q-tag').isVisible(), 'button toggles + tag shown');
      await shot(page, '5-review.png');
      await page.reload(); await page.waitForSelector('.q');
      assert(await page.locator('.q').nth(1).locator('[data-act=review-remove]').isVisible(), 'review state persists after reload');
      await page.goto(BASE + '#/falladas'); await page.waitForSelector('.q');
      assert((await page.locator('.q').count()) === 1 && (await page.textContent('.q-hist')).startsWith('Añadida para repasar el'), 'failed view: ' + await page.textContent('.q-hist'));
      const st2 = await page.evaluate(() => JSON.parse(localStorage.getItem('tdfg:demoFailed')));
      const added = st2.filter(r => r[1] === tid + '-2')[0];
      assert(added && added[5] === 'activa' && added[6] === 0, 'stored with veces=0: ' + JSON.stringify(added && added.slice(5, 7)));
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      await page.locator('.q').nth(1).locator('[data-act=review-remove]').click();
      assert((await page.textContent('#failBadge')) === '0' && await page.locator('.q').nth(1).locator('[data-act=review-add]').isVisible(), 'remove (undo) works');

      // estadísticas
      await page.goto(BASE + '#/estadisticas'); await page.waitForSelector('.tiles');
      const tiles = await page.$$eval('.tile-value', els => els.map(e => e.textContent));
      assert(tiles[0].startsWith('2 de ') && tiles[1] === '2' && tiles[2] === '67 %', 'stats tiles: ' + tiles); // P1 fallo + acierto, P2 acierto
      assert((await page.locator('.chart svg').count()) === 2, 'two charts drawn');
      const topics = await page.$$eval('.by-topic td.name a', els => els.map(e => e.textContent));
      assert(topics.join('|') === 'DFG|GV', 'per-topic rows: ' + topics);
      assert((await page.locator('.by-topic .spark').count()) === 1, 'sparkline only where there are answers');
      await page.locator('.chart').nth(0).hover();
      assert(await page.locator('.chart-tip').nth(0).isVisible(), 'tooltip on hover');
      await page.click('[data-act=toggle-data]');
      assert(await page.locator('.data-toggle .table-wrap').isVisible(), 'data table toggles');
      await shot(page, '6-stats.png');
      await page.click('.by-topic a:text("DFG")'); await page.waitForSelector('.tiles');
      assert(page.url().includes('#/estadisticas/DFG'), 'drill down into a folder');
      await page.goto(BASE + '#/estadisticas-test/' + tid); await page.waitForSelector('.by-question');
      const qr = await page.$$eval('.by-question tr', trs => trs.slice(1, 3).map(tr => [].map.call(tr.cells, c => c.textContent)));
      assert(qr[0][1] === '1' && qr[0][2] === '1' && qr[0][4] === '✓ Acierto' && qr[1][4] === '✓ Acierto', 'per-question rows: ' + JSON.stringify(qr));
      await shot(page, '7-stats-test.png');

      // quitar de falladas todas las visibles (con y sin filtro)
      const rowsJson = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'build', 'preguntas.json'), 'utf8')).rows;
      const absRow = rowsJson.filter(r => r.type === 'pregunta' && r.test.includes('ABSTENCION') && String(r.n) === '1')[0];
      const absTid = absRow.id.split('-')[0];
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      await page.click('.toolbar [data-act=reset]'); await page.waitForSelector('.q');
      await page.locator('.q').nth(0).locator('label.opt').nth(1).click(); await page.locator('.q').nth(0).locator('[data-act=check]').click();
      await page.goto(BASE + '#/t/' + absTid); await page.waitForSelector('.q');
      await page.locator('.q').nth(0).locator('label.opt').nth(absRow.answer === 'a' ? 1 : 0).click(); await page.locator('.q').nth(0).locator('[data-act=check]').click();
      assert((await page.textContent('#failBadge')) === '2', 'two failed questions in two folders');
      await page.goto(BASE + '#/falladas/' + encodeURIComponent('DFG/Test')); await page.waitForSelector('.q');
      assert((await page.textContent('[data-act=master-visible]')) === 'Quitar de falladas la de esta carpeta', 'filtered button label');
      page.once('dialog', d => d.accept());
      await page.click('[data-act=master-visible]'); await page.waitForSelector('.empty');
      assert((await page.textContent('#failBadge')) === '1' && (await page.textContent('.empty')).includes('No hay preguntas falladas en esta carpeta'), 'only the filtered folder is cleared');
      assert(!(await page.locator('[data-act=master-visible]').count()), 'no button when nothing is visible');
      await page.goto(BASE + '#/falladas'); await page.waitForSelector('.q');
      assert((await page.textContent('[data-act=master-visible]')) === 'Vaciar la lista de falladas (1)', 'unfiltered button label');
      page.once('dialog', d => d.dismiss());
      await page.click('[data-act=master-visible]');
      assert((await page.textContent('#failBadge')) === '1', 'cancelling keeps the list');
      page.once('dialog', d => d.accept());
      await page.click('[data-act=master-visible]'); await page.waitForSelector('.empty');
      assert((await page.textContent('#failBadge')) === '0' && (await page.textContent('.empty')).includes('No tienes'), 'whole list emptied');
      const st3 = await page.evaluate(() => JSON.parse(localStorage.getItem('tdfg:demoFailed')));
      assert(st3.every(r => r[5] === 'dominada'), 'all rows stored as dominada');

      // en falladas, las preguntas de un supuesto práctico llevan delante el enunciado entero
      const supQ = rowsJson.filter(r => r.type === 'pregunta' && r.path.startsWith('DFG/Supuestos prácticos') && r.test.includes('PROCEDIMIENTO SAN') && String(r.n) === '1')[0];
      const supCtx = rowsJson.filter(r => r.type === 'contexto' && r.id.split('-')[0] === supQ.id.split('-')[0])[0];
      await page.goto(BASE + '#/t/' + supQ.id.split('-')[0]); await page.waitForSelector('.q');
      await page.locator('.q').nth(0).locator('label.opt').nth(supQ.answer === 'a' ? 1 : 0).click(); await page.locator('.q').nth(0).locator('[data-act=check]').click();
      await page.goto(BASE + '#/falladas'); await page.waitForSelector('.q');
      const sq = page.locator('.q').nth(0);
      assert(await sq.locator('.ctx').isVisible() && !(await sq.locator('[data-act=ctx]').count()), 'supuesto shown without toggle');
      assert((await sq.locator('.ctx p').allTextContents()).join('\n\n') === supCtx.text, 'whole supuesto text shown');
      assert(await sq.evaluate(e => e.querySelector('.ctx').compareDocumentPosition(e.querySelector('.q-text')) & 4), 'supuesto before the question');
      await shot(page, '8-failed-supuesto.png');
      // varios supuestos en un test: uno nuevo sustituye al anterior; «Supongamos…» lo amplía
      const ctxOf = (tid, n) => page.evaluate(([t, k]) => {
        const qs = document.querySelectorAll('.q');
        return [].map.call(qs[k].querySelectorAll('.ctx p'), p => p.textContent).join('\n\n');
      }, [tid, n]);
      for (const [tname, nq, expect] of [['SOLICITUDES SUBSA', '11', ['c1']], ['SOLICITUDES SUBSA', '12', ['c2']], ['SUBSANACION Y SILENCIO', '7', ['c1', 'c2']]]) {
        const row = rowsJson.filter(r => r.type === 'pregunta' && r.test.includes(tname) && !r.test.includes('ADMINISTRATIVO') && String(r.n) === nq)[0];
        const base = row.id.split('-')[0];
        page.once('dialog', d => d.accept());
        await page.click('[data-act=master-visible]'); await page.waitForSelector('.empty');
        await page.goto(BASE + '#/t/' + base); await page.waitForSelector('.q');
        await page.click('.toolbar [data-act=reset]'); await page.waitForSelector('.q');
        const card = page.locator('#q-' + row.id);
        await card.locator('label.opt').nth(row.answer === 'a' ? 1 : 0).click(); await card.locator('[data-act=check]').click();
        await page.goto(BASE + '#/falladas'); await page.waitForSelector('.q');
        const want = expect.map(c => rowsJson.filter(r => r.id === base + '-' + c)[0].text).join('\n\n');
        assert((await ctxOf(base, 0)) === want, tname + ' P' + nq + ' shows ' + expect.join('+'));
      }
      page.once('dialog', d => d.accept());
      await page.click('[data-act=master-visible]'); await page.waitForSelector('.empty');

      // calendario
      const cal = await page.$eval('a[data-nav^="t:"]:text("COMPUTO DE PLAZOS")', a => a.getAttribute('data-nav').slice(2));
      await page.goto(BASE + '#/t/' + cal); await page.waitForSelector('.cal');
      const hol = await page.$$eval('td.hol', t => t.map(x => x.textContent).join(','));
      assert(hol === '2,3,28,1' && (await page.locator('table.cal').count()) === 3, 'calendar holidays ' + hol);

      // abstención, anulada, reserva
      const abs = await page.$eval('a[data-nav^="t:"]:text("ABSTENCION")', a => a.getAttribute('data-nav').slice(2));
      await page.goto(BASE + '#/t/' + abs); await page.waitForSelector('.q');
      assert((await page.locator('.q').nth(0).locator('label.opt').count()) === 2, 'Sí/No options');
      const sub = await page.$eval('a[data-nav^="t:"]:text("SUPUESTOS NF 3-2007")', a => a.getAttribute('data-nav').slice(2));
      await page.goto(BASE + '#/t/' + sub); await page.waitForSelector('.q');
      await page.locator('.toolbar [data-act=check-all]').click();
      assert((await page.locator('.q').nth(7).locator('.q-status').textContent()) === 'Anulada', 'Q8 annulled');
      const res = await page.$eval('a[data-nav^="t:"]:text("ARTS 3 A 28")', a => a.getAttribute('data-nav').slice(2));
      await page.goto(BASE + '#/t/' + res); await page.waitForSelector('.q');
      assert((await page.locator('.q').last().locator('.q-num').textContent()) === 'Reserva', 'reserve question last');

      // menú: icono de test empezado (reloj) o hecho entero (check)
      const ico = id => page.$eval('#sidebar .tt-ico[data-tid="' + id + '"]', e => e.className + '|' + e.title);
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      assert((await ico(tid)) === 'tt-ico is-started|Empezado, sin terminar', 'started icon for a partly answered test');
      const fresh = rowsJson.filter(r => r.type === 'titulo' && r.path === 'DFG/Test/MARIO/LEY 9-2017')[0].id;
      assert((await ico(fresh)) === 'tt-ico|', 'no icon for an untouched test');
      await page.goto(BASE + '#/t/' + fresh); await page.waitForSelector('.q');
      await page.locator('.q').nth(0).locator('label.opt').nth(0).click();
      assert((await ico(fresh)).startsWith('tt-ico is-started'), 'answer in progress (not corrected) counts as started');
      await page.click('[data-act=reset]');
      await page.waitForSelector('.q');
      assert((await ico(fresh)) === 'tt-ico|', 'reset clears the in-progress icon');
      const freshQs = rowsJson.filter(r => r.type === 'pregunta' && r.id.split('-')[0] === fresh && r.answer && r.answer !== 'X');
      await page.evaluate(ids => {
        const k = 'tdfg:demoAnswers';
        const rows = JSON.parse(localStorage.getItem(k) || '[]');
        ids.forEach(id => rows.push(['demo@localhost', id, '2026-12-01 10:00', 'acierto']));
        localStorage.setItem(k, JSON.stringify(rows));
      }, freshQs.map(r => r.id));
      await page.reload(); await page.waitForSelector('body.state-app');
      assert((await ico(fresh)) === 'tt-ico is-done|Hecho entero al menos una vez', 'done icon once every question was answered');
      await shot(page, '8-menu-icons.png');

      // escritorio: el menú lateral se oculta y se vuelve a mostrar, y se recuerda
      assert(await page.isVisible('[data-act=menu]') && (await page.getAttribute('[data-act=menu]', 'aria-label')) === 'Ocultar menú', 'menu toggle visible on desktop');
      await page.click('[data-act=menu]'); await page.waitForTimeout(400);
      assert(!(await page.isVisible('#sidebar')) && (await page.getAttribute('[data-act=menu]', 'aria-label')) === 'Mostrar menú', 'sidebar hidden');
      const mainBox = await page.$eval('#main', e => { const r = e.getBoundingClientRect(); return [r.left, r.right]; });
      assert(Math.abs(mainBox[0] - (1280 - mainBox[1])) < 2, 'content centered when the menu is hidden: ' + mainBox);
      assert((await page.$eval('.bottombar', e => e.getBoundingClientRect().left)) === 0, 'bottom bar uses the full width');
      await shot(page, '9-menu-hidden.png');
      await page.reload(); await page.waitForSelector('body.state-app'); await page.waitForTimeout(300);
      assert(!(await page.isVisible('#sidebar')), 'hidden menu remembered after reload');
      await page.click('[data-act=menu]'); await page.waitForTimeout(400);
      assert(await page.isVisible('#sidebar') && (await page.$eval('#main', e => e.getBoundingClientRect().left)) >= 310, 'sidebar shown again');

      // al recargar se vuelve a la misma posición; al cambiar de página, arriba
      await page.goto(BASE + '#/t/' + fresh); await page.waitForSelector('.q');
      await page.evaluate(() => window.scrollTo(0, 2500)); await page.waitForTimeout(400);
      await page.reload(); await page.waitForSelector('.q'); await page.waitForTimeout(200);
      const yr = await page.evaluate(() => window.pageYOffset);
      assert(Math.abs(yr - 2500) < 5, 'scroll position restored after reload: ' + yr);
      await page.goto(BASE + '#/'); await page.waitForSelector('#main .card');
      assert((await page.evaluate(() => window.pageYOffset)) === 0, 'navigating to another page starts at the top');

      // un test a medias se abre en la primera pregunta sin contestar; uno sin empezar, arriba
      await page.goto(BASE + '#/t/' + fresh); await page.waitForSelector('.q');
      await page.locator('.q').nth(0).locator('label.opt').nth(0).click();
      await page.locator('.q').nth(1).locator('label.opt').nth(0).click();
      await page.goto(BASE + '#/'); await page.waitForSelector('#main .card');
      await page.goto(BASE + '#/t/' + fresh); await page.waitForSelector('.q');
      const q3top = await page.locator('.q').nth(2).evaluate(e => e.getBoundingClientRect().top);
      assert(Math.abs(q3top - 70) < 3 && (await page.evaluate(() => window.pageYOffset)) > 0, 'test in progress opens at the first unanswered question: ' + q3top);
      const untouched = rowsJson.filter(r => r.type === 'titulo' && r.path === 'DFG/Test/MARIO/LEY 9-2017')[1].id;
      await page.goto(BASE + '#/t/' + untouched); await page.waitForSelector('.q');
      assert((await page.evaluate(() => window.pageYOffset)) === 0, 'untouched test opens at the top');

      // curva del olvido: un test completado hace 7 días (con el repaso de los 2 días hecho)
      // y otro completado ayer
      const dayStr = n => { const d = new Date(); d.setDate(d.getDate() - n); const p = x => (x < 10 ? '0' : '') + x;
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' 09:00'; };
      const ley9 = rowsJson.filter(r => r.type === 'titulo' && r.path === 'DFG/Test/MARIO/LEY 9-2017');
      const [rev7, rev1] = [ley9[2].id, ley9[3].id];
      const qsOf = tid2 => rowsJson.filter(r => r.type === 'pregunta' && r.id.split('-')[0] === tid2 && r.answer && r.answer !== 'X').map(r => r.id);
      await page.evaluate(([a7, a5, a1]) => {
        const k = 'tdfg:demoAnswers';
        const rows = JSON.parse(localStorage.getItem(k) || '[]');
        a7[0].forEach(id => rows.push(['demo@localhost', id, a7[1], 'acierto']));
        a5[0].forEach(id => rows.push(['demo@localhost', id, a5[1], 'fallo']));
        a1[0].forEach(id => rows.push(['demo@localhost', id, a1[1], 'acierto']));
        localStorage.setItem(k, JSON.stringify(rows));
      }, [[qsOf(rev7), dayStr(7)], [qsOf(rev7), dayStr(5)], [qsOf(rev1), dayStr(1)]]);
      await page.reload(); await page.waitForSelector('body.state-app');
      await page.goto(BASE + '#/olvido'); await page.waitForSelector('#main h1');
      assert((await page.textContent('#main h1')) === 'Curva del olvido', 'forgetting curve page');
      const card = id => page.locator('#main a.card[data-arg="' + id + '"]');
      const c7 = card(rev7);
      assert(await c7.count() === 1 && (await c7.locator('.stage').allTextContents()).join(',') === '2,7,15,30', 'test completed 7 days ago listed with its 4 stages');
      assert((await c7.locator('.stage.is-ok').textContent()) === '2' && (await c7.locator('.stage.is-due').textContent()) === '7', '2-day review done, 7-day review due');
      const h3 = await page.evaluate(id => { const a = document.querySelector('#main a.card[data-arg="' + id + '"]'); let n = a.parentNode.previousElementSibling; return n.textContent; }, rev7);
      assert(h3 === 'Repaso de los 7 días', 'grouped under «Repaso de los 7 días»');
      const c1 = card(rev1);
      assert((await c1.textContent()).includes('Repaso de los 2 días: mañana'), 'test completed yesterday: next review tomorrow');
      const nDue = await page.$$eval('#main h2', hs => { const h = hs[0]; let n = 0, x = h.nextElementSibling;
        while (x && x.tagName !== 'H2') { n += x.querySelectorAll ? x.querySelectorAll('a.card').length : 0; x = x.nextElementSibling; } return n; });
      assert((await page.textContent('#reviewBadge')) === String(nDue) && nDue >= 1, 'menu badge = tests due today (' + nDue + ')');
      await shot(page, '10-olvido.png');
      // al abrir un test ya corregido entero para repasarlo, empieza de cero
      await page.evaluate(([id, qids]) => {
        const done = {}; qids.forEach(q => { done[q] = true; });
        localStorage.setItem('tdfg:st:demo@localhost:' + id, JSON.stringify({ sel: {}, done }));
      }, [rev7, qsOf(rev7)]);
      await c7.click(); await page.waitForSelector('.q');
      assert(page.url().endsWith('#/t/' + rev7) && (await page.locator('.q-status:text("Sin contestar")').count()) === 0 &&
        (await page.locator('.summary h2').count()) === 0, 'review opens the test from scratch');

      // anotaciones
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      const nb = i => page.locator('.q').nth(i).locator('.note-btn');
      const noteRows = () => page.evaluate(() => JSON.parse(localStorage.getItem('tdfg:demoNotes') || '[]'));
      assert((await nb(0).textContent()) === 'Añadir anotación' && (await page.locator('.note-btn.has-note').count()) === 0, 'no notes at first');
      const corner = await page.locator('.q').nth(0).evaluate(e => { const c = e.getBoundingClientRect(), b = e.querySelector('.note-btn').getBoundingClientRect(); return [c.right - b.right, b.top - c.top]; });
      assert(corner[0] < 20 && corner[1] < 20, 'note button in the top right corner: ' + corner);
      await nb(0).click();
      assert(await page.evaluate(() => document.activeElement.id === 'noteText'), 'modal opens ready to type');
      await shot(page, '11-note-new.png');
      await page.click('[data-act=note-save]');
      assert(await page.isVisible('#noteText') && (await noteRows()).length === 0, 'an empty note is not saved');
      await page.fill('#noteText', '=Ojo: art. 5\n<b>plazo</b> de 10 días');
      await page.mouse.click(5, 5);
      assert(await page.isVisible('#noteText'), 'clicking outside does not close while editing');
      await page.reload(); await page.waitForSelector('#noteText');
      assert((await page.inputValue('#noteText')).startsWith('=Ojo'), 'unsaved text recovered after a reload');
      await page.click('[data-act=note-save]');
      assert(!(await page.locator('.modal').count()) && (await nb(0).textContent()) === 'Ver anotación' && await nb(0).evaluate(e => e.classList.contains('has-note')), 'saved: button changes');
      assert((await page.locator('.note-btn.has-note').count()) === 1, 'only that question is marked');
      await page.reload(); await page.waitForSelector('.q');
      assert(!(await page.locator('.modal').count()), 'modal does not reopen once saved');
      await nb(0).click();
      assert((await page.textContent('.note-text')) === '=Ojo: art. 5\n<b>plazo</b> de 10 días' && !(await page.locator('#noteText').count()), 'saved note shown as plain text');
      await shot(page, '12-note-view.png');
      await page.click('[data-act=note-edit]');
      await page.fill('#noteText', 'Otra');
      page.once('dialog', d => d.dismiss());
      await page.keyboard.press('Escape');
      assert((await page.inputValue('#noteText')) === 'Otra', 'discarding asks first');
      page.once('dialog', d => d.accept());
      await page.keyboard.press('Escape');
      assert(!(await page.locator('.modal').count()) && (await noteRows()).length === 1, 'discarded');
      await nb(0).click(); await page.click('[data-act=note-edit]');
      await page.fill('#noteText', 'Editada'); await page.click('[data-act=note-save]');
      await nb(0).click();
      assert((await page.textContent('.note-text')) === 'Editada', 'edited note shown');
      await page.mouse.click(5, 5);
      assert(!(await page.locator('.modal').count()), 'clicking outside closes while viewing');
      await nb(0).click(); await page.click('[data-act=note-edit]');
      await page.fill('#noteText', ''); page.once('dialog', d => d.accept());
      await page.click('[data-act=note-save]');
      assert((await nb(0).textContent()) === 'Añadir anotación', 'saving it empty deletes the note');
      await page.reload(); await page.waitForSelector('.q');
      assert((await page.locator('.note-btn.has-note').count()) === 0, 'deletion persists');

      // preguntar a Claude: copia la pregunta y abre el proyecto (aquí se anula la apertura)
      const PROJECT = /CLAUDE_PROJECT_ID: '([0-9a-f-]{36})'/.exec(require('fs').readFileSync(require('path').join(__dirname, '..', 'js', 'config.js'), 'utf8'))[1];
      const spy = p => p.evaluate(() => {
        window.opened = [];
        window.addEventListener('click', ev => { const a = ev.target.closest('.ai-link'); if (a) { ev.preventDefault(); window.opened.push(a.href); } });
        document.addEventListener('copy', () => { window.copied = document.activeElement.value; });
      });
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      await page.click('.toolbar [data-act=reset]'); await page.waitForSelector('.q');
      await spy(page);
      const cq = page.locator('.q').nth(0), cRow = rowsJson.filter(r => r.id === tid + '-1')[0];
      await cq.locator('.ai-link[data-ai=Claude]').click();
      let copied = await page.evaluate(() => window.copied);
      assert((await page.evaluate(() => window.opened.join())) === 'claude://claude.ai/project/' + PROJECT, 'opens the Claude project');
      assert(copied.includes(cRow.text) && copied.includes('\nd) ') && copied.endsWith('Mi duda: '), 'question and options copied');
      assert(!copied.includes('Respuesta oficial') && !copied.includes('Explicación'), 'no spoilers before correcting');
      assert((await page.textContent('#toast')).startsWith('Pregunta copiada') && !(await page.locator('.copy-buffer').count()), 'notice shown');
      await cq.locator('label.opt').nth(1).click(); await cq.locator('[data-act=check]').click();
      await cq.locator('.ai-link[data-ai=Claude]').click();
      copied = await page.evaluate(() => window.copied);
      assert(copied.includes('Mi respuesta: b)\nRespuesta oficial: a)') && copied.includes('Explicación:\n'), 'answers and explanation copied once corrected');
      const notesOf = q => q.locator('.q-note').evaluateAll(ns => ns.map(n => n.querySelector('b').textContent.trim() + (n.classList.contains('ok') ? ' ok' : ' ko')).join('|'));
      const wrongNotes = await notesOf(cq);
      assert(wrongNotes === 'Por qué la a) es correcta: ok|Por qué la b) es incorrecta: ko|Por qué la c) es incorrecta: ko|Por qué la d) es incorrecta: ko', 'a failed question explains every option in order: ' + wrongNotes);
      const rq = page.locator('.q').nth(1), rAns = rowsJson.filter(r => r.id === tid + '-2')[0].answer;
      await rq.locator('label.opt').nth('abcd'.indexOf(rAns)).click(); await rq.locator('[data-act=check]').click();
      assert((await notesOf(rq)) === 'Por qué la ' + rAns + ') es correcta: ok', 'a right answer only explains the correct option');
      const icons = await cq.locator('.ai-link').evaluateAll(as => as.map(a => { const b = a.getBoundingClientRect(); return a.getAttribute('aria-label') + '|' + a.textContent + '|' + (b.width < 45 && a.querySelector('svg, img').getBoundingClientRect().width === 18); }));
      assert(icons.join() === 'Preguntar a Claude||true,Preguntar a Gemini||true', 'AI buttons are icons with an accessible name: ' + icons);
      assert(await cq.locator('.ai-link img').evaluate(i => i.complete && i.naturalWidth === 72), 'Gemini logo loads');
      const forClaude = copied;
      await cq.locator('.ai-link[data-ai=Gemini]').click();
      assert((await page.evaluate(() => window.opened.slice(-1)[0])) === 'https://gemini.google.com/chat' && (await cq.locator('.ai-link[data-ai=Gemini]').getAttribute('target')) === '_blank', 'opens Gemini in another tab');
      assert((await page.evaluate(() => window.copied)) === forClaude && (await page.textContent('#toast')).includes('Pégala en Gemini'), 'same text copied for Gemini');
      const nOpened = await page.evaluate(() => { window.copied = ''; return window.opened.length; });
      await cq.locator('.copy-btn').click();
      assert((await page.evaluate(() => window.copied)) === forClaude && (await page.textContent('#toast')) === 'Contexto copiado.', '«Copiar contexto» copies the same text');
      assert((await page.evaluate(() => window.opened.length)) === nOpened && page.context().pages().length === 1 && page.url().endsWith('#/t/' + tid), 'and opens nothing');
      const [cb, nbx] = await cq.evaluate(e => ['.copy-btn', '.note-btn'].map(c => { const b = e.querySelector(c).getBoundingClientRect(); return { top: b.top, left: b.left, right: b.right }; }));
      assert(cb.top === nbx.top && nbx.left - cb.right >= 0 && nbx.left - cb.right < 20, 'next to the note button');
      await shot(page, '14-claude.png');
      await page.goto(BASE + '#/t/' + supQ.id.split('-')[0]); await page.waitForSelector('.q');
      await page.locator('.q').nth(0).locator('.ai-link[data-ai=Claude]').click();
      assert((await page.evaluate(() => window.copied)).includes('Supuesto:\n' + supCtx.text), 'supuesto copied too');

      // tema: sigue al sistema; el interruptor fuerza el otro y al volver sigue de nuevo al sistema
      const theme = () => page.evaluate(() => [document.documentElement.classList.contains('theme-dark') ? 'dark' : 'light',
        getComputedStyle(document.body).backgroundColor, document.getElementById('themeSwitch').getAttribute('aria-checked'),
        localStorage.getItem('tdfg:theme')].join('|'));
      const LIGHT = 'light|rgb(244, 245, 247)|false|', DARK = 'dark|rgb(18, 22, 29)|true|';
      await page.emulateMedia({ colorScheme: 'light' });
      assert((await theme()) === LIGHT, 'light system theme: ' + await theme());
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForFunction(() => document.documentElement.classList.contains('theme-dark'));
      assert((await theme()) === DARK, 'follows the system to dark without reloading: ' + await theme());
      await page.click('#themeSwitch');
      assert((await theme()) === LIGHT + '"light"', 'switch forces light: ' + await theme());
      await page.reload(); await page.waitForSelector('body.state-app');
      assert((await theme()) === LIGHT + '"light"', 'forced theme remembered after reload');
      await page.emulateMedia({ colorScheme: 'light' }); await page.waitForTimeout(100);
      assert((await theme()) === LIGHT + '"light"', 'forced theme kept when the system changes');
      await page.click('#themeSwitch');
      assert((await theme()) === DARK + '"dark"', 'switch forces dark: ' + await theme());
      await shot(page, '11-dark.png');
      await page.click('#themeSwitch');
      assert((await theme()) === LIGHT, 'back to the system theme clears the choice: ' + await theme());

      // móvil
      const m = await browser.newContext({ ...devices['iPhone SE'] });
      const mp = await m.newPage();
      mp.on('pageerror', e => errors.push(e.message));
      await mp.goto(BASE + '#/t/' + cal); await mp.waitForSelector('.q');
      assert(await mp.isVisible('#themeSwitch') && await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth &&
        document.getElementById('userBox').getBoundingClientRect().right <= window.innerWidth), 'theme switch fits in the mobile top bar');
      await mp.click('[data-act=menu]'); await mp.waitForTimeout(400);
      assert(await mp.evaluate(() => document.body.classList.contains('nav-open')), 'mobile menu opens');
      await mp.click('#sidebar a[data-nav="falladas"]'); await mp.waitForTimeout(300);
      assert(!(await mp.evaluate(() => document.body.classList.contains('nav-open'))), 'menu closes on navigation');

      // anotación en el móvil: cabe, también con la pregunta corregida y en falladas
      await mp.goto(BASE + '#/t/' + tid); await mp.waitForSelector('.q');
      const mq = mp.locator('.q').nth(0);
      await mq.locator('label.opt').nth(1).click(); await mq.locator('[data-act=check]').click();
      await mq.locator('.note-btn').click(); await mp.fill('#noteText', 'Nota del móvil'); await mp.click('[data-act=note-save]');
      const mb = await mq.evaluate(e => { const c = e.getBoundingClientRect(), b = e.querySelector('.note-btn').getBoundingClientRect(); return [c.right - b.right, b.top - c.top]; });
      assert(mb[0] >= 0 && mb[0] < 20 && mb[1] < 20 && await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'note button in the corner on mobile: ' + mb);
      if (SHOTS && name === 'webkit') await mp.screenshot({ path: SHOTS + '/13-note-mobile.png' });
      await mp.goto(BASE + '#/falladas'); await mp.waitForSelector('.q');
      assert((await mp.textContent('.note-btn')) === 'Ver anotación', 'note also available in failed questions');

      // en el móvil se abre la dirección web del proyecto
      await spy(mp);
      await mp.locator('.ai-link[data-ai=Claude]').nth(0).click();
      assert((await mp.evaluate(() => window.opened.join())) === 'https://claude.ai/project/' + PROJECT, 'mobile opens the web address');
      assert(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'AI buttons fit on mobile');
      if (SHOTS && name === 'webkit') {
        await mp.screenshot({ path: SHOTS + '/15-claude-mobile.png' });
        await mp.evaluate(() => window.scrollTo(0, document.querySelector('.q').getBoundingClientRect().top + window.pageYOffset - 70));
        await mp.screenshot({ path: SHOTS + '/16-head-mobile.png' });
      }

      // Playwright inyecta un estilo al hacer capturas, que la CSP bloquea: no es de la app
      const real = errors.filter(e => !e.includes('Refused to apply a stylesheet'));
      assert(real.length === 0, 'no JS errors ' + JSON.stringify(real));
      await browser.close();
    }
  } finally { srv.close(); }
})().catch(e => { console.error(e.message || e); process.exit(1); });
