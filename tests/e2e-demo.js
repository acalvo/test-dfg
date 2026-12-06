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
      assert(JSON.stringify(tops) === JSON.stringify(['Batería', 'Exámenes', 'Generados', 'Supuestos prácticos', 'Test']), 'top folders in order: ' + tops);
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
      await q1.locator('label.opt').nth(1).click();
      await q1.locator('[data-act=check]').click();
      assert((await q1.locator('.q-status').textContent()) === 'Incorrecta', 'q1 marked wrong');
      assert(await q1.locator('label.opt.is-correct .opt-letter').textContent() === 'a', 'correct answer a highlighted');
      assert(await q1.locator('label.opt.is-wrong .opt-letter').textContent() === 'b', 'chosen b marked wrong');
      assert((await page.textContent('#failBadge')) === '1', 'failed badge = 1');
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
      await shot(page, '3-summary.png');
      await page.reload(); await page.waitForSelector('.q');
      assert((await page.locator('.q').nth(0).locator('.q-status').textContent()) === 'Incorrecta', 'state persists after reload');

      // preguntas falladas
      await page.goto(BASE + '#/falladas'); await page.waitForSelector('.q');
      assert((await page.locator('.q').count()) === 1, 'one failed question listed');
      const fq = page.locator('.q').nth(0);
      assert((await fq.locator('.q-src').textContent()).startsWith('Fallada 1 vez'), 'failed meta');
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
      assert((await page.locator('.q').count()) === 1 && (await page.textContent('.q-src')).startsWith('Añadida para repasar el'), 'failed view: ' + await page.textContent('.q-src'));
      const st2 = await page.evaluate(() => JSON.parse(localStorage.getItem('tdfg:demoFailed')));
      const added = st2.filter(r => r[1] === tid + '-2')[0];
      assert(added && added[5] === 'activa' && added[6] === 0, 'stored with veces=0: ' + JSON.stringify(added && added.slice(5, 7)));
      await page.goto(BASE + '#/t/' + tid); await page.waitForSelector('.q');
      await page.locator('.q').nth(1).locator('[data-act=review-remove]').click();
      assert((await page.textContent('#failBadge')) === '0' && await page.locator('.q').nth(1).locator('[data-act=review-add]').isVisible(), 'remove (undo) works');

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

      // móvil
      const m = await browser.newContext({ ...devices['iPhone SE'] });
      const mp = await m.newPage();
      mp.on('pageerror', e => errors.push(e.message));
      await mp.goto(BASE + '#/t/' + cal); await mp.waitForSelector('.q');
      await mp.click('[data-act=menu]'); await mp.waitForTimeout(400);
      assert(await mp.evaluate(() => document.body.classList.contains('nav-open')), 'mobile menu opens');
      await mp.click('#sidebar a[data-nav="falladas"]'); await mp.waitForTimeout(300);
      assert(!(await mp.evaluate(() => document.body.classList.contains('nav-open'))), 'menu closes on navigation');

      // Playwright inyecta un estilo al hacer capturas, que la CSP bloquea: no es de la app
      const real = errors.filter(e => !e.includes('Refused to apply a stylesheet'));
      assert(real.length === 0, 'no JS errors ' + JSON.stringify(real));
      await browser.close();
    }
  } finally { srv.close(); }
})().catch(e => { console.error(e.message || e); process.exit(1); });
