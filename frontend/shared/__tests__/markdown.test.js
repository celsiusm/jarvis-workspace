'use strict';
// The one Markdown renderer (Jarvis chat, project memory): safe first, then pretty.
const assert = require('node:assert');
const { html } = require('../markdown.js');
const es = (src, out, msg) => assert.strictEqual(html(src), out, msg);

// ── safe: the text can never become markup ──
es('<script>alert(1)</script>', '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
es('`<img src=x onerror=a>`', '<p><code>&lt;img src=x onerror=a&gt;</code></p>');
assert.ok(!html('[x](javascript:alert(1))').includes('<a'), 'only http(s) links');
assert.ok(html('[x](https://a.com/"onmouseover="alert(1))').includes('href="https://a.com/&quot;onmouseover=&quot;alert(1"'), 'a quote cannot close the attribute');
// A link or a `code` inside the address of another one: its quotes would close that address and
// what follows would be attributes (onmouseover=…).
for (const malo of ['https://x.com/[t](https://e.com/onmouseover=alert`1`//)', 'https://x.com/[t](https://e.com/onfocus=x//) b', '[a](https://x.com/`b`)',
  '[a](https://x.com/[[n]])', 'https://x.com/[[n]]']) {
  const h = html(malo, { nota: (t) => `<button data-link="${t}">${t}</button>` });
  assert.ok(!/<[^>]*<|="[^"]*</.test(h), `a tag never lands inside another one: ${h}`);
}
assert.ok(!html('\u00000\u0000 `a`').includes('undefined'), 'placeholder bytes in the text are dropped');

// ── inline ──
es('Hola **mundo** y *esto* y _aquello_.', '<p>Hola <b>mundo</b> y <i>esto</i> y <i>aquello</i>.</p>');
es('mi_variable_larga y 2 * 3 * 4', '<p>mi_variable_larga y 2 * 3 * 4</p>', 'snake_case and sums are not italics');
es('`**no**`', '<p><code>**no**</code></p>');
es('**usá `git diff`**', '<p><b>usá <code>git diff</code></b></p>');
es('[docs](https://x.dev/a_b)', '<p><a href="https://x.dev/a_b" target="_blank" rel="noopener noreferrer">docs</a></p>');
es('Mirá https://x.dev/a_b_c.', '<p>Mirá <a href="https://x.dev/a_b_c" target="_blank" rel="noopener noreferrer">https://x.dev/a_b_c</a>.</p>', 'bare URL, without the final dot');

// ── blocks ──
es('línea 1\nlínea 2', '<p>línea 1<br>línea 2</p>');
es('# Título\n\ntexto', '<h1>Título</h1><p>texto</p>');
es('- uno\n- dos\n\n1. a\n2. b', '<ul><li>uno</li><li>dos</li></ul><ol><li>a</li><li>b</li></ol>');
es('1. a\n\n2. b\n   sigue', '<ol><li>a</li><li>b sigue</li></ol>', 'blank lines between items keep one list');
es('texto\n- item', '<p>texto</p><ul><li>item</li></ul>');
es('```js\nconst a = "<x>";\n```\nfin', '<pre><code>const a = &quot;&lt;x&gt;&quot;;</code></pre><p>fin</p>');
es('```\nsin cerrar', '<pre><code>sin cerrar</code></pre>', 'still streaming');
es('> ojo\n> con esto', '<blockquote>ojo<br>con esto</blockquote>');
es('a\n\n---\n\nb', '<p>a</p><hr><p>b</p>');
es('| A | B |\n|---|:-:|\n| `x` | <i> |\n| 2 |\nfin', '<div class="md-tabla"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td><code>x</code></td><td>&lt;i&gt;</td></tr><tr><td>2</td><td></td></tr></tbody></table></div><p>fin</p>', 'tables; missing cells stay empty');
es('| no es tabla |', '<p>| no es tabla |</p>');
es(null, ''); es('', '');

// ── memory links ──
const nota = (t) => `<button data-link="${t}">${t}</button>`;
assert.strictEqual(html('Ver [[puertos]].', { nota }), '<p>Ver <button data-link="puertos">puertos</button>.</p>');
assert.strictEqual(html('`[[no]]`', { nota }), '<p><code>[[no]]</code></p>');
es('Ver [[puertos]].', '<p>Ver [[puertos]].</p>');

console.log('markdown: ok');
