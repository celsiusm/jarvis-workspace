// node frontend/sections/agentes/__tests__/opencode-plugin.test.js
// El plugin de permisos que Jarvis le da a los Agentes con OpenCode
// (plotspace/core/agentes_opencode_plugin.js): pregunta a Jarvis antes de cada
// herramienta que actúa, frena si la persona deniega y no molesta por lo que sólo mira.
'use strict';
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

const RUTA = path.join(__dirname, '..', '..', '..', '..', 'plotspace', 'core', 'agentes_opencode_plugin.js');

(async () => {
  const mod = await import(pathToFileURL(RUTA).href);
  assert.deepStrictEqual(Object.keys(mod), ['JarvisAgentePermisos'], 'un único export: OpenCode toma cada export como plugin');

  // Fuera de un agente: no engancha nada.
  delete process.env.JARVIS_AGENTE_ID;
  assert.deepStrictEqual(await mod.JarvisAgentePermisos({}), {});

  process.env.JARVIS_URL = 'http://127.0.0.1:3000';
  process.env.JARVIS_AGENTE_ID = '7';
  process.env.JARVIS_AGENTE_TOKEN = 'tok';
  const hooks = await mod.JarvisAgentePermisos({});
  const antes = hooks['tool.execute.before'];
  assert.strictEqual(typeof antes, 'function');

  const llamadas = [];
  let respuesta = { behavior: 'allow' };
  globalThis.fetch = async (url, opts) => {
    llamadas.push({ url, opts });
    return { json: async () => ({ content: [{ type: 'text', text: JSON.stringify(respuesta) }] }) };
  };

  // Lo que sólo mira y las herramientas de Jarvis no consultan.
  await antes({ tool: 'read' }, { args: { filePath: 'a' } });
  await antes({ tool: 'grep' }, { args: {} });
  await antes({ tool: 'jarvis_navegador_click' }, { args: { ref: 1 } });
  assert.strictEqual(llamadas.length, 0);

  // Lo que actúa pregunta, con el token del agente y el nombre crudo de OpenCode.
  await antes({ tool: 'bash' }, { args: { command: 'ls' } });
  assert.strictEqual(llamadas.length, 1);
  assert.strictEqual(llamadas[0].url, 'http://127.0.0.1:3000/api/bots/7/mcp/llamar');
  assert.strictEqual(llamadas[0].opts.headers['x-jarvis-agente'], 'tok');
  assert.deepStrictEqual(JSON.parse(llamadas[0].opts.body),
    { nombre: 'permiso', args: { tool_name: 'bash', input: { command: 'ls' }, motor: 'opencode' } });

  // Denegado → la herramienta no corre (el error es lo que lee el modelo).
  respuesta = { behavior: 'deny', message: 'No borres eso' };
  await assert.rejects(antes({ tool: 'edit' }, { args: {} }), /No borres eso/);

  // Jarvis caído → tampoco corre.
  globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); };
  await assert.rejects(antes({ tool: 'write' }, { args: {} }), /Jarvis no respondió/);

  console.log('opencode-plugin: ok');
})().catch((e) => { console.error(e); process.exit(1); });
