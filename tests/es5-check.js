// Comprueba que el JavaScript de la web es ES5 puro y que el SHA-256 propio es correcto.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const acorn = require('acorn');

const root = path.join(__dirname, '..');
for (const f of ['js/app.js', 'js/config.js', 'js/theme.js']) {
  acorn.parse(fs.readFileSync(path.join(root, f), 'utf8'), { ecmaVersion: 5 });
  console.log('  ok - ES5:', f);
}
const src = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const banned = /\.includes\(|\.find\(|\.findIndex\(|Object\.assign|startsWith|endsWith|fetch\(|Array\.from|\.closest\(|padStart|Symbol|new Map|new Set|\.forEach\(|URLSearchParams|Intl\.|toLocale/;
if (banned.test(src)) { throw new Error('API posterior a ES5 en app.js: ' + src.match(banned)[0]); }
console.log('  ok - no post-ES5 APIs');

const fn = src.slice(src.indexOf('  function sha256('), src.indexOf('  function isAllowed('));
const sha256 = new Function(fn + '; return sha256;')();
const inputs = ['', 'abc', 'ñandú@correo.es', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64)];
for (let n = 0; n < 100; n++) inputs.push(crypto.randomBytes(n).toString('base64'));
const bad = inputs.filter(s => sha256(s) !== crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
if (bad.length) { throw new Error('SHA-256 incorrecto para ' + bad.length + ' entradas'); }
console.log('  ok - sha256 matches node crypto on ' + inputs.length + ' inputs');
