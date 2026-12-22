// JARVIS — Avatar vivo de los Agentes (sección «Agentes», estilo OpenBot / Grok Bot).
//
// Una forma blanda de color con dos ojos blancos, o un personajito con antena.
// La forma sale de una FUNCIÓN DE RADIO r(θ) muestreada en 32 puntos y cerrada
// con una curva suave (Catmull-Rom → Bézier); el contorno «b» es el mismo con
// otra ondulación. Como el de Grok Bot, el avatar ES el estado, pero quieto:
// sólo se mueve mientras trabaja (respira morfeando a→b→a con <animate d> y los
// ojos buscan); cuando te necesita lleva una insignia «!» y cuando una vigilancia
// trajo algo, un punto de aviso. El ánimo (idle · trabajando · esperando · listo ·
// fallo · dormido · aviso) lo pintan las clases CSS `.ag-av.m-<animo>` (agentes.css).
//
// UMD puro: `svg()` devuelve un string; los tests corren en Node.
(function (global) {
  'use strict';

  const N = 32;
  const TAU = Math.PI * 2;
  // 12 formas blandas + la antena. Cada una: r(θ) relativa (≈1) y la
  // ondulación del contorno «b» (la respiración).
  const FORMAS = {
    circulo:   { r: () => 1, w: (t) => 0.025 * Math.cos(3 * t) },
    canto:     { r: (t) => 1 + 0.09 * Math.cos(2 * t), w: (t) => 0.03 * Math.cos(2 * t + 1) },
    cuadro:    { r: (t) => Math.pow(Math.pow(Math.abs(Math.cos(t)), 4) + Math.pow(Math.abs(Math.sin(t)), 4), -0.25) * 0.93,
                 w: (t) => 0.025 * Math.cos(4 * t) },
    rombo:     { r: (t) => Math.pow(Math.pow(Math.abs(Math.cos(t)), 1.6) + Math.pow(Math.abs(Math.sin(t)), 1.6), -1 / 1.6) * 1.02,
                 w: (t) => 0.03 * Math.cos(2 * t) },
    nube:      { r: (t) => 1 + 0.075 * Math.cos(5 * t + Math.PI / 2), w: (t) => 0.035 * Math.cos(5 * t) },
    estrella:  { r: (t) => 1 + 0.14 * Math.cos(5 * t + Math.PI / 2), w: (t) => 0.04 * Math.cos(5 * t + 0.6) },
    gota:      { r: (t) => 1 + 0.32 * Math.pow(Math.max(0, -Math.sin(t)), 4) - 0.04 * Math.sin(t),
                 w: (t) => 0.03 * Math.cos(2 * t) },
    poroto:    { r: (t) => 1 + 0.11 * Math.cos(2 * t) - 0.07 * Math.pow(Math.max(0, Math.sin(t)), 3),
                 w: (t) => 0.035 * Math.cos(3 * t + 1) },
    triangulo: { r: (t) => 1 + 0.15 * Math.cos(3 * t + Math.PI / 2), w: (t) => 0.03 * Math.cos(3 * t) },
    flor:      { r: (t) => 1 + 0.1 * Math.cos(6 * t), w: (t) => 0.035 * Math.cos(6 * t + 0.5) },
    sol:       { r: (t) => 1 + 0.055 * Math.cos(10 * t), w: (t) => 0.03 * Math.cos(10 * t + 1.2) },
    mancha:    { r: (t) => 1 + 0.08 * Math.cos(3 * t + 1) + 0.05 * Math.cos(5 * t + 2), w: (t) => 0.04 * Math.cos(4 * t + 2) },
  };
  // Las que se ofrecen (core/agentes.FORMAS); las otras se siguen dibujando para quien ya las tenía.
  const LISTA_FORMAS = ['circulo', 'cuadro', 'nube', 'gota', 'flor', 'antena'];

  // Los colores de identidad (los mismos que conoce el backend, core/agentes.py). El
  // violeta y el rosa de antes son azul y rojo.
  const COLORES = ['azul', 'turquesa', 'verde', 'amarillo', 'ambar', 'naranja', 'rojo', 'marron', 'grafito', 'gris'];
  const VIEJOS = { violeta: 'azul', rosa: 'rojo' };

  const ANIMOS = ['idle', 'trabajando', 'esperando', 'listo', 'fallo', 'dormido', 'aviso'];

  function n2(v) { return Math.round(v * 100) / 100; }

  // Puntos del contorno, escalados para que la forma entre en un radio de 41
  // alrededor de (50, 52) — deja lugar para el anillo y los saltos.
  function puntos(forma, variante) {
    const f = FORMAS[forma] || FORMAS.circulo;
    const crudo = [];
    for (let i = 0; i < N; i++) {
      const t = -Math.PI / 2 + (i / N) * TAU;
      let r = f.r(t) + (variante === 'b' ? f.w(t) : 0);
      if (!(r > 0)) r = 0.05;
      crudo.push([Math.cos(t) * r, Math.sin(t) * r]);
    }
    let max = 0;
    for (const [x, y] of crudo) max = Math.max(max, Math.hypot(x, y));
    const k = 41 / max;
    return crudo.map(([x, y]) => [50 + x * k, 52 + y * k]);
  }

  // Curva cerrada suave por los puntos (Catmull-Rom uniforme → Bézier cúbica).
  // Siempre la misma cantidad de comandos: dos contornos se pueden morfear.
  function camino(pts) {
    const n = pts.length;
    let d = `M${n2(pts[0][0])} ${n2(pts[0][1])}`;
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += `C${n2(c1[0])} ${n2(c1[1])} ${n2(c2[0])} ${n2(c2[1])} ${n2(p2[0])} ${n2(p2[1])}`;
    }
    return d + 'Z';
  }

  function path(forma, variante) { return camino(puntos(forma, variante)); }

  // Semilla estable (FNV-1a) → color/forma por defecto que nunca cambian.
  function hash(s) {
    let h = 0x811c9dc5;
    const str = String(s);
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function colorDe(a) {
    const c = a && a.color;
    return COLORES.includes(c) ? c : VIEJOS[c] || COLORES[hash((a && a.id) || 0) % COLORES.length];
  }
  function formaDe(a) {
    const f = a && a.forma;
    return FORMAS[f] || f === 'antena' ? f : LISTA_FORMAS[hash('f' + ((a && a.id) || 0)) % (LISTA_FORMAS.length - 1)];
  }

  // Ojos: dos cápsulas blancas inclinadas, o arcos («listo» = contento,
  // «dormido» = cerrados). Medidas en la caja 100×100.
  function ojos(animo, chico, antena) {
    const w = antena ? 11 : (chico ? 9.5 : 7.5);
    const h = antena ? 20 : (chico ? 18 : 15.5);
    const cx = antena ? [39, 61] : [42.5, 57.5];
    const cy = antena ? 56 : 49;
    if (animo === 'listo' || animo === 'dormido') {
      const arco = animo === 'listo'
        ? (x) => `M${x - w / 1.4} ${cy + 2}Q${x} ${cy - 7} ${x + w / 1.4} ${cy + 2}`
        : (x) => `M${x - w / 1.4} ${cy}Q${x} ${cy + 6} ${x + w / 1.4} ${cy}`;
      return `<g class="ag-ojos" transform="rotate(-10 50 ${cy})"><path class="ag-arco" d="${arco(cx[0])}${arco(cx[1])}"/></g>`;
    }
    const ojo = (x) => `<rect class="ag-ojo" x="${n2(x - w / 2)}" y="${n2(cy - h / 2)}" width="${w}" height="${h}" rx="${n2(w / 2)}"/>`;
    return `<g class="ag-ojos" transform="rotate(-10 50 ${cy})"><g class="ag-mira">${ojo(cx[0])}${ojo(cx[1])}</g></g>`;
  }

  // La insignia de la esquina: «!» cuando te necesita, un punto cuando hay aviso.
  function insignia(animo, size, antena) {
    if (size < 18 || (animo !== 'esperando' && animo !== 'aviso')) return '';
    const cx = antena ? 92 : 84, cy = antena ? 4 : 17;
    if (animo === 'aviso') return `<circle class="ag-insignia aviso" cx="${cx}" cy="${cy}" r="13"/>`;
    return `<g class="ag-insignia atencion"><circle cx="${cx}" cy="${cy}" r="15"/>`
      + `<path class="ag-excl" d="M${cx} ${cy - 8}v9"/><circle class="ag-excl-p" cx="${cx}" cy="${cy + 7}" r="2.4"/></g>`;
  }

  // El avatar como string SVG. opts: {size, animo, quieto}.
  // Sólo se mueve si trabaja (y no pidió quietud: listas chicas, movimiento reducido).
  function svg(agente, opts) {
    const o = opts || {};
    const size = o.size || 44;
    const animo = ANIMOS.includes(o.animo) ? o.animo : 'idle';
    const color = colorDe(agente);
    const forma = formaDe(agente);
    const chico = size <= 20;
    const mueve = !o.quieto && size >= 22 && animo === 'trabajando';
    const clases = `ag-av m-${animo} c-${color}${mueve ? ' vivo' : ''}${forma === 'antena' ? ' antena' : ''}`;
    const fase = (hash(agente && agente.id) % 50) / 10;    // cada uno parpadea a destiempo
    const dur = animo === 'trabajando' ? 1.6 : (animo === 'dormido' || animo === 'fallo') ? 6 : 4.2;
    let cuerpo;
    if (forma === 'antena') {
      const sinAntena = size <= 26;
      cuerpo = `<g class="ag-cuerpo">${sinAntena ? '' : '<path class="ag-tallo" d="M50 30V13"/><circle class="ag-punta" cx="50" cy="11" r="6.5"/>'}`
        + '<rect class="ag-piel" x="11" y="29" width="78" height="64" rx="31"/>'
        + `${ojos(animo, chico, true)}${animo === 'dormido' && size >= 40 ? '<text class="ag-z" x="80" y="26">z</text>' : ''}</g>`
        + insignia(animo, size, true);
      return `<svg class="${clases}" style="--ag-fase:-${fase}s" width="${size}" height="${size}" viewBox="-8 -10 116 116" aria-hidden="true">${cuerpo}</svg>`;
    }
    const a = path(forma, 'a');
    const b = path(forma, 'b');
    const anima = mueve ? `<animate attributeName="d" dur="${dur}s" repeatCount="indefinite" values="${a};${b};${a}" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1"/>` : '';
    const anillo = size >= 24 ? `<path class="ag-anillo" d="${a}"/>` : '';
    cuerpo = `${anillo}<g class="ag-cuerpo"><path class="ag-piel" d="${a}">${anima}</path>${ojos(animo, chico, false)}`
      + `${animo === 'dormido' && size >= 40 ? '<text class="ag-z" x="78" y="22">z</text>' : ''}</g>`
      + insignia(animo, size, false);
    return `<svg class="${clases}" style="--ag-fase:-${fase}s" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">${cuerpo}</svg>`;
  }

  const api = { FORMAS: LISTA_FORMAS, COLORES, ANIMOS, puntos, path, camino, hash, colorDe, formaDe, svg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisAgentesAvatar = api;
})(typeof window !== 'undefined' ? window : globalThis);
