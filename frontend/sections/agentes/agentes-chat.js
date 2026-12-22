// JARVIS — the conversation with an agent (window.JarvisAgentesChat). Its look and its messages are
// the ones of the terminals' Chat (sections/composer/conversacion.css, JarvisConversacion.persona/.ia);
// here is what only an agent has: automations, notices of the server (mail, pages, «Acción necesaria»)
// and the tasks it handed to terminals. Only what changed is painted again: what you had selected or
// open stays.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const { esc, fill } = P;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const ic = (n, px) => (global.icon ? global.icon(n, px || 14) : '');
  const RUT = () => global.JarvisAgentesRutinas;
  const crearEl = (html) => { const d = document.createElement('template'); d.innerHTML = html.trim(); return d.content.firstElementChild; };
  const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

  let C = null;
  let tr = null, col = null;               // the scroll area and its reading column
  let turnos = new Map();                  // turn id → { el, bloques: Map(key → { firma, els }) }
  let ahora = null;                        // the running turn's elements
  let pegado = true;                       // reading the end: new things keep you there
  const abiertos = new Set();              // the work and the steps the person opened
  function init(ctx) { C = ctx; }

  function montar(host) {
    abiertos.clear(); turnos = new Map(); ahora = null; pegado = true;
    tr = host;
    tr.classList.add('cnv');
    tr.tabIndex = 0;
    tr.setAttribute('role', 'log');
    tr.innerHTML = '<div class="cnv-col"></div>';
    col = tr.firstElementChild;
    let medida = '';
    tr.addEventListener('scroll', () => {
      const m = `${tr.scrollHeight}|${tr.clientHeight}`;
      if (m === medida) pegado = tr.scrollHeight - tr.scrollTop - tr.clientHeight < 80;      // the person scrolled
      medida = m;                                                                            // …or something changed its size
      if (tr.scrollTop < 150) _masViejos();
    }, { passive: true });
    tr.addEventListener('click', (e) => {
      const b = e.target.closest('[data-abre]');
      if (!b) return;
      const k = b.dataset.abre;
      if (abiertos.has(k)) abiertos.delete(k); else abiertos.add(k);
      pegado = false;
      if (k === 'vivo' || k.startsWith('vivo:')) vivo(); else pintar();
      tr.querySelector(`[data-abre="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
    });
    // Whatever grows or shrinks (the view, an image, a turn measured late), the end stays in sight.
    const ro = new ResizeObserver(() => { if (pegado) alFinal(); });
    ro.observe(tr); ro.observe(col);
  }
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

  // Leaves in `padre` exactly `hijos`, touching only what moved.
  function _ordenar(padre, hijos) {
    const van = new Set(hijos);
    for (const x of [...padre.children]) if (!van.has(x)) x.remove();
    hijos.forEach((x, i) => { if (padre.children[i] !== x) padre.insertBefore(x, padre.children[i] || null); });
  }

  function pintar(abajo) {
    const a = C.det();
    if (!a || !tr?.isConnected) return;
    if (abajo) pegado = true;
    const its = P.items(a.mensajes || [], Date.now(), t, { ocultar: (a.cola || []).map((c) => c.id) });
    const grupos = P.turnos(its);
    const corre = _corre(a);
    if (!grupos.length && corre) grupos.push({ id: 'vivo', items: [] });
    if (!grupos.length) {
      turnos.clear();
      col.innerHTML = `<div class="empty-state"><p class="empty-state__title" data-i18n-skip>${esc(fill(t('{x} está listo'), { x: a.nombre }))}</p>
        <p class="empty-state__desc">${esc(t('Pedile algo. Mientras trabaja podés mirarlo en «Computadora».'))}</p></div>`;
      return;
    }
    const orden = [];
    grupos.forEach((g, i) => {
      let n = turnos.get(g.id);
      if (!n) { n = { el: crearEl('<section class="cnv-turno"></section>'), bloques: new Map() }; turnos.set(g.id, n); }
      const hijos = [], quedan = new Set();
      for (const it of g.items) {
        const firma = JSON.stringify([it, [...abiertos].filter((k) => k === it.key || k.startsWith(`${it.key}:`)), it.sub === 'rutina_creada' ? RUT()?.estadoDe(it.meta.rutina_id) : 0]);
        let x = n.bloques.get(it.key);
        if (!x || x.firma !== firma) { x = { firma, els: _bloque(it) }; n.bloques.set(it.key, x); }
        quedan.add(it.key);
        hijos.push(...x.els);
      }
      for (const k of n.bloques.keys()) if (!quedan.has(k)) n.bloques.delete(k);
      if (corre && i === grupos.length - 1) { ahora = ahora || crearEl('<div class="agv-vivo"><div></div><div></div><div class="agv-ahora"></div></div>'); hijos.push(ahora); }
      _ordenar(n.el, hijos);
      orden.push(n.el);
    });
    for (const [k, n] of turnos) if (!orden.includes(n.el)) turnos.delete(k);
    _ordenar(col, orden);
    if (corre) vivo(); else ahora = null;
    if (pegado) alFinal();
  }

  // The agent's text, as in the terminals' Chat; its paths are of ITS folder, so they aren't links.
  function _ia(md, ts) {
    const el = global.JarvisConversacion.ia({ md, ts });
    el.querySelectorAll('[data-ruta]').forEach((c) => c.removeAttribute('data-ruta'));
    return el;
  }

  function _bloque(it) {
    const conId = (el) => { if (it.id) el.dataset.mid = it.id; return el; };
    switch (it.tipo) {
      case 'dia': return [crearEl(`<div class="cnv-corte">${esc(it.texto)}</div>`)];
      case 'yo': return [conId(global.JarvisConversacion.persona({ texto: it.texto, ts: it.ts }))];
      case 'pedido': { const el = conId(global.JarvisConversacion.persona({ texto: it.texto, ts: it.ts })); el.prepend(crearEl(`<small>${esc(fill(t('Pedido de {x}'), { x: it.de }))}</small>`)); return [el]; }
      case 'agente': return [conId(_ia(it.texto, it.ts)), ...(it.recibo && it.recibo.acciones ? [crearEl(`<button class="cnv-trabajo" type="button" data-a="recibo" data-turno="${esc(it.recibo.turno)}">${ic('monitor')}<span>${esc(t('Ver qué hizo en su computadora'))}</span></button>`)] : [])];
      case 'pasos': return _pasos(it);
      default: { const h = _html(it); return h ? [crearEl(h)] : []; }
    }
  }
  function _html(it) {
    switch (it.tipo) {
      case 'pedido-hecho': return _linea('message', `${esc(t('Le pidió a'))} <button class="link" type="button" data-a="sel" data-id="${esc(it.a_id)}" data-i18n-skip>${esc(it.a)}</button>: <span data-i18n-skip>${esc(P.recorte(it.texto, 120))}</span>`);
      case 'aviso': return _htmlAviso(it);
      case 'rutina': return _htmlRutina(it);
      case 'tarjeta': return _htmlTarjeta(it);
      default: return '';
    }
  }

  const _linea = (icono, html, clase, mid) => `<div class="cnv-aviso agv-linea${clase || ''}"${mid ? ` data-mid="${mid}"` : ''}>${ic(icono)}<span>${html}</span></div>`;

  // What to do about an error, when there is something to do.
  function _htmlAviso(it) {
    const link = (a, txt) => ` <button class="link" type="button" data-a="${a}">${esc(t(txt))}</button>`;
    const accion = it.codigo === 'limite' || it.codigo === 'login' ? link('cuentas', 'Abrir Cuentas') : it.codigo === 'no_instalado' ? link('instalar', 'Instalar') : '';
    const mas = it.detalle && it.detalle !== it.texto ? `<details class="agv-det"><summary>${esc(t('Ver el error original'))}</summary><pre data-i18n-skip>${esc(it.detalle)}</pre></details>` : '';
    return it.error ? _linea('alert', `<span data-i18n-skip>${esc(it.texto)}</span>${accion}${mas}`, ' cnv-aviso--err') : `<div class="cnv-aviso">${esc(it.texto)}</div>`;
  }

  // ── The work: one line; open, a row per step ────────────────────
  function _paso(p, clave) {
    const det = /^\[\d+\]$/.test(p.detalle || '') ? '' : p.detalle;       // an element's number says nothing to anyone
    const est = p.estado === 'corriendo' ? '<span class="spinner"></span>' : p.estado === 'error' ? `<span class="cnv-fallo">${esc(t('Falló'))}</span>` : p.estado === 'denegado' ? `<span>${esc(t('No lo permitiste'))}</span>` : '';
    const si = abiertos.has(clave), tag = p.resumen ? 'button' : 'div';
    return `<div class="cnv-paso"><${tag} class="cnv-paso-l"${p.resumen ? ` type="button" data-abre="${esc(clave)}" aria-expanded="${si}"` : ''}><span>${esc(t(p.titulo))}</span>${det ? `<code data-i18n-skip>${esc(det)}</code>` : ''}${est}</${tag}>
      ${si ? `<pre class="cnv-salida agv-salida" tabindex="0" data-i18n-skip>${esc(p.resumen)}</pre>` : ''}</div>`;
  }
  const _lista = (pasos, clave) => `<div class="cnv-pasos">${pasos.map((p, i) => _paso(p, `${clave}:${p.id || i}`)).join('')}</div>`;
  function _pasos(it) {
    const si = abiertos.has(it.key), r = it.resumen;
    const linea = crearEl(`<button class="cnv-trabajo" type="button" data-abre="${esc(it.key)}" aria-expanded="${si}">${CHEV}<span data-i18n-skip>${esc([r.texto, r.fallosTxt].filter(Boolean).join(' · '))}</span><span class="cnv-ms">${esc(r.dura)}</span></button>`);
    return si ? [linea, crearEl(_lista(it.pasos.filter((p) => p.tipo !== 'plan'), it.key))] : [linea];
  }

  // The running turn: what it said, what it is saying and what it is doing. Each second only the time changes.
  const _corre = (a) => !!a.turno || a.estado_vivo === 'trabajando';
  function vivo() {
    const a = C.det();
    if (!a || !tr?.isConnected) return;
    if (_corre(a) !== !!ahora?.isConnected) { pintar(); return; }
    if (!ahora) return;
    const turno = a.turno || { inicio: a._desde || Date.now() / 1000, pasos: [] };
    const [dicho, llega, linea] = ahora.children;
    const pasos = (turno.pasos || []).filter((p) => p.tipo !== 'plan');
    const poner = (el, clave, hacer) => { if (el._de !== clave) { el._de = clave; el.replaceChildren(...hacer()); el.hidden = !el.firstChild; } };
    poner(dicho, turno.texto || '', () => (turno.texto ? [_ia(turno.texto)] : []));
    poner(llega, turno.vivo || '', () => (turno.vivo ? [_ia(turno.vivo)] : []));
    const si = abiertos.has('vivo') && pasos.length > 0;
    // Asking for permission is said by the question over the box, not here.
    const h = (a.aprobaciones || []).length ? '' : a.espera_control
      ? `<div class="cnv-aviso agv-linea agv-linea--wait"><span>${esc(P.esperaControl(a.espera_control, t))}</span><button class="btn btn--sm" type="button" data-a="devolver-control">${esc(t('Devolver'))}</button></div>`
      : `<${pasos.length ? 'button type="button" data-abre="vivo"' : 'div'} class="cnv-trabajo" ${pasos.length ? `aria-expanded="${si}"` : ''}><span class="spinner"></span><span data-i18n-skip>${esc(P.etiquetaVivo(turno, t))}</span><span class="cnv-ms"></span></${pasos.length ? 'button' : 'div'}>${si ? _lista(pasos, 'vivo') : ''}`;
    poner(linea, h, () => { const d = document.createElement('template'); d.innerHTML = h; return [...d.content.children]; });
    const ms = linea.querySelector('.cnv-ms'), cuanto = P.transcurrido(turno, Date.now());
    if (ms && ms.textContent !== cuanto) ms.textContent = cuanto;
  }

  // ── Automations and notices ─────────────────────────────────────
  const ICONO = { reloj: 'clock', sobre: 'mail', globo: 'globe', enlace: 'link' };
  function _htmlRutina(it) {
    if (it.sub === 'rutina_creada') return RUT()?.htmlCreada(it, C.det()) || '';
    const m = P.marcaRutina(it, t);
    const accion = m.accion === 'ejecutar' && it.meta?.rutina_id
      ? ` <button class="link" type="button" data-a="rut-ejecutar" data-rid="${esc(it.meta.rutina_id)}">${esc(t('Ejecutar ahora'))}</button>` : '';
    return _linea(ICONO[m.icono] || 'clock', `<span data-i18n-skip>${esc(m.texto)}</span>${accion}`, '', it.id);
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
    return `<div data-mid="${it.id}"><button class="row row--2l agv-deleg" type="button" data-a="deleg-ir" data-pid="${esc(me.project_id)}" data-tid="${esc(me.terminal_id)}" data-tip="${esc(t('Ir a la terminal'))}">
      ${global.cliLogo ? global.cliLogo(me.cli || 'claude', 16) : ic('terminal', 16)}
      <span class="row__text"><span class="row__title" data-i18n-skip>${esc(fill(t('Le pasó la tarea a {x}'), { x: me.terminal || '' }))}</span><span class="row__meta" data-i18n-skip>${esc([me.proyecto, me.motivo].filter(Boolean).join(' · '))}</span></span>
      ${st.punto === 'spin' ? '<span class="spinner"></span>' : ''}<span class="row__meta">${esc(st.texto)}</span></button>
      ${commits.length ? `<ul class="agv-commits" data-i18n-skip>${commits.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}</div>`;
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
