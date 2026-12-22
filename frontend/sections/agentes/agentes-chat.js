// JARVIS — the conversation with an agent (window.JarvisAgentesChat). It shares the look of the
// terminals' Chat (sections/composer/conversacion.css, .cnv-*): the person's bubble, the agent's
// Markdown and one quiet line for the work; here is only what an agent has besides: automations,
// notices of the server (mail, pages, «Acción necesaria») and the tasks it handed to terminals.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const { esc, fill } = P;
  const MD = (s) => global.JarvisMarkdown.html(s);
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const ic = (n, px) => (global.icon ? global.icon(n, px || 14) : '');
  const RUT = () => global.JarvisAgentesRutinas;

  let C = null;
  let tr = null, col = null;               // the scroll area and its reading column
  const abiertos = new Set();              // the work the person opened, by key
  let enVivo = false;                      // …and the one of the running turn

  function init(ctx) { C = ctx; }

  function montar(host) {
    abiertos.clear(); enVivo = false;
    tr = host;
    tr.classList.add('cnv');
    tr.innerHTML = '<div class="cnv-col"></div>';
    col = tr.firstElementChild;
    tr.addEventListener('scroll', () => { if (tr.scrollTop < 150) _masViejos(); });
    tr.addEventListener('click', (e) => {
      const b = e.target.closest('.cnv-trabajo');
      if (!b) return;
      const k = b.dataset.key;
      if (k === 'vivo') { enVivo = !enVivo; vivo(); return; }
      if (abiertos.has(k)) abiertos.delete(k); else abiertos.add(k);
      b.setAttribute('aria-expanded', String(abiertos.has(k)));
      b.nextElementSibling.hidden = !abiertos.has(k);
    });
    // Hidden or resized, it comes back at the end.
    let habia = 0;
    new ResizeObserver(() => { const h = tr.clientHeight; if (h && (!habia || pegado)) alFinal(); habia = h; }).observe(tr);
    tr.addEventListener('scroll', () => { pegado = _cerca(); });
  }
  let pegado = true;
  const _cerca = () => tr.scrollHeight - tr.scrollTop - tr.clientHeight < 80;
  function alFinal() { if (tr) { tr.scrollTop = tr.scrollHeight; pegado = true; } }

  // Long conversations: the server sends the last ones; reaching the top asks for more.
  let cargando = false;
  async function _masViejos() {
    const a = C.det();
    if (!a || cargando || a._sinMas) return;
    const ms = a.mensajes || [];
    const primero = Math.min(...ms.map((m) => m.id));
    if (!Number.isFinite(primero)) { a._sinMas = true; return; }
    cargando = true;
    try {
      const viejos = (await C.api(`/api/bots/${a.id}/mensajes?antes=${primero}&n=${C.PAGINA_CHAT}`)).mensajes || [];
      if (C.det() !== a) return;
      if (viejos.length < C.PAGINA_CHAT) a._sinMas = true;
      const ids = new Set((a.mensajes || []).map((m) => m.id));
      a.mensajes = viejos.filter((m) => !ids.has(m.id)).concat(a.mensajes || []);
      const abajo = tr.scrollHeight - tr.scrollTop;
      pegado = false;
      pintar();
      tr.scrollTop = tr.scrollHeight - abajo;
    } catch (_) { /* no server: tried again on the next scroll */ } finally { cargando = false; }
  }

  function pintar(abajo) {
    const a = C.det();
    if (!a || !col || !tr.isConnected) return;
    const seguir = abajo || pegado;
    const its = P.items(a.mensajes || [], Date.now(), t, { ocultar: (a.cola || []).map((c) => c.id) });
    if (!its.length && !a.turno && a.estado_vivo !== 'trabajando') {
      col.innerHTML = `<div class="empty-state"><p class="empty-state__title" data-i18n-skip>${esc(fill(t('{x} está listo'), { x: a.nombre }))}</p>
        <p class="empty-state__desc">${esc(t('Pedile algo. Mientras trabaja podés mirarlo en «Computadora».'))}</p></div>`;
      return;
    }
    col.innerHTML = its.map(_htmlItem).join('') + '<div class="agv-vivo"></div>';
    vivo();
    if (seguir) alFinal();
  }

  function _htmlItem(it) {
    switch (it.tipo) {
      case 'hora': return `<div class="agv-hora">${esc(it.texto)}</div>`;
      case 'yo': return `<div class="cnv-persona" data-mid="${it.id}" data-i18n-skip>${esc(it.texto)}</div>`;
      case 'pedido': return `<div class="cnv-persona" data-mid="${it.id}" data-i18n-skip><small>${esc(fill(t('Pedido de {x}'), { x: it.de }))}</small>${esc(it.texto)}</div>`;
      case 'agente': return `<div class="cnv-ia md" data-mid="${it.id}" data-i18n-skip>${MD(it.texto)}</div>`
        + (it.recibo && it.recibo.acciones ? `<button class="agv-recibo" type="button" data-a="recibo" data-turno="${esc(it.recibo.turno)}">${esc(t('Ver qué hizo'))}</button>` : '');
      case 'pasos': return _htmlPasos(it);
      case 'pedido-hecho': return _linea('message', `${esc(t('Le pidió a'))} <button class="link" type="button" data-a="sel" data-id="${esc(it.a_id)}" data-i18n-skip>${esc(it.a)}</button>: <span data-i18n-skip>${esc(P.recorte(it.texto, 120))}</span>`);
      case 'aviso': return _htmlAviso(it);
      case 'rutina': return _htmlRutina(it);
      case 'tarjeta': return _htmlTarjeta(it);
      default: return '';
    }
  }

  const _linea = (icono, html, clase) => `<div class="cnv-aviso${clase || ''}">${ic(icono)}<span>${html}</span></div>`;

  // What to do about an error, when there is something to do.
  function _htmlAviso(it) {
    const link = (a, txt) => ` <button class="link" type="button" data-a="${a}">${esc(t(txt))}</button>`;
    const accion = it.codigo === 'limite' || it.codigo === 'login' ? link('cuentas', 'Abrir Cuentas') : it.codigo === 'no_instalado' ? link('instalar', 'Instalar') : '';
    const mas = it.detalle ? `<details class="agv-det"><summary>${esc(t('Ver el error original'))}</summary><pre data-i18n-skip>${esc(it.detalle)}</pre></details>` : '';
    return it.error ? _linea('alert', `<span data-i18n-skip>${esc(it.texto)}</span>${accion}${mas}`, ' cnv-aviso--err') : `<div class="cnv-aviso"><span>${esc(it.texto)}</span></div>`;
  }

  // ── The work: one line; open, a row per step ────────────────────
  function _htmlPaso(p) {
    const det = /^\[\d+\]$/.test(p.detalle || '') ? '' : p.detalle;       // an element's number says nothing to anyone
    const que = p.tipo === 'comando' ? `<code data-i18n-skip>${esc(p.detalle || '')}</code>` : `<span>${esc(t(p.titulo))}</span>${det ? `<span class="agv-paso-d" data-i18n-skip>${esc(det)}</span>` : ''}`;
    const est = p.estado === 'corriendo' ? '<span class="spinner"></span>' : p.estado === 'error' ? `<span class="agv-paso-e err">${esc(t('Falló'))}</span>` : p.estado === 'denegado' ? `<span class="agv-paso-e">${esc(t('No lo permitiste'))}</span>` : '';
    if (!p.resumen) return `<div class="cnv-paso">${que}${est}</div>`;
    return `<details class="agv-paso"><summary class="cnv-paso">${que}${est}</summary><pre data-i18n-skip>${esc(p.resumen)}</pre></details>`;
  }
  function _htmlPasos(it) {
    const si = abiertos.has(it.key), r = it.resumen;
    return `<button class="cnv-trabajo" type="button" data-key="${esc(it.key)}" aria-expanded="${si}"><span data-i18n-skip>${esc([r.texto, r.fallosTxt, r.dura].filter(Boolean).join(' · '))}</span></button>
      <div class="cnv-pasos"${si ? '' : ' hidden'}>${it.pasos.filter((p) => p.tipo !== 'plan').map(_htmlPaso).join('')}</div>`;
  }

  // The running turn. Its parts are painted apart: each second only the time changes.
  function vivo() {
    const a = C.det(), el = col?.querySelector('.agv-vivo');
    if (!el || !a) return;
    const turno = a.turno || (a.estado_vivo === 'trabajando' ? { inicio: a._desde || Date.now() / 1000, pasos: [] } : null);
    if (!turno) { if (el.firstChild) el.innerHTML = ''; return; }
    if (!el.firstChild) el.innerHTML = '<div class="cnv-ia md" data-i18n-skip></div><div class="cnv-ia md" data-i18n-skip></div><div class="agv-ahora"></div>';
    const [dicho, llega, ahora] = el.children;
    const pasos = (turno.pasos || []).filter((p) => p.tipo !== 'plan');
    _poner(dicho, turno.texto || '', MD);
    _poner(llega, turno.vivo || '', MD);
    // Asking for permission is said by the question over the box: here, only that its hands are held.
    const pide = (a.aprobaciones || []).length > 0;
    const linea = pide ? '' : a.espera_control
      ? `<div class="cnv-aviso cnv-aviso--wait"><span>${esc(P.esperaControl(a.espera_control, t))}</span> <button class="btn btn--sm" type="button" data-a="devolver-control">${esc(t('Devolver'))}</button></div>`
      : `<button class="cnv-trabajo" type="button" data-key="vivo" aria-expanded="${enVivo}"><span class="spinner"></span><span data-i18n-skip>${esc(P.etiquetaVivo(turno, t))}</span><span class="agv-seg"></span></button>
        <div class="cnv-pasos"${enVivo && pasos.length ? '' : ' hidden'}>${enVivo ? pasos.map(_htmlPaso).join('') : ''}</div>`;
    _poner(ahora, linea, (x) => x);
    const seg = ahora.querySelector('.agv-seg'), cuanto = P.transcurrido(turno, Date.now());
    if (seg && seg.textContent !== cuanto) seg.textContent = cuanto;
    if (pegado) tr.scrollTop = tr.scrollHeight;
  }
  function _poner(el, texto, html) {
    if (el._de === texto) return;
    el._de = texto;
    el.innerHTML = texto ? html(texto) : '';
    el.hidden = !texto;
  }

  // ── Automations and notices ─────────────────────────────────────
  const ICONO = { reloj: 'clock', sobre: 'mail', globo: 'globe', enlace: 'link' };
  function _htmlRutina(it) {
    if (it.sub === 'rutina_creada') return RUT()?.htmlCreada(it, C.det()) || '';
    const m = P.marcaRutina(it, t);
    const accion = m.accion === 'ejecutar' && it.meta?.rutina_id
      ? ` <button class="link" type="button" data-a="rut-ejecutar" data-rid="${esc(it.meta.rutina_id)}">${esc(t('Ejecutar ahora'))}</button>` : '';
    return `<div class="cnv-aviso" data-mid="${it.id}">${ic(ICONO[m.icono] || 'clock')}<span><span data-i18n-skip>${esc(m.texto)}</span>${accion}</span></div>`;
  }

  // A notice with something to do: a title, what it is about and its buttons. No box around it.
  function _nota(o) {
    return `<div class="agv-nota${o.clase || ''}" data-mid="${o.id}"><p class="agv-nota-t">${ic(o.icono)}<b data-i18n-skip>${esc(o.titulo)}</b>${o.meta ? `<span data-i18n-skip>${esc(o.meta)}</span>` : ''}</p>${o.cuerpo || ''}
      ${(o.botones || []).length ? `<div class="agv-nota-b">${o.botones.join('')}</div>` : ''}</div>`;
  }
  const _btn = (txt, a, datos, clase) => `<button class="btn btn--sm${clase || ''}" type="button" data-a="${a}"${Object.entries(datos || {}).map(([k, v]) => ` data-${k}="${esc(v == null ? '' : v)}"`).join('')}>${esc(txt)}</button>`;

  function _htmlTarjeta(it) {
    const me = it.meta || {};
    const callar = me.rutina_id ? _btn(t('Silenciar 1 h'), 'silenciar', { rid: me.rutina_id }, ' btn--ghost') : '';
    const prueba = (x) => [x, me.prueba ? t('prueba') : ''].filter(Boolean).join(' · ');
    switch (it.sub) {
      case 'correo': {
        const c = P.tarjetaCorreo(me, t);
        return _nota({ id: it.id, icono: 'mail', titulo: c.titulo, meta: prueba(me.direccion || me.rutina),
          cuerpo: `<ul data-i18n-skip>${c.items.map((x) => `<li><b>${esc(x.de)}</b> ${esc(x.asunto)}${x.hora ? ` · ${esc(x.hora)}` : ''}</li>`).join('')}${c.mas ? `<li>${esc(fill(t('y {n} más'), { n: c.mas }))}</li>` : ''}</ul>`,
          botones: [_btn(t('Resumir'), 'resumir', { rutina: me.rutina }), callar] });
      }
      case 'pagina': {
        const c = P.tarjetaPagina(me, t);
        const lin = c.lineas.map((l) => (l.tipo === 'numero' ? `<li>${esc(l.antes)} → <b>${esc(l.ahora)}</b></li>`
          : `<li class="${l.tipo}">${l.tipo === 'mas' ? '+ ' : l.tipo === 'menos' ? '− ' : ''}${esc(P.recorte(l.texto, 160))}</li>`)).join('');
        return _nota({ id: it.id, icono: 'globe', titulo: c.titulo, meta: prueba(me.rutina), cuerpo: `<ul data-i18n-skip>${lin}</ul>`,
          botones: [c.url ? _btn(t('Abrir la página'), 'abrir-url', { url: c.url }) : '', callar] });
      }
      case 'accion_necesaria': return _htmlAccion(it);
      case 'aprobacion_expirada': return _linea('clock', `<span data-i18n-skip>${esc(fill(t('No respondiste a tiempo: {x}'), { x: t(me.titulo || '') || it.texto }))}</span>`);
      case 'delegacion': return _htmlDelegacion(it);
      default: return '';
    }
  }

  function _htmlAccion(it) {
    const me = it.meta || {};
    const c = P.tarjetaAccion(me, it.texto, t);
    if (c.resuelta) return _linea('check', `<span data-i18n-skip>${esc(c.titulo)}</span> · ${esc(t('Resuelto'))}`);
    const B = {
      tomar: () => _btn(t('Hacerlo yo en su computadora'), 'acc-tomar'),
      aceptar: () => _btn(t('Aceptar'), 'acc-dialogo', { v: 'aceptar' }), cancelar: () => _btn(t('Cancelar'), 'acc-dialogo', { v: 'cancelar' }),
      arreglar: () => _btn(t('Escribir la contraseña'), 'correo-editar', { cid: me.conexion_id }),
      reanudar: () => _btn(t('Prenderla de nuevo'), 'rut-activa', { rid: me.rutina_id, v: 1 }),
      proveedores: () => _btn(t('Conectar un correo'), 'correo-conectar'),
    };
    const dlg = c.dialogo?.mensaje ? `<p data-i18n-skip>«${esc(c.dialogo.mensaje)}»</p>` : '';
    return _nota({ id: it.id, clase: ' agv-nota--wait', icono: 'alert', titulo: c.titulo, cuerpo: `${c.detalle ? `<p data-i18n-skip>${esc(c.detalle)}</p>` : ''}${dlg}`, botones: c.acciones.map((x) => B[x]()) });
  }

  function _htmlDelegacion(it) {
    const me = it.meta || {}, st = P.estadoDelegacion(me, t);
    const commits = (me.commits || []).slice(0, 5);
    return `<button class="row row--2l agv-deleg" type="button" data-mid="${it.id}" data-a="deleg-ir" data-pid="${esc(me.project_id)}" data-tid="${esc(me.terminal_id)}" data-tip="${esc(t('Ir a la terminal'))}">
      ${global.cliLogo ? global.cliLogo(me.cli || 'claude', 16) : ic('terminal', 16)}
      <span class="row__text"><span class="row__title" data-i18n-skip>${esc(fill(t('Le pasó la tarea a {x}'), { x: me.terminal || '' }))}</span><span class="row__meta" data-i18n-skip>${esc([me.proyecto, me.motivo].filter(Boolean).join(' · '))}</span></span>
      ${st.punto === 'spin' ? '<span class="spinner"></span>' : ''}<span class="row__meta">${esc(st.texto)}</span></button>
      ${commits.length ? `<ul class="agv-commits" data-i18n-skip>${commits.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}`;
  }

  function irAMensaje(mid) {
    const el = col?.querySelector(`[data-mid="${CSS.escape(String(mid))}"]`);
    if (!el) return;
    pegado = false;
    el.scrollIntoView({ block: 'center' });
    el.classList.remove('agv-destello'); void el.offsetWidth; el.classList.add('agv-destello');
  }

  global.JarvisAgentesChat = { init, montar, pintar, vivo, alFinal, irAMensaje };
})(typeof window !== 'undefined' ? window : globalThis);
