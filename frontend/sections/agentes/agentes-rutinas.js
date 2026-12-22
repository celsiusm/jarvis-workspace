// JARVIS — Las automatizaciones de un agente (sección «Agentes», window.JarvisAgentesRutinas).
//
// Lo que hace solo. Para la persona es UNA cosa: *cuándo* (a una hora · llega un correo ·
// cambia una página · llaman a una URL) y *qué hace*. Atrás son las rutinas
// (core/rutinas.py) y las vigilancias (core/vigilancias.py, que miran sin gastar tokens).
//   · htmlSeccion(): la lista del panel (cuándo, última vez, interruptor, ⋯)
//   · hoja(): el diálogo para crear y editar, con la frase de lo que va a pasar
//   · el historial, los correos conectados y su asistente (la contraseña de aplicación
//     nunca vuelve a mostrarse) y la tarjeta del chat cuando la crea el agente.
// API: /api/bots/{id}/rutinas, /api/rutinas/*, /api/correo/*. Lógica pura en
// agentes-rutinas-pure.js.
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

  // ── Panel: «Automatizaciones» ───────────────────────────────────
  // Una sola lista: a una hora, un correo, una página o una URL. Cada fila se lee sola:
  // cuándo corre, cómo le fue la última vez (y dónde verlo) y si está prendida.
  function _fila(r) {
    const pista = P.pistaRutina(r, Date.now(), t);
    const icono = ICONO[P.ICONO_DISPARADOR[r.disparador]] || ICONO.reloj;
    const ult = R.ultima(r, Date.now(), t);
    return `<div class="agd-fila agd-rut${r.activa ? '' : ' off'}" data-rid="${esc(r.id)}">
      <span class="agd-ic">${icono}</span>
      <div class="agd-ft"><button class="agd-rut-b" type="button" data-a="rut-editar" data-rid="${esc(r.id)}" data-i18n-skip><b>${esc(r.nombre)}</b><i class="${pista.nivel}">${esc(pista.texto)}</i></button>
        ${ult ? `<span class="agd-ult${ult.nivel ? ' ' + ult.nivel : ''}" data-i18n-skip>${esc(ult.texto)}${ult.mensaje ? ` · <button class="link" type="button" data-a="rut-ver" data-mid="${esc(ult.mensaje)}">${esc(t('Ver'))}</button>` : ''}</span>` : ''}</div>
      <input type="checkbox" class="switch" role="switch" data-a="rut-sw" data-rid="${esc(r.id)}" ${r.activa ? 'checked' : ''} aria-label="${esc(t('Activa'))}">
      <button class="btn-icon btn-icon--sm" type="button" data-a="rut-menu" data-rid="${esc(r.id)}" aria-label="${esc(t('Más'))}" data-tip="${esc(t('Más'))}">${ic('dots-h', 14)}</button>
    </div>`;
  }

  function htmlSeccion(a) {
    const d = D.por[a.id];
    const cab = `<div class="agd-t"><h3>${esc(t('Automatizaciones'))}</h3><button class="btn-icon btn-icon--sm" type="button" data-a="rut-nueva" aria-label="${esc(t('Nueva automatización'))}" data-tip="${esc(t('Nueva automatización'))}">${ic('plus', 14)}</button></div>`;
    if (!d) return `${cab}<div class="agd-cargando"><span class="spinner"></span></div>`;
    if (d.rutinas.length) return cab + d.rutinas.map(_fila).join('');
    return `${cab}<button class="agd-fila" type="button" data-a="rut-nueva"><span class="agd-ic">${ICONO.reloj}</span><span class="agd-ft"><b>${esc(t('Que haga algo solo'))}</b><i>${esc(t('A una hora, o cuando llega un correo o cambia una página'))}</i></span></button>`;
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
        <span class="agv-card-t"><span class="agv-card-k">${esc(t('Creó una automatización'))}</span><b data-i18n-skip>${esc((r && r.nombre) || me.rutina || '')}</b>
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
      case 'rut-ver': C.verMensaje(Number(b.dataset.mid)); break;
      case 'rut-editar': { const r = _rutina(rid) || await _traer(rid); if (r && det) hoja(det, r); break; }
      case 'rut-sw': await _activa(rid, b.checked); break;
      case 'rut-activa': await _activa(rid, b.dataset.v === '1'); break;
      case 'rut-menu': _menu(b, det, rid); break;
      case 'rut-ejecutar': await ejecutar(rid); break;
      case 'silenciar': await silenciar(rid); break;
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
      { label: t('Probar ahora'), icon: 'play', onSelect: () => ejecutar(rid) },
      { label: t('Editar'), icon: 'edit', onSelect: () => hoja(det, r) },
      { label: t('Historial'), icon: 'history', onSelect: () => historial(r) },
    ];
    if (r.disparador === 'webhook') items.push({ label: t('Nueva URL'), icon: 'refresh', onSelect: () => _nuevaUrl(r) });
    items.push('-', { label: t('Eliminar'), icon: 'trash', danger: true, onSelect: () => _eliminar(r) });
    UI().menu(btn, items, { lado: 'bottom', alinear: 'end' });
  }

  async function _eliminar(r) {
    const ok = await global.confirmar(fill(t('Se borra «{x}» y su historial.'), { x: r.nombre }), { titulo: t('¿Eliminar la automatización?'), confirmText: t('Eliminar'), peligro: true });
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
    UI().dialogo({ titulo: t('La URL que la dispara'), cuerpo: n, ancho: 'md', acciones: [{ texto: t('Listo'), valor: 'ok', primaria: true }] });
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

  // ── Una automatización: cuándo y qué hace ───────────────────────
  const CUANDO = [['hora', 'A una hora', 'reloj'], ['correo', 'Cuando llega un correo', 'sobre'], ['pagina', 'Cuando cambia una página', 'globo'], ['webhook', 'Cuando llaman a una URL', 'enlace']];
  const PRESETS = [['dia', 'Todos los días'], ['habiles', 'Días hábiles'], ['semana', 'Algunos días'], ['una_vez', 'Una sola vez'], ['horas', 'Cada tantas horas'], ['minutos', 'Cada tantos minutos'], ['personalizado', 'Con un cron']];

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
    const st = { previa: null, error: '', sucio: false, mas: false };
    const nodo = document.createElement('div');
    nodo.className = 'agr-hoja';
    const familia = () => (['horario', 'una_vez'].includes(f.disparador) ? 'hora' : f.disparador);
    const vigila = () => P.esVigilancia(f);

    const campo = (nombre, k, extra) => `<label class="field"><span class="field__label">${esc(t(nombre))}</span><input class="input${extra && extra.mono ? ' input--mono' : ''}" type="${(extra && extra.tipo) || 'text'}" data-campo="${k}" value="${esc(k.startsWith('preset.') ? f.preset[k.slice(7)] : f[k])}" ${(extra && extra.at) || ''} spellcheck="false" data-i18n-skip></label>`;
    const check = (k, texto) => `<label class="agr-check"><input type="checkbox" class="check" data-campo="${k}" ${f[k] ? 'checked' : ''}><span>${esc(t(texto))}</span></label>`;
    const seg = (k, ops) => `<div class="seg" role="radiogroup">${ops.map(([v, n]) => `<button type="button" role="radio" data-h="seg" data-campo="${k}" data-v="${v}" aria-checked="${f[k] === v}">${esc(t(n))}</button>`).join('')}</div>`;

    const cuandoHtml = () => {
      const p = f.preset;
      const modo = f.disparador === 'una_vez' ? 'una_vez' : p.modo;
      switch (familia()) {
        case 'hora': return `
          <div class="agr-fila2"><label class="field"><span class="field__label">${esc(t('Repetir'))}</span><select class="input" data-campo="modo"${editar ? ' data-editar' : ''}>${PRESETS.filter(([k]) => !editar || (k === 'una_vez') === (f.disparador === 'una_vez')).map(([k, n]) => `<option value="${k}"${modo === k ? ' selected' : ''}>${esc(t(n))}</option>`).join('')}</select></label>
            ${['dia', 'habiles', 'semana'].includes(modo) ? campo('A las', 'preset.hora', { tipo: 'time' }) : ''}
            ${modo === 'minutos' || modo === 'horas' ? campo(modo === 'minutos' ? 'Minutos' : 'Horas', 'preset.cada', { tipo: 'number', at: `min="${modo === 'minutos' ? R.MIN_MINUTOS : 1}" max="${modo === 'minutos' ? 59 : 23}"` }) : ''}
            ${modo === 'una_vez' ? campo('Día', 'fecha', { tipo: 'date' }) : ''}
            ${modo === 'personalizado' ? campo('Cron', 'preset.cron', { mono: true, at: 'placeholder="0 8 * * 1-5"' }) : ''}</div>
          ${modo === 'una_vez' ? `<div class="agr-fila2">${campo('A las', 'hora', { tipo: 'time' })}</div>` : ''}
          ${modo === 'semana' ? `<div class="agr-dias" role="group" aria-label="${esc(t('Días'))}">${R.DIAS.map(([n, l]) => `<button type="button" class="btn btn--sm" data-h="dia" data-v="${n}" aria-pressed="${(p.dias || []).includes(n)}">${esc(t(l))}</button>`).join('')}</div>` : ''}`;
        case 'correo': {
          const cons = D.conexiones || [];
          return cons.length ? `<div class="agr-fila2"><label class="field"><span class="field__label">${esc(t('Qué correo'))}</span><select class="input" data-campo="conexion_id">${cons.map((c) => `<option value="${esc(c.id)}"${c.id === f.conexion_id ? ' selected' : ''} data-i18n-skip>${esc(c.direccion)}${c.estado === 'ok' ? '' : ' · ' + esc(t('revisar'))}</option>`).join('')}</select></label>
              ${campo('Solo de (opcional)', 'solo_de', { at: 'placeholder="ana@x.com, @cliente.com"' })}</div>
            <button class="link" type="button" data-h="correos">${esc(t('Mis correos conectados'))}</button>`
            : `<div class="agr-vacio-c"><p>${esc(t('Primero conectá el correo que tiene que mirar.'))}</p><button class="btn" type="button" data-h="conectar">${ic('plus', 14)}${esc(t('Conectar un correo'))}</button></div>`;
        }
        case 'pagina': return `
          ${campo('Dirección de la página', 'url', { tipo: 'url', at: 'placeholder="https://tienda.example.com/producto"' })}
          <div class="field"><span class="field__label">${esc(t('Qué mirar'))}</span>${seg('que_mirar', [['texto', 'Cualquier cambio'], ['numero', 'Un precio o un número'], ['existe', 'Si aparece un texto']])}</div>
          ${f.que_mirar === 'existe' ? campo('El texto', 'buscar', { at: `placeholder="${esc(t('hay stock'))}"` }) : ''}`;
        default: return `<p class="agr-nota">${esc(t(editar ? 'Corre cuando algo llama a su dirección. Si la perdiste, pedí una nueva desde «Más».' : 'Al crearla te doy una dirección. Cuando un script, n8n o un git hook la llama, corre con lo que le mandaron.'))}</p>`;
      }
    };
    const queHtml = () => `
      ${vigila() ? `<select class="input" data-campo="accion" aria-label="${esc(t('Qué hace'))}">${[['avisar', 'Me avisa en el chat'], ['si_importa', 'Me avisa sólo si importa'], ['agente', 'Lo resuelve {x}']].map(([k, n]) => `<option value="${k}"${f.accion === k ? ' selected' : ''}>${esc(fill(t(n), { x: det.nombre }))}</option>`).join('')}</select>` : ''}
      ${vigila() && f.accion === 'avisar' ? '' : `<textarea class="textarea" data-campo="prompt" rows="3" aria-label="${esc(t('Qué hace'))}" placeholder="${esc(f.accion === 'si_importa' ? t('Qué te importa: un cliente que se queja, una factura que vence…') : f.disparador === 'correo' ? t('Leé el correo y, si es de un cliente, armá una respuesta.') : t('Revisá mis pendientes y mandame un resumen corto.'))}" data-i18n-skip>${esc(f.prompt)}</textarea>`}`;
    const masHtml = () => `
      ${campo('Nombre', 'nombre', { at: `maxlength="80" placeholder="${esc(R.nombreSugerido(f, t))}"` })}
      ${familia() === 'hora' ? campo('Zona horaria', 'zona', { at: 'list="agr-zonas" placeholder="UTC"' }) : ''}
      ${f.disparador === 'correo' ? campo('Nunca de', 'nunca_de', { at: 'placeholder="@promos.com"' }) + check('ignorar_masivos', 'Ignorar newsletters y envíos masivos') + check('ignorar_leidos', 'Ignorar los que ya leíste')
        + (((D.conexiones || []).find((c) => c.id === f.conexion_id) || {}).proveedor === 'gmail' ? check('solo_principal', 'Solo la pestaña Principal (Gmail)') : '') : ''}
      ${f.disparador === 'pagina' ? `<div class="agr-fila2">${campo('Revisar cada (minutos)', 'intervalo_min', { tipo: 'number', at: 'min="5" max="1440"' })}${campo('Sólo esta parte (selector CSS)', 'selector', { mono: true, at: 'placeholder="#precio"' })}</div>` : ''}
      ${f.disparador !== 'horario' && f.disparador !== 'una_vez' && !(vigila() && f.accion === 'avisar') ? check('confiar', 'Puede actuar sin preguntar, aunque el pedido venga de afuera') : ''}`;

    const cuandoTxt = () => {
      if (familia() === 'hora') return (st.previa && st.previa.valido && (st.previa.cuando_i18n || {})[lang()]) || (r && r.cuando) || '';
      if (f.disparador === 'webhook') return t('Cuando llaman a su URL');
      if (f.disparador === 'correo') return f.solo_de.trim() ? fill(t('Cuando llega un correo de {x}'), { x: f.solo_de.trim() }) : t('Cuando llega un correo');
      return f.url ? fill(t('Cuando cambia {x}'), { x: P.host(f.url) }) : '';
    };
    // La frase completa: así se entiende qué va a pasar antes de guardar.
    const fraseHtml = () => {
      const p = st.previa;
      if (familia() === 'hora' && p && !p.valido) return `<span class="err">${esc(p.error || t('Ese horario no es válido.'))}</span>`;
      const c = cuandoTxt();
      if (!c) return '';
      const que = vigila() && f.accion === 'avisar' ? t('te avisa en el chat') : vigila() && f.accion === 'si_importa' ? t('lo mira y te avisa sólo si importa') : f.prompt.trim() ? `«${P.recorte(f.prompt, 90)}»` : '…';
      const xs = familia() === 'hora' && p ? ((p.proximas_texto || {})[lang()] || (p.proximas_texto || {}).es || []).slice(0, 1) : [];
      return `<b>${esc(c)}</b> → ${esc(det.nombre)}: ${esc(que)}${xs.length ? `<br>${esc(fill(t('La próxima: {x}'), { x: xs[0] }))}` : ''}`;
    };
    const refrescar = () => { const el = nodo.querySelector('.agr-frase'); if (el) { const h = fraseHtml(); el.innerHTML = h; el.hidden = !h; } };

    const pintar = () => {
      const act = document.activeElement;
      const foco = act && nodo.contains(act) ? act.dataset.campo : null;
      nodo.innerHTML = `
        <section><h3>${esc(t('Cuándo'))}</h3>
          ${editar ? '' : `<div class="agr-cuando4" role="radiogroup" aria-label="${esc(t('Cuándo'))}">${CUANDO.map(([k, n, i]) => `<button type="button" role="radio" data-h="cuando" data-v="${k}" aria-checked="${familia() === k}">${ICONO[i]}<span>${esc(t(n))}</span></button>`).join('')}</div>`}
          ${cuandoHtml()}</section>
        <section><h3>${esc(t('Qué hace'))}</h3>${queHtml()}</section>
        <p class="agr-frase" data-i18n-skip></p>
        <details class="agr-mas"${st.mas ? ' open' : ''}><summary>${ICONO.chev}${esc(t('Más opciones'))}</summary><div>${masHtml()}</div></details>
        <p class="field__error agr-err" role="alert"${st.error ? '' : ' hidden'}>${esc(st.error)}</p>
        <datalist id="agr-zonas">${_zonas().map((z) => `<option value="${esc(z)}">`).join('')}</datalist>`;
      refrescar();
      nodo.querySelector('.agr-mas').addEventListener('toggle', (e) => { st.mas = e.target.open; });
      if (foco) { const el = nodo.querySelector(`[data-campo="${CSS.escape(foco)}"]`); if (el) { el.focus(); if (el.setSelectionRange && el.type === 'text') { const n = el.value.length; el.setSelectionRange(n, n); } } }
    };

    let _debPrevia = null;
    const previa = () => {
      clearTimeout(_debPrevia);
      if (familia() !== 'hora') { st.previa = null; refrescar(); return; }
      _debPrevia = setTimeout(async () => {
        const body = f.disparador === 'horario' ? { cron: R.cronDe(f.preset) } : { en: `${f.fecha}T${f.hora}` };
        if (f.zona) body.zona = f.zona;
        if (!body.cron && !body.en) st.previa = { valido: false, error: t('Completá cuándo corre.') };
        else { try { st.previa = await C.api('/api/rutinas/vista-previa', { method: 'POST', body }); } catch (e) { st.previa = { valido: false, error: e.message }; } }
        refrescar();
      }, 200);
    };
    const poner = (k, v) => {
      st.sucio = true;
      if (st.error) { st.error = ''; _mostrarError(); }
      if (k === 'modo') { f.disparador = v === 'una_vez' ? 'una_vez' : 'horario'; if (v !== 'una_vez') f.preset.modo = v; }
      else if (k.startsWith('preset.')) f.preset[k.slice(7)] = v; else f[k] = v;
    };
    nodo.addEventListener('input', (e) => {
      const k = e.target.dataset.campo;
      if (!k || e.target.tagName === 'SELECT') return;
      poner(k, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
      if (['fecha', 'hora', 'zona'].includes(k) || k.startsWith('preset.')) previa(); else refrescar();
    });
    nodo.addEventListener('change', (e) => {
      const k = e.target.dataset.campo;
      if (!k || e.target.tagName !== 'SELECT') return;
      poner(k, e.target.value);
      pintar();
      previa();
    });
    nodo.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-h]');
      if (!b) return;
      const h = b.dataset.h;
      if (h === 'cuando') {
        f.disparador = b.dataset.v === 'hora' ? 'horario' : b.dataset.v;
        f.accion = vigila() ? 'avisar' : 'agente';
        if (f.disparador === 'correo') await conexiones();
        if (!f.conexion_id && D.conexiones && D.conexiones.length) f.conexion_id = D.conexiones[0].id;
        st.error = ''; st.previa = null; pintar(); previa();
      } else if (h === 'seg') { f[b.dataset.campo] = b.dataset.v; st.sucio = true; pintar(); }
      else if (h === 'dia') {
        const n = Number(b.dataset.v);
        const ds = new Set(f.preset.dias || []);
        if (ds.has(n)) ds.delete(n); else ds.add(n);
        f.preset.dias = [...ds];
        b.setAttribute('aria-pressed', ds.has(n) ? 'true' : 'false');
        st.sucio = true; previa();
      } else if (h === 'conectar') { const c = await conectarCorreo('gmail'); if (c) { f.conexion_id = c.id; pintar(); } }
      else if (h === 'correos') listaCorreos();
    });
    pintar();
    previa();

    let guardando = false;
    const guardar = async (despues) => {
      if (guardando) return null;
      if (!f.nombre.trim()) f.nombre = R.nombreSugerido(f, t);
      const c = R.cuerpo(f, { editar, t });
      if (c.error) { st.error = c.error; _mostrarError(); return null; }
      guardando = true;
      _ocupado(true);
      try {
        const res = editar ? await C.api(`/api/rutinas/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: c.cuerpo })
          : await C.api(`/api/bots/${det.id}/rutinas`, { method: 'POST', body: c.cuerpo });
        _actualizarLocal(res);
        st.sucio = false;
        _cerrar();
        C.repintar();
        if (!editar && res.webhook_url) _mostrarUrl(res.webhook_url, false);
        if (despues) await despues(res);
        return res;
      } catch (e) { st.error = e.message; _mostrarError(); return null; } finally { guardando = false; _ocupado(false); }
    };
    const _mostrarError = () => { const el = nodo.querySelector('.agr-err'); if (el) { el.textContent = st.error; el.hidden = !st.error; } };
    const _caja = () => nodo.closest('.dialog');
    const _ocupado = (on) => { const bt = _caja() && _caja().querySelector('.dialog__footer .btn--primary'); if (bt) bt.setAttribute('aria-busy', on ? 'true' : 'false'); };
    const _cerrar = () => { const x = _caja() && _caja().querySelector('.dialog__close'); if (x) x.click(); };

    const acciones = [];
    if (editar) acciones.push({ texto: t('Eliminar'), valor: 'eliminar', act: 'eliminar', peligro: true });
    acciones.push({ texto: t('Probar ahora'), valor: 'probar', act: 'probar' });
    acciones.push({ texto: editar ? t('Guardar') : t('Crear'), valor: 'guardar', primaria: true });
    UI().dialogo({ titulo: editar ? r.nombre : t('Nueva automatización'), cuerpo: nodo, ancho: 'md', clase: 'agr-dlg', acciones,
      alAceptar: () => { guardar(); return undefined; } });
    // «Probar ahora» y «Eliminar» no cierran por su cuenta: se interceptan antes que ui.dialogo.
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
        h += `<h3 class="group-title">${esc(t('Lo que encontró'))}</h3>`;
        h += ha.length ? `<div class="group">${ha.map((x) => `<div class="group-row"><div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(R.lineaHallazgo(x, t))}</span>
            <span class="group-row__desc" data-i18n-skip>${esc(fecha(x.ts))}${x.resumen && x.resumen.fragmento ? ' · ' + esc(P.recorte(x.resumen.fragmento, 120)) : ''}</span></div></div>`).join('')}</div>`
          : `<p class="agr-vacio">${esc(t('Todavía no encontró nada nuevo.'))}</p>`;
      }
      h += `<h3 class="group-title">${esc(t('Cada vez que corrió'))}</h3>`;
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
            <span class="group-row__desc" data-i18n-skip>${esc(c.estado === 'ok' ? fill(t('Revisado {x}'), { x: fecha(c.ultimo_chequeo) }) : c.detalle || c.estado)}${(c.rutinas || []).length ? ' · ' + esc(fill(t('{n} automatizaciones'), { n: c.rutinas.length })) : ''}</span></div>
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
          if (!(await global.confirmar(fill(t('La usan: {x}. Esas automatizaciones se pausan.'), { x: rs }), { titulo: t('¿Quitar el correo?'), confirmText: t('Quitar'), peligro: true }))) return;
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
    init, cargar, datos, conexiones, htmlSeccion, htmlTarjetaCreada, accion, hoja, historial,
    ejecutar, silenciar, conectarCorreo, listaCorreos, evento, revisarSilencios,
  };
})(typeof window !== 'undefined' ? window : globalThis);
