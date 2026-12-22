// JARVIS — «Nueva terminal» (Ctrl+\): the entry box (sections/composer) with who does it
// and how you want to work with it. The empty project shows the same box (arranque.js).
//   QuickPicker.abrir({ tarea })     the dialog; `tarea` = text it comes with
//   QuickPicker.caja(host, { … })    the box itself, for whoever shows it on a page
//   QuickPicker.avisoTarea(d)        WS `terminal_tarea`: what happened with the task
// What you wrote stays (draft per project) until a terminal takes it.
(function (global) {
  'use strict';

  const OPCIONES = [
    { tipo: 'claude',      label: 'Claude Code' },
    { tipo: 'codex',       label: 'Codex' },
    { tipo: 'opencode',    label: 'OpenCode' },
    { tipo: 'qwen',        label: 'Qwen Code' },
    { tipo: 'antigravity', label: 'Antigravity' },
    { tipo: 'grok',        label: 'Grok Build' },
    { tipo: 'cursor',      label: 'Cursor' },
    { tipo: 'pi',          label: 'Pi' },
    { tipo: 'manual',      label: 'Terminal' },
  ];
  const LS_ULTIMA = 'jarvis.nueva.ia', LS_VISTA = 'jarvis.vista.nueva';
  const de = (tipo) => OPCIONES.find((o) => o.tipo === tipo);

  const _SUELTAS = new Set(('a al ante con de del desde e el en entre hacia hasta la las lo los para por que se sin sobre su un una y o u mi '
    + 'the an and or of to in on for with from into my our that it its at by').split(' '));
  /** The name a terminal is born with: what it is going to do, in a few words («Agregá
   *  un carrito»), or its AI. The server makes it unique («Claude Code #2»). */
  function nombreInicial(tipo, tarea) {
    const label = (de(tipo) || { label: 'Terminal' }).label;
    const frase = String(tarea || '').trim().split(/[\n.:;,!?()«»"`]/).map((x) => x.replace(/^[^\p{L}\p{N}/]+/u, '').trim()).find(Boolean);
    if (!frase || tipo === 'manual') return label;
    const out = [];
    for (const w of frase.split(/\s+/)) {
      if (out.length === 5 || (out.concat(w).join(' ').length > 30 && out.length)) break;
      out.push(w);
    }
    while (out.length > 1 && _SUELTAS.has(out[out.length - 1].toLowerCase())) out.pop();
    const n = out.join(' ').slice(0, 30);
    return n.length < 3 ? label : n[0].toUpperCase() + n.slice(1);
  }

  /** The AIs of this machine: the ones that open and the ones to install. `clis` is
   *  GET /api/clis; not known yet = all of them may be there. */
  function separar(clis) {
    const falta = (o) => { const c = (clis || []).find((x) => x && x.id === o.tipo); return !!c && !c.instalado; };
    const ias = OPCIONES.filter((o) => o.tipo !== 'manual');
    return { listas: ias.filter((o) => !falta(o)), faltan: ias.filter(falta) };
  }

  /** Who does it, unless you say otherwise: the last one you used if it is still here,
   *  else the first one that is, else Claude Code (to install). */
  function preferido(ultima, clis) {
    const { listas } = separar(clis);
    return listas.some((o) => o.tipo === ultima) ? ultima : (listas[0] || OPCIONES[0]).tipo;
  }

  /** What it is born with → [task, paths]. An AI receives the files as files; a plain
   *  terminal only has its line, so there the paths go in the text. */
  function tareaCon(tipo, texto, adjuntos) {
    const rutas = (adjuntos || []).map((a) => a.ruta).filter(Boolean), s = String(texto || '').trim();
    return tipo === 'manual' ? [[s, ...rutas].filter(Boolean).join(' '), []] : [s, rutas];
  }

  /** «hace 5 min» as [template, n]: the caller translates it. */
  function hace(ts, ahora) {
    const min = Math.max(0, Math.round((ahora - Date.parse(ts)) / 60000));
    if (Number.isNaN(min)) return ['', 0];
    if (min < 60) return ['hace {n} min', Math.max(1, min)];
    return min < 48 * 60 ? ['hace {n} h', Math.round(min / 60)] : ['hace {n} d', Math.round(min / 1440)];
  }

  /** The past conversations worth offering: not the ones a terminal has open, nor of an AI that isn't here. */
  const seguibles = (sesiones, clis) => {
    const listas = new Set(separar(clis).listas.map((o) => o.tipo));
    return (Array.isArray(sesiones) ? sesiones : []).filter((s) => s && s.id && !s.abierta && listas.has(s.cli));
  };

  const pure = { OPCIONES, nombreInicial, separar, preferido, tareaCon, hace, seguibles };
  global.QuickPicker = { _pure: pure, ...pure };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (typeof document === 'undefined') return;

  const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const _I = () => global.JarvisCliInstalar;
  const _leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const _escribir = (k, v) => { try { localStorage.setItem(k, v); } catch { /* no storage: not remembered */ } };

  /** What is known about this machine's CLIs now (null = nothing yet). */
  function _clis() {
    const d = global.JarvisClisEstado?.clis;
    if (Array.isArray(d)) return d;
    try { const x = JSON.parse(_leer('jarvis_clis_estado') || 'null'); return Array.isArray(x?.clis) ? x.clis : null; } catch { return null; }
  }
  const _falta = (tipo) => separar(_clis()).faltan.some((o) => o.tipo === tipo);
  const _chat = (tipo) => !!global.JarvisConversacion?.soporte?.(tipo);
  const _cuenta = (tipo) => { const c = (global.JarvisCuenta?.cuentas?.() || []).find((x) => x?.activa && x.tipo === tipo); return c ? (c.label || c.email || '') : ''; };

  /** The box. `alAbrir` = a terminal was opened. */
  function caja(host, { placeholder, tarea, zona, alAbrir } = {}) {
    const proyecto = _I()?.proyecto?.();
    let tipo = preferido(_leer(LS_ULTIMA), _clis()), elegido = false;
    const c = global.JarvisComposer.crear(host, {
      lugar: tarea ? null : `nueva.${proyecto}`,
      placeholder, etiqueta: '¿Qué tiene que hacer?', max: 20000, conservar: true, mic: true, zona,
      adjuntar: global.JarvisComposer.subir(() => 0),
      menciones: global.JarvisComposer.archivos(() => proyecto),
      boton: { texto: 'Empezar', vacio: 'Abrir' },
      async enviar({ texto, adjuntos }) {
        if (!_clis()) await _I()?.refrescar?.();           // first visit: is it installed?
        if (_falta(tipo)) { _pintar(); await _I()?.instalar?.(tipo); return false; }
        const [que, rutas] = tareaCon(tipo, texto, adjuntos);
        const ok = await global.JarvisCrearTerminal(tipo, que, { vista: _vista(), adjuntos: rutas, propia: true });
        if (ok) { _escribir(LS_ULTIMA, tipo === 'manual' ? (_leer(LS_ULTIMA) || '') : tipo); alAbrir?.(); }
        return ok;
      },
    });
    const _vista = () => (_chat(tipo) && _leer(LS_VISTA) === 'chat' ? 'chat' : 'terminal');

    function _elegir(boton, conTeclado) {
      const { listas, faltan } = separar(_clis());
      const it = (o, extra) => ({ label: t(o.label), icon: global.cliLogo(o.tipo, 16), ...extra });
      global.ui.menu(boton, [
        ...listas.map((o) => it(o, { checked: o.tipo === tipo, hint: _cuenta(o.tipo), onSelect: () => _poner(o.tipo) })),
        listas.length ? '-' : null,
        { label: t('Terminal sola'), icon: global.cliLogo('manual', 16), hint: t('sin IA'), checked: tipo === 'manual', onSelect: () => _poner('manual') },
        faltan.length ? { label: t(listas.length ? 'Instalar otra…' : 'Instalar…'), icon: 'download',
          items: faltan.map((o) => { const va = !!_I()?.enCurso?.(o.tipo); return it(o, { hint: va ? t('Instalando…') : '', disabled: va, onSelect: () => _I()?.instalar?.(o.tipo) }); }) } : null,
      ].filter(Boolean), { lado: 'bottom', alinear: 'start', teclado: conTeclado });
    }
    function _poner(nuevo) { tipo = nuevo; elegido = true; _pintar(); c.foco(); }

    function _pintar() {
      const clis = _clis();
      if (!elegido || _falta(tipo)) tipo = preferido(elegido ? null : _leer(LS_ULTIMA), clis);
      const falta = _falta(tipo), sola = tipo === 'manual', nombre = t(sola ? 'Terminal sola' : de(tipo).label);
      const instalar = falta && t(_I()?.enCurso?.(tipo) ? 'Instalando {x}…' : 'Instalar {x}').replace('{x}', nombre);
      c.opciones({
        placeholder: sola ? 'Un comando, si querés. Queda escrito, sin ejecutarse' : placeholder,
        boton: falta ? { texto: instalar, vacio: instalar } : { texto: 'Empezar', vacio: 'Abrir' },
      });
      c.controles([
        { id: 'quien', etiqueta: 'Quién lo hace', valor: nombre, icono: global.cliLogo(tipo, 16), kbd: global.JarvisControls?.label?.('quick-terminal'), abrir: _elegir },
        { id: 'vista', etiqueta: 'Cómo trabajar', valor: _chat(tipo) && !falta ? _vista() : null,
          opciones: [{ valor: 'terminal', texto: 'Terminal' }, { valor: 'chat', texto: 'Chat' }],
          elegir(v) { _escribir(LS_VISTA, v); global.dispatchEvent(new CustomEvent('jw-vista-nueva', { detail: { vista: v } })); } },
      ]);
      c.nota(falta ? t('{x} no está instalado en esta computadora. Lo que escribas queda acá.').replace('{x}', nombre) : '');
    }
    const _alCambiar = () => _pintar();
    for (const ev of ['clis-estado', 'jw-vista-nueva', 'jarvis:lang']) global.addEventListener(ev, _alCambiar);
    _pintar();
    if (tarea) { c.poner(tarea); if (/^\n/.test(tarea)) c.caja.setSelectionRange(0, 0); }   // it comes with context: what you want goes first
    _I()?.refrescar?.();                                                // one may have been installed by hand

    return { ...c, elegirQuien: () => _elegir(c.el.querySelector('[data-ctl="quien"]'), true),
      destruir() { for (const ev of ['clis-estado', 'jw-vista-nueva', 'jarvis:lang']) global.removeEventListener(ev, _alCambiar); c.destruir(); } };
  }

  /** «Seguir una conversación»: the last ones of this project. In a page, a few rows; in the
   *  dialog, one link that opens the list. Nothing to offer = nothing is shown. */
  async function anteriores(host, { filas = 0, alAbrir } = {}) {
    const proyecto = _I()?.proyecto?.();
    let lista = [];
    try { const r = await fetch(`/api/projects/${proyecto}/sesiones`); if (r.ok) lista = seguibles(await r.json(), _clis()); } catch { /* nothing to offer */ }
    if (!lista.length || !host.isConnected) return;
    const titulo = (s) => s.titulo || de(s.cli).label;
    const cuando = (s) => { const [f, n] = hace(s.ts, Date.now()); return f && t(f).replace('{n}', n); };
    const seguir = async (s) => {
      const vista = _chat(s.cli) && _leer(LS_VISTA) === 'chat' ? 'chat' : 'terminal';
      if (await global.JarvisCrearTerminal(s.cli, '', { reanudar: s.id, nombre: nombreInicial(s.cli, s.titulo), vista })) alAbrir?.();
    };
    const caja = document.createElement('div');
    caja.className = 'nt-ant';
    const boton = (clase, html, alClick) => { const b = document.createElement('button'); b.type = 'button'; b.className = clase; b.innerHTML = html; b.addEventListener('click', alClick); caja.append(b); };
    const menu = (e) => global.ui.menu(e.currentTarget, lista.slice(0, 30).map((s) => ({ label: titulo(s), icon: global.cliLogo(s.cli, 16), hint: cuando(s), onSelect: () => seguir(s) })),
      { lado: 'bottom', alinear: 'start', teclado: e.detail === 0 });
    if (filas) {
      const h = document.createElement('h3'); h.className = 'section-title'; h.textContent = 'Seguir una conversación'; caja.append(h);
      for (const s of lista.slice(0, filas)) {
        boton('row', `${global.cliLogo(s.cli, 16)}<span class="row__title"></span><span class="row__meta"></span>`, () => seguir(s));
        const b = caja.lastChild;
        b.setAttribute('data-i18n-skip', ''); b.querySelector('.row__title').textContent = titulo(s); b.querySelector('.row__meta').textContent = cuando(s);
      }
      if (lista.length > filas) boton('btn btn--ghost btn--sm', 'Ver más', menu);
    } else boton('btn btn--ghost btn--sm', `Seguir una conversación anterior${CHEV}`, menu);
    host.append(caja);
  }

  let _abierto = null;
  function abrir({ tarea } = {}) {
    if (_abierto || global.JarvisArranque?.recibir?.(tarea)) return;      // the empty project already shows this box
    const cuerpo = document.createElement('div');
    cuerpo.className = 'nt';
    let c = null;
    // With an agent on screen nothing else says which project it goes to.
    const donde = global.JarvisShell?.modo?.() === 'agente' && global.JarvisProyecto?.()?.nombre;
    const titulo = donde ? t('Nueva terminal en {p}').replace('{p}', () => donde) : t('Nueva terminal');
    global.ui.dialogo({
      titulo, cuerpo, ancho: 'md', clase: 'nt-dlg',
      alMontar(terminar) {
        _abierto = terminar;
        c = caja(cuerpo, { tarea, placeholder: 'Qué tiene que hacer. Podés dejarlo vacío', zona: cuerpo.closest('.dialog'), alAbrir: () => terminar(true) });
        anteriores(cuerpo, { alAbrir: () => terminar(true) });
        // The same key again: another AI, without the mouse.
        cuerpo.addEventListener('keydown', (e) => {
          if (!global.JarvisControls?.esAtajo?.('quick-terminal', e)) return;
          e.preventDefault(); e.stopPropagation(); c.elegirQuien();
        });
      },
    }).then(() => { _abierto = null; c?.destruir(); });
  }
  const cerrar = () => _abierto?.(null);

  function avisoTarea(d) {
    global.dispatchEvent(new CustomEvent('jw-terminal-tarea', { detail: d }));      // its Chat, if it is open
    if (d.estado === 'esperando') {
      global.toast?.(`${d.motivo}. ${t('Le paso la tarea apenas esté listo.')}`, 'warning', 10000,
        { accion: { texto: t('Ir'), alHacer: () => global.JarvisIrATerminal?.(null, d.terminal_id) } });
    } else if (d.estado === 'no_entregada') {
      global.toast?.(t('No le pude pasar la tarea: {m}').replace('{m}', () => d.motivo || '?'), 'error', 20000,
        { accion: { texto: t('Copiar la tarea'), alHacer: () => { navigator.clipboard?.writeText(d.tarea || '').catch(() => {}); } } });
    }
  }

  Object.assign(global.QuickPicker, { abrir, cerrar, caja, anteriores, avisoTarea, estaAbierto: () => !!_abierto });
})(typeof window !== 'undefined' ? window : globalThis);
