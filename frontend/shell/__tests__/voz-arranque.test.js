'use strict';
// Guard: loading the workspace must NOT touch the microphone, the speech model
// or a speech service. A stranger got a mic-permission prompt and the OS «mic
// in use» light before touching voice, every mouse move loaded the local STT
// model, and every load called Microsoft TTS for the same phrase.
//   · getUserMedia lives in ONE place (_obtenerMicStream), reached from the
//     voice key only (iniciarGrabacion / the mid-hold revive).
//   · /api/voice/prewarm is fetched in ONE helper, called ONLY from iniciarGrabacion.
//   · the spoken welcome is POST and gated by the opt-in switch.
// Corre con: node frontend/shell/__tests__/voz-arranque.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'workspace.js'), 'utf8');
const cuenta = (re) => (src.match(re) || []).length;

// Body of a top-level function `function name(` … up to the next top-level function.
function cuerpo(nombre) {
  const re = new RegExp(`\\n(async )?function ${nombre}\\(`);
  const m = re.exec(src);
  assert.ok(m, `falta la función ${nombre}`);
  const resto = src.slice(m.index + 1);
  const fin = resto.slice(1).search(/\n(async )?function [A-Za-z_$]/);
  return fin < 0 ? resto : resto.slice(0, fin + 1);
}

// 1 · the mic opens in exactly one place
assert.strictEqual(cuenta(/getUserMedia\(/g), 1, 'getUserMedia en un solo lugar');
assert.ok(cuerpo('_obtenerMicStream').includes('getUserMedia('));
const llamadasMic = [...src.matchAll(/_obtenerMicStream\(\)/g)].length;
assert.ok(llamadasMic >= 1 && llamadasMic <= 3, 'abrir el mic solo desde el PTT');
assert.ok(cuerpo('iniciarGrabacion').includes('_obtenerMicStream()'));

// 2 · no warm-up of the mic or the model on load, focus or activity
for (const prohibido of ['_precalentarMic', '_MIC_PRECALENTADO_MS', "addEventListener('pointermove', _actividad"]) {
  assert.ok(!src.includes(prohibido), `no debe volver: ${prohibido}`);
}
assert.strictEqual(cuenta(/\/api\/voice\/prewarm/g), 1, 'un solo fetch de prewarm');
assert.ok(cuerpo('_prewarmVoz').includes('/api/voice/prewarm'));
const usosPrewarm = [...src.matchAll(/(?<!function )_prewarmVoz\(\)/g)].length;
assert.strictEqual(usosPrewarm, 1, 'el prewarm se llama solo desde la tecla de voz');
assert.ok(cuerpo('iniciarGrabacion').includes('_prewarmVoz()'));
// The prewarm comes AFTER the «voice usable» gate (Groq key) in iniciarGrabacion.
const ig = cuerpo('iniciarGrabacion');
assert.ok(ig.indexOf('haceFaltaClave') >= 0 && ig.indexOf('haceFaltaClave') < ig.indexOf('_prewarmVoz()'));

// 3 · the lifecycle only RELEASES the mic
const ciclo = cuerpo('_instalarLiberacionMicCicloVida');
assert.ok(!ciclo.includes('_obtenerMicStream'), 'el ciclo de vida nunca abre el mic');
assert.ok(ciclo.includes('_liberarMicStream(true)'));

// 4 · spoken welcome: opt-in + POST
const bien = cuerpo('reproducirBienvenida');
assert.ok(/if \(!_VOZ\.saludo\(\)\) return;/.test(bien), 'el saludo hablado es opt-in');
assert.ok(bien.includes("method: 'POST'"), 'el welcome es POST');
assert.ok(!src.includes('/api/voice/welcome?'), 'nada de GET con query');
assert.ok(/saludo:\s*\(\) => localStorage\.getItem\('jarvis\.voz\.saludo'\)\s*=== '1'/.test(src),
  'apagado por defecto (solo "1" lo prende)');

console.log('voz-arranque: OK');
