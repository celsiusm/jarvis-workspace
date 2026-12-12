// JARVIS — Rutinas y Vigilancias de un agente (sección «Agentes», window.JarvisAgentesRutinas).
//
// Lo que el agente hace solo: una rutina corre a una hora (cron o una vez) o cuando
// se llama su URL; una vigilancia mira un correo o una página sin gastar tokens y
// avisa (o despierta al agente) cuando aparece algo nuevo. Este módulo pinta:
//   · los grupos «Rutinas» y «Vigilancias» del panel de detalles (fila = ícono,
//     nombre, «cuándo · próxima en 3 h», interruptor y ⋯) y «Próximas»
//   · la hoja de una rutina (nombre, «Qué hace», «Cuándo corre» en palabras con su
//     editor y la vista previa en vivo de las próximas corridas), Probar y Eliminar
//   · el historial (últimas 20 corridas) y los hallazgos de una vigilancia
//   · el asistente para conectar un correo (proveedor, contraseña de aplicación que
//     nunca vuelve a mostrarse, «Probar conexión») y la lista de correos conectados
//   · la tarjeta «Creó la rutina» del chat
// Contrato: contrato-rutinas-vigilancias.md (/api/bots/{id}/rutinas, /api/rutinas/*,
// /api/correo/*). Lógica pura en agentes-rutinas-pure.js.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const R = global.JarvisAgentesRutinasPure;
  const esc = P.esc;
  const fill = P.fill;
  const t = (s) => (global.JarvisI18n && global.JarvisI18n.t ? global.JarvisI18n.t(s) : s);
  const lang = () => (global.JarvisI18n && global.JarvisI18n.lang ? global.JarvisI18n.lang() : 'es');
  const ic = (n, s) => (global.icon ? global.icon(n, s || 16) : '');
  const UI = () => global.ui || {};
  const SV = (d, s) => `<svg width="${s || 16}" height="${s || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONO = {
    reloj: SV('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    sobre: SV('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>'),
    globo: SV('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>'),
    enlace: SV('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
    chev: SV('<path d="m9 6 6 6-6 6"/>', 14),
  };

  let C = null;                       // contexto que da agentes.js
  const D = { por: {}, conexiones: null, proveedores: null, privacidad: null, historial: null, timers: {} };

  function init(ctx) {
    C = ctx;
    revisarSilencios();
  }

  // ── Datos ───────────────────────────────────────────────────────
  async function cargar(aid, forzar) {
    if (!C || aid == null) return null;
    const ya = D.por[aid];
    if (ya && !forzar && Date.now() - ya.ts < 4000) return ya;
    try {
      const d = await C.api(`/api/bots/${aid}/rutinas`);
      D.por[aid] = { rutinas: d.rutinas || [], zona: d.zona || '', limite: d.limite || 50, ts: Date.now() };
      if (D.conexiones == null) await conexiones();
    } catch (_) {
      if (!D.por[aid]) D.por[aid] = { rutinas: [], zona: '', limite: 50, ts: Date.now(), error: true };
    }
    return D.por[aid];
  }
  function datos(aid) { return D.por[aid] || null; }
  function _rutina(rid) {
    for (const k in D.por) { const r = (D.por[k].rutinas || []).find((x) => x.id === rid); if (r) return r; }
    return null;
  }

  async function conexiones(forzar) {
    if (D.conexiones && !forzar) return D.conexiones;
    try { D.conexiones = (await C.api('/api/correo/conexiones')).conexiones || []; } catch (_) { D.conexiones = D.conexiones || []; }
    return D.conexiones;
  }
  async function proveedores() {
    if (D.proveedores) return D.proveedores;
    try {
      const d = await C.api('/api/correo/proveedores');
      D.proveedores = R.ordenarProveedores(d.proveedores || []);
      D.privacidad = d.privacidad || null;
    } catch (_) { D.proveedores = []; }
    return D.proveedores;
  }

  // ── Panel de detalles: «Rutinas» y «Vigilancias» ────────────────
  function _fila(r) {
    const pista = P.pistaRutina(r, Date.now(), t);
    const icono = ICONO[P.ICONO_DISPARADOR[r.disparador]] || ICONO.reloj;
    const tip = [r.prompt ? P.recorte(r.prompt, 140) : '', r.ultima ? fill(t('Última: {x}'), { x: P.relativo(r.ultima, Date.now(), t) }) : ''].filter(Boolean).join(' · ');
    return `<div class="agd-fila agd-rut${r.activa ? '' : ' off'}" data-rid="${esc(r.id)}">
      <span class="agd-tile">${icono}</span>
      <button class="agd-fila-t" type="button" data-a="rut-editar" data-rid="${esc(r.id)}"${tip ? ` data-tip="${esc(tip)}"` : ''} data-i18n-skip>
        <b>${esc(r.nombre)}</b><i class="${pista.nivel}">${esc(pista.texto)}</i></button>
      <input type="checkbox" class="switch" role="switch" data-a="rut-sw" data-rid="${esc(r.id)}" ${r.activa ? 'checked' : ''} aria-label="${esc(t('Activa'))}">
      <button class="btn-icon btn-icon--sm" type="button" data-a="rut-menu" data-rid="${esc(r.id)}" aria-label="${esc(t('Más'))}" data-tip="${esc(t('Más'))}">${ic('dots-h', 14)}</button>
    </div>`;
  }

  function htmlActividad(a) {
    const d = D.por[a.id];
    if (!d) return `<h3 class="group-title agd-gt">${esc(t('Rutinas'))}</h3><div class="group agd-g agd-cargando"><span class="spinner"></span></div>`;
    const rut = d.rutinas.filter((r) => !P.esVigilancia(r));
    const vig = d.rutinas.filter((r) => P.esVigilancia(r));
    const crear = (accion, icono, texto) => `<button class="agd-fila agd-crear" type="button" data-a="${accion}"><span class="agd-tile">${icono}</span><span class="agd-fila-t"><b>${esc(texto)}</b></span>${ICONO.chev}</button>`;
    const nCon = (D.conexiones || []).length;
    return `<div class="agd-gt-fila"><h3 class="group-title agd-gt">${esc(t('Rutinas'))}</h3><button class="link agd-gt-link" type="button" data-a="proximas">${esc(t('Próximas'))}</button></div>
      <div class="group agd-g">${rut.map(_fila).join('')}${crear('rut-nueva', ICONO.reloj, t('Crear una rutina'))}</div>
      <h3 class="group-title agd-gt">${esc(t('Vigilancias'))}</h3>
      <div class="group agd-g">${vig.map(_fila).join('')}${crear('vig-nueva', ic('eye'), t('Vigilar el correo o una página'))}
        ${nCon ? `<button class="agd-fila agd-crear" type="button" data-a="correo-lista"><span class="agd-tile">${ICONO.sobre}</span><span class="agd-fila-t"><b>${esc(nCon === 1 ? t('1 correo conectado') : fill(t('{n} correos conectados'), { n: nCon }))}</b></span>${ICONO.chev}</button>` : ''}</div>`;
  }

  // La tarjeta del chat cuando el agente creó una rutina (estado al día desde la lista).
  function htmlTarjetaCreada(it, det) {
    const me = it.meta || {};
    const d = det && D.por[det.id];
    const r = d ? (d.rutinas || []).find((x) => x.id === me.rutina_id) : null;
    const borrada = d && !d.error && !r;
    const cuando = r ? r.cuando : ((me.cuando || {})[lang()] || (me.cuando || {}).es || '');
    const prox = r ? r.proxima : me.proxima;
    const icono = ICONO[P.ICONO_DISPARADOR[(r && r.disparador) || me.disparador]] || ICONO.reloj;
    return `<div class="agv-card${borrada ? ' resuelta' : ''}" data-mid="${it.id}">
      <div class="agv-card-h"><span class="agv-tile">${icono}</span>
        <span class="agv-card-t"><span class="agv-card-k">${esc(t('Creó una rutina'))}</span><b data-i18n-skip>${esc((r && r.nombre) || me.rutina || '')}</b>
        <i data-i18n-skip>${esc(cuando)}${borrada ? ' · ' + esc(t('Se borró')) : (r && !r.activa) ? ' · ' + esc(t('Pausada')) : prox ? ' · ' + esc(fill(t('Próxima: {x}'), { x: P.relativo(prox, Date.now(), t) })) : ''}</i></span></div>
      ${r ? `<div class="agv-card-a"><button class="btn btn--sm" type="button" data-a="rut-activa" data-rid="${esc(r.id)}" data-v="${r.activa ? 0 : 1}">${esc(r.activa ? t('Pausar') : t('Reanudar'))}</button>
        <button class="btn btn--ghost btn--sm" type="button" data-a="rut-editar" data-rid="${esc(r.id)}">${esc(t('Editar'))}</button></div>` : ''}</div>`;
  }

  // ── Acciones (clics que agentes.js delega) ──────────────────────
  async function accion(b, det) {
    const a = b.dataset.a;
    const rid = b.dataset.rid;
    switch (a) {
      case 'rut-nueva': if (det) hoja(det, null, { disparador: 'horario' }); break;
      case 'vig-nueva': if (det) hoja(det, null, { disparador: 'correo' }); break;
      case 'rut-editar': { const r = _rutina(rid) || await _traer(rid); if (r && det) hoja(det, r); break; }
      case 'rut-sw': await _activa(rid, b.checked); break;
      case 'rut-activa': await _activa(rid, b.dataset.v === '1'); break;
      case 'rut-menu': _menu(b, det, rid); break;
      case 'rut-ejecutar': await ejecutar(rid); break;
      case 'silenciar': await silenciar(rid); break;
      case 'proximas': _proximas(b); break;
      case 'correo-conectar': conectarCorreo(b.dataset.prov || 'gmail'); break;
      case 'correo-editar': conectarCorreo(null, b.dataset.cid || null); break;
      case 'correo-lista': listaCorreos(); break;
      default: break;
    }
  }

  async function _traer(rid) {
    try { return await C.api(`/api/rutinas/${encodeURIComponent(rid)}`); } catch (e) { C.toast(e.message, 'error'); return null; }
  }

  function _actualizarLocal(r) {
    if (!r) return;
    const d = D.por[r.agente_id];
    if (!d) return;
    const i = d.rutinas.findIndex((x) => x.id === r.id);
    if (i >= 0) d.rutinas[i] = r; else d.rutinas.push(r);
  }

  async function _activa(rid, activa) {
    if (!rid) return;
    try {
      const r = await C.api(`/api/rutinas/${encodeURIComponent(rid)}`, { method: 'PATCH', body: { activa: !!activa } });
      _actualizarLocal(r);
      if (activa) { const s = R.leerSilencios(localStorage); if (s[rid]) { delete s[rid]; R.guardarSilencios(localStorage, s); } }
      C.repintar();
    } catch (e) { C.toast(e.message, 'error'); C.repintar(); }
  }

  async function ejecutar(rid) {
    const r = _rutina(rid);
    try {
      const d = await C.api(`/api/rutinas/${encodeURIComponent(rid)}/ejecuciones`, { method: 'POST' });
      const res = d && d.resultado;
      if (res && res.estado && !['ok', 'en_cola'].includes(res.estado)) C.toast(res.detalle || t('No se pudo probar.'), res.estado === 'vacio' ? 'info' : 'warning');
      else C.toast(fill(t('Corriendo «{x}»…'), { x: (r && r.nombre) || '' }), 'info', 3000);
    } catch (e) { C.toast(e.message, 'error'); }
  }

  function _menu(btn, det, rid) {
    const r = _rutina(rid);
    if (!r || !UI().menu) return;
    const items = [
      { label: t('Ejecutar ahora'), icon: 'play', onSelect: () => ejecutar(rid) },
      { label: t('Editar'), icon: 'edit', onSelect: () => hoja(det, r) },
      { label: P.esVigilancia(r) ? t('Hallazgos e historial') : t('Historial'), icon: 'history', onSelect: () => historial(r) },
    ];
    if (r.disparador === 'webhook') items.push({ label: t('Nueva URL'), icon: 'refresh', onSelect: () => _nuevaUrl(r) });
    items.push('-', { label: t('Eliminar'), icon: 'trash', danger: true, onSelect: () => _eliminar(r) });
    UI().menu(btn, items, { lado: 'bottom', alinear: 'end' });
  }

  async function _eliminar(r) {
    const ok = await global.confirmar(fill(t('Se borra «{x}» y su historial.'), { x: r.nombre }), { titulo: t('¿Eliminar la rutina?'), confirmText: t('Eliminar'), peligro: true });
    if (!ok) return;
    try {
      await C.api(`/api/rutinas/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
      const d = D.por[r.agente_id];
      if (d) d.rutinas = d.rutinas.filter((x) => x.id !== r.id);
      C.repintar();
    } catch (e) { C.toast(e.message, 'error'); }
  }

  async function _nuevaUrl(r) {
    try {
      const d = await C.api(`/api/rutinas/${encodeURIComponent(r.id)}/webhook`, { method: 'POST' });
      _mostrarUrl(d.webhook_url, true);
      cargar(r.agente_id, true).then(C.repintar);
    } catch (e) { C.toast(e.message, 'error'); }
  }

  // La URL de un webhook se ve UNA vez (el server guarda sólo su hash).
  function _mostrarUrl(url, nueva) {
    if (!url || !UI().dialogo) return;
    const n = document.createElement('div');
    n.className = 'agr-url';
    n.innerHTML = `<div class="agr-url-c"><code data-i18n-skip>${esc(url)}</code><button class="btn btn--sm" type="button" data-u="copiar">${ic('copy', 14)}${esc(t('Copiar'))}</button></div>
      <p class="agr-nota">${esc(t('Guardala ahora: por seguridad no se vuelve a mostrar (si la perdés, pedí una nueva). Funciona sólo donde se llega a Jarvis: scripts en esta máquina, n8n o un git hook. GitHub necesita un túnel.'))}</p>
      <p class="agr-nota mono" data-i18n-skip>curl -X POST ${esc(url)} -d '{"texto":"hola"}'</p>`;
    n.addEventListener('click', async (e) => {
      if (!e.target.closest('[data-u="copiar"]')) return;
      try { await navigator.clipboard.writeText(url); C.toast(t('Copiada.'), 'success', 2000); } catch (_) {}
    });
    if (nueva) { try { navigator.clipboard.writeText(url); } catch (_) {} }
    UI().dialogo({ titulo: t('La URL de la rutina'), cuerpo: n, ancho: 'md', acciones: [{ texto: t('Listo'), valor: 'ok', primaria: true }] });
  }

  // ── «Silenciar 1 h» de una vigilancia ───────────────────────────
  // El server la reanuda sola al vencer (core/rutinas.silenciar): funciona aunque
  // se cierre la pestaña. Los silencios viejos guardados en este navegador se
  // siguen reactivando abajo (revisarSilencios).
  async function silenciar(rid) {
    if (!rid) return;
    try {
      const r = await C.api(`/api/rutinas/${encodeURIComponent(rid)}/silenciar`, { method: 'POST', body: { minutos: 60 } });
      _actualizarLocal(r);
      C.toast(t('Silenciada por 1 hora.'), 'info', 3000);
      C.repintar();
    } catch (e) { C.toast(e.message, 'error'); }
  }
  function _programarSilencio(rid, hasta) {
    clearTimeout(D.timers[rid]);
    D.timers[rid] = setTimeout(() => _reactivar(rid), Math.max(1000, hasta - Date.now()));
  }
  async function _reactivar(rid) {
    const s = R.leerSilencios(localStorage);
    delete s[rid];
    R.guardarSilencios(localStorage, s);
    try {
      const r = await C.api(`/api/rutinas/${encodeURIComponent(rid)}`, { method: 'PATCH', body: { activa: true } });
      _actualizarLocal(r);
      C.repintar();
    } catch (_) { /* la borraron: listo */ }
  }
  function revisarSilencios() {
    const s = R.leerSilencios(localStorage);
    for (const rid of R.vencidos(s, Date.now())) _reactivar(rid);
    for (const rid of Object.keys(s)) if (Number(s[rid]) > Date.now()) _programarSilencio(rid, Number(s[rid]));
  }

  // ── «Próximas» (todas las rutinas que vienen, de todos los agentes) ─
  async function _proximas(btn) {
    if (!UI().popover) return;
    const n = document.createElement('div');
    n.className = 'agr-prox';
    n.innerHTML = `<div class="ag-pop-h">${esc(t('Próximas'))}</div><div class="agr-prox-l"><span class="spinner"></span></div>`;
    UI().popover(btn, n, { lado: 'bottom', alinear: 'end', clase: 'ag-pop' });
    let xs = [];
    try { xs = (await C.api('/api/rutinas/proximas?n=20')).proximas || []; } catch (_) {}
    const l = n.querySelector('.agr-prox-l');
    l.innerHTML = xs.length ? xs.map((p) => `<button class="row row--2l agr-prox-it" type="button" data-id="${esc(p.agente_id)}">
        <span class="agr-prox-av">${C.avatar({ id: p.agente_id, color: p.color, forma: p.forma }, 22, 'idle', true)}</span>
        <span class="row__text"><span class="row__title" data-i18n-skip>${esc(p.nombre)}</span><span class="row__meta" data-i18n-skip>${esc(p.agente)} · ${esc(p.cuando || '')}</span></span>
        <span class="row__meta">${esc(P.relativo(p.proxima, Date.now(), t))}</span></button>`).join('')
      : `<p class="agr-vacio">${esc(t('Nada programado.'))}</p>`;
    l.addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (b) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); C.irA(Number(b.dataset.id)); }
    });
  }

  // ── La hoja de una rutina ───────────────────────────────────────
  const DISPARADORES = [['horario', 'Horario'], ['una_vez', 'Una vez'], ['correo', 'Correo'], ['pagina', 'Página'], ['webhook', 'URL']];
  const PRESETS = [['dia', 'Cada día'], ['habiles', 'Días hábiles'], ['semana', 'Cada semana'], ['minutos', 'Cada N minutos'], ['horas', 'Cada N horas'], ['personalizado', 'Personalizado']];
  const ACCIONES = [['avisar', 'Solo avisarme'], ['agente', 'Que lo procese'], ['si_importa', 'Solo si es importante']];

  function _zonas() {
    try { return Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []; } catch (_) { return []; }
  }

  async function hoja(det, r, opts) {
    if (!UI().dialogo || !det) return;
    const o = opts || {};
    const d = await cargar(det.id);
    const f = R.formDe(r, { disparador: o.disparador, zona: (d && d.zona) || '', ahora: Date.now() });
    if (f.disparador === 'correo') await conexiones();
    if (!f.conexion_id && D.conexiones && D.conexiones.length) f.conexion_id = D.conexiones[0].id;
    const editar = !!r;
    const st = { abierto: !editar, cuando: r ? r.cuando : '', previa: null, error: '', sucio: false };
    const nodo = document.createElement('div');
    nodo.className = 'agr-hoja';

    const segDisparador = () => `<div class="seg agr-disp" role="radiogroup" aria-label="${esc(t('Qué la dispara'))}">${DISPARADORES.map(([k, n]) => `<button type="button" role="radio" data-h="disp" data-v="${k}" aria-checked="${f.disparador === k}">${esc(t(n))}</button>`).join('')}</div>`;
    const seg = (campo, opciones) => `<div class="seg" role="radiogroup">${opciones.map(([k, n]) => `<button type="button" role="radio" data-h="seg" data-campo="${campo}" data-v="${k}" aria-checked="${f[campo] === k}">${esc(t(n))}</button>`).join('')}</div>`;
    const check = (campo, texto) => `<label class="agr-check"><input type="checkbox" class="check" data-campo="${campo}" ${f[campo] ? 'checked' : ''}><span>${esc(t(texto))}</span></label>`;
    const zona = () => `<label class="field agr-zona"><span class="field__label">${esc(t('Zona horaria'))}</span><input class="input" data-campo="zona" list="agr-zonas" value="${esc(f.zona)}" placeholder="UTC" spellcheck="false" data-i18n-skip></label>`;

    const editorHtml = () => {
      const p = f.preset;
      switch (f.disparador) {
        case 'horario': return `
          <div class="agr-fila2"><label class="field"><span class="field__label">${esc(t('Repetir'))}</span><select class="input" data-campo="preset.modo">${PRESETS.map(([k, n]) => `<option value="${k}"${p.modo === k ? ' selected' : ''}>${esc(t(n))}</option>`).join('')}</select></label>
            ${['dia', 'habiles', 'semana'].includes(p.modo) ? `<label class="field"><span class="field__label">${esc(t('A las'))}</span><input class="input" type="time" data-campo="preset.hora" value="${esc(p.hora)}"></label>` : ''}
            ${['minutos', 'horas'].includes(p.modo) ? `<label class="field"><span class="field__label">${esc(p.modo === 'minutos' ? t('Cada (minutos)') : t('Cada (horas)'))}</span><input class="input" type="number" min="${p.modo === 'minutos' ? R.MIN_MINUTOS : 1}" max="${p.modo === 'minutos' ? 59 : 23}" data-campo="preset.cada" value="${esc(p.cada)}"></label>` : ''}</div>
          ${p.modo === 'semana' ? `<div class="agr-dias" role="group" aria-label="${esc(t('Días'))}">${R.DIAS.map(([n, l]) => `<button type="button" class="agr-dia" data-h="dia" data-v="${n}" aria-pressed="${(p.dias || []).includes(n)}">${esc(t(l))}</button>`).join('')}</div>` : ''}
          ${p.modo === 'personalizado' ? `<label class="field"><span class="field__label">${esc(t('Cron'))}</span><input class="input input--mono" data-campo="preset.cron" value="${esc(p.cron)}" placeholder="0 8 * * 1-5" spellcheck="false" data-i18n-skip><span class="field__hint">${esc(t('minuto hora día mes día-de-la-semana. «0 8 * * 1-5» es a las 8:00 los días hábiles.'))}</span></label>` : ''}
          ${zona()}`;
        case 'una_vez': return `
          <div class="agr-fila2"><label class="field"><span class="field__label">${esc(t('Día'))}</span><input class="input" type="date" data-campo="fecha" value="${esc(f.fecha)}"></label>
            <label class="field"><span class="field__label">${esc(t('Hora'))}</span><input class="input" type="time" data-campo="hora" value="${esc(f.hora)}"></label></div>${zona()}`;
        case 'webhook': return `
          <p class="agr-nota">${esc(t('Se crea una dirección propia: cuando algo la llama (un script, n8n, un git hook), el agente corre con lo que le mandaron. Sólo funciona donde se llega a Jarvis; GitHub necesita un túnel.'))}</p>
          ${check('confiar', 'Puede actuar sin preguntar en esta rutina')}`;
        case 'correo': {
          const cons = D.conexiones || [];
          const con = cons.find((c) => c.id === f.conexion_id);
          return `
          <div class="field"><span class="field__label">${esc(t('Qué correo'))}</span><div class="agr-con">
            <select class="input" data-campo="conexion_id">${cons.map((c) => `<option value="${esc(c.id)}"${c.id === f.conexion_id ? ' selected' : ''} data-i18n-skip>${esc(c.nombre)} (${esc(c.direccion)})${c.estado === 'ok' ? '' : ' · ' + esc(t('revisar'))}</option>`).join('')}
              ${cons.length ? '' : `<option value="">${esc(t('Ninguno conectado todavía'))}</option>`}</select>
            <button class="btn" type="button" data-h="conectar">${ic('plus', 14)}${esc(t('Conectar un correo'))}</button></div></div>
          <div class="field"><span class="field__label">${esc(t('Cuando llegue algo nuevo'))}</span>${seg('accion', ACCIONES)}</div>
          <div class="agr-fila2"><label class="field"><span class="field__label">${esc(t('Solo de'))}</span><input class="input" data-campo="solo_de" value="${esc(f.solo_de)}" placeholder="ana@x.com, @cliente.com" spellcheck="false" data-i18n-skip></label>
            <label class="field"><span class="field__label">${esc(t('Nunca de'))}</span><input class="input" data-campo="nunca_de" value="${esc(f.nunca_de)}" placeholder="@promos.com" spellcheck="false" data-i18n-skip></label></div>
          <div class="agr-checks">${check('ignorar_masivos', 'Ignorar newsletters y envíos masivos')}${check('ignorar_leidos', 'Ignorar los que ya leíste')}
            ${con && con.proveedor === 'gmail' ? check('solo_principal', 'Solo la pestaña Principal (Gmail)') : ''}${f.accion !== 'avisar' ? check('confiar', 'Puede actuar sin preguntar en esta rutina') : ''}</div>`;
        }
        case 'pagina': return `
          <label class="field"><span class="field__label">${esc(t('Página'))}</span><input class="input" type="url" data-campo="url" value="${esc(f.url)}" placeholder="https://tienda.example.com/producto" spellcheck="false" data-i18n-skip></label>
          <div class="field"><span class="field__label">${esc(t('Qué mirar'))}</span>${seg('que_mirar', [['texto', 'El texto'], ['numero', 'Un número'], ['existe', 'Si aparece algo']])}</div>
          ${f.que_mirar === 'existe' ? `<label class="field"><span class="field__label">${esc(t('Texto que tiene que aparecer'))}</span><input class="input" data-campo="buscar" value="${esc(f.buscar)}" placeholder="${esc(t('hay stock'))}" data-i18n-skip></label>` : ''}
          <div class="agr-fila2"><label class="field"><span class="field__label">${esc(t('Parte de la página (opcional)'))}</span><input class="input input--mono" data-campo="selector" value="${esc(f.selector)}" placeholder="#precio" spellcheck="false" data-i18n-skip></label>
            <label class="field"><span class="field__label">${esc(t('Revisar cada (minutos)'))}</span><input class="input" type="number" min="5" max="1440" data-campo="intervalo_min" value="${esc(f.intervalo_min)}"></label></div>
          <div class="field"><span class="field__label">${esc(t('Cuando cambie'))}</span>${seg('accion', ACCIONES)}</div>
          ${f.accion !== 'avisar' ? check('confiar', 'Puede actuar sin preguntar en esta rutina') : ''}`;
        default: return '';
      }
    };

    const cuandoTxt = () => {
      if (st.previa && st.previa.valido) return (st.previa.cuando_i18n || {})[lang()] || st.cuando;
      if (f.disparador === 'webhook') return t('Cuando se llama su URL');
      if (f.disparador === 'correo') { const c = (D.conexiones || []).find((x) => x.id === f.conexion_id); return c ? fill(t('Correos nuevos en {x}'), { x: c.direccion }) : t('Correos nuevos'); }
      if (f.disparador === 'pagina') return f.url ? fill(t('Cambios en {x}'), { x: P.host(f.url) }) : t('Cambios en una página');
      return st.cuando || '';
    };
    const previaHtml = () => {
      if (!['horario', 'una_vez'].includes(f.disparador)) return '';
      const p = st.previa;
      if (!p) return '';
      if (!p.valido) return `<p class="agr-previa err" data-i18n-skip>${esc(p.error || t('Ese horario no es válido.'))}</p>`;
      const xs = ((p.proximas_texto || {})[lang()] || (p.proximas_texto || {}).es || []).slice(0, f.disparador === 'una_vez' ? 1 : 3);
      return xs.length ? `<p class="agr-previa" data-i18n-skip>${esc(t('Próximas:'))} ${xs.map(esc).join(' · ')}</p>` : '';
    };

    const pintar = () => {
      const foco = document.activeElement && nodo.contains(document.activeElement) ? document.activeElement.dataset.campo : null;
      nodo.innerHTML = `
        <input class="agr-nombre" data-campo="nombre" value="${esc(f.nombre)}" maxlength="80" placeholder="${esc(f.disparador === 'correo' ? t('Correo del trabajo') : f.disparador === 'pagina' ? t('Precio de la bici') : t('Resumen diario'))}" aria-label="${esc(t('Nombre'))}" data-i18n-skip ${editar ? '' : 'autofocus'}>
        ${f.accion === 'avisar' && P.esVigilancia(f) ? '' : `<label class="field"><span class="field__label">${esc(t('Qué hace'))}</span><textarea class="textarea" data-campo="prompt" rows="3" placeholder="${esc(f.disparador === 'correo' ? t('Leé el correo y, si es de un cliente, armá una respuesta.') : t('Revisá mis pendientes y mandame un resumen corto.'))}" data-i18n-skip>${esc(f.prompt)}</textarea></label>`}
        <div class="agr-cuando">
          <div class="agr-cuando-h"><span class="field__label">${esc(P.esVigilancia(f) ? t('Qué vigila') : t('Cuándo corre'))}</span>${editar ? `<button class="link" type="button" data-h="editar">${esc(st.abierto ? t('Listo') : t('Editar'))}</button>` : ''}</div>
          <p class="agr-cuando-txt" data-i18n-skip>${esc(cuandoTxt())}</p>
          <div class="agr-ed"${st.abierto ? '' : ' hidden'}>${editar ? '' : segDisparador()}${editorHtml()}${previaHtml()}</div>
        </div>
        <p class="field__error agr-err" role="alert"${st.error ? '' : ' hidden'}>${esc(st.error)}</p>
        <datalist id="agr-zonas">${_zonas().map((z) => `<option value="${esc(z)}">`).join('')}</datalist>`;
      if (foco) { const el = nodo.querySelector(`[data-campo="${CSS.escape(foco)}"]`); if (el) { el.focus(); if (el.setSelectionRange && el.type === 'text') { const n = el.value.length; el.setSelectionRange(n, n); } } }
    };

    let _debPrevia = null;
    const previa = () => {
      clearTimeout(_debPrevia);
      if (!['horario', 'una_vez'].includes(f.disparador)) { st.previa = null; return; }
      _debPrevia = setTimeout(async () => {
        const body = f.disparador === 'horario' ? { cron: R.cronDe(f.preset) } : { en: `${f.fecha}T${f.hora}` };
        if (f.zona) body.zona = f.zona;
        if (!body.cron && !body.en) { st.previa = { valido: false, error: t('Completá cuándo corre.') }; _refrescarPrevia(); return; }
        try { st.previa = await C.api('/api/rutinas/vista-previa', { method: 'POST', body }); } catch (e) { st.previa = { valido: false, error: e.message }; }
        _refrescarPrevia();
      }, 250);
    };
    const _refrescarPrevia = () => {
      const txt = nodo.querySelector('.agr-cuando-txt');
      if (txt) txt.textContent = cuandoTxt();
      const viejo = nodo.querySelector('.agr-previa');
      const html = previaHtml();
      if (viejo) viejo.outerHTML = html || '<span hidden class="agr-previa"></span>';
      else if (html) nodo.querySelector('.agr-ed').insertAdjacentHTML('beforeend', html);
    };

    const setCampo = (campo, v) => {
      st.sucio = true;
      if (campo.startsWith('preset.')) f.preset[campo.slice(7)] = v; else f[campo] = v;
    };

    nodo.addEventListener('input', (e) => {
      const el = e.target;
      const campo = el.dataset.campo;
      if (!campo) return;
      setCampo(campo, el.type === 'checkbox' ? el.checked : el.value);
      if (campo === 'nombre' || campo === 'prompt' || campo === 'solo_de' || campo === 'nunca_de' || campo === 'buscar' || campo === 'selector') return;
      if (campo === 'url') { const tx = nodo.querySelector('.agr-cuando-txt'); if (tx) tx.textContent = cuandoTxt(); return; }
      previa();
    });
    nodo.addEventListener('change', (e) => {
      const el = e.target;
      const campo = el.dataset.campo;
      if (!campo) return;
      setCampo(campo, el.type === 'checkbox' ? el.checked : el.value);
      if (campo === 'preset.modo' || campo === 'conexion_id') { pintar(); previa(); }
    });
    nodo.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-h]');
      if (!b) return;
      const h = b.dataset.h;
      if (h === 'editar') { st.abierto = !st.abierto; pintar(); if (st.abierto) previa(); return; }
      if (h === 'disp') {
        f.disparador = b.dataset.v;
        f.accion = P.esVigilancia(f) ? (['avisar', 'agente', 'si_importa'].includes(f.accion) && f.accion !== 'agente' ? f.accion : 'avisar') : 'agente';
        if (f.disparador === 'correo') await conexiones();
        if (!f.conexion_id && D.conexiones && D.conexiones.length) f.conexion_id = D.conexiones[0].id;
        st.previa = null; pintar(); previa(); return;
      }
      if (h === 'seg') { f[b.dataset.campo] = b.dataset.v; st.sucio = true; pintar(); return; }
      if (h === 'dia') {
        const n = Number(b.dataset.v);
        const ds = new Set(f.preset.dias || []);
        if (ds.has(n)) ds.delete(n); else ds.add(n);
        f.preset.dias = [...ds];
        b.setAttribute('aria-pressed', ds.has(n) ? 'true' : 'false');
        st.sucio = true; previa(); return;
      }
      if (h === 'conectar') {
        const c = await conectarCorreo('gmail');
        if (c) { f.conexion_id = c.id; pintar(); }
      }
    });

    pintar();
    if (st.abierto) previa();

    const acciones = [];
    if (editar) acciones.push({ texto: t('Eliminar'), valor: 'eliminar', act: 'eliminar', peligro: true });
    acciones.push({ texto: t('Probar'), valor: 'probar', act: 'probar' });
    acciones.push({ texto: editar ? t('Guardar') : t('Crear'), valor: 'guardar', primaria: true });

    let guardando = false;
    const guardar = async (despues) => {
      if (guardando) return null;
      const c = R.cuerpo(f, { editar, t });
      if (c.error) { st.error = c.error; _mostrarError(); return null; }
      guardando = true;
      _ocupado(true);
      try {
        let res;
        if (editar) res = await C.api(`/api/rutinas/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: c.cuerpo });
        else res = await C.api(`/api/bots/${det.id}/rutinas`, { method: 'POST', body: c.cuerpo });
        _actualizarLocal(res);
        st.sucio = false;
        _cerrar();
        C.repintar();
        if (!editar && res.webhook_url) _mostrarUrl(res.webhook_url, false);
        if (despues) await despues(res);
        return res;
      } catch (e) {
        st.error = e.message;
        _mostrarError();
        return null;
      } finally { guardando = false; _ocupado(false); }
    };
    const _mostrarError = () => { const el = nodo.querySelector('.agr-err'); if (el) { el.textContent = st.error; el.hidden = !st.error; } };
    const _caja = () => nodo.closest('.dialog');
    const _ocupado = (on) => { const bt = _caja() && _caja().querySelector('.dialog__footer .btn--primary'); if (bt) bt.setAttribute('aria-busy', on ? 'true' : 'false'); };
    const _cerrar = () => { const x = _caja() && _caja().querySelector('.dialog__close'); if (x) x.click(); };

    UI().dialogo({
      titulo: editar ? (P.esVigilancia(r) ? t('Vigilancia') : t('Rutina')) : fill(t(o.disparador === 'correo' ? 'Nueva vigilancia para {x}' : 'Nueva rutina para {x}'), { x: det.nombre }),
      cuerpo: nodo, ancho: 'md', clase: 'agr-dlg', acciones,
      alAceptar: () => { guardar(); return undefined; },
    });
    // «Probar» y «Eliminar» no cierran por su cuenta: se interceptan antes que ui.dialogo.
    const caja = _caja();
    if (caja) {
      caja.addEventListener('click', async (e) => {
        const b = e.target.closest('.dialog__footer [data-act]');
        if (!b) return;
        e.stopPropagation();
        if (b.dataset.act === 'probar') {
          if (!editar || st.sucio) await guardar((res) => ejecutar(res.id));
          else { _cerrar(); ejecutar(r.id); }
        } else if (b.dataset.act === 'eliminar') { _cerrar(); _eliminar(r); }
      }, true);
    }
  }

  // ── Historial (y hallazgos de una vigilancia) ───────────────────
  async function historial(r) {
    if (!UI().dialogo) return;
    const n = document.createElement('div');
    n.className = 'agr-hist';
    n.innerHTML = '<span class="spinner"></span>';
    D.historial = { rid: r.id, nodo: n };
    const pintar = async () => {
      let ej = [], ha = [];
      try { ej = (await C.api(`/api/rutinas/${encodeURIComponent(r.id)}/ejecuciones?n=20`)).ejecuciones || []; } catch (_) {}
      if (P.esVigilancia(r)) { try { ha = (await C.api(`/api/rutinas/${encodeURIComponent(r.id)}/hallazgos?n=20`)).hallazgos || []; } catch (_) {} }
      const fecha = (iso) => { const v = Date.parse(iso); return Number.isNaN(v) ? '' : new Date(v).toLocaleString(lang() === 'en' ? 'en-US' : 'es-AR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); };
      let h = '';
      if (P.esVigilancia(r)) {
        h += `<h3 class="group-title">${esc(t('Hallazgos'))}</h3>`;
        h += ha.length ? `<div class="group">${ha.map((x) => `<div class="group-row"><div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(R.lineaHallazgo(x, t))}</span>
            <span class="group-row__desc" data-i18n-skip>${esc(fecha(x.ts))}${x.resumen && x.resumen.fragmento ? ' · ' + esc(P.recorte(x.resumen.fragmento, 120)) : ''}</span></div></div>`).join('')}</div>`
          : `<p class="agr-vacio">${esc(t('Todavía no encontró nada nuevo.'))}</p>`;
      }
      h += `<h3 class="group-title">${esc(t('Corridas'))}</h3>`;
      h += ej.length ? `<div class="group">${ej.map((x) => {
        const s = P.estadoCorrida(x.estado, t);
        const punto = s.punto === 'spin' ? '<span class="spinner"></span>' : `<span class="dot dot--${s.punto === 'off' ? 'info agr-off' : s.punto}"></span>`;
        const dur = R.duracion(x);
        return `<div class="group-row agr-corrida">${punto}<div class="group-row__text"><span class="group-row__label">${esc(s.texto)}<span class="agr-meta"> · ${esc(fecha(x.inicio))}${dur ? ' · ' + esc(dur) : ''}</span></span>
          ${x.detalle ? `<span class="group-row__desc" data-i18n-skip>${esc(x.detalle)}</span>` : ''}</div>
          ${x.entrada_id || x.mensaje_id ? `<div class="group-row__control"><button class="link" type="button" data-ver="${esc(x.mensaje_id || x.entrada_id)}">${esc(t('Ver en el chat'))}</button></div>` : ''}</div>`;
      }).join('')}</div>` : `<p class="agr-vacio">${esc(t('Todavía no corrió.'))}</p>`;
      n.innerHTML = h;
    };
    n.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ver]');
      if (!b) return;
      const x = n.closest('.dialog') && n.closest('.dialog').querySelector('.dialog__close');
      if (x) x.click();
      C.verMensaje(Number(b.dataset.ver));
    });
    D.historial.pintar = pintar;
    pintar();
    await UI().dialogo({ titulo: fill(t('Historial de «{x}»'), { x: r.nombre }), cuerpo: n, ancho: 'md', clase: 'agr-dlg' });
    D.historial = null;
  }

  // ── Conectar un correo ──────────────────────────────────────────
  async function conectarCorreo(provId, cid) {
    if (!UI().dialogo) return null;
    const provs = await proveedores();
    let con = null;
    if (cid) { try { con = await C.api(`/api/correo/conexiones/${encodeURIComponent(cid)}`); } catch (e) { C.toast(e.message, 'error'); return null; } }
    const f = {
      proveedor: con ? con.proveedor : (provs.find((p) => p.id === provId) ? provId : 'gmail'),
      nombre: con ? con.nombre : '', direccion: con ? con.direccion : '', clave: '',
      usuario: con ? (con.usuario !== con.direccion ? con.usuario : '') : '',
      servidor: con ? con.servidor || '' : '', puerto: con ? con.puerto || '' : '', seguridad: con ? con.seguridad || 'tls' : 'tls',
    };
    const st = { prueba: null, error: '' };
    const nodo = document.createElement('div');
    nodo.className = 'agr-correo';
    const prov = () => provs.find((p) => p.id === f.proveedor) || {};
    const pintar = () => {
      const p = prov();
      const manual = f.proveedor === 'imap' || f.proveedor === 'proton_bridge';
      const ayuda = (p.ayuda || {})[lang()] || (p.ayuda || {}).es || '';
      nodo.innerHTML = `
        <div class="agr-provs" role="radiogroup" aria-label="${esc(t('Proveedor'))}">${provs.map((x) => `<button type="button" role="radio" data-c="prov" data-v="${esc(x.id)}" aria-checked="${x.id === f.proveedor}" ${con ? 'disabled' : ''} data-i18n-skip>${esc(x.nombre)}</button>`).join('')}</div>
        ${ayuda ? `<p class="agr-nota" data-i18n-skip>${esc(ayuda)}${p.url_clave ? ` <a class="link" href="${esc(p.url_clave)}" target="_blank" rel="noopener noreferrer">${esc(t('Crear la contraseña de aplicación'))} ↗</a>` : ''}</p>` : ''}
        ${p.soportado === false ? '' : `
        <div class="agr-fila2"><label class="field"><span class="field__label">${esc(t('Dirección'))}</span><input class="input" type="email" data-campo="direccion" value="${esc(f.direccion)}" placeholder="ana@gmail.com" autocomplete="off" spellcheck="false" data-i18n-skip></label>
          <label class="field"><span class="field__label">${esc(t('Contraseña de aplicación'))}</span><input class="input" type="password" data-campo="clave" value="" autocomplete="new-password" placeholder="${esc(con && con.tiene_clave ? fill(t('{x} · vacía = no cambiarla'), { x: con.clave_pista || '••••' }) : '')}" data-i18n-skip></label></div>
        ${manual ? `<div class="agr-fila3"><label class="field"><span class="field__label">${esc(t('Servidor IMAP'))}</span><input class="input input--mono" data-campo="servidor" value="${esc(f.servidor || p.servidor || '')}" placeholder="imap.ejemplo.com" spellcheck="false" data-i18n-skip></label>
          <label class="field"><span class="field__label">${esc(t('Puerto'))}</span><input class="input" type="number" data-campo="puerto" value="${esc(f.puerto || p.puerto || 993)}"></label>
          <div class="field"><span class="field__label">${esc(t('Cifrado'))}</span><div class="seg" role="radiogroup">${[['tls', 'TLS'], ['starttls', 'STARTTLS']].map(([k, n]) => `<button type="button" role="radio" data-c="seg" data-v="${k}" aria-checked="${(f.seguridad || p.seguridad) === k}">${n}</button>`).join('')}</div></div></div>
          <label class="field"><span class="field__label">${esc(t('Usuario (si no es la dirección)'))}</span><input class="input" data-campo="usuario" value="${esc(f.usuario)}" autocomplete="off" spellcheck="false" data-i18n-skip></label>` : ''}
        <label class="field"><span class="field__label">${esc(t('Nombre'))}</span><input class="input" data-campo="nombre" value="${esc(f.nombre)}" placeholder="${esc(fill(t('{x} personal'), { x: p.nombre || '' }))}" data-i18n-skip></label>
        <p class="agr-prueba${st.prueba ? (st.prueba.ok ? ' ok' : ' err') : ''}" role="status"${st.prueba ? '' : ' hidden'} data-i18n-skip>${st.prueba ? esc(st.prueba.ok ? fill(t('Conectado: {n} mensajes en {x}.'), { n: st.prueba.mensajes, x: st.prueba.carpeta || 'INBOX' }) : st.prueba.detalle || t('No se pudo conectar.')) : ''}</p>
        <p class="field__error" role="alert"${st.error ? '' : ' hidden'} data-i18n-skip>${esc(st.error)}</p>`}
        ${D.privacidad ? `<p class="agr-priv">${ic('info', 14)}<span data-i18n-skip>${esc(D.privacidad[lang()] || D.privacidad.es || '')}</span></p>` : ''}`;
    };
    const cuerpo = () => {
      const b = { proveedor: f.proveedor, direccion: f.direccion.trim(), clave: f.clave, nombre: f.nombre.trim() || fill(t('{x} personal'), { x: prov().nombre || '' }) };
      if (f.usuario.trim()) b.usuario = f.usuario.trim();
      if (f.proveedor === 'imap' || f.proveedor === 'proton_bridge') {
        b.servidor = (f.servidor || prov().servidor || '').trim();
        b.puerto = Number(f.puerto || prov().puerto || 993);
        b.seguridad = f.seguridad || prov().seguridad || 'tls';
      }
      if (con && !b.clave) delete b.clave;
      return b;
    };
    nodo.addEventListener('input', (e) => { const c = e.target.dataset.campo; if (c) f[c] = e.target.value; });
    nodo.addEventListener('click', (e) => {
      const b = e.target.closest('[data-c]');
      if (!b) return;
      if (b.dataset.c === 'prov') { f.proveedor = b.dataset.v; st.prueba = null; st.error = ''; pintar(); }
      else if (b.dataset.c === 'seg') { f.seguridad = b.dataset.v; pintar(); }
    });
    pintar();
    let resultado = null;
    const _caja = () => nodo.closest('.dialog');
    const _cerrar = () => { const x = _caja() && _caja().querySelector('.dialog__close'); if (x) x.click(); };
    const ocupado = (sel, on) => { const bt = _caja() && _caja().querySelector(sel); if (bt) bt.setAttribute('aria-busy', on ? 'true' : 'false'); };
    const guardar = async () => {
      if (prov().soportado === false) return;
      st.error = '';
      ocupado('.dialog__footer .btn--primary', true);
      try {
        resultado = con ? await C.api(`/api/correo/conexiones/${encodeURIComponent(con.id)}`, { method: 'PATCH', body: cuerpo() })
          : await C.api('/api/correo/conexiones', { method: 'POST', body: cuerpo() });
        if (con) { try { await C.api(`/api/correo/conexiones/${encodeURIComponent(con.id)}/probar`, { method: 'POST' }); } catch (_) {} }
        await conexiones(true);
        C.toast(t('Correo conectado.'), 'success', 2500);
        _cerrar();
        C.repintar();
      } catch (e) {
        st.error = e.message; pintar();
      } finally { ocupado('.dialog__footer .btn--primary', false); }
    };
    const probar = async () => {
      if (prov().soportado === false) return;
      ocupado('[data-act="probar"]', true);
      try {
        st.prueba = con && !f.clave ? await C.api(`/api/correo/conexiones/${encodeURIComponent(con.id)}/probar`, { method: 'POST' })
          : await C.api('/api/correo/conexiones/probar', { method: 'POST', body: cuerpo() });
      } catch (e) { st.prueba = { ok: false, detalle: e.message }; }
      ocupado('[data-act="probar"]', false);
      pintar();
    };
    const prom = UI().dialogo({
      titulo: con ? t('Correo conectado') : t('Conectar un correo'), cuerpo: nodo, ancho: 'md', clase: 'agr-dlg',
      acciones: [{ texto: t('Probar conexión'), valor: 'probar', act: 'probar' }, { texto: t('Cancelar'), valor: null }, { texto: con ? t('Guardar') : t('Conectar'), valor: 'ok', primaria: true }],
      alAceptar: () => { guardar(); return undefined; },
    });
    const caja = _caja();
    if (caja) caja.addEventListener('click', (e) => {
      const b = e.target.closest('.dialog__footer [data-act="probar"]');
      if (b) { e.stopPropagation(); probar(); }
    }, true);
    await prom;
    return resultado;
  }

  async function listaCorreos() {
    if (!UI().dialogo) return;
    const n = document.createElement('div');
    n.className = 'agr-hist';
    const pintar = async () => {
      const cs = await conexiones(true);
      const fecha = (iso) => (iso ? P.relativo(iso, Date.now(), t) : t('nunca'));
      n.innerHTML = cs.length ? `<div class="group">${cs.map((c) => `<div class="group-row">
          <span class="dot dot--${c.estado === 'ok' ? 'run' : c.estado === 'error' ? 'err' : 'work'}"></span>
          <div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(c.nombre)} · ${esc(c.direccion)}</span>
            <span class="group-row__desc" data-i18n-skip>${esc(c.estado === 'ok' ? fill(t('Revisado {x}'), { x: fecha(c.ultimo_chequeo) }) : c.detalle || c.estado)}${(c.rutinas || []).length ? ' · ' + esc(fill(t('{n} vigilancias'), { n: c.rutinas.length })) : ''}</span></div>
          <div class="group-row__control"><button class="btn btn--sm" type="button" data-c="probar" data-id="${esc(c.id)}">${esc(t('Probar'))}</button>
            <button class="btn btn--sm" type="button" data-c="editar" data-id="${esc(c.id)}">${esc(t('Editar'))}</button>
            <button class="btn btn--ghost btn--sm" type="button" data-c="quitar" data-id="${esc(c.id)}">${esc(t('Quitar'))}</button></div></div>`).join('')}</div>`
        : `<p class="agr-vacio">${esc(t('Ningún correo conectado.'))}</p>`;
    };
    n.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-c]');
      if (!b) return;
      const id = b.dataset.id;
      if (b.dataset.c === 'probar') {
        b.setAttribute('aria-busy', 'true');
        try { const r = await C.api(`/api/correo/conexiones/${encodeURIComponent(id)}/probar`, { method: 'POST' }); C.toast(r.ok ? fill(t('Conectado: {n} mensajes en {x}.'), { n: r.mensajes, x: r.carpeta || 'INBOX' }) : (r.detalle || t('No se pudo conectar.')), r.ok ? 'success' : 'error'); }
        catch (err) { C.toast(err.message, 'error'); }
        pintar();
      } else if (b.dataset.c === 'editar') { await conectarCorreo(null, id); pintar(); }
      else if (b.dataset.c === 'quitar') {
        try { await C.api(`/api/correo/conexiones/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
        catch (err) {
          if (err.status !== 409) { C.toast(err.message, 'error'); return; }
          const rs = ((err.datos || {}).rutinas || []).map((x) => x.nombre).join(', ');
          if (!(await global.confirmar(fill(t('La usan: {x}. Esas vigilancias se pausan.'), { x: rs }), { titulo: t('¿Quitar el correo?'), confirmText: t('Quitar'), peligro: true }))) return;
          try { await C.api(`/api/correo/conexiones/${encodeURIComponent(id)}?forzar=1`, { method: 'DELETE' }); } catch (e2) { C.toast(e2.message, 'error'); return; }
        }
        pintar(); C.repintar();
      }
    });
    await pintar();
    UI().dialogo({ titulo: t('Correos conectados'), cuerpo: n, ancho: 'md', clase: 'agr-dlg',
      acciones: [{ texto: t('Conectar otro'), valor: 'otro' }, { texto: t('Listo'), valor: null, primaria: true }] })
      .then((v) => { if (v === 'otro') conectarCorreo('gmail'); });
  }

  // ── Eventos del WS → ¿cambió algo que se ve? ────────────────────
  async function evento(d) {
    if (!d) return false;
    if (d.type === 'conexion_estado') {
      if (D.conexiones) { const c = D.conexiones.find((x) => x.id === d.id); if (c) { c.estado = d.estado; c.detalle = d.detalle; } }
      const aids = Object.keys(D.por).filter((k) => (D.por[k].rutinas || []).some((r) => r.conexion && r.conexion.id === d.id));
      for (const k of aids) await cargar(Number(k), true);
      return aids.length > 0;
    }
    const aid = d.agente_id;
    if (aid == null) return false;
    if (D.historial && D.historial.rid === d.rutina_id && D.historial.pintar) D.historial.pintar();
    if (!D.por[aid]) return false;
    await cargar(aid, true);
    return true;
  }

  global.JarvisAgentesRutinas = {
    init, cargar, datos, conexiones, htmlActividad, htmlTarjetaCreada, accion, hoja, historial,
    ejecutar, silenciar, conectarCorreo, listaCorreos, evento, revisarSilencios,
  };
})(typeof window !== 'undefined' ? window : globalThis);
