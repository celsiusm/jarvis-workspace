// JARVIS — La computadora detrás de cada agente (sección «Agentes», window.JarvisAgentesCompu).
//
// Los tres niveles de Grok Bot: el ESTADO (el monitor de arriba a la derecha se
// enciende cuando usa su navegador, su escritorio o tu pantalla), el DETALLE (el
// grupo «Computadora» del panel: navegador, escritorio virtual, tu pantalla, su
// carpeta, terminales y recibos) y TOMAR EL CONTROL: la vista en vivo es un diálogo
// grande (90 % de la ventana, Esc cierra) con sus pestañas, «Tomar el control /
// Devolver» y el cambio de fuente navegador ⇄ su escritorio (⇄ tu pantalla, sólo mirar).
// También el recibo de un turno (cada acción con su antes/después).
// Contrato: contrato-computadora.md (/api/bots/{id}/computadora, /control,
// /escritorio-propio, /navegador/*, /recibos, /delegaciones; WS /ws/bots/{id}/pantalla).
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const esc = P.esc;
  const fill = P.fill;
  const t = (s) => (global.JarvisI18n && global.JarvisI18n.t ? global.JarvisI18n.t(s) : s);
  const lang = () => (global.JarvisI18n && global.JarvisI18n.lang ? global.JarvisI18n.lang() : 'es');
  const ic = (n, s) => (global.icon ? global.icon(n, s || 16) : '');
  const UI = () => global.ui || {};
  const SV = (d, s) => `<svg width="${s || 16}" height="${s || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    nav: SV('<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M3 9h18M6.5 6.8h.01M9 6.8h.01"/>'),
    esc: SV('<rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M9 20h6M12 16v4M7 8h4"/>'),
    pant: SV('<rect x="3" y="4" width="18" height="12" rx="2.5"/><path d="M9 20h6M12 16v4"/>'),
    carpeta: SV('<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
    term: SV('<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m7 10 3 2.5L7 15M12.5 15H17"/>'),
    recibo: SV('<path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>'),
    chev: SV('<path d="m9 6 6 6-6 6"/>', 14),
    atras: SV('<path d="M15 6 9 12l6 6"/>'),
    recargar: SV('<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>'),
  };

  let C = null;
  const D = { pc: {}, ts: {}, vivo: null };

  function init(ctx) { C = ctx; }

  async function cargar(aid) {
    if (!C || aid == null) return null;
    D.ts[aid] = Date.now();
    try { D.pc[aid] = await C.api(`/api/bots/${aid}/computadora`); } catch (_) {}
    return D.pc[aid] || null;
  }
  // Como mucho una lectura cada 2,5 s por agente (los turnos mandan muchos eventos).
  function cargarPronto(aid) {
    if (Date.now() - (D.ts[aid] || 0) < 2500) return Promise.resolve(D.pc[aid] || null);
    return cargar(aid);
  }
  function datos(aid) { return D.pc[aid] || null; }

  // ── Panel de detalles: «Computadora» ────────────────────────────
  function htmlComputadora(a) {
    const pc = D.pc[a.id] || {};
    const partes = pc.partes || { navegador: true, pantalla: true, escritorio: true, terminales: true };
    const nav = pc.navegador || a.navegador || {};
    const es = pc.escritorio || {};
    const pa = pc.pantalla || {};
    const fila = (icono, titulo, sub, der, extra) => `<div class="agd-fila${extra || ''}"><span class="agd-tile">${icono}</span>
      <span class="agd-fila-t"><b>${esc(titulo)}</b><i data-i18n-skip>${sub}</i></span>${der ? `<span class="agd-fila-c">${der}</span>` : ''}</div>`;
    const apagado = esc(t('Apagado en ⚙ → Computadora'));
    let h = '';
    // Su navegador
    const necesita = nav.necesita && nav.necesita.tipo;
    h += fila(I.nav, t('Su navegador'),
      !partes.navegador ? apagado
        : necesita ? `<span class="agd-warn">${esc(nav.necesita.motivo || t('Acción necesaria'))}</span>`
          : esc(nav.abierto ? (nav.titulo || nav.url || t('Abierto')) : t('Cerrado · se abre cuando lo usa')),
      partes.navegador ? `<button class="btn btn--sm" type="button" data-a="pc-ver" data-fuente="navegador">${esc(nav.control === 'persona' ? t('Lo tenés vos') : t('Ver'))}</button>` : '',
      necesita ? ' agd-necesita' : '');
    // Su escritorio virtual
    if (partes.escritorio !== false) {
      if (es.disponible === false) {
        h += fila(I.esc, t('Su escritorio virtual'), esc(fill(t('Falta instalar: {x}'), { x: (es.faltan || []).map((f) => f.nombre).join(', ') || 'Xvfb' })),
          `<button class="btn btn--ghost btn--sm" type="button" data-a="pc-config">${esc(t('Ver cómo'))}</button>`);
      } else {
        h += fila(I.esc, t('Su escritorio virtual'), esc(es.activo ? `${es.ancho || 1280}×${es.alto || 800}${es.apps ? ' · ' + fill(t('{n} programas'), { n: es.apps }) : ''}` : t('Apagado · se prende cuando lo usa')),
          `${es.activo ? `<button class="btn btn--sm" type="button" data-a="pc-ver" data-fuente="escritorio">${esc(t('Ver'))}</button>` : ''}
           <button class="btn btn--ghost btn--sm" type="button" data-a="pc-escritorio" data-v="${es.activo ? 'detener' : 'iniciar'}">${esc(es.activo ? t('Apagar') : t('Prender'))}</button>`);
      }
    }
    // Tu pantalla
    if (pa.backend) {
      const usa = pa.en_uso_por && pa.en_uso_por.id === a.id;
      h += fila(I.pant, t('Tu pantalla'),
        esc(!partes.pantalla ? t('Apagada en ⚙ → Computadora') : usa ? t('La está usando ahora') : a.computadora ? t('Puede usarla (te pregunta)') : t('No la usa')),
        `${usa ? `<button class="btn btn--danger btn--sm" type="button" data-a="pc-parar">${esc(t('Parar'))}</button>` : ''}
         <input type="checkbox" class="switch" role="switch" data-a="sw-pc" ${a.computadora ? 'checked' : ''} ${partes.pantalla ? '' : 'disabled'} aria-label="${esc(t('Puede usar tu computadora'))}">`);
    }
    // Su carpeta, terminales, recibos
    h += fila(I.carpeta, t('Su carpeta'), `<span class="mono" title="${esc(pc.directorio || a.directorio || '')}">${esc(P.lugar({ directorio: pc.directorio || a.directorio }))}</span>`, '');
    if (partes.terminales !== false) {
      h += `<button class="agd-fila" type="button" data-a="pc-delegaciones"><span class="agd-tile">${I.term}</span><span class="agd-fila-t"><b>${esc(t('Terminales'))}</b><i>${esc(t('Las tareas que le pasó a una terminal'))}</i></span>${I.chev}</button>`;
    }
    h += `<button class="agd-fila" type="button" data-a="pc-recibos"><span class="agd-tile">${I.recibo}</span><span class="agd-fila-t"><b>${esc(t('Recibos'))}</b><i>${esc(t('Lo que hizo en el navegador y el escritorio, paso a paso'))}</i></span>${I.chev}</button>`;
    return `<h3 class="group-title agd-gt">${esc(t('Computadora'))}</h3><div class="group agd-g">${h}</div>`;
  }

  async function accion(b, a) {
    if (!a) return;
    switch (b.dataset.a) {
      case 'pc-ver': ver(a, { fuente: b.dataset.fuente }); break;
      case 'pc-config': global.JarvisSettings?.open?.('computadora'); break;
      case 'pc-escritorio': {
        b.setAttribute('aria-busy', 'true');
        try { await C.api(`/api/bots/${a.id}/escritorio-propio`, { method: 'POST', body: { accion: b.dataset.v } }); }
        catch (e) { C.toast(e.message, 'error', 9000); }
        await cargar(a.id);
        C.repintar();
        break;
      }
      case 'pc-parar':
        try { await C.api('/api/computadora/parar', { method: 'POST', body: { agente_id: a.id } }); } catch (e) { C.toast(e.message, 'error'); }
        await cargar(a.id); C.repintar();
        break;
      case 'pc-recibos': recibos(a); break;
      case 'pc-delegaciones': delegaciones(a); break;
      default: break;
    }
  }

  // «Tomar el control» desde una tarjeta «Acción necesaria»: toma y abre la vista.
  async function tomar(a, fuente) {
    const f = fuente === 'escritorio' ? 'escritorio' : 'navegador';
    try { await C.api(`/api/bots/${a.id}/control`, { method: 'POST', body: { accion: 'tomar', fuente: f } }); } catch (e) { C.toast(e.message, 'error'); }
    ver(a, { fuente: f });
  }

  async function dialogoPagina(aid, accionDlg) {
    try {
      const d = await C.api(`/api/bots/${aid}/navegador/dialogo`, { method: 'POST', body: { accion: accionDlg } });
      if (d && d.texto) C.toast(d.texto, 'success', 3000);
    } catch (e) { C.toast(e.status === 404 ? t('Ese diálogo ya no está abierto.') : e.message, 'info'); }
  }

  function evento(d) {
    const v = D.vivo;
    if (d.type === 'agente_control' && D.pc[d.agente_id]) {
      const pc = D.pc[d.agente_id];
      const k = d.fuente === 'escritorio' ? 'escritorio' : 'navegador';
      pc[k] = Object.assign({}, pc[k], { control: d.quien, esperando_control: !!d.esperando });
    }
    if (v && d.agente_id === v.a.id && d.type === 'agente_control' && (d.fuente || 'navegador') === v.fuente) {
      v.quien = d.quien; v.esperando = !!d.esperando; v.pintarCtl();
    }
    if (d.type === 'computadora_partes') { for (const k in D.ts) D.ts[k] = 0; }
  }

  // ── Vista en vivo (diálogo grande) ──────────────────────────────
  function cerrarVista() { if (D.vivo) D.vivo.cerrar(); }

  function ver(a, opts) {
    if (!a) return;
    cerrarVista();
    const o = opts || {};
    const pc = D.pc[a.id] || {};
    let fuente = o.fuente || ((pc.escritorio && pc.escritorio.activo && !(pc.navegador || a.navegador || {}).abierto) ? 'escritorio' : 'navegador');
    const conPantalla = !!(pc.pantalla && pc.pantalla.backend && a.computadora);
    const conEscritorio = !!(pc.escritorio && pc.escritorio.disponible !== false && (pc.partes || {}).escritorio !== false);
    const scrim = document.createElement('div');
    scrim.className = 'dialog-scrim agc-scrim';
    scrim.innerHTML = `<div class="dialog agc-vivo" role="dialog" aria-modal="true" aria-label="${esc(fill(t('La computadora de {x}'), { x: a.nombre }))}" tabindex="-1">
      <div class="agc-h">
        <span class="agc-quien">${C.avatar(a, 24, 'trabajando', true)}<b data-i18n-skip>${esc(a.nombre)}</b></span>
        <div class="seg agc-fuente" role="radiogroup" aria-label="${esc(t('Qué mirar'))}">
          <button type="button" role="radio" data-l="fuente" data-v="navegador">${esc(t('Navegador'))}</button>
          ${conEscritorio ? `<button type="button" role="radio" data-l="fuente" data-v="escritorio">${esc(t('Escritorio'))}</button>` : ''}
          ${conPantalla ? `<button type="button" role="radio" data-l="fuente" data-v="pantalla">${esc(t('Tu pantalla'))}</button>` : ''}
        </div>
        <span class="agc-nav" hidden><button class="btn-icon btn-icon--sm" type="button" data-l="back" aria-label="${esc(t('Atrás'))}" data-tip="${esc(t('Atrás'))}">${I.atras}</button><button class="btn-icon btn-icon--sm" type="button" data-l="reload" aria-label="${esc(t('Recargar'))}" data-tip="${esc(t('Recargar'))}">${I.recargar}</button></span>
        <span class="agc-url" data-i18n-skip></span>
        <span class="agc-ctl"></span>
        <button class="btn-icon" type="button" data-l="x" aria-label="${esc(t('Cerrar'))}" data-tip="${esc(t('Cerrar'))}" data-tip-kbd="Esc">${ic('x')}</button>
      </div>
      <div class="tabs agc-tabs" role="tablist" hidden></div>
      <div class="agc-aviso" hidden></div>
      <div class="agc-b"><img class="agc-img" alt="" draggable="false"><div class="agc-msg">${esc(t('Conectando…'))}</div></div>
    </div>`;
    document.body.appendChild(scrim);
    const caja = scrim.querySelector('.agc-vivo');
    const img = scrim.querySelector('.agc-img'), msg = scrim.querySelector('.agc-msg'), url = scrim.querySelector('.agc-url');
    const ctl = scrim.querySelector('.agc-ctl'), tabs = scrim.querySelector('.agc-tabs'), aviso = scrim.querySelector('.agc-aviso');
    const navBtns = scrim.querySelector('.agc-nav');
    const v = { a, fuente, quien: 'agente', esperando: false, ws: null, necesita: null, dialogo: null, estado: null, w: 0, h: 0 };
    D.vivo = v;
    const prevFoco = document.activeElement;

    const mensaje = (txt) => { msg.hidden = !txt; msg.textContent = txt || ''; };
    v.pintarCtl = () => {
      caja.classList.toggle('persona', v.quien === 'persona');
      navBtns.hidden = !(v.fuente === 'navegador' && v.quien === 'persona');
      if (v.fuente === 'pantalla') { ctl.innerHTML = `<span class="agc-ctl-t">${esc(t('Sólo mirar'))}</span>`; return; }
      ctl.innerHTML = v.quien === 'persona'
        ? `<span class="agc-ctl-t vos">${esc(t('Tenés el control'))}</span><button class="btn btn--primary btn--sm" type="button" data-l="devolver">${esc(fill(t('Devolver a {x}'), { x: a.nombre }))}</button>`
        : `<span class="agc-ctl-t" data-i18n-skip>${esc(fill(t('{x} tiene el control'), { x: a.nombre }))}</span><button class="btn btn--sm" type="button" data-l="tomar">${esc(t('Tomar el control'))}</button>`;
      pintarAviso();
    };
    const pintarAviso = () => {
      let h = '';
      if (v.quien === 'persona' && v.esperando) h = `<span>${ic('clock', 14)}<span data-i18n-skip>${esc(fill(t('{x} está esperando que le devuelvas el navegador'), { x: a.nombre }))}</span></span>`;
      else if (v.dialogo && v.dialogo.mensaje) {
        h = `<span>${ic('message', 14)}<span data-i18n-skip>«${esc(v.dialogo.mensaje)}»</span></span><button class="btn btn--sm" type="button" data-l="dlg" data-v="aceptar">${esc(t('Aceptar'))}</button><button class="btn btn--ghost btn--sm" type="button" data-l="dlg" data-v="cancelar">${esc(t('Cancelar'))}</button>`;
      } else if (v.necesita && v.necesita.tipo) {
        h = `<span>${ic('alert', 14)}<span data-i18n-skip>${esc(v.necesita.motivo || t('Acción necesaria'))}</span></span>${v.quien === 'persona' ? '' : `<button class="btn btn--primary btn--sm" type="button" data-l="tomar">${esc(t('Tomar el control'))}</button>`}`;
      } else if (v.fuente === 'escritorio' && v.estado && v.estado.activo === false) {
        h = `<span>${esc(t('Su escritorio virtual está apagado.'))}</span><button class="btn btn--sm" type="button" data-l="prender">${esc(t('Prender'))}</button>`;
      }
      aviso.innerHTML = h;
      aviso.hidden = !h;
    };
    const pintarTabs = (ps) => {
      const xs = v.fuente === 'navegador' ? (ps || []) : [];
      tabs.hidden = xs.length < 2;
      tabs.innerHTML = xs.map((p) => `<button class="tab" type="button" role="tab" data-l="pestana" data-n="${p.n}" aria-selected="${p.activa ? 'true' : 'false'}" data-i18n-skip>
        <span class="agc-tab-t">${esc(P.recorte(p.titulo || P.host(p.url) || '…', 28))}</span>${p.necesita ? '<span class="dot dot--work"></span>' : ''}</button>`).join('');
    };
    const pintarFuente = () => {
      scrim.querySelectorAll('[data-l="fuente"]').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === v.fuente ? 'true' : 'false'));
    };

    const conectar = () => {
      if (v.ws) { try { v.ws.close(); } catch (_) {} }
      img.removeAttribute('src');
      mensaje(v.fuente === 'navegador' ? t('Conectando con su navegador…') : v.fuente === 'escritorio' ? t('Prendiendo su escritorio…') : t('Mirando tu pantalla…'));
      url.textContent = v.fuente === 'pantalla' ? t('Tu pantalla, como la ve el agente') : '';
      v.quien = 'agente'; v.esperando = false; v.necesita = null; v.dialogo = null; v.estado = null;
      pintarTabs([]); pintarFuente(); v.pintarCtl();
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws/bots/${a.id}/pantalla?fuente=${encodeURIComponent(v.fuente)}`);
      v.ws = ws;
      ws.onmessage = (e) => {
        let d; try { d = JSON.parse(e.data); } catch (_) { return; }
        if (ws !== v.ws) return;
        if (d.t === 'frame') { img.src = 'data:image/jpeg;base64,' + d.data; if (d.w) { v.w = d.w; v.h = d.h; } mensaje(''); }
        else if (d.t === 'nav') url.textContent = d.url || '';
        else if (d.t === 'control') { v.quien = d.quien; v.esperando = !!d.esperando; v.pintarCtl(); }
        else if (d.t === 'pestanas') pintarTabs(d.pestanas);
        else if (d.t === 'necesita') { v.necesita = d.necesita; pintarAviso(); }
        else if (d.t === 'dialogo') { v.dialogo = d.dialogo; pintarAviso(); }
        else if (d.t === 'estado') { v.estado = d; url.textContent = d.activo ? `${d.display || ''} · ${d.ancho || ''}×${d.alto || ''}` : ''; pintarAviso(); }
        else if (d.t === 'en_uso') url.textContent = d.por ? fill(t('{x} está usando tu pantalla'), { x: d.por.nombre }) : t('Tu pantalla, como la ve el agente');
        else if (d.t === 'err') mensaje(d.msg);
      };
      ws.onclose = () => { if (ws === v.ws && scrim.isConnected && !img.getAttribute('src')) mensaje(t('Se cerró la conexión.')); };
    };
    const enviarWs = (x) => { if (v.ws && v.ws.readyState === 1) v.ws.send(JSON.stringify(x)); };
    const xy = (e) => {
      const r = img.getBoundingClientRect();
      const nw = img.naturalWidth || v.w || 1280, nh = img.naturalHeight || v.h || 800;
      return { x: Math.round((e.clientX - r.left) * nw / r.width), y: Math.round((e.clientY - r.top) * nh / r.height) };
    };
    const boton = (e) => (e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left');

    v.cerrar = () => {
      if (!scrim.isConnected) return;
      if (v.quien === 'persona' && v.fuente !== 'pantalla') enviarWs({ t: 'devolver' });
      setTimeout(() => { try { v.ws && v.ws.close(); } catch (_) {} }, 60);
      document.removeEventListener('keydown', onKey, true);
      scrim.remove();
      if (D.vivo === v) D.vivo = null;
      try { if (prevFoco && prevFoco.isConnected) prevFoco.focus({ preventScroll: true }); } catch (_) {}
      if (C.det() && C.det().id === a.id) cargar(a.id).then(C.repintar);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); v.cerrar(); return; }
      if (v.quien === 'persona' && v.fuente !== 'pantalla' && !(e.target.closest && e.target.closest('input, textarea'))) {
        e.preventDefault(); e.stopPropagation();
        const mods = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
        enviarWs({ t: 'key', a: 'down', key: e.key, code: e.code, mods });
        enviarWs({ t: 'key', a: 'up', key: e.key, code: e.code, mods });
      }
    };
    document.addEventListener('keydown', onKey, true);
    img.addEventListener('mousedown', (e) => {
      if (v.quien === 'persona') { e.preventDefault(); enviarWs({ t: 'mouse', a: 'down', ...xy(e), b: boton(e) }); }
      else if (v.fuente !== 'pantalla') { const b = ctl.querySelector('[data-l="tomar"]'); if (b) { b.classList.add('agc-pulso'); setTimeout(() => b.classList.remove('agc-pulso'), 700); } }
    });
    img.addEventListener('mouseup', (e) => { if (v.quien === 'persona') enviarWs({ t: 'mouse', a: 'up', ...xy(e), b: boton(e) }); });
    img.addEventListener('contextmenu', (e) => { if (v.quien === 'persona') e.preventDefault(); });
    img.addEventListener('wheel', (e) => { if (v.quien === 'persona') { e.preventDefault(); enviarWs({ t: 'wheel', ...xy(e), dx: e.deltaX, dy: e.deltaY }); } }, { passive: false });
    let ultMov = 0;
    img.addEventListener('mousemove', (e) => { if (v.quien === 'persona' && performance.now() - ultMov > 40) { ultMov = performance.now(); enviarWs({ t: 'mouse', a: 'move', ...xy(e) }); } });
    scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) scrim._fuera = true; });
    scrim.addEventListener('click', async (e) => {
      if (e.target === scrim && scrim._fuera) { v.cerrar(); return; }
      scrim._fuera = false;
      const b = e.target.closest('[data-l]');
      if (!b) return;
      const l = b.dataset.l;
      if (l === 'x') v.cerrar();
      else if (l === 'tomar') enviarWs({ t: 'tomar' });
      else if (l === 'devolver') enviarWs({ t: 'devolver' });
      else if (l === 'back') enviarWs({ t: 'back' });
      else if (l === 'reload') enviarWs({ t: 'reload' });
      else if (l === 'fuente' && b.dataset.v !== v.fuente) { if (v.quien === 'persona') enviarWs({ t: 'devolver' }); v.fuente = b.dataset.v; conectar(); }
      else if (l === 'pestana') {
        try { const d = await C.api(`/api/bots/${a.id}/navegador/pestana`, { method: 'POST', body: { n: Number(b.dataset.n) } }); pintarTabs(d.pestanas); }
        catch (err) { C.toast(err.message, 'info'); }
      } else if (l === 'dlg') { await dialogoPagina(a.id, b.dataset.v); v.dialogo = null; pintarAviso(); }
      else if (l === 'prender') {
        b.setAttribute('aria-busy', 'true');
        try { await C.api(`/api/bots/${a.id}/escritorio-propio`, { method: 'POST', body: { accion: 'iniciar' } }); conectar(); }
        catch (err) { C.toast(err.message, 'error', 9000); b.removeAttribute('aria-busy'); }
      }
    });
    conectar();
    caja.focus({ preventScroll: true });
  }

  // ── Recibos ─────────────────────────────────────────────────────
  const NOMBRE_HERR = {
    navegador_abrir: 'Abrió una página', navegador_click: 'Hizo clic', navegador_escribir: 'Escribió', navegador_tecla: 'Apretó una tecla',
    navegador_scroll: 'Bajó por la página', navegador_dialogo: 'Respondió un diálogo de la página', navegador_pestanas: 'Miró sus pestañas',
    escritorio_click: 'Hizo clic en su escritorio', escritorio_escribir: 'Escribió en su escritorio', escritorio_tecla: 'Apretó una tecla en su escritorio',
    escritorio_scroll: 'Bajó en su escritorio', escritorio_abrir_app: 'Abrió un programa en su escritorio',
    pantalla_click: 'Hizo clic en tu pantalla', pantalla_escribir: 'Escribió en tu pantalla', pantalla_tecla: 'Apretó una tecla en tu pantalla',
  };
  const _fecha = (iso) => { const v = Date.parse(iso); return Number.isNaN(v) ? '' : new Date(v).toLocaleString(lang() === 'en' ? 'en-US' : 'es-AR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); };

  async function recibo(aid, turno) {
    if (!UI().dialogo) return;
    let d;
    try { d = await C.api(`/api/bots/${aid}/recibos/${encodeURIComponent(turno)}`); } catch (e) { C.toast(e.message, 'error'); return; }
    const n = document.createElement('div');
    n.className = 'agc-recibo';
    const corto = (h) => String(h || '').replace(/^mcp__jarvis__/, '');
    n.innerHTML = (d.acciones || []).length ? (d.acciones || []).map((x) => {
      const h = corto(x.herramienta);
      const motivo = (x.args && (x.args.motivo || x.args.url || x.args.texto || x.args.comando)) || '';
      return `<div class="agc-acc${x.ok ? '' : ' err'}">
        <div class="agc-acc-h"><span class="agc-acc-n">${x.n}</span><b>${esc(t(NOMBRE_HERR[h] || h))}</b><span class="agc-acc-m">${esc(x.fuente || '')}${x.ms ? ' · ' + esc(P.dur(x.ms / 1000)) : ''}</span>
          ${x.ok ? '' : `<span class="badge badge--err">${esc(t('Falló'))}</span>`}</div>
        ${motivo ? `<p class="agc-acc-d" data-i18n-skip>${esc(P.recorte(motivo, 200))}</p>` : ''}
        ${x.resultado ? `<p class="agc-acc-r" data-i18n-skip>${esc(P.recorte(x.resultado, 240))}</p>` : ''}
        ${x.antes_url || x.despues_url ? `<div class="agc-acc-imgs">${x.antes_url ? `<a href="${esc(x.antes_url)}" target="_blank" rel="noopener"><img src="${esc(x.antes_url)}" alt="" loading="lazy"><span>${esc(t('Antes'))}</span></a>` : ''}
          ${x.despues_url ? `<a href="${esc(x.despues_url)}" target="_blank" rel="noopener"><img src="${esc(x.despues_url)}" alt="" loading="lazy"><span>${esc(t('Después'))}</span></a>` : ''}</div>` : ''}
      </div>`;
    }).join('') : `<p class="agr-vacio">${esc(t('No hay acciones en este recibo.'))}</p>`;
    const v = await UI().dialogo({
      titulo: t('Recibo'), descripcion: `${_fecha(d.inicio)} · ${fill(t('{n} acciones'), { n: (d.acciones || []).length })}`,
      cuerpo: n, ancho: 'lg', clase: 'agc-recibo-dlg',
      acciones: [{ texto: t('Exportar recibo'), valor: 'exportar' }, { texto: t('Listo'), valor: null, primaria: true }],
    });
    if (v === 'exportar') {
      try {
        const full = await C.api(`/api/bots/${aid}/recibos/${encodeURIComponent(turno)}?imagenes=1`);
        const blob = new Blob([JSON.stringify(full, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `recibo-${aid}-${turno}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (e) { C.toast(e.message, 'error'); }
    }
  }

  async function recibos(a) {
    let xs = [];
    try { xs = (await C.api(`/api/bots/${a.id}/recibos`)).recibos || []; } catch (e) { C.toast(e.message, 'error'); return; }
    const n = document.createElement('div');
    n.innerHTML = xs.length ? `<div class="group">${xs.map((r) => `<button class="group-row agc-fila-r" type="button" data-turno="${esc(r.turno)}">
        <div class="group-row__text"><span class="group-row__label">${esc(_fecha(r.inicio))}</span><span class="group-row__desc">${esc(fill(t('{n} acciones'), { n: r.acciones }))}</span></div>${I.chev}</button>`).join('')}</div>`
      : `<p class="agr-vacio">${esc(t('Todavía no usó el navegador ni el escritorio.'))}</p>`;
    n.addEventListener('click', (e) => {
      const b = e.target.closest('[data-turno]');
      if (!b) return;
      const x = n.closest('.dialog') && n.closest('.dialog').querySelector('.dialog__close');
      if (x) x.click();
      recibo(a.id, b.dataset.turno);
    });
    UI().dialogo({ titulo: fill(t('Recibos de {x}'), { x: a.nombre }), cuerpo: n, ancho: 'md' });
  }

  async function delegaciones(a) {
    let xs = [];
    try { xs = (await C.api(`/api/bots/${a.id}/delegaciones`)).delegaciones || []; } catch (e) { C.toast(e.message, 'error'); return; }
    const n = document.createElement('div');
    n.innerHTML = xs.length ? `<div class="group">${xs.map((x) => {
      const s = P.estadoDelegacion(x, t);
      const punto = s.punto === 'spin' ? '<span class="spinner"></span>' : `<span class="dot dot--${s.punto}"></span>`;
      return `<button class="group-row agc-fila-r" type="button" data-pid="${esc(x.project_id)}" data-tid="${esc(x.terminal_id)}">
        <span class="agc-logo">${global.cliLogo ? global.cliLogo(x.cli || 'claude', 16) : ''}</span>
        <div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(x.terminal)} · ${esc(x.proyecto || '')}</span><span class="group-row__desc" data-i18n-skip>${esc(P.recorte(x.tarea, 140))}</span></div>
        <span class="agc-est">${punto}${esc(s.texto)}</span></button>`;
    }).join('')}</div>` : `<p class="agr-vacio">${esc(t('Todavía no le pasó tareas a una terminal.'))}</p>`;
    n.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tid]');
      if (!b) return;
      const x = n.closest('.dialog') && n.closest('.dialog').querySelector('.dialog__close');
      if (x) x.click();
      C.irTerminal(b.dataset.pid, b.dataset.tid);
    });
    UI().dialogo({ titulo: fill(t('Las terminales de {x}'), { x: a.nombre }), cuerpo: n, ancho: 'md' });
  }

  global.JarvisAgentesCompu = {
    init, cargar, cargarPronto, datos, htmlComputadora, accion, tomar, dialogoPagina, evento,
    ver, cerrarVista, recibo, recibos, delegaciones,
  };
})(typeof window !== 'undefined' ? window : globalThis);
