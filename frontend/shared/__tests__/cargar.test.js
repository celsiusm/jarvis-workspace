'use strict';
// node frontend/shared/__tests__/cargar.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { planear, esCss, hacerPuente } = require('../cargar.js');

// ── planear: dependencies first, each URL once, cycles don't hang ──
const R = {
  base: ['/a.css', '/a.js'],
  extra: ['@base', '/b.js', '/a.js'],
  ida: ['@vuelta', '/i.js'], vuelta: ['@ida', '/v.js'],
};
assert.deepStrictEqual(planear(R, 'base'), ['/a.css', '/a.js']);
assert.deepStrictEqual(planear(R, 'extra'), ['/a.css', '/a.js', '/b.js']);
assert.deepStrictEqual(planear(R, 'ida'), ['/v.js', '/i.js']);
assert.throws(() => planear(R, 'nada'), /no existe «nada»/);
assert.ok(esCss('/x.css?v=1') && esCss('/x.css') && !esCss('/x.js?v=.css'));

(async () => {
  // ── hacerPuente ──
  let real = null, cargas = 0;
  const hechos = [];
  const cargar = async () => {
    cargas++;
    real = real || {
      init: (p) => hechos.push(['init', p]), onProjectChanged: (p) => hechos.push(['cambio', p]),
      abrir: (x) => { hechos.push(['abrir', x]); return 'abierto ' + x; },
    };
  };
  const p = hacerPuente('review', {
    carga: ['abrir', 'noExiste'], recuerda: ['init', 'onProjectChanged'], fijo: { abierto: () => false },
  }, cargar, () => real);

  p.init('1'); p.onProjectChanged('2'); p.onProjectChanged('3');
  assert.strictEqual(p.abierto(), false);
  assert.strictEqual(cargas, 0, 'remembering and fixed answers load nothing');

  assert.strictEqual(await p.abrir('a.js'), 'abierto a.js', 'the call goes through with its result');
  assert.deepStrictEqual(hechos, [['init', '1'], ['cambio', '3'], ['abrir', 'a.js']],
    'only the last arguments are replayed, before the call');
  await p.abrir('b.js');
  assert.strictEqual(hechos.length, 4, 'replayed once');
  assert.strictEqual(await p.noExiste(), undefined);

  // A failed load rejects and the next call tries again.
  let intento = 0; real = null;
  const q = hacerPuente('x', { carga: ['ver'] },
    async () => { if (!intento++) throw new Error('sin red'); real = { ver: () => 7 }; }, () => real);
  await assert.rejects(q.ver(), /sin red/);
  assert.strictEqual(await q.ver(), 7);

  // ── The registry in workspace.html: every group resolves to files that exist ──
  const raiz = path.join(__dirname, '..', '..');
  const html = fs.readFileSync(path.join(raiz, 'shell', 'workspace.html'), 'utf8');
  const sinCondicionales = html.replace(/document\.write\([^\n]*\);<\/script>/g, '');   // «only in English» tags
  const reg = JSON.parse(/<script type="application\/json" id="jw-carga">([\s\S]*?)<\/script>/.exec(html)[1]);
  for (const g of Object.keys(reg)) {
    for (const u of planear(reg, g)) {
      assert.ok(u.startsWith('/static/'), u);
      assert.ok(fs.existsSync(path.join(raiz, u.slice('/static/'.length))), `«${g}»: falta ${u}`);
      const tag = new RegExp(`<(script|link)[^>]*"${u.replace(/[.]/g, '\\.')}(\\?|")`);
      assert.ok(!tag.test(sinCondicionales), `${u} is loaded on demand AND has its own tag`);
    }
  }
  console.log('cargar.test.js OK');
})().catch((e) => { console.error(e); process.exit(1); });
