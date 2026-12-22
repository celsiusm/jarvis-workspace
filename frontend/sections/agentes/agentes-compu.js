// JARVIS — The computer of an agent (section «Agentes», window.JarvisAgentesCompu).
//
// A place, not a dialog: agentes.js gives it a host (`montar(host, agente)`) next to or
// instead of the chat. It shows the agent's screen as large as it fits, says in words
// what is going on, opens its apps (Navegador · Terminal · Archivos) and lets the person
// take the control: mouse, wheel, every character of their keyboard, copy and paste.
//
// WS /ws/bots/{id}/pantalla: state as JSON, image as binary — 16-byte header (rectangle
// + full size) and the JPEG of what changed, painted on a canvas and acknowledged with
// `{t:'ok'}`. The socket only lives while the view is on screen (hidden tab = nobody is
// watching = the server captures nothing).
// Also here: the receipt of a turn and the terminals it handed tasks to.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const esc = P.esc;
  const fill = P.fill;
  const t = (s) => (global.JarvisI18n && global.JarvisI18n.t ? global.JarvisI18n.t(s) : s);
  const lang = () => (global.JarvisI18n && global.JarvisI18n.lang ? global.JarvisI18n.lang() : 'es');
  const ic = (n, s) => (global.icon ? global.icon(n, s || 16) : '');
  const UI = () => global.ui || {};
  const APPS = { navegador: ['Navegador', 'globe'], terminal: ['Terminal', 'terminal'], archivos: ['Archivos', 'folder'] };

  let C = null;
  let V = null;                 // the open view
  const D = { pc: {}, ts: {} };

  function init(ctx) { C = ctx; }

  async function cargar(aid) {
    if (!C || aid == null) return null;
    D.ts[aid] = Date.now();
    try { D.pc[aid] = await C.api(`/api/bots/${aid}/computadora`); } catch (_) {}
    return D.pc[aid] || null;
  }
  // At most one read every 2.5 s per agent (a turn sends many events).
  function cargarPronto(aid) {
    if (Date.now() - (D.ts[aid] || 0) < 2500) return Promise.resolve(D.pc[aid] || null);
    return cargar(aid);
  }
  const datos = (aid) => D.pc[aid] || null;

  // ── The view ────────────────────────────────────────────────────
  function montar(host, a) {
    if (V && V.host === host && V.a.id === a.id) { V.a = a; V.pintar(); return; }
    desmontar();
    host.innerHTML = `
      <div class="agc" data-quien="agente">
        <div class="agc-barra">
          <span class="agc-frase" role="status" data-i18n-skip></span>
          <span class="agc-apps" role="toolbar" aria-label="${esc(t('Programas'))}"></span>
          <span class="agc-ctl"></span>
          <button class="btn-icon" type="button" data-l="mas" aria-label="${esc(t('Más'))}" data-tip="${esc(t('Más'))}">${ic('dots-h')}</button>
        </div>
        <div class="agc-aviso" hidden></div>
        <div class="agc-mesa"><div class="agc-marco"><canvas class="agc-pantalla" width="1280" height="800"></canvas>
          <textarea class="agc-teclas" aria-label="${esc(t('Teclado de su computadora'))}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" tabindex="-1"></textarea></div>
          <div class="agc-msg"></div></div>
        <div class="agc-pie" hidden></div>
      </div>`;
    const raiz = host.querySelector('.agc');
    const $ = (s) => raiz.querySelector(s);
    const lienzo = $('.agc-pantalla'), teclas = $('.agc-teclas'), msg = $('.agc-msg');
    const g = lienzo.getContext('2d');
    const v = { host, raiz, a, ws: null, quien: 'agente', esperando: false, estado: null, nav: null, necesita: null, dialogo: null,
      vivo: true, conImagen: false, reintento: 0, tr: null };
    V = v;

    const enviar = (x) => { if (v.ws && v.ws.readyState === 1) v.ws.send(JSON.stringify(x)); };
    const mensaje = (html) => { msg.innerHTML = html || ''; msg.hidden = !html; if (html) g.clearRect(0, 0, lienzo.width, lienzo.height); };

    // What it says and what can be pressed.
    v.pintar = () => {
      const f = P.fraseCompu(v.a, { quien: v.quien, esperando: v.esperando, nav: v.nav }, t);
      const frase = $('.agc-frase');
      const html = `${f.icono === 'spin' ? '<span class="spinner"></span>' : `<span class="dot dot--${f.icono}"></span>`}<span>${esc(f.texto)}</span>`;
      if (frase.dataset.h !== html) { frase.dataset.h = html; frase.innerHTML = html; }
      raiz.dataset.quien = v.quien;
      const est = v.estado || {};
      const apps = est.apps || (est.modo === 'navegador' ? ['navegador', 'archivos'] : []);
      const ha = apps.map((k) => `<button class="btn btn--ghost btn--sm" type="button" data-l="app" data-v="${k}" aria-pressed="${(est.al_frente || (est.modo === 'navegador' ? 'navegador' : '')) === k ? 'true' : 'false'}" data-tip="${esc(t(APPS[k][0]))}">${ic(APPS[k][1], 14)}<span>${esc(t(APPS[k][0]))}</span></button>`).join('');
      const ea = $('.agc-apps');
      if (ea.dataset.h !== ha) { ea.dataset.h = ha; ea.innerHTML = ha; }
      const hc = !v.conImagen ? '' : v.quien === 'persona'
        ? `<button class="btn btn--primary btn--sm" type="button" data-l="devolver">${esc(t('Devolver'))}</button>`
        : `<button class="btn btn--sm" type="button" data-l="tomar">${esc(t('Tomar el control'))}</button>`;
      const ec = $('.agc-ctl');
      if (ec.dataset.h !== hc) { ec.dataset.h = hc; ec.innerHTML = hc; }
      pintarAviso();
      pintarPie();
    };
    const pintarAviso = () => {
      let h = '';
      if (v.dialogo && v.dialogo.mensaje != null) {
        h = `<span>${ic('message', 14)}<span>${esc(t('La página pregunta:'))} <b data-i18n-skip>${esc(v.dialogo.mensaje)}</b></span></span><button class="btn btn--sm" type="button" data-l="dlg" data-v="aceptar">${esc(t('Aceptar'))}</button><button class="btn btn--ghost btn--sm" type="button" data-l="dlg" data-v="cancelar">${esc(t('Cancelar'))}</button>`;
      } else if (v.necesita && v.necesita.tipo && v.quien !== 'persona') {
        const c = P.tarjetaAccion({ necesidad: v.necesita.tipo, url: v.nav && v.nav.url }, v.necesita.motivo, t);
        h = `<span>${ic('alert', 14)}<span data-i18n-skip>${esc(c.titulo)}</span></span>`;
      }
      const el = $('.agc-aviso');
      if (el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h; el.hidden = !h; }
    };
    // Without a desktop: what would give it one, in one line.
    const pintarPie = () => {
      const pc = datos(v.a.id) || {};
      const el = $('.agc-pie');
      const falta = v.estado && v.estado.modo === 'navegador' && (pc.faltan || []).length;
      const h = falta ? `<span>${esc(t('Acá se ve sólo su navegador. Para que tenga una computadora completa, instalá:'))}</span><code data-i18n-skip>${esc(pc.instalar || '')}</code><button class="btn btn--ghost btn--sm" type="button" data-l="copiar" data-v="${esc(pc.instalar || '')}">${ic('copy', 14)}${esc(t('Copiar'))}</button>` : '';
      if (el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h; el.hidden = !h; }
    };

    // ── connection ──
    const conectar = () => {
      if (V !== v || document.hidden || v.ws) return;
      if (!v.conImagen) mensaje(`<span class="spinner"></span><p>${esc(t('Prendiendo su computadora…'))}</p>`);
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/bots/${v.a.id}/pantalla`);
      ws.binaryType = 'arraybuffer';
      v.ws = ws;
      let fatal = false, cola = Promise.resolve();
      ws.onmessage = (e) => {
        if (ws !== v.ws) return;
        if (typeof e.data !== 'string') { cola = cola.then(() => pintarCuadro(ws, e.data)); return; }      // in order: decoding is async
        let d; try { d = JSON.parse(e.data); } catch (_) { return; }
        if (d.t === 'control') { const antes = v.quien; v.quien = d.quien; v.esperando = !!d.esperando; if (antes !== d.quien) alCambiarControl(); }
        else if (d.t === 'estado') {
          v.estado = d;
          if (d.activo === false) { if (v.conImagen) C.computadora(v.a.id, false); v.conImagen = false; dormida(); }
          else if (d.ancho && (lienzo.width !== d.ancho || lienzo.height !== d.alto)) { lienzo.width = d.ancho; lienzo.height = d.alto; v.medir(); }
        } else if (d.t === 'nav') v.nav = { url: d.url, titulo: d.titulo };
        else if (d.t === 'necesita') v.necesita = d.necesita;
        else if (d.t === 'dialogo') v.dialogo = d.dialogo;
        else if (d.t === 'portapapeles') { if (d.texto) navigator.clipboard?.writeText(d.texto).catch(() => {}); }
        else if (d.t === 'bajada') C.toast(fill(t('{x} descargó «{y}». Está en Archivos.'), { x: v.a.nombre, y: d.nombre }), 'info', 5000);
        else if (d.t === 'err') {
          if (d.fatal) { fatal = true; mensaje(`<p data-i18n-skip>${esc(d.msg)}</p><button class="btn btn--sm" type="button" data-l="otra">${esc(t('Reintentar'))}</button>`); }
          else console.warn('[agentes] computadora:', d.msg);
        }
        v.pintar();
      };
      ws.onclose = () => {
        if (ws !== v.ws) return;
        v.ws = null;
        if (V !== v || fatal || document.hidden || !v.vivo) return;
        v.reintento = Math.min(v.reintento + 1, 6);
        v.tr = setTimeout(conectar, 500 * v.reintento);          // the server restarted: the screen comes back alone
      };
    };
    const pintarCuadro = async (ws, buf) => {
      const h = new DataView(buf, 0, 16);
      const [x, y] = [h.getUint16(2, true), h.getUint16(4, true)];
      let img = null;
      try { img = await createImageBitmap(new Blob([new Uint8Array(buf, 16)], { type: 'image/jpeg' })); } catch (_) {}
      if (ws.readyState === 1) ws.send('{"t":"ok"}');
      if (!img || ws !== v.ws) return;
      g.drawImage(img, x, y);
      img.close();
      if (!v.conImagen) { v.conImagen = true; v.reintento = 0; mensaje(''); v.pintar(); C.computadora(v.a.id, true); }
    };
    const soltar = () => { clearTimeout(v.tr); const ws = v.ws; v.ws = null; if (ws) { try { ws.close(); } catch (_) {} } };
    const dormida = () => mensaje(`<p>${esc(fill(t('La computadora de {x} está apagada.'), { x: v.a.nombre }))}</p><button class="btn" type="button" data-l="otra">${esc(t('Prender'))}</button>`);
    const alCambiarControl = () => { if (v.quien === 'persona') teclas.focus({ preventScroll: true }); else teclas.blur(); };

    // The screen keeps its shape and is as large as it fits (never upscaled past 1.5×).
    v.medir = () => {
      const m = $('.agc-mesa'), w = m.clientWidth, h = m.clientHeight;
      if (!w || !h) return;
      const k = Math.min(w / lienzo.width, h / lienzo.height, 1.5);
      const marco = $('.agc-marco');
      marco.style.width = `${Math.floor(lienzo.width * k)}px`;
      marco.style.height = `${Math.floor(lienzo.height * k)}px`;
    };
    v.ro = new ResizeObserver(() => v.medir());
    v.ro.observe($('.agc-mesa'));

    // ── mouse ──
    // Both numbers come in the same units whatever the zoom or the app scale is.
    const xy = (e) => {
      const r = lienzo.getBoundingClientRect();
      return P.puntoEnPantalla(e, r, lienzo.width, lienzo.height);
    };
    const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
    const boton = (e) => (e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left');
    lienzo.addEventListener('pointerdown', (e) => {
      if (v.quien !== 'persona') { invitar(); return; }
      e.preventDefault();
      teclas.focus({ preventScroll: true });
      try { lienzo.setPointerCapture(e.pointerId); } catch (_) {}
      enviar({ t: 'mouse', a: 'down', ...xy(e), b: boton(e), mods: mods(e), n: 1 });
    });
    lienzo.addEventListener('pointerup', (e) => { if (v.quien === 'persona') enviar({ t: 'mouse', a: 'up', ...xy(e), b: boton(e), mods: mods(e), n: 1 }); });
    let mov = 0;
    lienzo.addEventListener('pointermove', (e) => {
      if (v.quien !== 'persona' || performance.now() - mov < 16) return;
      mov = performance.now();
      enviar({ t: 'mouse', a: 'move', ...xy(e), b: e.buttons & 1 ? 'left' : e.buttons & 2 ? 'right' : '' });
    });
    lienzo.addEventListener('contextmenu', (e) => { if (v.quien === 'persona') e.preventDefault(); });
    lienzo.addEventListener('wheel', (e) => {
      if (v.quien !== 'persona') return;
      e.preventDefault();
      const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      enviar({ t: 'wheel', ...xy(e), dx: e.deltaX * k, dy: e.deltaY * k });
    }, { passive: false });
    const invitar = () => {
      const b = $('.agc-ctl [data-l="tomar"]');
      if (b) { b.classList.remove('agc-pulso'); void b.offsetWidth; b.classList.add('agc-pulso'); }
    };

    // ── keyboard ──
    // A hidden text field receives it: what the person's keyboard composes (dead keys, ñ,
    // AltGr, an IME, emoji) arrives as finished text; the rest are keys and shortcuts.
    v.tecla = (e) => {
      if (v.quien !== 'persona' || document.activeElement !== teclas) return;
      e.stopImmediatePropagation();                                // no Jarvis shortcut while typing there
      const k = P.queHaceLaTecla(e);
      if (k === 'texto') return;                                   // it will come through «input»
      if (k === 'pegar') return;                                   // … or through «paste»
      e.preventDefault();
      if (k === 'nada') return;
      enviar({ t: 'key', key: e.key, code: e.code, mods: mods(e) });
      if (k === 'copiar') enviar({ t: 'copiar' });
    };
    global.addEventListener('keydown', v.tecla, true);
    const volcar = () => { if (teclas.value) { enviar({ t: 'texto', x: teclas.value }); teclas.value = ''; } };
    teclas.addEventListener('input', (e) => { if (!e.isComposing) volcar(); });
    teclas.addEventListener('compositionend', () => setTimeout(volcar, 0));
    teclas.addEventListener('paste', (e) => {
      e.preventDefault();
      const x = e.clipboardData && e.clipboardData.getData('text/plain');
      if (x) enviar({ t: 'pegar', x });
    });

    // ── buttons ──
    raiz.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-l]');
      if (!b) return;
      const l = b.dataset.l;
      if (l === 'tomar' || l === 'devolver') enviar({ t: l });
      else if (l === 'otra') { soltar(); v.conImagen = false; conectar(); }
      else if (l === 'app') {
        b.setAttribute('aria-busy', 'true');
        try { await C.api(`/api/bots/${v.a.id}/computadora`, { method: 'POST', body: { accion: 'abrir', app: b.dataset.v } }); }
        catch (err) { C.toast(err.message, 'error', 9000); }
        b.removeAttribute('aria-busy');
        if (v.quien === 'persona') teclas.focus({ preventScroll: true });
      } else if (l === 'dlg') { await dialogoPagina(v.a.id, b.dataset.v); }
      else if (l === 'copiar') { try { await navigator.clipboard.writeText(b.dataset.v); C.toast(t('Copiado.'), 'success', 2000); } catch (_) {} }
      else if (l === 'mas') menu(b);
    });
    const menu = (b) => UI().menu && UI().menu(b, [
      { label: t('Qué hizo, paso a paso'), icon: 'history', onSelect: () => recibos(v.a) },
      { label: t('Tareas que le pasó a terminales'), icon: 'terminal', onSelect: () => delegaciones(v.a) },
      '-',
      { label: t('Apagar la computadora'), icon: 'plug', disabled: !v.conImagen, onSelect: async () => {
        try { await C.api(`/api/bots/${v.a.id}/computadora`, { method: 'POST', body: { accion: 'apagar' } }); } catch (err) { C.toast(err.message, 'error'); }
      } },
    ], { lado: 'bottom', alinear: 'end' });

    // Nobody looks at a hidden tab: let it go, and come back with the current screen.
    v.alOcultar = () => { if (document.hidden) soltar(); else conectar(); };
    document.addEventListener('visibilitychange', v.alOcultar);
    v.cerrar = () => {
      v.vivo = false;
      if (v.quien === 'persona') enviar({ t: 'devolver' });
      setTimeout(soltar, 50);
      v.ro.disconnect();
      global.removeEventListener('keydown', v.tecla, true);
      document.removeEventListener('visibilitychange', v.alOcultar);
    };
    v.medir();
    v.pintar();
    cargar(a.id).then(() => { if (V === v) v.pintar(); });
    conectar();
  }

  function desmontar() {
    if (!V) return;
    const v = V;
    V = null;
    v.cerrar();
    v.host.innerHTML = '';
  }
  /** The agent's turn changed (agentes.js): refresh the sentence. */
  function pintar(a) { if (V && (!a || a.id === V.a.id)) { if (a) V.a = a; V.pintar(); } }

  async function dialogoPagina(aid, accionDlg) {
    try { await C.api(`/api/bots/${aid}/navegador/dialogo`, { method: 'POST', body: { accion: accionDlg } }); }
    catch (e) { C.toast(e.status === 404 ? t('Ese diálogo ya no está abierto.') : e.message, 'info'); }
  }

  function evento(d) {
    if (d.type === 'computadora_partes') { for (const k in D.ts) D.ts[k] = 0; }
  }

  // ── What it did (receipts) ──────────────────────────────────────
  const NOMBRE_HERR = {
    navegador_abrir: 'Abrió una página', navegador_click: 'Hizo clic', navegador_escribir: 'Escribió', navegador_tecla: 'Apretó una tecla',
    navegador_scroll: 'Bajó por la página', navegador_dialogo: 'Respondió un diálogo de la página', navegador_atras: 'Volvió atrás',
    escritorio_click: 'Hizo clic', escritorio_escribir: 'Escribió', escritorio_tecla: 'Apretó una tecla',
    escritorio_scroll: 'Bajó por la página', escritorio_abrir_app: 'Abrió un programa',
  };
  const _fecha = (iso) => { const v = Date.parse(iso); return Number.isNaN(v) ? '' : new Date(v).toLocaleString(lang() === 'en' ? 'en-US' : 'es-AR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); };
  const _cerrarDialogo = (n) => { const x = n.closest('.dialog') && n.closest('.dialog').querySelector('.dialog__close'); if (x) x.click(); };

  async function recibo(aid, turno) {
    if (!UI().dialogo) return;
    let d;
    try { d = await C.api(`/api/bots/${aid}/recibos/${encodeURIComponent(turno)}`); } catch (e) { C.toast(e.message, 'error'); return; }
    const n = document.createElement('div');
    n.className = 'agc-recibo';
    n.innerHTML = (d.acciones || []).map((x) => {
      const que = (x.args && (x.args.url || x.args.texto || x.args.comando || x.args.tecla)) || '';
      const img = x.despues_url || x.antes_url;
      return `<div class="agc-acc">${img ? `<a href="${esc(img)}" target="_blank" rel="noopener"><img src="${esc(img)}" alt="" loading="lazy"></a>` : '<span class="agc-acc-sin"></span>'}
        <div class="agc-acc-t"><b>${esc(t(NOMBRE_HERR[x.herramienta] || 'Usó su computadora'))}${x.ok ? '' : ` <span class="badge badge--err">${esc(t('Falló'))}</span>`}</b>
          ${que ? `<span data-i18n-skip>${esc(P.recorte(que, 200))}</span>` : ''}${x.args && x.args.motivo ? `<span data-i18n-skip>${esc(P.recorte(x.args.motivo, 200))}</span>` : ''}${x.ok ? '' : `<span class="err" data-i18n-skip>${esc(P.recorte(x.resultado, 240))}</span>`}</div></div>`;
    }).join('') || `<p class="agr-vacio">${esc(t('No usó su computadora en esa respuesta.'))}</p>`;
    UI().dialogo({ titulo: t('Qué hizo, paso a paso'), descripcion: _fecha(d.inicio), cuerpo: n, ancho: 'lg' });
  }

  async function recibos(a) {
    let xs = [];
    try { xs = (await C.api(`/api/bots/${a.id}/recibos`)).recibos || []; } catch (e) { C.toast(e.message, 'error'); return; }
    const n = document.createElement('div');
    n.innerHTML = xs.length ? xs.map((r) => `<button class="row" type="button" data-turno="${esc(r.turno)}">
        <span class="row__title">${esc(_fecha(r.inicio))}</span><span class="row__meta">${esc(r.acciones === 1 ? t('1 acción') : fill(t('{n} acciones'), { n: r.acciones }))}</span></button>`).join('')
      : `<p class="agr-vacio">${esc(t('Todavía no usó su computadora.'))}</p>`;
    n.addEventListener('click', (e) => {
      const b = e.target.closest('[data-turno]');
      if (!b) return;
      _cerrarDialogo(n);
      recibo(a.id, b.dataset.turno);
    });
    UI().dialogo({ titulo: t('Qué hizo, paso a paso'), cuerpo: n, ancho: 'sm' });
  }

  async function delegaciones(a) {
    let xs = [];
    try { xs = (await C.api(`/api/bots/${a.id}/delegaciones`)).delegaciones || []; } catch (e) { C.toast(e.message, 'error'); return; }
    const n = document.createElement('div');
    n.innerHTML = xs.length ? xs.map((x) => {
      const s = P.estadoDelegacion(x, t);
      const punto = s.punto === 'spin' ? '<span class="spinner"></span>' : `<span class="dot dot--${s.punto}"></span>`;
      return `<button class="row row--2l" type="button" data-pid="${esc(x.project_id)}" data-tid="${esc(x.terminal_id)}">
        ${global.cliLogo ? global.cliLogo(x.cli || 'claude', 16) : ''}
        <span class="row__text"><span class="row__title" data-i18n-skip>${esc(x.terminal)} · ${esc(x.proyecto || '')}</span><span class="row__meta" data-i18n-skip>${esc(P.recorte(x.tarea, 140))}</span></span>
        <span class="row__meta agc-est">${punto}${esc(s.texto)}</span></button>`;
    }).join('') : `<p class="agr-vacio">${esc(t('Todavía no le pasó tareas a una terminal.'))}</p>`;
    n.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tid]');
      if (!b) return;
      _cerrarDialogo(n);
      C.irTerminal(b.dataset.pid, b.dataset.tid);
    });
    UI().dialogo({ titulo: t('Tareas que le pasó a terminales'), cuerpo: n, ancho: 'md' });
  }

  global.JarvisAgentesCompu = {
    init, cargar, cargarPronto, datos, montar, desmontar, pintar, dialogoPagina, evento, recibo, recibos, delegaciones,
    abierta: () => (V ? V.a.id : null),
  };
})(typeof window !== 'undefined' ? window : globalThis);
