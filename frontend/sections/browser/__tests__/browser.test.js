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
assert.strictEqual(P.textoDeCaptura({ url: 'http://localhost:5173/', ancho: 390, alto: 844, errores: [] }), 'Así se ve http://localhost:5173/ (390×844). ');
assert.strictEqual(P.textoDeCaptura({ url: 'u', ancho: 1, alto: 2, errores: ['a\n  b', '', 'c'] }), 'Así se ve u (1×2). Errores en la consola: a b | c ', 'one line: a newline would send it');

// ── suggestions: the project's servers first, no repeats ───────────────────
{
  const serv = [{ url: 'http://localhost:5173', nombre: 'dev' }], rec = ['http://localhost:5173/', 'https://github.com/x', 'http://localhost:8000/'];
  assert.deepStrictEqual(P.sugerencias('', serv, rec).map((x) => x.tipo), ['servidor', 'reciente', 'reciente']);
  assert.deepStrictEqual(P.sugerencias('git', serv, rec).map((x) => x.url), ['https://github.com/x']);
  assert.deepStrictEqual(P.sugerencias('dev', serv, rec).map((x) => x.titulo), ['dev'], 'by name too');
  assert.strictEqual(P.sugerencias('', serv, rec, 1).length, 1);
}
// ── the server of a page: is it there, did it crash, did it stop? ───────────
{
  const D = P.servidorDe, u = 'http://localhost:5173/carrito?x=1#b';
  const web = { id: 't9', nombre: 'dev', comando: 'npm run dev', carpeta: '', estado: 'corriendo', url: 'http://localhost:5173' };
  assert.strictEqual(D(u, null, []), null, 'a page whose server was never seen: nothing to say');
  assert.strictEqual(D('https://github.com/a', null, [web]), null);
  assert.strictEqual(D(u, null, [web]).estado, 'corriendo');
  assert.deepStrictEqual(D(u, web, []), { estado: 'parado', s: web });
  const caido = { ...web, estado: 'caido', url: null, error: 'Falta un módulo' };
  assert.deepStrictEqual(D(u, web, [caido]), { estado: 'caido', s: caido });
  assert.strictEqual(D(u, web, [{ ...web, id: 't12', estado: 'arrancando', url: null }]).estado, 'arrancando', 'run again: another id, the same command');
  assert.strictEqual(D(u, web, [{ ...web, url: null }]).estado, 'arrancando', 'alive, its port still unknown');
  assert.strictEqual(D(u, web, [{ ...web, id: 't12', comando: 'npm run api', url: 'http://localhost:8000' }]).estado, 'parado', 'another server is not this one');
  const otro = D(u, web, [{ ...web, url: 'http://localhost:5174' }]);
  assert.deepStrictEqual([otro.estado, otro.url], ['mudado', 'http://localhost:5174/carrito?x=1#b'], 'the same place on its new port');
}

// ── the pages kept for a project ───────────────────────────────────────────
{
  const G = P.paginasGuardadas;
  for (const x of [null, '', '{', '[]', '{"urls":3}', '"a"']) assert.deepStrictEqual(G(x), { urls: [], i: 0 }, String(x));
  assert.deepStrictEqual(G(JSON.stringify({ urls: ['http://a.com', 'javascript:x', 7, 'http://b.com'], i: 9 })), { urls: ['http://a.com', 'http://b.com'], i: 1 });
  assert.strictEqual(G(JSON.stringify({ urls: Array(9).fill('http://a.com') })).urls.length, 5);
}
console.log('browser.test.js OK');
