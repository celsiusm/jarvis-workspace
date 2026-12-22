'use strict';
// Who gets a dictation (pure). node frontend/shell/__tests__/voz-destino.test.js
const assert = require('assert');
const { resolverDestino } = require('../voz-pure.js');

const T = (id) => ({ type: 'terminal', id }), JARVIS = { type: 'jarvis' };
const r = (over) => resolverDestino({ proyectoAbierto: true, jarvisVisible: false, fijado: JARVIS, hover: null,
  terminales: [1, 2, 3], activaId: null, ...over });
const es = (over, d, m) => assert.deepStrictEqual(r(over), d, m);

es({ proyectoAbierto: false, hover: T(2) }, null, 'no project, nobody to talk to');

// The chat of an agent covers the terminals: the one pointed at before doesn't get it.
es({ agente: true, fijado: T(1) }, { type: 'agente' });
es({ agente: true, proyectoAbierto: false, terminales: [] }, { type: 'agente' });

// The terminal under the cursor wins over everything, clicked or not.
es({ hover: T(3), fijado: T(1) }, T(3));
es({ hover: T(1), jarvisVisible: true }, T(1));
es({ hover: T(99), jarvisVisible: true }, JARVIS, 'a terminal that is gone is not a target');
es({ hover: JARVIS, fijado: T(1) }, JARVIS);

// Over nothing: the last one pointed at, while it lives.
es({ fijado: T(2) }, T(2));
es({ fijado: T(9), jarvisVisible: true }, JARVIS);
es({ fijado: T(9), activaId: 3 }, T(3));

// Nobody pointed at anything.
es({ jarvisVisible: true }, JARVIS);
es({ activaId: 2 }, T(2), 'Jarvis hidden: the last terminal clicked');
es({ activaId: 77, terminales: [1] }, T(1));
es({ terminales: [] }, { type: 'jarvis', manosLibres: true }, 'an empty project: talking to the air is talking to Jarvis');
es({ terminales: [7] }, T(7), 'only one: no doubt');
es({}, null, 'several and no hint');

console.log('voz-destino.test.js OK');
