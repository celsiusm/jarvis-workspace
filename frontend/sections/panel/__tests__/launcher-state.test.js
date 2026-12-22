'use strict';
const assert = require('node:assert');
const L = require('../launcher-state.js');

// tope de terminales por proyecto (12, pedido 2026-07-03)
assert.strictEqual(L.MAX_TERMINALES, 12);

// planSelector: el del SISTEMA si el servidor puede abrirlo; si no, el explorador de
// Jarvis (respaldo). Solo se avisa UNA vez cómo instalar lo que falta.
{
  assert.deepStrictEqual(L.planSelector({ disponible: true, motor: 'zenity' }, false), { usar: 'nativo', avisar: false });
  assert.deepStrictEqual(L.planSelector({ disponible: true }, true), { usar: 'nativo', avisar: false });
  // falta zenity (instalable): respaldo + aviso la primera vez, después no insiste
  const falta = { disponible: false, razon: 'falta_herramienta', ayuda: 'sudo apt install zenity' };
  assert.deepStrictEqual(L.planSelector(falta, false), { usar: 'web', avisar: true });
  assert.deepStrictEqual(L.planSelector(falta, true), { usar: 'web', avisar: false });
  // sin pantalla / remoto / error / sin respuesta: respaldo mudo (no hay nada que instalar)
  for (const razon of ['sin_pantalla', 'remoto', 'error', 'desactivado', 'sin_powershell']) {
    assert.deepStrictEqual(L.planSelector({ disponible: false, razon }, false), { usar: 'web', avisar: false }, razon);
  }
  assert.deepStrictEqual(L.planSelector({ disponible: false, razon: 'falta_herramienta' }, false), { usar: 'web', avisar: false }, 'sin texto de ayuda no se avisa');
  assert.deepStrictEqual(L.planSelector(null, false), { usar: 'web', avisar: false });
  assert.deepStrictEqual(L.planSelector(undefined, false), { usar: 'web', avisar: false });
}

// pistaEspera: qué texto mostrar mientras el diálogo del sistema está abierto
assert.strictEqual(L.pistaEspera('wsl'), 'wsl');
assert.strictEqual(L.pistaEspera('macos'), 'macos');
assert.strictEqual(L.pistaEspera('linux'), 'linux');
assert.strictEqual(L.pistaEspera(undefined), 'linux');
console.log('launcher-state.test.js OK');
