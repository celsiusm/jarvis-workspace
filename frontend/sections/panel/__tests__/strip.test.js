'use strict';
// Tests de la lógica pura del toggle de la franja de proyectos.
// Corre con: node frontend/sections/panel/__tests__/strip.test.js
const assert = require('assert');
const S = require('../strip.js');

// toggle invierte
assert.strictEqual(S.nextStripHidden(false, 'toggle'), true,  'visible -> oculto');
assert.strictEqual(S.nextStripHidden(true,  'toggle'), false, 'oculto -> visible');
// show/hide fuerzan sin importar el estado actual
assert.strictEqual(S.nextStripHidden(true,  'show'), false, 'show fuerza visible');
assert.strictEqual(S.nextStripHidden(false, 'show'), false, 'show idempotente');
assert.strictEqual(S.nextStripHidden(false, 'hide'), true,  'hide fuerza oculto');
assert.strictEqual(S.nextStripHidden(true,  'hide'), true,  'hide idempotente');
// acción desconocida no cambia el estado
assert.strictEqual(S.nextStripHidden(false, 'wat'), false, 'acción rara no toca visible');
assert.strictEqual(S.nextStripHidden(true,  'wat'), true,  'acción rara no toca oculto');
console.log('OK nextStripHidden');

// railEfectivo (B10): at phone width the sidebar folds to the rail on its own
// (the 248 px sidebar left ~140 px for the workspace); Ctrl+B there expands it
// for the moment without touching the saved preference.
assert.strictEqual(S.ANCHO_ANGOSTO, 720);
assert.strictEqual(S.railEfectivo(false, 390, false), true, 'phone → rail');
assert.strictEqual(S.railEfectivo(false, 390, true), false, 'phone + Ctrl+B → expanded for now');
assert.strictEqual(S.railEfectivo(false, 1440, false), false, 'desktop: the saved preference');
assert.strictEqual(S.railEfectivo(true, 1440, false), true);
assert.strictEqual(S.railEfectivo(true, 1440, true), true, 'the narrow override only applies when narrow');
assert.strictEqual(S.railEfectivo(false, 719, false), true);
assert.strictEqual(S.railEfectivo(false, 720, false), false);
assert.strictEqual(S.railEfectivo(false, NaN, false), false, 'unknown width: the preference');
console.log('OK railEfectivo');

console.log('OK ALL');
