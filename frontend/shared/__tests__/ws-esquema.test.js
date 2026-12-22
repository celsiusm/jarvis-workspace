'use strict';
// Over HTTPS (a tunnel, a reverse proxy) the browser blocks `ws://`: every socket
// takes the scheme of the page.
// node frontend/shared/__tests__/ws-esquema.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const archivos = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return ['vendor', '__tests__'].includes(e.name) ? [] : archivos(path.join(d, e.name));
  return /\.(js|html)$/.test(e.name) ? [path.join(d, e.name)] : [];
});

const fijos = archivos(RAIZ).filter((f) => /['"`]wss?:\/\//.test(fs.readFileSync(f, 'utf8')));
assert.deepStrictEqual(fijos.map((f) => path.relative(RAIZ, f)), [], 'a socket with its scheme written by hand');
console.log('ok ws-esquema');
