'use strict';
// Pure logic of the browser (browser.js `_pure`). No DOM.
const assert = require('node:assert');
const P = require('../browser.js');

// ── normalizarUrl: what someone types → a web address ──────────────────────
const N = P.normalizarUrl;
assert.strictEqual(N('localhost:5173'), 'http://localhost:5173');
assert.strictEqual(N('5173'), 'http://localhost:5173');
assert.strictEqual(N('https://x.com'), 'https://x.com');
assert.strictEqual(N('http://127.0.0.1:8080/a?b=1'), 'http://localhost:8080/a?b=1');
assert.strictEqual(N('0.0.0.0:8000'), 'http://localhost:8000');
for (const x of ['javascript:alert(1)', 'file:///etc/passwd', '/etc/passwd', 'data:text/html,x', '', '  ', null]) assert.strictEqual(N(x), null, String(x));

// ── interpretarEntrada: an address, or words to search ─────────────────────
const E = P.interpretarEntrada;
assert.strictEqual(E(''), null);
assert.strictEqual(E('x.com'), 'http://x.com');
assert.strictEqual(E('localhost'), 'http://localhost');
assert.strictEqual(E('5173'), 'http://localhost:5173');
assert.strictEqual(E('mi-pc:8080/app'), 'http://mi-pc:8080/app');
assert.strictEqual(E('https://github.com/a/b'), 'https://github.com/a/b');
assert.strictEqual(E('centrar un div'), 'https://www.google.com/search?q=centrar%20un%20div');
assert.strictEqual(E('qué es node.js'), 'https://www.google.com/search?q=qu%C3%A9%20es%20node.js', 'a dot inside a phrase is not an address');
assert.strictEqual(E('javascript:alert(1)'), 'https://www.google.com/search?q=javascript%3Aalert(1)', 'never runs: it is searched');

// ── linkAlPreview: only local servers open in the panel, never Jarvis itself ─
const L = (u) => P.linkAlPreview(u, 'http://localhost:3000');
assert.strictEqual(L('http://localhost:5173/'), 'http://localhost:5173/');
assert.strictEqual(L('http://127.0.0.1:8080/x'), 'http://localhost:8080/x');
assert.strictEqual(L('http://localhost:3000/'), null);
assert.strictEqual(L('http://localhost:3000/static/demo.html'), null);
assert.strictEqual(L('https://x.com'), null);
assert.strictEqual(L('ftp://localhost/x'), null);

// ── how addresses are shown and compared ───────────────────────────────────
assert.strictEqual(P.urlCorta('http://localhost:5173/'), 'localhost:5173');
assert.strictEqual(P.urlCorta('http://localhost:5173/a/'), 'localhost:5173/a/');
assert.strictEqual(P.urlCorta('https://x.com/a'), 'https://x.com/a', 'https stays: it means something');
assert.ok(P.mismoSitio('http://localhost:5173/a', 'http://127.0.0.1:5173'));
assert.ok(!P.mismoSitio('http://localhost:5173', 'http://localhost:5174'));
assert.ok(!P.mismoSitio(null, null));

// ── device sizes: the real page size, shrunk to fit the panel ──────────────
const M = P.medidaPagina;
assert.deepStrictEqual(M('ajustar', 360.4, 700), { w: 360, h: 700, escala: 1 });
assert.deepStrictEqual(M('ajustar', 0, 0), { w: 240, h: 160, escala: 1 }, 'the floor of the server');
assert.deepStrictEqual(M('toString', 500, 500), { w: 500, h: 500, escala: 1 }, 'only own keys');
{
  const c = M('celular', 1000, 1000), e = M('escritorio', 360, 700);
  assert.deepStrictEqual([c.w, c.h, c.escala], [390, 844, 1], 'never enlarged');
  assert.deepStrictEqual([e.w, e.h], [1280, 800]);
  assert.ok(e.w * e.escala <= 360 && e.escala > 0.2);
  assert.ok(M('tablet', 900, 400).h * M('tablet', 900, 400).escala <= 400, 'the height counts too');
}

// ── errors: what happened, and something to do about it ────────────────────
{
  const n = P.explicarError('nadie', 'http://localhost:5173/');
  assert.strictEqual(n.titulo, 'No hay nada corriendo en localhost:5173');
  assert.strictEqual(n.acciones[0], 'ejecutar');
  assert.deepStrictEqual(P.explicarError('sin_chromium', '').acciones, ['instalar', 'reintentar']);
  for (const c of ['ajeno', 'no_existe', 'sin_red', 'certificado', 'tiempo', 'cortada', 'no_permitida', 'lleno', 'desconectado', 'otro', 'algo-nuevo']) {
    const x = P.explicarError(c, 'https://$&.com');
    assert.ok(x.titulo && x.acciones.length, c);
    assert.ok(!/\{h\}/.test(x.titulo + x.texto), c);
  }
}

// ── the line that goes next to the screenshot ──────────────────────────────
assert.strictEqual(P.textoParaAgente({ url: 'http://localhost:5173/', ancho: 390, alto: 844, errores: [] }), 'Así se ve http://localhost:5173/ (390×844). ');
assert.strictEqual(P.textoParaAgente({ url: 'u', ancho: 1, alto: 2, errores: ['a\n  b', '', 'c'] }), 'Así se ve u (1×2). Errores en la consola: a b | c ', 'one line: a newline would send it');

// ── suggestions: the project's servers first, no repeats ───────────────────
{
  const serv = [{ url: 'http://localhost:5173', nombre: 'dev' }], rec = ['http://localhost:5173/', 'https://github.com/x', 'http://localhost:8000/'];
  assert.deepStrictEqual(P.sugerencias('', serv, rec).map((x) => x.tipo), ['servidor', 'reciente', 'reciente']);
  assert.deepStrictEqual(P.sugerencias('git', serv, rec).map((x) => x.url), ['https://github.com/x']);
  assert.deepStrictEqual(P.sugerencias('dev', serv, rec).map((x) => x.titulo), ['dev'], 'by name too');
  assert.strictEqual(P.sugerencias('', serv, rec, 1).length, 1);
}
console.log('browser.test.js OK');
