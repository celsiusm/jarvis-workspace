'use strict';
// shared/tip.js — pure part: open-delay state machine, placement, the
// title → data-tip conversion rule and the shortcut chords.
const assert = require('node:assert');
const T = require('../tip.js');

// ── Delay: 500 ms, skip-delay 300 ms, instant while one is visible ──
assert.strictEqual(T.DEMORA_MS, 500);
assert.strictEqual(T.SKIP_MS, 300);
assert.strictEqual(T.demora(1000, null, false), 500);          // first hover
assert.strictEqual(T.demora(1000, 900, false), 0);             // closed 100 ms ago → instant
assert.strictEqual(T.demora(1000, 701, false), 0);             // 299 ms → still instant
assert.strictEqual(T.demora(1000, 700, false), 500);           // 300 ms → full delay again
assert.strictEqual(T.demora(1000, null, true), 0);             // moving across a toolbar

// ── Placement ──
const vista = { width: 1440, height: 900 };
const caja = { width: 100, height: 24 };
const r = (left, top, w = 28, h = 28) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });

// bottom, centered under the trigger, 6 px gap
let p = T.colocar({ ancla: r(500, 10), caja, vista, lado: 'bottom' });
assert.deepStrictEqual(p, { x: 464, y: 44, lado: 'bottom' });
// top
p = T.colocar({ ancla: r(500, 400), caja, vista, lado: 'top' });
assert.deepStrictEqual(p, { x: 464, y: 370, lado: 'top' });
// flips bottom → top when it would overflow the bottom edge
p = T.colocar({ ancla: r(500, 870), caja, vista, lado: 'bottom' });
assert.strictEqual(p.lado, 'top');
assert.strictEqual(p.y, 870 - 6 - 24);
// flips top → bottom at the top edge
p = T.colocar({ ancla: r(500, 4), caja, vista, lado: 'top' });
assert.strictEqual(p.lado, 'bottom');
// right side (collapsed rail), vertically centered
p = T.colocar({ ancla: r(12, 300), caja, vista, lado: 'right' });
assert.deepStrictEqual(p, { x: 46, y: 302, lado: 'right' });
// right → left when there is no room on the right
p = T.colocar({ ancla: r(1400, 300), caja, vista, lado: 'right' });
assert.strictEqual(p.lado, 'left');
assert.strictEqual(p.x, 1400 - 6 - 100);
// clamped 8 px from the left / right viewport edges
p = T.colocar({ ancla: r(0, 100, 20, 20), caja, vista, lado: 'bottom' });
assert.strictEqual(p.x, 8);
p = T.colocar({ ancla: r(1430, 100, 10, 20), caja, vista, lado: 'bottom' });
assert.strictEqual(p.x, 1440 - 8 - 100);
// alignment (menus open aligned to the start/end of their anchor)
p = T.colocar({ ancla: r(200, 100, 80, 28), caja: { width: 200, height: 120 }, vista, lado: 'bottom', alinear: 'start', offset: 4 });
assert.deepStrictEqual(p, { x: 200, y: 132, lado: 'bottom' });
p = T.colocar({ ancla: r(200, 100, 80, 28), caja: { width: 200, height: 120 }, vista, lado: 'bottom', alinear: 'end', offset: 4 });
assert.strictEqual(p.x, 80);
// neither side fits: the one with more room wins, then clamps inside
p = T.colocar({ ancla: r(500, 300, 28, 28), caja: { width: 100, height: 600 }, vista, lado: 'bottom' });
assert.strictEqual(p.lado, 'bottom');
assert.ok(p.y >= 8 && p.y + 600 <= 900 - 8 + 1e-9);
// anchor given as a point (context menu at the cursor)
p = T.colocar({ ancla: { left: 300, top: 200, width: 0, height: 0 }, caja: { width: 180, height: 100 }, vista, lado: 'bottom', alinear: 'start', offset: 0 });
assert.deepStrictEqual(p, { x: 300, y: 200, lado: 'bottom' });
// unknown side → bottom
assert.strictEqual(T.colocar({ ancla: r(500, 10), caja, vista, lado: 'diagonal' }).lado, 'bottom');

// ── Default side ──
assert.strictEqual(T.ladoInferido({ explicito: 'left', enRail: true, centroY: 10, altoVista: 900 }), 'left');
assert.strictEqual(T.ladoInferido({ explicito: null, enRail: true, centroY: 10, altoVista: 900 }), 'right');
assert.strictEqual(T.ladoInferido({ explicito: null, enRail: false, centroY: 20, altoVista: 900 }), 'bottom');
assert.strictEqual(T.ladoInferido({ explicito: null, enRail: false, centroY: 860, altoVista: 900 }), 'top');
assert.strictEqual(T.ladoInferido({ explicito: 'sideways', enRail: false, centroY: 20, altoVista: 900 }), 'bottom');

// ── title → data-tip conversion rule ──
const conv = (o) => T.debeConvertir({ tieneTitle: true, clases: [], ...o });
assert.strictEqual(conv({ tag: 'BUTTON' }), true);
assert.strictEqual(conv({ tag: 'button' }), true);
assert.strictEqual(conv({ tag: 'A' }), true);
assert.strictEqual(conv({ tag: 'DIV', role: 'button' }), true);
assert.strictEqual(conv({ tag: 'DIV', role: 'tab' }), true);
assert.strictEqual(conv({ tag: 'SPAN', clases: ['btn-icon'] }), true);
assert.strictEqual(conv({ tag: 'SPAN', clases: ['tip-auto'] }), true);
assert.strictEqual(conv({ tag: 'SPAN' }), false);                 // e.g. the CLI logo keeps its native title
assert.strictEqual(conv({ tag: 'DIV', role: 'dialog' }), false);
assert.strictEqual(conv({ tag: 'INPUT', role: 'button' }), false); // text inputs never
assert.strictEqual(conv({ tag: 'TEXTAREA' }), false);
assert.strictEqual(conv({ tag: 'BUTTON', skip: true }), false);    // data-tip-skip
assert.strictEqual(T.debeConvertir({ tag: 'BUTTON', tieneTitle: false }), false);
assert.strictEqual(T.debeConvertir(null), false);

// ── Shortcut chords: one <kbd> per chord ──
assert.deepStrictEqual(T.acordes('Ctrl K'), ['Ctrl K']);
assert.deepStrictEqual(T.acordes('Ctrl K / Ctrl P'), ['Ctrl K', 'Ctrl P']);
assert.deepStrictEqual(T.acordes('Esc, Ctrl W'), ['Esc', 'Ctrl W']);
assert.deepStrictEqual(T.acordes('Ctrl ,'), ['Ctrl ,'], 'the comma is the key');
assert.deepStrictEqual(T.acordes(''), []);
assert.deepStrictEqual(T.acordes(null), []);

// ── Redundant tooltips (label already visible) are skipped ──
assert.strictEqual(T.redundante('Inbox', 'Inbox'), true);
assert.strictEqual(T.redundante('  Review   changes ', 'review changes'), true);
assert.strictEqual(T.redundante('', 'Inbox'), false);            // rail: label hidden → show it
assert.strictEqual(T.redundante('demo-app · main', 'demo-app · main\n/home/x'), false);
assert.strictEqual(T.redundante('x', ''), false);

console.log('tip.test.js OK');
