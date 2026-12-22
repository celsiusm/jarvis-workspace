// JARVIS — pure logic of an agent's automations (Node tests): the form of the dialog ⇄ a 5-field
// cron and the body of POST/PATCH /api/bots/{id}/rutinas, and how a run is told in one line.
(function (global) {
  'use strict';

  function ident(s) { return s; }
  const dos = (n) => String(n).padStart(2, '0');

  const MODOS = ['dia', 'habiles', 'semana', 'minutos', 'horas', 'personalizado'];
  // The most often a schedule can run (core/rutinas.MIN_INTERVALO_MIN).
  const MIN_MINUTOS = 5;
  // Monday first; the number is cron's (0 = Sunday).
  const DIAS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mié'], [4, 'Jue'], [5, 'Vie'], [6, 'Sáb'], [0, 'Dom']];

  function hm(hora) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hora || '').trim());
    if (!m) return null;
    const h = Number(m[1]), mi = Number(m[2]);
    return h <= 23 && mi <= 59 ? [h, mi] : null;
  }

  // '' when something is missing.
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

  // What it doesn't recognise stays «personalizado».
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

  // «a@x.com, @cliente.com; b» → a list.
  function direcciones(texto) {
    return [...new Set(String(texto || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  }

  // «Una sola vez» starts on tomorrow.
  function fechaManana(ahora) {
    const d = new Date(ahora || Date.now());
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
  }

  // What the server knows (or nothing) → the form.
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
      accion: disp === 'correo' || disp === 'pagina' ? x.accion || 'avisar' : 'agente',
      confiar: !!cfg.confiar,
      // mail
      conexion_id: cfg.conexion_id || o.conexion_id || '',
      solo_de: (cfg.solo_de || []).join(', '),
      nunca_de: (cfg.nunca_de || []).join(', '),
      ignorar_masivos: cfg.ignorar_masivos !== false,
      ignorar_leidos: cfg.ignorar_leidos !== false,
      solo_principal: !!cfg.solo_principal,
      // page
      url: cfg.url || '',
      que_mirar: cfg.que_mirar || 'texto',
      selector: cfg.selector || '',
      buscar: cfg.buscar || '',
      intervalo_min: cfg.intervalo_min || 15,
    };
  }

  // Which of the dialog's choices a form is: 'hora' · 'cada' · 'pagina' · 'correo', and under «Más
  // opciones» 'webhook' · 'cron'.
  function familia(f) {
    if (f.disparador === 'una_vez') return 'hora';
    if (f.disparador !== 'horario') return f.disparador;
    const m = (f.preset || {}).modo;
    return m === 'personalizado' ? 'cron' : m === 'minutos' || m === 'horas' ? 'cada' : 'hora';
  }
  function elegirFamilia(f, cual) {
    f.disparador = { hora: 'horario', cada: 'horario', cron: 'horario' }[cual] || cual;
    if (cual === 'hora') f.preset.modo = 'dia';
    if (cual === 'cada') Object.assign(f.preset, { modo: 'horas', cada: 2 });
    if (cual === 'cron') { f.preset.cron = f.preset.cron || cronDe(f.preset) || '0 8 * * 1-5'; f.preset.modo = 'personalizado'; }
    f.accion = cual === 'pagina' || cual === 'correo' ? 'avisar' : 'agente';
    return f;
  }

  // «tienda.com/x» → a full address (the server does the same, and says what can't be watched).
  function urlCompleta(x) {
    const u = String(x || '').trim();
    return !u || /^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : `https://${u}`;
  }

  // The form → {cuerpo} for the POST, or {error}. `editar`: without `disparador`, which can't change.
  function cuerpo(f, opts) {
    const o = opts || {};
    const t = o.t || ident;
    const nombre = String(f.nombre || '').trim() || nombreSugerido(f, t);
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
      const url = urlCompleta(f.url);
      if (!url) return { error: t('Escribí la dirección de la página.') };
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

  // Without a name, it is called after what it does, or what starts it.
  function nombreSugerido(f, t) {
    t = t || ident;
    const p = String((f && f.prompt) || '').trim().split(/[\n.;]/)[0].trim();
    const vigila = f && (f.disparador === 'correo' || f.disparador === 'pagina');
    if (p && !(vigila && f.accion === 'avisar')) return p.length > 48 ? p.slice(0, 47).replace(/\s+\S*$/, '') + '…' : p;
    if (f && f.disparador === 'correo') return t('Correos nuevos');
    if (f && f.disparador === 'pagina') {
      let h = '';
      try { h = new URL(urlCompleta(f.url)).host.replace(/^www\./, ''); } catch (_) {}
      return h ? t('Cambios en {x}').replace('{x}', () => h) : t('Cambios en una página');
    }
    return t('Automatización');
  }

  /** What a row says under its name, without saying the name again («Cambios en x» ·
   *  «Cambios en x» → nothing; «Correos nuevos» · «Correos nuevos en ana@…» → «en ana@…»). */
  function sinRepetir(nombre, texto) {
    const n = String(nombre || ''), x = String(texto || '');
    return x === n ? '' : n && x.startsWith(`${n} `) ? x.slice(n.length + 1) : x;
  }

  // The last run when it didn't go well: {texto, nivel, mensaje}. A good one says nothing.
  function ultima(r, ahora, t) {
    t = t || ident;
    const e = r && r.ultima_ejecucion;
    const T = { error: 'Falló {x}', omitida: 'No corrió {x}', saltada: 'Se saltó {x}: Jarvis estaba apagado' };
    if (!e || !T[e.estado]) return null;
    const P = global.JarvisAgentesPure || (typeof require === 'function' ? require('./agentes-pure.js') : null);
    const cuando = P.relativo(e.fin || e.inicio, ahora) === 'ahora' ? t('recién') : P.relativo(e.fin || e.inicio, ahora, t);
    const texto = t(T[e.estado]).replace('{x}', () => cuando) + (e.estado === 'omitida' && e.detalle ? `: ${e.detalle}` : '');
    return { texto, nivel: e.estado === 'error' ? 'err' : '', mensaje: e.mensaje_id || (e.estado === 'error' ? e.entrada_id : null) || null };
  }

  // What a watch found, in one line: «Ana Pérez — Contrato firmado» · «$ 120 → $ 99».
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

  function duracion(e) {
    const a = Date.parse(e && e.inicio), b = Date.parse(e && e.fin);
    if (Number.isNaN(a) || Number.isNaN(b)) return '';
    const s = Math.max(0, Math.round((b - a) / 1000));
    if (s < 60) return `${s} s`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
  }

  // Mail providers that can't be connected go last.
  function ordenarProveedores(lista) {
    const xs = (lista || []).slice();
    return xs.filter((p) => p.soportado !== false).concat(xs.filter((p) => p.soportado === false));
  }

  const api = { MIN_MINUTOS, DIAS, cronDe, presetDe, direcciones, formDe, familia, elegirFamilia, urlCompleta, cuerpo, nombreSugerido, sinRepetir,
    ultima, lineaHallazgo, duracion, fechaManana, ordenarProveedores };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisAgentesRutinasPure = api;
})(typeof window !== 'undefined' ? window : globalThis);
