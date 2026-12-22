'use strict';
// node frontend/shared/__tests__/cargar.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { planear, esCss, hacerPuente, escribirTecla } = require('../cargar.js');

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

  // Another stand-in of the same group loaded it: what this one remembered runs too.
  {
    let r = null; const visto = [];
    const o = hacerPuente('ajustes', { recuerda: ['init'] }, null, () => r);
    o.init(4);
    assert.strictEqual(o.__reponer(), null, 'not here yet: nothing is lost');
    r = { init: (x) => visto.push(x) };
    o.__reponer(); o.__reponer();
    assert.deepStrictEqual(visto, [4]);
  }

  // `teclas`: only those calls hold the keyboard while they load.
  {
    const r = { abrir: () => 1, avisar: () => 2 }, retenidas = [];
    const o = hacerPuente('paleta', { carga: ['abrir', 'avisar'], teclas: ['abrir'] }, async () => {}, () => r, (x) => retenidas.push(x));
    o.avisar(); const x = o.abrir();
    assert.deepStrictEqual(retenidas, [x]);
  }
  const tipear = (teclas) => teclas.reduce((t, key) => escribirTecla(t, { key }), '');
  assert.strictEqual(tipear(['a', 'Shift', 'B', 'x', 'Backspace', ' ', 'c', 'Enter']), 'aB c');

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

  // ── The stand-ins cover every use: `X?.metodo?.()` on a method that a stand-in
  //    doesn't have would do nothing, silently, until its group happens to load. ──
  const puentes = [];
  const inline = html.split('<script>').map((x) => x.split('</script>')[0]).find((x) => x.includes('JarvisCargar.puente'));
  vm.runInNewContext(inline, { JarvisCargar: { puente: (g, grupo, c) => puentes.push({ g, grupo, c }) }, JarvisDock: {} });
  const js = [];
  (function andar(d) {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) { if (!/^(vendor|__tests__)$/.test(f.name)) andar(path.join(d, f.name)); }
      else if (f.name.endsWith('.js')) js.push(path.join(d, f.name));
    }
  })(raiz);
  for (const { g, grupo, c } of puentes) {
    assert.ok(reg[grupo], `«${g}»: no group «${grupo}»`);
    const tiene = new Set([...(c.carga || []), ...(c.recuerda || []), ...Object.keys(c.fijo || {})]);
    (c.teclas || []).forEach((m) => assert.ok(c.carga.includes(m), `${g}.${m}`));
    const archivos = (n) => reg[n].filter((u) => u.endsWith('.js')).map((u) => path.join(raiz, u.slice('/static/'.length)));
    const propios = archivos(grupo);
    // (a group that depends on this one runs when it is already here)
    const conEl = Object.keys(reg).filter((n) => n === grupo || reg[n].includes('@' + grupo)).flatMap(archivos);
    // A module that extends what it finds (Object.assign(global.X || {}, …)) would keep the stand-in.
    const define = new RegExp(`\\.${g} = (?!Object\\.assign\\((?:global|window|root)\\.)`);
    assert.ok(propios.some((f) => define.test(fs.readFileSync(f, 'utf8'))), `«${grupo}» doesn't define ${g}`);
    for (const f of js.filter((x) => !conEl.includes(x))) {
      const codigo = fs.readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
      for (const m of codigo.matchAll(new RegExp(`\\b(?:window|global|root)\\.${g}\\??\\.(\\w+)\\??\\.?\\(`, 'g'))) {
        assert.ok(tiene.has(m[1]), `${path.relative(raiz, f)} calls ${g}.${m[1]}(), which its stand-in doesn't have`);
      }
    }
  }
  console.log('cargar.test.js OK');
})().catch((e) => { console.error(e); process.exit(1); });

// ── 6) One file that doesn't arrive: nothing of its group runs, and trying again works ─
// A script that ran without the ones before it would take the place of its stand-in, broken
// until the page is reloaded.
(async () => {
  const puestos = [];
  const listo = () => new Promise((r) => setTimeout(r, 0));
  global.document = {
    readyState: 'complete', querySelector: () => null,
    getElementById: () => ({ textContent: JSON.stringify({ base: ['/a.js'], caja: ['@base', '/c.css', '/b.js'] }) }),
    createElement: (tag) => ({ tag, remove() {} }),
    head: { appendChild: (el) => puestos.push(el) },
  };
  delete require.cache[require.resolve('../cargar.js')];
  require('../cargar.js');
  const corren = () => puestos.map((el) => el.src || el.href);
  let falla = '/a.js';                         // the one that is cut
  global.fetch = async (u) => { if (u === falla) throw new TypeError('Failed to fetch'); return { ok: true, arrayBuffer: async () => {} }; };
  const responder = async () => { for (let k = 0; k < 4; k++) { await listo(); for (const el of puestos) if (!el.dicho) { el.dicho = true; el.onload(); } } };

  const uno = global.JarvisCargar('caja').then(() => 'ok', () => 'mal');
  await responder();
  assert.strictEqual(await uno, 'mal');
  assert.deepStrictEqual(corren(), [], 'the ones that did arrive wait: none runs alone');

  falla = null;
  const dos = global.JarvisCargar('caja').then(() => 'ok', () => 'mal');
  await responder();
  assert.strictEqual(await dos, 'ok');
  assert.deepStrictEqual(corren(), ['/a.js', '/c.css', '/b.js'], 'all of them, once, in order');
  assert.ok(global.JarvisCargar.listo('caja'));
  delete global.document;
  console.log('cargar.test.js: a cut file OK');
})().catch((e) => { console.error(e); process.exit(1); });
