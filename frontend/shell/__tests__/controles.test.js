'use strict';
// Test de la lógica pura de captura de bindings del PTT (frontend/shell/ptt-captura.js).
// Bug que motivó el módulo: apretar un botón del mouse ENCIMA del botón
// "tocá para reasignar" no bindeaba nada (el motor ignoraba todo mousedown que
// cayera sobre el propio botón), así que el usuario tenía que salirse del botón
// para asignar Mouse·adelante.

const assert = require('assert');
const Controles = require('../controles.js');

const decision = (o) => Controles.decisionMouse(o);

// ── 1. El caso del bug: botón no-primario ENCIMA del botón de reasignar ──
for (const button of [1, 2, 3, 4]) {
  assert.strictEqual(
    decision({ button, enBotonBind: true, enUiCaptura: false }), 'bindear',
    `botón ${button} sobre el propio botón de reasignar tiene que bindear`);
  assert.strictEqual(
    decision({ button, enBotonBind: false, enUiCaptura: false }), 'bindear',
    `botón ${button} fuera del botón sigue bindeando (no había regresión acá)`);
}

// ── 2. Ni el reset ni el cerrar se comen el binding de un botón lateral ──
assert.strictEqual(decision({ button: 4, enBotonBind: false, enUiCaptura: true }), 'bindear',
  'Mouse·adelante sobre el botón de reset igual se bindea');

// ── 3. El click IZQUIERDO sigue manejando la UI durante la captura ──
assert.strictEqual(decision({ button: 0, enBotonBind: false, enUiCaptura: true }), 'ignorar',
  'click izq sobre reset/cerrar: es la UI, no un binding');
assert.strictEqual(decision({ button: 0, enBotonBind: true, enUiCaptura: false }), 'ignorar',
  'click izq sobre el propio botón: es el click que abre/reabre la captura, no "bindeá click izq" ' +
  '(sin esto, un doble-click en "tocá para reasignar" dejaba el PTT en click izquierdo)');

// ── 4. Click izquierdo en cualquier otro lado SÍ se bindea (no cambió) ──
assert.strictEqual(decision({ button: 0, enBotonBind: false, enUiCaptura: false }), 'bindear',
  'click izq lejos de la UI de captura sigue siendo un binding válido');

// ── 5. Defaults tolerantes: sin flags de DOM, decide por el botón ──
assert.strictEqual(decision({ button: 4 }), 'bindear');
assert.strictEqual(decision({ button: 0 }), 'bindear');

// ── 6. Tragar los eventos que siguen al mousedown capturado ──
// Sin esto, el click que cierra el mousedown que acabamos de capturar le pega
// de nuevo al botón de reasignar y REABRE la captura.
assert.strictEqual(Controles.debeTragar({ button: 0, capturado: true }), true,
  'ya capturamos: el mouseup/click de ESE mismo apretón se traga');
assert.strictEqual(Controles.debeTragar({ button: 0, capturado: false }), false,
  'sin captura, el click izquierdo tiene que llegar a la UI');
assert.strictEqual(Controles.debeTragar({ button: 3, capturado: false }), true,
  'los laterales se tragan siempre: sino el browser navega back/forward');
assert.strictEqual(Controles.debeTragar({ button: 4, capturado: false }), true);
assert.strictEqual(Controles.debeTragar({ button: 1, capturado: false }), false);

console.log('✓ controles: decisiones de captura de binding del mouse');

// ── 7. Keys: the capture must not save a binding that breaks something ──
// E2E 2026-12: pressing Ctrl+Y to rebind «Nueva terminal rápida» (Ctrl + key)
// saved «ControlLeft» (the first keydown) and the shortcut died; pressing K
// made it Ctrl+K and the palette stopped opening.
const tecla = (code, modo) => Controles.decisionTecla({ code, modo });
// press (Ctrl + key): a modifier alone is the start of the chord → keep listening
for (const code of ['ControlLeft', 'ControlRight', 'ShiftLeft', 'AltLeft', 'MetaLeft', 'AltGraph']) {
  assert.deepStrictEqual(tecla(code, 'press'), { accion: 'esperar' }, code);
}
assert.deepStrictEqual(tecla('KeyY', 'press'), { accion: 'bindear' });
assert.deepStrictEqual(tecla('Backslash', 'press'), { accion: 'bindear' }, 'the default stays valid');
assert.deepStrictEqual(tecla('F9', 'press'), { accion: 'bindear' });
// press: the workspace's own Ctrl shortcuts and the editing ones are taken
for (const [code, k] of [['KeyK', 'Ctrl K'], ['KeyB', 'Ctrl B'], ['KeyT', 'Ctrl T'], ['Period', 'Ctrl .'],
  ['Comma', 'Ctrl ,'], ['KeyP', 'Ctrl P'], ['KeyJ', 'Ctrl J'], ['KeyE', 'Ctrl E'], ['Digit3', 'Ctrl 3'],
  ['KeyC', 'Ctrl C'], ['KeyV', 'Ctrl V'], ['KeyX', 'Ctrl X'], ['KeyZ', 'Ctrl Z'], ['KeyA', 'Ctrl A'],
  ['KeyW', 'Ctrl W'], ['KeyR', 'Ctrl R']]) {
  assert.deepStrictEqual(tecla(code, 'press'), { accion: 'rechazar', motivo: 'ocupado', atajo: k }, code);
}
// hold (voice key): modifiers and function keys are fine…
for (const code of ['AltLeft', 'AltRight', 'ControlRight', 'F8', 'CapsLock', 'ScrollLock', 'Pause', 'Insert', 'NumpadAdd']) {
  assert.deepStrictEqual(tecla(code, 'hold'), { accion: 'bindear' }, code);
}
// …a key you type with would start dictation while you write
for (const code of ['KeyA', 'Digit1', 'Space', 'Enter', 'Tab', 'Backspace', 'Comma', 'Slash', 'ArrowUp', 'Minus']) {
  assert.deepStrictEqual(tecla(code, 'hold'), { accion: 'rechazar', motivo: 'escritura' }, code);
}
// no code (dead key / IME) → keep listening
assert.deepStrictEqual(tecla('', 'hold'), { accion: 'esperar' });
assert.deepStrictEqual(tecla('Unidentified', 'press'), { accion: 'esperar' });

console.log('✓ controles: decisiones de captura de teclas (modificadores, atajos ocupados, teclas de escritura)');

// ── 8. coincide: a modifier counts on either side, but AltGr is a typing key ──
const { coincide, etiqueta, leer } = Controles;
assert.ok(coincide('AltLeft', 'AltLeft') && coincide('ControlLeft', 'ControlRight') && coincide('F8', 'F8'));
assert.ok(!coincide('AltLeft', 'AltRight'), 'AltGr writes @ } { on latin layouts');
assert.ok(coincide('AltRight', 'AltRight') && coincide('AltRight', 'AltLeft'));
assert.ok(!coincide('AltLeft', 'ControlLeft') && !coincide('AltLeft', 'KeyA') && !coincide('F8', 'F9'));

// ── 9. etiqueta / leer ──
assert.strictEqual(etiqueta({ type: 'key', value: 'AltLeft' }), 'Alt');
assert.strictEqual(etiqueta({ type: 'key', value: 'KeyY' }), 'Y');
assert.strictEqual(etiqueta({ type: 'key', value: 'Digit4' }), '4');
assert.strictEqual(etiqueta({ type: 'key', value: 'F8' }), 'F8');
assert.strictEqual(etiqueta({ type: 'mouse', value: 4 }), 'Mouse · adelante');
assert.strictEqual(etiqueta({ type: 'mouse', value: 7 }), 'Mouse · botón 7');
assert.strictEqual(etiqueta(null), 'Sin asignar');
const F = { type: 'key', value: 'AltLeft' };
assert.deepStrictEqual(leer(null, F), F);
assert.deepStrictEqual(leer('{"type":"mouse","value":3}', F), { type: 'mouse', value: 3 });
assert.deepStrictEqual(leer('roto{', F), F);
assert.deepStrictEqual(leer('{"type":"key"}', F), F);
assert.strictEqual(leer('null', F), null, 'the person left it without a key');
assert.notStrictEqual(leer(null, F), F, 'a copy: nobody edits the default');

console.log('✓ controles: teclas, etiquetas y lo guardado');
