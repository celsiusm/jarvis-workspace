'use strict';
// node frontend/sections/editor/__tests__/editor-pure.test.js
const assert = require('assert');
const P = require('../editor-pure.js');
const texto = (html) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// ── Colours: whatever the line, what is painted is exactly what is written ──
{
  const lineas = ['const a = "b<c>" + `x`; // «ñ» & más', "  x = 'sin cerrar", '/* uno', 'dos */ let y = 0xFF;', '# no es comentario en C', '',
    '<a href="x" b=\'y\'>hola</a> <!-- uno', 'fin --> <br/>', '\tprint("""a', 'b""") # c', 'a\\"b"', '```js', '**x** `y`', 'url(#fff) @media 10.5%', '\\', '"\\', '`abre'];
  for (const lang of ['javascript', 'python', 'css', 'markdown', 'html', 'plaintext', 'cualquiera']) {
    let e = '';
    for (const l of lineas) { const r = P.resaltar(l, P.familia(lang), e); e = r.estado; assert.strictEqual(texto(r.html), l, `${lang}: ${l}`); }
  }
  const correr = (lang, ...ls) => ls.reduce((e, l) => P.resaltar(l, P.familia(lang), e).estado, '');
  assert.strictEqual(correr('javascript', 'a /* b'), '*/');
  assert.strictEqual(correr('javascript', 'a /* b', 'c */ d'), '');
  assert.strictEqual(correr('javascript', 'x = `a', 'b'), '`');
  assert.strictEqual(correr('python', 'x = """a', 'b'), '"""');
  assert.strictEqual(correr('python', 'x = """a"""'), '');
  assert.ok(P.resaltar('const x', 'c').html.startsWith('<span class="c-kw">const</span>'));
  assert.ok(P.resaltar('foo#bar # si', '#').html.includes('<span class="c-com"># si</span>'));
}

assert.deepStrictEqual(P.marcasDe([{ start: 2, end: 3, type: 'mod' }, { start: 5, end: 5, type: 'del' }, { start: 5, end: 5, type: 'add' }]), { 2: 'add', 3: 'add', 5: 'add' });
assert.deepStrictEqual(P.marcasDe(null), {});

// ── Indentation ──
assert.strictEqual(P.sangriaDe('a {\n    b\n        c\n}'), '    ');
assert.strictEqual(P.sangriaDe('a\n  b\n    c\n  d'), '  ');
assert.strictEqual(P.sangriaDe('a\n\tb\n\t\tc'), '\t');
assert.strictEqual(P.sangriaDe(''), '  ');

const entrar = (t) => { const pos = t.indexOf('|'), s = t.replace('|', ''), r = P.alEntrar(s, pos, '  '), en = pos + r.texto.length - r.atras;
  const x = s.slice(0, pos) + r.texto + s.slice(pos); return x.slice(0, en) + '|' + x.slice(en); };
assert.strictEqual(entrar('  a;|'), '  a;\n  |');
assert.strictEqual(entrar('  if (x) {|'), '  if (x) {\n    |');
assert.strictEqual(entrar('f({|})'), 'f({\n  |\n})');
assert.strictEqual(entrar('  f(|)'), '  f(\n    |\n  )');
assert.strictEqual(entrar('def f():|'), 'def f():\n  |');
assert.strictEqual(entrar('const t = {a: 1};\nclave:|'), 'const t = {a: 1};\nclave:\n|', 'a colon alone opens nothing');
assert.strictEqual(entrar('    a| b'), '    a\n    | b');

const sangrar = (t, menos, u = '  ') => { const [x, y, z] = t.split('|'), s = x + y + z, r = P.sangrar(s, x.length, x.length + y.length, u, menos);
  if (!r) return null; const n = s.slice(0, r.desde) + r.nuevo + s.slice(r.hasta); return `${n.slice(0, r.ini)}|${n.slice(r.ini, r.fin)}|${n.slice(r.fin)}`; };
assert.strictEqual(sangrar('a|b\nc|d\ne', false), '  a|b\n  c|d\ne');
assert.strictEqual(sangrar('|a\n|b', false), '  |a\n|b', 'a selection that ends at the start of a line leaves that line alone');
assert.strictEqual(sangrar('  a|b\n    c|d', true), 'a|b\n  c|d');
assert.strictEqual(sangrar('a||b', true), null);
assert.strictEqual(sangrar('\t\ta||', true, '\t'), '\ta||');
assert.strictEqual(sangrar('  || a', true), '|| a', 'the caret does not go to the line above');
assert.strictEqual(sangrar('|a\n\nb|', false), '  |a\n\n  b|', 'empty lines stay empty');

// ── Differences ──
const dif = (a, b, c) => P.diferencias(a, b, c).map((l) => l.t + l.s).join('\n');
assert.strictEqual(dif('a\nb', 'a\nb'), '');
assert.strictEqual(dif('a\nb\nc', 'a\nx\nc'), ' a\n-b\n+x\n c');
assert.strictEqual(dif('1\n2\n3\n4\n5\n6\n7\n8', '1\n2\n3\n4\nX\n5\n6\n7\n8', 1), '…\n 4\n+X\n 5\n…');
assert.strictEqual(dif('', 'a'), '-\n+a');
{
  // Whatever the texts, undoing the marks gives both back.
  const pals = 'ab'.split('');
  for (let k = 0; k < 200; k++) {
    const az = () => Array.from({ length: (k * 7) % 9 }, (_, i) => pals[(k * (i + 3) * (i + 1)) % 2]);
    const a = az().join('\n'), b = az().reverse().concat(k % 3 ? ['c'] : []).join('\n');
    const d = P.diferencias(a, b, 99);
    if (a === b) { assert.deepStrictEqual(d, []); continue; }
    assert.strictEqual(d.filter((l) => l.t !== '+').map((l) => l.s).join('\n'), a);
    assert.strictEqual(d.filter((l) => l.t !== '-').map((l) => l.s).join('\n'), b);
  }
}

assert.strictEqual(P.trasMover('src/a.js', 'src', 'lib'), 'lib/a.js');
assert.strictEqual(P.trasMover('src/a.js', 'src/a.js', 'b.js'), 'b.js');
assert.strictEqual(P.trasMover('src2/a.js', 'src', 'lib'), null);
console.log('OK editor-pure');
