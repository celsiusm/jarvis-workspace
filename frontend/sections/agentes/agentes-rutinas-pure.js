// JARVIS — lógica pura de las automatizaciones de un agente (sección «Agentes»).
//
// Sin DOM, para testear en Node:
//   · cronDe() / presetDe(): el editor «Cuándo corre» en palabras (cada día,
//     días hábiles, cada semana, cada N minutos/horas) ⇄ el cron de 5 campos
//   · formDe() / cuerpo(): el estado del formulario de la hoja ⇄ el cuerpo del
//     POST/PATCH de /api/bots/{id}/rutinas (contrato-rutinas-vigilancias.md)
//   · direcciones(): «a@x.com, @cliente.com» → lista (filtros del correo)
//   · nombreSugerido(), ultima(): cómo se llama si no le pusieron nombre · cómo le fue
//   · lineaHallazgo(): un hallazgo (correo o página) en una línea
//   · silencio: «Silenciar 1 h» de una vigilancia, guardado en el navegador
(function (global) {
  'use strict';

  function ident(s) { return s; }
  const dos = (n) => String(n).padStart(2, '0');

  const MODOS = ['dia', 'habiles', 'semana', 'minutos', 'horas', 'personalizado'];
  // Lo más seguido que puede correr un horario (core/rutinas.MIN_INTERVALO_MIN).
  const MIN_MINUTOS = 5;
  // Lunes primero (como en el selector); el número es el del cron (0 = domingo).
  const DIAS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mié'], [4, 'Jue'], [5, 'Vie'], [6, 'Sáb'], [0, 'Dom']];

  function hm(hora) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hora || '').trim());
    if (!m) return null;
    const h = Number(m[1]), mi = Number(m[2]);
    return h <= 23 && mi <= 59 ? [h, mi] : null;
  }

  // Preset del editor → cron de 5 campos ('' si le falta algo).
  function cronDe(p) {
    const o = p || {};
    const modo = MODOS.includes(o.modo) ? o.modo : 'dia';
    if (modo === 'personalizado') return String(o.cron || '').trim();
    if (modo === 'minutos') {
      const n = Math.round(Number(o.cada));
      if (!(n >= 1 && n <= 59)) return '';
      return n === 1 ? '* * * * *' : `*/${n} * * * *`;
    }
    if (modo === 'horas') {
      const n = Math.round(Number(o.cada));
      if (!(n >= 1 && n <= 23)) return '';
      return n === 1 ? '0 * * * *' : `0 */${n} * * *`;
    }
    const t = hm(o.hora);
    if (!t) return '';
    const base = `${t[1]} ${t[0]} * *`;
    if (modo === 'dia') return `${base} *`;
    if (modo === 'habiles') return `${base} 1-5`;
    const dias = [...new Set((o.dias || []).map(Number).filter((d) => d >= 0 && d <= 6))].sort((a, b) => a - b);
    return dias.length ? `${base} ${dias.join(',')}` : '';
  }

  // Cron → preset del editor (lo que no reconoce queda «personalizado»).
  function presetDe(cron) {
    const c = String(cron || '').trim().replace(/\s+/g, ' ');
    const base = { modo: 'personalizado', hora: '08:00', dias: [1], cada: 15, cron: c };
    if (!c) return Object.assign(base, { modo: 'dia' });
    if (c === '* * * * *') return Object.assign(base, { modo: 'minutos', cada: 1 });
    let m = /^\*\/(\d{1,2}) \* \* \* \*$/.exec(c);
    if (m) return Object.assign(base, { modo: 'minutos', cada: Number(m[1]) });
    if (c === '0 * * * *') return Object.assign(base, { modo: 'horas', cada: 1 });
    m = /^0 \*\/(\d{1,2}) \* \* \*$/.exec(c);
    if (m) return Object.assign(base, { modo: 'horas', cada: Number(m[1]) });
    m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-7](?:,[0-7])*)$/.exec(c);
    if (m && Number(m[1]) <= 59 && Number(m[2]) <= 23) {
      const hora = `${dos(m[2])}:${dos(m[1])}`;
      if (m[3] === '*') return Object.assign(base, { modo: 'dia', hora });
      if (m[3] === '1-5') return Object.assign(base, { modo: 'habiles', hora });
      const dias = [...new Set(m[3].split(',').map((d) => Number(d) % 7))].sort((a, b) => a - b);
      return Object.assign(base, { modo: 'semana', hora, dias });
    }
    return base;
  }

  // «a@x.com, @cliente.com; b» → ['a@x.com', '@cliente.com', 'b'].
  function direcciones(texto) {
    return [...new Set(String(texto || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  }

  // Mañana a esta hora, en local: la fecha por defecto de «Una vez».
  function fechaManana(ahora) {
    const d = new Date(ahora || Date.now());
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
  }

  // DTO (o nada) → el estado del formulario de la hoja.
  function formDe(r, opts) {
    const o = opts || {};
    const x = r || {};
    const cfg = x.config || {};
    const disp = x.disparador || o.disparador || 'horario';
    const en = String(x.en || '');
    return {
      id: x.id || null,
      nombre: x.nombre || '',
      prompt: x.prompt || '',
      disparador: disp,
      zona: x.zona || o.zona || '',
      preset: presetDe(x.cron || ''),
      fecha: en ? en.slice(0, 10) : fechaManana(o.ahora),
      hora: en ? en.slice(11, 16) : '09:00',
      accion: x.accion && disp !== 'horario' && disp !== 'una_vez' && disp !== 'webhook' ? x.accion : (disp === 'correo' || disp === 'pagina' ? 'avisar' : 'agente'),
      confiar: !!cfg.confiar,
      // correo
      conexion_id: cfg.conexion_id || o.conexion_id || '',
      solo_de: (cfg.solo_de || []).join(', '),
      nunca_de: (cfg.nunca_de || []).join(', '),
      ignorar_masivos: cfg.ignorar_masivos !== false,
      ignorar_leidos: cfg.ignorar_leidos !== false,
      solo_principal: !!cfg.solo_principal,
      // página
      url: cfg.url || '',
      que_mirar: cfg.que_mirar || 'texto',
      selector: cfg.selector || '',
      buscar: cfg.buscar || '',
      intervalo_min: cfg.intervalo_min || 15,
    };
  }

  // Formulario → {cuerpo} listo para el POST (o {error} legible). `editar`: sin
  // `disparador` (no se puede cambiar, el server lo rechaza).
  function cuerpo(f, opts) {
    const o = opts || {};
    const t = o.t || ident;
    const nombre = String(f.nombre || '').trim();
    if (!nombre) return { error: t('La automatización necesita un nombre.') };
    const disp = f.disparador || 'horario';
    const prompt = String(f.prompt || '').trim();
    const out = { nombre, prompt };
    if (!o.editar) out.disparador = disp;
    const vigila = disp === 'correo' || disp === 'pagina';
    const accion = vigila ? (['avisar', 'agente', 'si_importa'].includes(f.accion) ? f.accion : 'avisar') : 'agente';
    if (accion !== 'avisar' && !prompt) return { error: t('Escribí qué tiene que hacer.') };
    if (disp === 'horario') {
      const cron = cronDe(f.preset);
      if (!cron) return { error: t('Completá cuándo corre.') };
      if ((f.preset || {}).modo === 'minutos' && Number((f.preset || {}).cada) < MIN_MINUTOS) {
        return { error: t('Puede correr como mucho cada 5 minutos.') };
      }
      out.cron = cron;
      if (f.zona) out.zona = f.zona;
    } else if (disp === 'una_vez') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha || '') || !hm(f.hora)) return { error: t('Completá cuándo corre.') };
      out.en = `${f.fecha}T${f.hora}`;
      if (f.zona) out.zona = f.zona;
    } else if (disp === 'webhook') {
      out.config = { confiar: !!f.confiar };
    } else if (disp === 'correo') {
      if (!f.conexion_id) return { error: t('Elegí un correo conectado (o conectá uno).') };
      out.accion = accion;
      out.config = {
        conexion_id: f.conexion_id, solo_de: direcciones(f.solo_de), nunca_de: direcciones(f.nunca_de),
        ignorar_masivos: !!f.ignorar_masivos, ignorar_leidos: !!f.ignorar_leidos, solo_principal: !!f.solo_principal,
        confiar: !!f.confiar,
      };
    } else if (disp === 'pagina') {
      const url = String(f.url || '').trim();
      if (!/^https?:\/\/\S+\.\S+/.test(url)) return { error: t('La página tiene que ser una dirección http(s) completa.') };
      const que = ['texto', 'numero', 'existe'].includes(f.que_mirar) ? f.que_mirar : 'texto';
      if (que === 'existe' && !String(f.buscar || '').trim()) return { error: t('Decime qué texto buscar en la página.') };
      const n = Math.round(Number(f.intervalo_min) || 15);
      out.accion = accion;
      out.config = { url, que_mirar: que, intervalo_min: Math.min(1440, Math.max(5, n)), confiar: !!f.confiar, via: 'http' };
      if (String(f.selector || '').trim()) out.config.selector = String(f.selector).trim();
      if (que === 'existe') out.config.buscar = String(f.buscar).trim();
    }
    return { cuerpo: out };
  }

  // Sin nombre escrito: el comienzo de lo que hace, o qué la dispara.
  function nombreSugerido(f, t) {
    t = t || ident;
    const p = String((f && f.prompt) || '').trim().split(/[\n.;]/)[0].trim();
    const vigila = f && (f.disparador === 'correo' || f.disparador === 'pagina');
    if (p && !(vigila && f.accion === 'avisar')) return p.length > 48 ? p.slice(0, 47).replace(/\s+\S*$/, '') + '…' : p;
    if (f && f.disparador === 'correo') return t('Correos nuevos');
    if (f && f.disparador === 'pagina') {
      let h = '';
      try { h = new URL(f.url).host.replace(/^www\./, ''); } catch (_) {}
      return h ? t('Cambios en {x}').replace('{x}', () => h) : t('Cambios en una página');
    }
    return t('Automatización');
  }

  // Cómo le fue la última vez: {texto, nivel: ''|'err', mensaje} (null = todavía no corrió).
  function ultima(r, ahora, t) {
    t = t || ident;
    const e = r && r.ultima_ejecucion;
    if (!e || !e.estado) return null;
    const P = global.JarvisAgentesPure || (typeof require === 'function' ? require('./agentes-pure.js') : null);
    const r0 = P.relativo(e.fin || e.inicio, ahora), cuando = r0 === 'ahora' ? t('recién') : P.relativo(e.fin || e.inicio, ahora, t);
    const T = { ok: 'Salió bien {x}', error: 'Falló {x}', corriendo: 'Corriendo ahora', en_cola: 'En cola', parada: 'La paraste {x}', omitida: 'No corrió {x}', saltada: 'Se saltó {x}: Jarvis estaba apagado' };
    return { texto: t(T[e.estado] || 'Corrió {x}').replace('{x}', () => cuando), nivel: e.estado === 'error' ? 'err' : '',
      mensaje: e.mensaje_id || (e.estado === 'ok' || e.estado === 'error' ? e.entrada_id : null) || null };
  }

  // Un hallazgo en una línea: «Ana Pérez — Contrato firmado» · «$ 120 → $ 99».
  function lineaHallazgo(h, t) {
    t = t || ident;
    const r = (h && h.resumen) || {};
    if (r.asunto != null || r.de != null) return `${r.de_nombre || r.de || ''} — ${r.asunto || t('(sin asunto)')}`;
    if (r.que_mirar === 'numero') return `${r.antes == null ? '' : r.antes} → ${r.ahora == null ? '' : r.ahora}`;
    if (r.que_mirar === 'existe') return (r.aparece === false ? t('Ya no aparece «{x}»') : t('Apareció «{x}»')).replace('{x}', () => r.buscar || '');
    const mas = (r.agregado || []).length, menos = (r.quitado || []).length;
    if (mas || menos) return `+${mas} −${menos}`;
    return t('Cambió la página');
  }

  // Duración de una corrida («12 s», «3 min»), '' si no terminó.
  function duracion(e) {
    const a = Date.parse(e && e.inicio), b = Date.parse(e && e.fin);
    if (Number.isNaN(a) || Number.isNaN(b)) return '';
    const s = Math.max(0, Math.round((b - a) / 1000));
    if (s < 60) return `${s} s`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  }

  // «Silenciar 1 h»: {rutina_id: ts_hasta} en el navegador; vencidos → a reactivar.
  const K_SILENCIO = 'jarvis.ag.silencio';
  function leerSilencios(storage) {
    try { const v = JSON.parse(storage.getItem(K_SILENCIO) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; }
  }
  function guardarSilencios(storage, v) { try { storage.setItem(K_SILENCIO, JSON.stringify(v || {})); } catch (_) {} }
  function vencidos(silencios, ahora) {
    const h = ahora || Date.now();
    return Object.keys(silencios || {}).filter((k) => Number(silencios[k]) <= h);
  }

  // Los proveedores de correo en el orden del asistente (los no soportados al final).
  function ordenarProveedores(lista) {
    const xs = (lista || []).slice();
    return xs.filter((p) => p.soportado !== false).concat(xs.filter((p) => p.soportado === false));
  }

  const api = { MODOS, MIN_MINUTOS, DIAS, cronDe, presetDe, direcciones, formDe, cuerpo, nombreSugerido, ultima, lineaHallazgo, duracion, fechaManana,
    K_SILENCIO, leerSilencios, guardarSilencios, vencidos, ordenarProveedores };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisAgentesRutinasPure = api;
})(typeof window !== 'undefined' ? window : globalThis);
