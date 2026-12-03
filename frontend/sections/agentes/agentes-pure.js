// JARVIS — lógica pura de la sección «Agentes» (lista, chat, pasos, tarjetas).
//
// Todo lo que decide QUÉ se muestra sin tocar el DOM, para testear en Node:
//   · animo(): el ánimo del agente que manda en el avatar, la fila y el panel
//   · secciones(): «Te necesitan» primero, después el resto
//   · previa() / chipFila(): la 2.ª línea y lo de la derecha de cada fila
//   · items(): mensajes → burbujas, separadores de hora, pasos plegados, avisos
//   · resumenPasos() / etiquetaVivo(): «3 pasos en 23 s», «Escribiendo», …
//   · tarjeta(): título, «por qué» y código de una aprobación
//   · md(): el texto del agente a HTML seguro (bloques de código, `código`, **negrita**)
(function (global) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]); }
  function ident(s) { return s; }

  function ms(ts) {
    if (ts == null || ts === '') return NaN;
    if (typeof ts === 'number') return ts < 1e12 ? ts * 1000 : ts;
    const v = Date.parse(ts);
    return Number.isNaN(v) ? NaN : v;
  }

  // ── Ánimo ────────────────────────────────────────────────────────
  // Prioridad (como OpenBot): te espera > trabajando > falló > respuesta sin
  // leer > dormido (más de 24 h quieto) > tranquilo.
  function animo(a, ahora) {
    if (!a) return 'idle';
    if (a.archivado) return 'dormido';
    if (a.estado_vivo === 'esperando' || (a.pendientes | 0) > 0) return 'esperando';
    if (a.estado_vivo === 'trabajando') return 'trabajando';
    const u = a.ultimo;
    if (u && u.rol !== 'yo' && u.estado === 'error') return 'fallo';
    if ((a.no_leidos | 0) > 0) return 'listo';
    const t = ms((u && u.ts) || a.actualizado);
    if (!Number.isNaN(t) && (ahora || Date.now()) - t > 24 * 3600 * 1000) return 'dormido';
    return 'idle';
  }

  function secciones(agentes, filtro) {
    const f = String(filtro || '').trim().toLowerCase();
    const vivos = (agentes || []).filter((a) => !a.archivado && (!f || String(a.nombre).toLowerCase().includes(f)));
    const necesitan = vivos.filter((a) => a.estado_vivo === 'esperando' || (a.pendientes | 0) > 0);
    const resto = vivos.filter((a) => !necesitan.includes(a));
    const orden = (x, y) => (ms(y.actualizado) || 0) - (ms(x.actualizado) || 0);
    return { necesitan: necesitan.sort(orden), agentes: resto.sort(orden),
             archivados: (agentes || []).filter((a) => a.archivado) };
  }

  function recorte(s, n) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  // Lo que quiere el agente, en una línea («Quiere ejecutar sudo …»).
  function quiere(ap, t) {
    t = t || ident;
    if (!ap) return '';
    const e = ap.entrada || {};
    if (ap.categoria === 'comandos') return t('Quiere ejecutar {x}').replace('{x}', recorte(e.command || ap.detalle, 60));
    if (ap.categoria === 'archivos') return t('Quiere cambiar {x}').replace('{x}', recorte(base(e.file_path || ap.detalle), 60));
    if (ap.categoria === 'navegador') return ap.sitio ? t('Quiere usar el navegador en {x}').replace('{x}', ap.sitio) : t('Quiere usar el navegador');
    if (ap.categoria === 'escritorio') return t('Quiere usar tu computadora');
    return t('Te pide permiso');
  }

  function base(p) { const s = String(p || ''); const i = s.lastIndexOf('/'); return i >= 0 ? s.slice(i + 1) : s; }

  function previa(a, t) {
    t = t || ident;
    if (a.aprobacion) return quiere(a.aprobacion, t);
    if (a.estado_vivo === 'trabajando') return a.paso_actual ? t(a.paso_actual) : t('Trabajando…');
    const u = a.ultimo;
    if (!u) return t('Sin mensajes todavía');
    if (u.rol === 'yo') return t('Vos: {x}').replace('{x}', recorte(u.texto, 80));
    if (u.estado === 'error') return t('Se cortó: {x}').replace('{x}', recorte(u.texto, 70));
    if (u.estado === 'parado') return t('Parado.');
    return recorte(u.texto, 90) || t('Listo.');
  }

  function hora(ts, ahora) {
    const v = ms(ts);
    if (Number.isNaN(v)) return '';
    const d = new Date(v), h = new Date(ahora || Date.now());
    const dosD = (n) => String(n).padStart(2, '0');
    const hm = `${dosD(d.getHours())}:${dosD(d.getMinutes())}`;
    if (d.toDateString() === h.toDateString()) return hm;
    const ayer = new Date(h); ayer.setDate(h.getDate() - 1);
    if (d.toDateString() === ayer.toDateString()) return 'Ayer';
    return `${dosD(d.getDate())}/${dosD(d.getMonth() + 1)}`;
  }

  // Lo de la derecha de la fila: aprobar · puntitos trabajando · no leídos · hora.
  function chipFila(a, ahora) {
    if (a.aprobacion || a.estado_vivo === 'esperando') return { tipo: 'aprobar', texto: 'Aprobar' };
    if (a.estado_vivo === 'trabajando') return { tipo: 'puntos', texto: '' };
    const n = a.no_leidos | 0;
    if (n > 0) return { tipo: 'nuevo', texto: n > 9 ? '9+' : String(n) };
    return { tipo: 'hora', texto: hora((a.ultimo && a.ultimo.ts) || '', ahora) };
  }

  // ── Duraciones ───────────────────────────────────────────────────
  function dur(segundos) {
    const s = Math.max(0, Math.round(segundos || 0));
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return r ? `${m} min ${r} s` : `${m} min`;
    const h = Math.floor(m / 60);
    return `${h} h ${m % 60} min`;
  }

  function resumenPasos(pasos, t) {
    t = t || ident;
    const lista = (pasos || []).filter((p) => p && p.tipo !== 'plan');
    const n = lista.length;
    if (!n) return null;
    const ini = Math.min(...lista.map((p) => p.inicio || 0));
    const fin = Math.max(...lista.map((p) => p.fin || p.inicio || 0));
    const fallos = lista.filter((p) => p.estado === 'error').length;
    const mem = lista.filter((p) => p.tipo === 'memoria').length;
    let txt = (n === 1 ? t('1 paso en {d}') : t('{n} pasos en {d}').replace('{n}', n)).replace('{d}', dur(fin - ini));
    if (mem) txt += ' · ' + (mem === 1 ? t('Memoria: 1 guardada') : t('Memoria: {n} guardadas').replace('{n}', mem));
    return { n, texto: txt, fallos, fallosTxt: fallos ? (fallos === 1 ? t('1 falló') : t('{n} fallaron').replace('{n}', fallos)) : '' };
  }

  const FRASES = ['Pensándolo', 'Mirando el panorama', 'Ordenando las ideas', 'Los engranajes giran', 'Juntando piezas'];

  // La etiqueta de la fila en vivo (con brillo) mientras trabaja.
  function etiquetaVivo(turno, ahora, esperando, t) {
    t = t || ident;
    if (esperando) return t('Te está esperando');
    if (!turno) return t('Trabajando');
    const corriendo = (turno.pasos || []).filter((p) => p.estado === 'corriendo');
    if (corriendo.length) {
      const p = corriendo[corriendo.length - 1];
      return t(p.titulo) + (p.detalle && p.tipo !== 'comando' ? ` · ${recorte(p.detalle, 48)}` : '');
    }
    if (turno.vivo) return t('Escribiendo');
    const seg = ((ahora || Date.now()) / 1000) - (turno.inicio || 0);
    return t(FRASES[Math.floor(Math.max(0, seg) / 6) % FRASES.length]);
  }

  function transcurrido(turno, ahora) {
    if (!turno || !turno.inicio) return '';
    const s = ((ahora || Date.now()) / 1000) - turno.inicio;
    return s >= 5 ? dur(s) : '';
  }

  // ── Transcripción ────────────────────────────────────────────────
  function separador(v, ahora, t) {
    t = t || ident;
    const d = new Date(v), h = new Date(ahora || Date.now());
    const dosD = (n) => String(n).padStart(2, '0');
    const hm = `${dosD(d.getHours())}:${dosD(d.getMinutes())}`;
    if (d.toDateString() === h.toDateString()) return t('Hoy {h}').replace('{h}', hm);
    const ayer = new Date(h); ayer.setDate(h.getDate() - 1);
    if (d.toDateString() === ayer.toDateString()) return t('Ayer {h}').replace('{h}', hm);
    return `${dosD(d.getDate())}/${dosD(d.getMonth() + 1)} ${hm}`;
  }

  // Mensajes → elementos del chat, en orden. Un mensaje del agente con pasos
  // se pinta como «N pasos en X» (plegado) y después su burbuja. Un separador
  // de hora cada vez que pasa más de una hora entre mensajes.
  function items(mensajes, ahora, t) {
    t = t || ident;
    const out = [];
    let ultimoTs = NaN, ultimoRol = null, ultimoV = NaN;
    for (const m of mensajes || []) {
      const v = ms(m.ts);
      if (!Number.isNaN(v) && (Number.isNaN(ultimoTs) || v - ultimoTs > 60 * 60 * 1000)) {
        out.push({ tipo: 'hora', texto: separador(v, ahora, t), key: `h${m.id}` });
        ultimoRol = null;
      }
      if (!Number.isNaN(v)) ultimoTs = v;
      const meta = m.meta || {};
      if (m.rol === 'aviso') {
        if (meta.tipo === 'pedido') out.push({ tipo: 'pedido-hecho', a: meta.a, a_id: meta.a_id, texto: meta.texto || '', key: `m${m.id}` });
        else out.push({ tipo: 'aviso', texto: m.texto, error: m.estado === 'error', key: `m${m.id}` });
        ultimoRol = null;
        continue;
      }
      if (m.rol === 'yo') {
        const junta = ultimoRol === 'yo' && v - ultimoV < 5 * 60 * 1000;
        if (meta.de) out.push({ tipo: 'pedido', de: meta.de, de_id: meta.de_id, texto: m.texto, id: m.id, key: `m${m.id}` });
        else out.push({ tipo: 'yo', texto: m.texto, junta, enCola: !!meta.en_cola, id: m.id, key: `m${m.id}` });
        ultimoRol = meta.de ? null : 'yo';
        ultimoV = v;
        continue;
      }
      const r = resumenPasos(m.pasos, t);
      if (r) out.push({ tipo: 'pasos', pasos: m.pasos, resumen: r, key: `p${m.id}` });
      if (m.estado === 'parado') {
        if (m.texto) out.push({ tipo: 'agente', texto: m.texto, junta: false, id: m.id, key: `m${m.id}` });
        out.push({ tipo: 'aviso', texto: t('Parado.'), key: `s${m.id}` });
      } else if (m.estado === 'error') {
        out.push({ tipo: 'aviso', texto: m.texto || t('Se cortó.'), error: true, codigo: meta.codigo || '', key: `m${m.id}` });
      } else if (m.texto) {
        const junta = ultimoRol === 'agente' && v - ultimoV < 5 * 60 * 1000 && !r;
        out.push({ tipo: 'agente', texto: m.texto, junta, id: m.id, key: `m${m.id}` });
      }
      ultimoRol = 'agente';
      ultimoV = v;
    }
    return out;
  }

  // ── Tarjeta de permiso ───────────────────────────────────────────
  function tarjeta(ap, t) {
    t = t || ident;
    const e = ap.entrada || {};
    let titulo, codigo = '', diff = null;
    switch (ap.categoria) {
      case 'comandos': titulo = t('Ejecutar un comando'); codigo = e.command || ap.detalle || ''; break;
      case 'archivos':
        titulo = ap.herramienta === 'Write' ? t('Escribir un archivo') : t('Cambiar un archivo');
        codigo = e.file_path || e.notebook_path || ap.detalle || '';
        if (e.old_string != null || e.new_string != null) diff = { antes: String(e.old_string || ''), despues: String(e.new_string || '') };
        else if (e.content != null) diff = { antes: '', despues: String(e.content) };
        break;
      case 'navegador':
        titulo = ap.sitio ? t('Usar el navegador en {x}').replace('{x}', ap.sitio) : t('Usar el navegador');
        codigo = ap.herramienta === 'navegador_escribir' ? `${t('Escribir')} «${recorte(e.texto, 120)}»${e.ref ? ` → [${e.ref}]` : ''}`
          : ap.herramienta === 'navegador_tecla' ? `${t('Tecla')} ${e.tecla || ''}`
            : `${t('Clic')} ${e.ref ? `[${e.ref}]` : `(${e.x}, ${e.y})`}`;
        break;
      case 'escritorio':
        titulo = t('Usar tu computadora');
        codigo = `${t(ap.titulo || 'Usar la computadora')}${ap.detalle ? ' · ' + ap.detalle : ''}`;
        break;
      case 'web': titulo = t('Usar la web'); codigo = ap.detalle || ''; break;
      default: titulo = t('Usar una herramienta'); codigo = ap.herramienta || '';
    }
    const enCarpeta = ap.categoria === 'comandos' || ap.categoria === 'archivos';
    return { titulo, motivo: ap.motivo || '', codigo, diff, lugar: enCarpeta ? (ap.directorio || '') : '',
             sitio: ap.categoria === 'navegador' ? (ap.sitio || '') : '',
             soloTarea: ap.categoria === 'escritorio' };
  }

  // ── Panel ────────────────────────────────────────────────────────
  function lugar(a) {
    if (!a) return '';
    if (a.proyecto) return a.proyecto;
    const d = String(a.directorio || a.carpeta || '');
    return d.replace(/^\/home\/[^/]+/, '~').replace(/^\/Users\/[^/]+/, '~');
  }

  function estadoPanel(a, t) {
    t = t || ident;
    const m = animo(a);
    if (m === 'esperando') return { clase: 'wait', texto: t('Te está esperando') };
    if (m === 'trabajando') return { clase: 'work', texto: t('Trabajando en {x}').replace('{x}', lugar(a)) };
    if (m === 'fallo') return { clase: 'err', texto: t('Se cortó la última vez') };
    return { clase: 'ok', texto: t('En {x}').replace('{x}', lugar(a)) };
  }

  function tinta(color) {
    const A = global.JarvisAgentesAvatar || (typeof require === 'function' ? require('./agentes-avatar.js') : null);
    return A && A.CLAROS.has(color) ? 'oscura' : 'clara';
  }

  // ── Markdown mínimo y seguro ─────────────────────────────────────
  function inline(s) {
    return s
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[\s(«])\*([^*\s][^*\n]*?)\*(?=[\s.,;:!?)»]|$)/g, '$1<i>$2</i>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)"']+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  }
  function md(texto) {
    const partes = String(texto || '').split(/```/);
    return partes.map((p, i) => {
      if (i % 2 === 1) {
        const cuerpo = p.replace(/^[\w+-]*\n/, '');
        return `<pre class="ag-pre"><code>${esc(cuerpo.replace(/\n$/, ''))}</code></pre>`;
      }
      return esc(p).split(/\n{2,}/).map((par) => par.trim()
        ? `<p>${inline(par).replace(/\n/g, '<br>')}</p>` : '').join('');
    }).join('');
  }

  // ── Motores y modelos ────────────────────────────────────────────
  const NOMBRE_MOTOR = { claude: 'Claude Code', opencode: 'OpenCode' };
  const MODELOS_CLAUDE = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };

  // Igual que core/agentes_motores.es_gratis: «free» como palabra del id.
  function esGratis(modelo) { return /(^|[-:/_.])free($|[-:/_.])/i.test(String(modelo || '')); }

  function etiquetaModelo(cli, modelo, t) {
    t = t || ident;
    const m = String(modelo || '');
    if ((cli || 'claude') === 'claude') return MODELOS_CLAUDE[m] || (m ? m.charAt(0).toUpperCase() + m.slice(1) : 'Sonnet');
    if (!m) return t('Predeterminado de OpenCode');
    return m.includes('/') ? m.slice(m.indexOf('/') + 1) : m;
  }

  function filtrarModelos(lista, q) {
    const f = String(q || '').trim().toLowerCase();
    const xs = (lista || []).filter((m) => !f || String(m.id).toLowerCase().includes(f));
    return xs.slice().sort((a, b) => (b.gratis ? 1 : 0) - (a.gratis ? 1 : 0));
  }

  // Los grupos por compañía de /api/bots/modelos/todos filtrados por texto: si el texto
  // nombra a la compañía («google») quedan todos sus modelos; si no, los que coinciden.
  function filtrarGrupos(grupos, q) {
    const f = String(q || '').trim().toLowerCase();
    return (grupos || []).map((g) => {
      if (!f || String(g.nombre || '').toLowerCase().includes(f) || String(g.id || '').toLowerCase().includes(f)) return g;
      const ms = (g.modelos || []).filter((m) => String(m.id).toLowerCase().includes(f) || String(m.nombre || '').toLowerCase().includes(f));
      return ms.length ? Object.assign({}, g, { modelos: ms }) : null;
    }).filter(Boolean);
  }

  // ¿En qué grupo está ese modelo con ese motor? (null = uno escrito a mano).
  function grupoDe(grupos, cli, modelo) {
    return (grupos || []).find((g) => g.cli === cli && (g.modelos || []).some((m) => m.id === modelo)) || null;
  }

  // «u otro»: proveedor/modelo corre con OpenCode; opus/sonnet/haiku, con Claude Code.
  function motorDeModelo(modelo) {
    const m = String(modelo || '').trim().toLowerCase();
    return MODELOS_CLAUDE[m] ? 'claude' : 'opencode';
  }

  // El equipo de un orquestador (en su orden) y los orquestadores de un agente.
  function equipoDe(agentes, ids) {
    const por = new Map((agentes || []).map((a) => [a.id, a]));
    return (ids || []).map((i) => por.get(Number(i))).filter(Boolean);
  }
  function jefesDe(agentes, id) {
    return (agentes || []).filter((a) => a.id !== id && (a.equipo || []).map(Number).includes(Number(id)));
  }

  const api = { esc, ms, animo, NOMBRE_MOTOR, esGratis, etiquetaModelo, filtrarModelos, filtrarGrupos, grupoDe, motorDeModelo, equipoDe, jefesDe, secciones, previa, quiere, chipFila, hora, dur, resumenPasos, etiquetaVivo,
    transcurrido, items, separador, tarjeta, lugar, estadoPanel, tinta, md, recorte, FRASES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisAgentesPure = api;
})(typeof window !== 'undefined' ? window : globalThis);
