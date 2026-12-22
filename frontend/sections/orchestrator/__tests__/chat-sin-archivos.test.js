'use strict';
// Guard: the Jarvis chat sends the message AS WRITTEN. The browser used to
// paste the first 3,000 chars of up to 5 mentioned files into the
// orchestrator prompt (up to 15 KB more per message); the orchestrator reads
// files itself (Read/Glob/Grep in the project).
// node frontend/sections/orchestrator/__tests__/chat-sin-archivos.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'transporte.js'), 'utf8');
const i = src.indexOf('async function enviar(');
assert.ok(i > 0, 'enviar exists');
const fin = src.indexOf('\n  async function ', i + 10);
const cuerpo = src.slice(i, fin > 0 ? fin : undefined);

assert.ok(!src.includes('_leerArchivosParaContexto'), 'no file contents pasted into the prompt');
assert.ok(!cuerpo.includes('/files/read'), 'enviar never reads project files');
assert.ok(/message:\s*texto \|\| ''/.test(cuerpo), 'the message goes as written');
console.log('chat-sin-archivos: OK');
