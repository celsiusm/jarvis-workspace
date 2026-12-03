// Tests de la lógica pura de ⚙ → Extensiones (sections/settings/extensions.js).
// Correr: node frontend/sections/settings/__tests__/extensions.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const X = require(path.join(__dirname, '..', 'extensions.js'));

let n = 0;
const t = (nombre, fn) => { fn(); n++; };

const CAT = [
  { id: 'claude', label: 'Claude Code', lee: ['.claude/skills/'] },
  { id: 'codex', label: 'Codex', lee: ['AGENTS.md'] },
  { id: 'gemini', label: 'Gemini CLI', lee: ['GEMINI.md'] },
  { id: 'cursor', label: 'Cursor', lee: ['.cursor/rules/'] },
];
const ITEMS = [
  { ia: 'claude', ia_label: 'Claude Code', kind: 'skill', nombre: 'deploy', descripcion: 'Cómo desplegar a producción', path: '.claude/skills/deploy/SKILL.md', alcance: 'proyecto', detalle: '' },
  { ia: 'claude', ia_label: 'Claude Code', kind: 'skill', nombre: 'global', descripcion: 'x', path: '~/.claude/skills/global/SKILL.md', alcance: 'usuario', detalle: '' },
  { ia: 'codex', ia_label: 'Codex', kind: 'instructions', nombre: 'AGENTS.md', descripcion: 'Guía', path: 'AGENTS.md', alcance: 'proyecto', detalle: '' },
  { ia: 'cursor', ia_label: 'Cursor', kind: 'rules', nombre: 'react', descripcion: 'Convenciones React', path: '.cursor/rules/react.mdc', alcance: 'proyecto', detalle: 'src/**/*.tsx' },
];

t('coincide: sin tildes, sin mayúsculas, todos los términos', () => {
  assert.ok(X.coincide(['Configuración del Proyecto'], 'configuracion'));
  assert.ok(X.coincide(['deploy a prod'], 'PROD deploy'));
  assert.ok(!X.coincide(['deploy'], 'deploy test'));
  assert.ok(X.coincide(['lo que sea'], '   '));
});

t('filtrarItems por IA y por texto (nombre, descripción, ruta, tipo, detalle)', () => {
  assert.strictEqual(X.filtrarItems(ITEMS).length, 4);
  assert.deepStrictEqual(X.filtrarItems(ITEMS, { ia: 'claude' }).map(i => i.nombre), ['deploy', 'global']);
  assert.deepStrictEqual(X.filtrarItems(ITEMS, { q: 'produccion' }).map(i => i.nombre), ['deploy']);
  assert.deepStrictEqual(X.filtrarItems(ITEMS, { q: 'tsx' }).map(i => i.nombre), ['react']);
  assert.deepStrictEqual(X.filtrarItems(ITEMS, { q: 'reglas' }).map(i => i.nombre), ['react']);
  assert.deepStrictEqual(X.filtrarItems(ITEMS, { ia: 'codex', q: 'react' }), []);
  assert.deepStrictEqual(X.filtrarItems(null), []);
});

t('agrupar respeta el orden del catálogo y no pierde IAs desconocidas', () => {
  const extra = ITEMS.concat([{ ia: 'zeta', ia_label: 'Zeta', kind: 'rules', nombre: 'z', path: 'z' }]);
  const g = X.agrupar(extra, CAT);
  assert.deepStrictEqual(g.map(x => x.herr.id), ['claude', 'codex', 'cursor', 'zeta']);
  assert.strictEqual(g[0].items.length, 2);
  assert.strictEqual(g[3].herr.label, 'Zeta');
});

t('sinArchivos: las IAs del catálogo que no aparecen', () => {
  const faltan = X.sinArchivos(CAT, [{ id: 'claude' }, { id: 'codex' }]);
  assert.deepStrictEqual(faltan.map(h => h.id), ['gemini', 'cursor']);
});

t('etiquetaCuenta: singular/plural para el encabezado de cada IA', () => {
  assert.strictEqual(X.etiquetaCuenta('rules', 1), 'regla');
  assert.strictEqual(X.etiquetaCuenta('rules', 3), 'reglas');
  assert.strictEqual(X.etiquetaCuenta('command', 2), 'comandos');
  assert.strictEqual(X.etiquetaCuenta('raro', 2), 'raro');
  // A CLAUDE.md is ONE file of instructions: «1 instrucciones» / «1 instructions» read broken.
  assert.strictEqual(X.etiquetaCuenta('instructions', 1), 'archivo de instrucciones');
  assert.strictEqual(X.etiquetaCuenta('instructions', 2), 'archivos de instrucciones');
});

t('the module is read-only: no install/create/edit helpers are exported', () => {
  for (const k of ['filtrarMarket', 'contarMarket', 'cmdInstalar', 'nombreSkillValido', 'plantillaSkill',
    'sincronizarNombre', 'nombreSkillDeItem', 'hueDePlugin']) assert.strictEqual(X[k], undefined, k);
});

t('KINDS cubre todos los tipos del backend', () => {
  for (const k of ['skill', 'command', 'agent', 'rules', 'instructions', 'config']) {
    assert.ok(X.KINDS[k] && X.KINDS[k].label && X.KINDS[k].uno && X.KINDS[k].varios, k);
  }
});

console.log(`extensions.test.js: ${n} OK`);
