// JARVIS — the Chat of a terminal: the same session as its CLI, as a conversation.
// The server reads the CLI's transcript (plotspace/core/conversacion) and sends neutral
// items; what you write in the box goes to the CLI's prompt. Nothing restarts when you
// switch between Terminal and Chat.
//   JarvisConversacion.montar(host, { id, tipo, nombre, projectId, modo, tarea, creada }) →
//     { foco(), mostrar(si), destruir() }        modo 'pie' = only the box, under the terminal;
//     tarea, creada = what it was born with: shown at once while its CLI starts
//   JarvisConversacion.soporte(tipo) → 'completo' | 'pie' | null (its stand-in answers it)
//   JarvisConversacion.persona({ texto, ts }) / .ia({ md, ts }) → an element with the look of
//     conversacion.css, for other chats
(function (global) {
  'use strict';

  const P = global.JarvisConversacionPure;
  const _soporte = global.JarvisConversacion?.soporte;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const con = (s, x) => Object.entries(x).reduce((a, [k, v]) => a.replace(`{${k}}`, () => v), t(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = (n, px) => global.icon?.(n, px) || '';
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const CHEV = svg('<path d="m9 6 6 6-6 6"/>');
  const ABAJO = svg('<path d="M12 5v14"/><path d="m6 13 6 6 6-6"/>');
  const crearEl = (html) => { const d = document.createElement('template'); d.innerHTML = html.trim(); return d.content.firstElementChild; };
  const LARGO = 12;                      // lines of a message of yours before «Ver todo»
  const ARRANCA_MS = 15_000;             // what a CLI takes to open, at most
  const NACE_MS = 180_000;               // a terminal this young may still be on its way to its task

  // ── Pieces ────────────────────────────────────────────────────
  function _hora(ts) {
    const d = new Date(ts || '');
    if (Number.isNaN(d.getTime())) return '';
    const hm = { hour: '2-digit', minute: '2-digit' };
    return d.toLocaleString(global.JarvisI18n?.lang?.() || undefined, new Date().toDateString() === d.toDateString() ? hm : { day: 'numeric', month: 'short', ...hm });
  }
  const _btnCopiar = () => `<button type="button" class="btn-icon btn-icon--sm" data-copiar aria-label="${esc(t('Copiar'))}" data-tip="${esc(t('Copiar'))}">${ico('copy', 14)}</button>`;
  const _meta = (ts) => `<span class="cnv-meta">${_btnCopiar()}${esc(_hora(ts))}</span>`;
  async function _copiar(b, texto) {
    try { await navigator.clipboard.writeText(texto); } catch { return; }
    b.innerHTML = ico('check', 14);
    setTimeout(() => { b.innerHTML = ico('copy', 14); }, 1500);
  }
  /** Your message. */
  function persona({ texto, ts, imagenes = 0, entrega }) {
    const limpio = String(texto || '').replace(/\[Image #\d+\]\s?/g, '').trim();
    const largo = limpio.split('\n').length > LARGO || limpio.length > 1200;
    const el = crearEl(`<div class="cnv-persona${entrega === 'en_cola' ? ' en-cola' : ''}" data-i18n-skip>
      ${limpio ? `<div class="cnv-tx${largo ? ' es-largo' : ''}">${esc(limpio)}</div>` : ''}
      ${largo ? `<button type="button" class="link" data-todo>${esc(t('Ver todo'))}</button>` : ''}
      ${imagenes ? `<small>${esc(imagenes === 1 ? t('1 imagen') : con('{n} imágenes', { n: imagenes }))}</small>` : ''}
      ${entrega === 'en_cola' ? `<small>${esc(t('En cola: lo lee apenas pueda'))}</small>` : ''}${ts ? _meta(ts) : ''}</div>`);
    el.querySelector('[data-todo]')?.addEventListener('click', (e) => {
      const corto = el.querySelector('.cnv-tx').classList.toggle('es-largo');
      e.target.textContent = t(corto ? 'Ver todo' : 'Ver menos');
    });
    el.querySelector('[data-copiar]')?.addEventListener('click', (e) => _copiar(e.currentTarget, limpio));
    return el;
  }
  const _RUTA = /^(?!https?:)[\w@.~/-]*[\w-]\.[a-z][a-z0-9]{0,7}(?::(\d+))?(?::\d+)?$/i;
  /** What the AI says. */
  function ia({ md, ts }) {
    const el = crearEl(`<div class="cnv-ia" data-i18n-skip><div class="md">${global.JarvisMarkdown.html(md)}</div></div>`);
    for (const pre of el.querySelectorAll('pre')) {
      const caja = crearEl(`<div class="cnv-cod">${_btnCopiar()}</div>`);
      pre.replaceWith(caja);
      caja.prepend(pre);
      caja.lastElementChild.addEventListener('click', (e) => _copiar(e.currentTarget, pre.textContent));
    }
    for (const c of el.querySelectorAll('code')) if (c.parentElement.tagName !== 'PRE' && _RUTA.test(c.textContent)) c.dataset.ruta = '';
    el.addEventListener('click', (e) => {
      const c = e.target.closest('code[data-ruta]');
      if (!c || !getSelection().isCollapsed) return;
      const linea = _RUTA.exec(c.textContent)[1];
      global.JarvisAbrirArchivo?.(c.textContent.replace(/(:\d+)+$/, ''), linea ? Number(linea) : undefined);
    });
    if (ts) { const x = crearEl(_meta(ts)); el.append(x); x.querySelector('[data-copiar]').addEventListener('click', (e) => _copiar(e.currentTarget, md)); }
    return el;
  }
  const _num = (a) => (a.mas || a.menos ? `<span class="cnv-num">${a.mas ? `<span class="cnv-mas">+${a.mas}</span>` : ''}${a.menos ? `<span class="cnv-menos">−${a.menos}</span>` : ''}</span>` : '');

  function _verCambios(ruta) {
    global.JarvisDock?.open?.('review');
    const rel = ruta && global.JarvisAbrirRapido?.normalizarRuta?.(ruta, global.JarvisProyecto?.()?.ruta);
    if (rel) global.JarvisReview?.verArchivo?.(rel);
  }

  /** Leaves in `padre` exactly `hijos`, touching only what moved. */
  function _ordenar(padre, hijos) {
    const van = new Set(hijos);
    for (const x of [...padre.children]) if (!van.has(x)) x.remove();
    hijos.forEach((x, i) => { if (padre.children[i] !== x) padre.insertBefore(x, padre.children[i] || null); });
  }

  // ── One Chat ──────────────────────────────────────────────────
  function montar(host, { id, tipo, nombre, projectId, modo, tarea, creada }) {
    const completo = modo !== 'pie';
    const quien = () => nombre || t('la IA');
    const m = P.crear();
    let est = {}, act = { fase: null, texto: '' }, antes = 0, soporte = null, sesion = null;
    let pend = null, qi = 0, resp = {};             // the open question, which of its parts, what was answered
    const nace = !!tarea && Math.abs(Date.now() - Date.parse(creada)) < NACE_MS;
    let local = nace ? { id: 'local', tipo: 'persona', texto: tarea, nace } : null;        // what you just sent, until the CLI has it
    let vivo = '';                                  // what it is saying, before it is in the transcript
    let visible = false, destruido = false, ws = null, intento = 0, tWs = 0, reloj = 0, cuadro = 0;
    let abajo = true;                               // reading the end: new things keep you there
    const abiertos = new Set(), nodos = new Map();  // open lines · turn id → { el, bloques: Map(block id → { firma, els }) }

    const el = crearEl(`<div class="jw-chat${completo ? '' : ' jw-chat--pie'}">
      ${completo ? '<div class="cnv" tabindex="0" role="log"><div class="cnv-col"></div></div>' : ''}
      <div class="cnv-pie"><button type="button" class="btn btn--sm cnv-ir" data-i18n-skip hidden></button><div class="cnv-tareas" data-i18n-skip hidden></div></div></div>`);
    host.appendChild(el);
    const $ = (s) => el.querySelector(s);
    const cnv = $('.cnv'), col = $('.cnv-col'), irFin = $('.cnv-ir'), tareasEl = $('.cnv-tareas');
    const url = `/api/terminals/${id}/conversacion`;
    const aTerminal = () => global.JarvisTarjetas?.cambiarVista?.(id, 'terminal');
    const enlace = (texto = 'Ver en la terminal') => (completo ? { texto: t(texto), alHacer: aTerminal } : null);

    async function _post(ruta, cuerpo) {
      let r;
      try { r = await fetch(`${url}/${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo || {}) }); }
      catch { throw new Error(t('Jarvis no responde. Lo que escribiste sigue acá.')); }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${r.status}`), { status: r.status });
      return d;
    }

    // ── The box ─────────────────────────────────────────────────
    const c = global.JarvisComposer.crear($('.cnv-pie'), {
      lugar: `terminal.${id}`, placeholder: con('Escribile a {x}', { x: quien() }), mic: true, zona: host,
      adjuntar: global.JarvisComposer.subir(() => id),
      menciones: global.JarvisComposer.archivos(() => projectId),
      comandos: _comandos,
      historial: () => m.textos(),
      frenar: () => _post('interrumpir').catch((e) => { if (e.status !== 409) c.nota(e.message, { tono: 'err' }); }),
      async enviar({ texto, adjuntos }) {
        const comando = P.esComando(texto);
        if (!comando) {
          local = { id: 'local', tipo: 'persona', texto, imagenes: adjuntos.filter((a) => /^image\//.test(a.tipo)).length };
          abajo = true; _pintar();
        }
        try {
          const r = await _post('mensaje', { texto, comando, adjuntos: adjuntos.map((a) => a.ruta).filter(Boolean) });
          if (r.ok || r.estado === 'pide') {
            c.nota('');
            if (comando && await _soloTerminal(texto)) aTerminal();       // it opened a screen of the CLI
            return;
          }
          throw new Error(r.motivo || t('No le llegó'));
        } catch (e) { local = null; _pintar(); throw Object.assign(e, { accion: enlace() }); }
      },
    });

    let _cmds = null;
    const _soloTerminal = async (texto) => (await _listaComandos().catch(() => [])).some((x) => x.terminal && x.nombre === texto.split(/\s/)[0]);
    async function _comandos(q) {
      return P.filtrarComandos(await _listaComandos(), q).map((x) => (
        { valor: x.nombre, titulo: x.nombre, detalle: x.terminal ? `${x.detalle} · ${t('en la terminal')}` : x.detalle || '', directo: !x.argumento }));
    }
    function _listaComandos() {
      if (!_cmds) {
        _cmds = fetch(`${url}/comandos`).then((r) => (r.ok ? r.json() : { comandos: [] })).then((d) => d.comandos || []);
        _cmds.catch(() => { _cmds = null; });
      }
      return _cmds;
    }

    // Model and permissions: only what this CLI told about itself.
    async function _cambiar(ruta, cuerpo) {
      try {
        const r = await _post(ruta, cuerpo);
        if (!r.ok && r.estado !== 'pide') throw new Error(r.motivo || t('No se pudo cambiar'));
        c.nota('');
      } catch (e) { c.nota(e.message, { tono: 'err', accion: enlace() }); }
    }
    const _menu = (b, k, items) => global.ui.menu(b, items, { lado: 'top', alinear: 'start', teclado: k });
    function _elegirModelo(b, k) {
      if (tipo !== 'claude') { _cambiar('mensaje', { texto: '/model', comando: true }); return; }      // its own menu comes as a question
      const hoy = (est.dicho || P.modelo(est.modelo)).toLowerCase();
      _menu(b, k, [
        ...[['opus', 'Opus', 'El más capaz'], ['sonnet', 'Sonnet', 'Equilibrado'], ['haiku', 'Haiku', 'El más rápido']].map(([v, l, h]) => (
          { label: l, hint: t(h), checked: hoy.startsWith(v), onSelect: () => _cambiar('modelo', { modelo: v }) })),
        '-',
        { label: t('Cuánto piensa'), items: [['low', 'Poco'], ['medium', 'Normal'], ['high', 'Mucho'], ['max', 'Todo lo posible']].map(([v, l]) => (
          { label: t(l), checked: est.esfuerzo === v, onSelect: () => _cambiar('modelo', { esfuerzo: v }) })) },
        { group: t('Queda elegido también para las próximas') },
      ]);
    }
    const _elegirModo = (b, k) => _menu(b, k, P.MODOS.map((x) => ({ label: t(x.texto), hint: t(x.detalle), checked: x.valor === est.modo, onSelect: () => _cambiar('modo', { modo: x.valor }) })));
    function _pintarControles() {
      const { usados, ventana } = est.contexto || {};
      const lleno = usados && ventana ? Math.round((usados / ventana) * 100) : 0;
      c.controles([
        { id: 'modelo', etiqueta: 'Modelo', valor: est.dicho || P.modelo(est.modelo), abrir: _elegirModelo },
        { id: 'modo', etiqueta: 'Permisos', valor: t(P.modo(est.modo)), abrir: tipo === 'claude' && est.modo !== 'bypassPermissions' ? _elegirModo : undefined },
        { id: 'contexto', etiqueta: 'Cuando se llena, resume la conversación y sigue', valor: lleno >= 80 ? con('Conversación al {n} %', { n: lleno }) : null },
      ]);
    }

    // ── A question of the CLI in the place of the text ──────────
    /** The item of the conversation that the box is asking about. */
    const _enBoca = () => (pend?.paso_id && m.de.get(pend.paso_id)?.items.find((x) => x.id === pend.paso_id)) || null;
    function _preguntar() {
      const qs = P.preguntas(pend, t, _enBoca());
      if (!pend || !qs.length) { c.preguntar(null); return; }
      const q = qs[Math.min(qi, qs.length - 1)], esta = pend;
      c.preguntar({ ...q, codigo: q.codigo || P.cambio(q.cambio), diff: !!q.cambio, enlace: enlace(), atras: qi ? () => { qi--; _preguntar(); } : null,
        cancelar: esta.via === 'teclas' && esta.clase !== 'panel' ? () => _contestar(esta, { tecla: 'esc' }) : null,
        async responder(valor, texto) {
          let cuerpo;
          if (esta.clase === 'pregunta' && q.clave !== 'teclas') {
            resp[q.clave] = q.varias ? [...valor, ...(texto ? [texto] : [])] : (texto || valor);
            if (qi < qs.length - 1) { qi++; _preguntar(); return; }
            cuerpo = { decision: 'permitir', respuestas: resp };
          } else if (q.clave === 'teclas') cuerpo = { tecla: valor, ...(texto && { texto }) };
          else if (valor === 'negar') cuerpo = { decision: 'negar', mensaje: texto || '' };
          else cuerpo = q.clave === 'plan' ? { decision: 'permitir', modo: valor } : { decision: valor };
          await _contestar(esta, cuerpo);
        } });
    }
    async function _contestar(esta, cuerpo) {
      try { await _post('responder', { pendiente_id: esta.id, ...cuerpo }); }
      catch (e) { if (e.status !== 409) { c.nota(e.message, { tono: 'err', accion: enlace() }); return; } }      // 409: answered elsewhere
      if (pend === esta) { pend = null; _preguntar(); }
    }

    // ── Paint ───────────────────────────────────────────────────
    // The server knows if the CLI is really at it; a transcript cut in the middle says «active» for ever.
    const activo = () => (act.fase === null ? !!est.turno?.activo : act.fase === 'trabajando' || act.fase === 'esperando');
    const _pintar = () => { if (completo && !cuadro && !destruido) cuadro = requestAnimationFrame(_pintarYa); };
    function _pintarYa() {
      cancelAnimationFrame(cuadro); cuadro = 0;
      if (destruido || !completo) return;
      const ult = m.turnos[m.turnos.length - 1], corre = activo();
      const orden = [];
      for (const tu of m.turnos) {
        let n = nodos.get(tu.id);
        const nuevo = !n;
        if (nuevo) { n = { el: crearEl('<section class="cnv-turno"></section>'), bloques: new Map() }; nodos.set(tu.id, n); }
        orden.push(n.el);
        if (nuevo || m.sucios.has(tu.id) || tu === ult) _pintarTurno(n, P.bloques(tu, { activo: corre && tu === ult }));
      }
      for (const [k, n] of nodos) if (k !== 'cola' && !m.turnos.some((x) => x.id === k)) { n.el.remove(); nodos.delete(k); }
      m.sucios.clear();
      // What has no place in the talk yet: waiting its turn, or just sent.
      const cola = m.cola.map((x) => ({ k: 'persona', id: x.id, item: x }));
      if (local) cola.push({ k: 'persona', id: 'local', item: corre && !local.nace ? { ...local, entrega: 'en_cola' } : local });
      if (local?.nace) cola.push({ k: 'trabajo', id: 'nace', items: [], vivo: true, abre: true });
      if (cola.length) {
        let n = nodos.get('cola');
        if (!n) { n = { el: crearEl('<section class="cnv-turno"></section>'), bloques: new Map() }; nodos.set('cola', n); }
        _pintarTurno(n, cola); orden.push(n.el);
      } else nodos.delete('cola');
      _ordenar(col, [...(antes ? [_botonAntes()] : []), ...(orden.length ? orden : [_vacio()])]);
      if (abajo) _alFinal(); else _pintarIr();
      _reloj();
    }
    function _pintarTurno(n, bloques) {
      const hijos = [], quedan = new Set();
      for (const b of bloques) {
        const firma = JSON.stringify([b.k, b.ms, b.item || b.items || b.archivos, abiertos.has(b.id), b.vivo ? [act.fase, act.texto, vivo] : 0, !!b.item && b.item === _enBoca()]);
        let x = n.bloques.get(b.id);
        if (!x || x.firma !== firma) { x = { firma, els: _bloque(b) }; n.bloques.set(b.id, x); }
        quedan.add(b.id);
        hijos.push(...x.els);
      }
      for (const k of n.bloques.keys()) if (!quedan.has(k)) n.bloques.delete(k);
      _ordenar(n.el, hijos);
    }

    /** The elements of a block. */
    function _bloque(b) {
      const x = b.item;
      switch (b.k) {
        case 'persona': return [persona(x)];
        case 'texto': return [ia(x)];
        case 'trabajo': return _trabajo(b);
        case 'archivos': return [_archivos(b.archivos)];
        case 'plan': {
          const e = crearEl(`<section class="cnv-plan" data-i18n-skip><h4>${esc(t('Plan'))}<span>${esc(t({ ok: 'Aprobado', corriendo: 'Espera tu respuesta' }[x.estado] || 'Sin aprobar'))}</span></h4></section>`);
          e.append(ia({ md: x.md }));
          return [e];
        }
        case 'pregunta': {
          if (x === _enBoca()) return [];                 // the box below is asking it
          const r = x.respuestas || {};
          return [crearEl(`<dl class="cnv-dicho" data-i18n-skip>${(x.preguntas || []).map((q) => { const v = r[q.question]; return `<dt>${esc(q.question)}</dt>${v ? `<dd>${esc(Array.isArray(v) ? v.join(', ') : v)}</dd>` : ''}`; }).join('')}</dl>`)];
        }
        case 'comando': return [crearEl(`<div class="cnv-aviso" data-i18n-skip><code>${esc(x.texto)}</code>${x.salida ? `\n${esc(x.salida.slice(0, 1200))}` : ''}</div>`)];
        case 'compactado': return [crearEl(`<div class="cnv-corte" data-i18n-skip>${esc(t('Resumió lo anterior para seguir'))}</div>`)];
        case 'aviso': {
          const e = crearEl(`<div class="cnv-aviso${x.nivel === 'error' ? ' cnv-aviso--err' : ''}" data-i18n-skip>${esc(x.clave === 'interrumpido' ? t('Lo frenaste') : x.texto)}</div>`);
          if (x.nivel === 'error') { const l = crearEl(`<button type="button" class="link">${esc(t('Ver en la terminal'))}</button>`); l.addEventListener('click', aTerminal); e.append(' ', l); }
          return [e];
        }
        default: return [];
      }
    }
    function _trabajo(b) {
      const abierto = abiertos.has(b.id), hay = b.items.length > 0, espera = b.vivo && act.fase === 'esperando';
      if (espera && !hay) return vivo ? [ia({ md: vivo })] : [];             // the box below is asking
      const texto = b.abre && !vivo && act.fase !== 'trabajando' ? t('Abriendo') : espera ? t('Espera tu respuesta') : (b.vivo ? (act.texto || (vivo ? t('Escribiendo') : P.ahora(b.items, t))) : P.resumen(b.items, t));
      const linea = crearEl(`<${hay ? 'button type="button"' : 'div'} class="cnv-trabajo" ${hay ? `aria-expanded="${abierto}"` : ''} data-i18n-skip>${b.vivo && !espera ? '<span class="spinner"></span>' : (hay ? CHEV : '')}<span>${esc(texto)}</span><span class="cnv-ms"${b.vivo && !espera ? ' data-reloj' : ''}>${esc(espera ? '' : (b.vivo ? _corre() : P.tiempo(b.ms)))}</span></${hay ? 'button' : 'div'}>`);
      const out = b.vivo && vivo ? [ia({ md: vivo }), linea] : [linea];
      if (hay) linea.addEventListener('click', () => { if (abierto) abiertos.delete(b.id); else abiertos.add(b.id); abajo = false; m.sucios.add(m.de.get(b.items[0].id)?.id); _pintarYa(); });
      if (abierto) { const l = crearEl('<div class="cnv-pasos" data-i18n-skip></div>'); b.items.forEach((x) => l.append(_paso(x))); out.push(l); }
      return out;
    }
    const _vistos = new Map();             // step id → its open output, so a repaint doesn't close it
    function _paso(x) {
      if (x.tipo !== 'paso') return crearEl(`<div class="cnv-dice">${esc(x.tipo === 'texto' ? x.md : x.texto)}</div>`);
      const p = P.paso(x, t), abre = x.salida || x.orden || (x.clase === 'editar' && x.ref);
      const e = crearEl(`<div class="cnv-paso"><${abre ? `button type="button" aria-expanded="${_vistos.has(x.id)}"` : 'div'} class="cnv-paso-l"><span>${esc(p.verbo)}</span><code${x.archivo || x.que ? ` data-tip="${esc(x.archivo || x.que)}"` : ''}>${esc(p.que)}</code>${_num(x)}${p.fin ? `<span class="${x.estado === 'error' ? 'cnv-fallo' : ''}">${esc(p.fin)}</span>` : ''}</${abre ? 'button' : 'div'}></div>`);
      if (_vistos.has(x.id)) e.append(_vistos.get(x.id));
      if (abre) e.firstElementChild.addEventListener('click', () => _verPaso(x, e));
      return e;
    }
    async function _verPaso(x, e) {
      const b = e.firstElementChild, ya = _vistos.get(x.id);
      abajo = false;
      b.setAttribute('aria-expanded', String(!ya));
      if (ya) { ya.remove(); _vistos.delete(x.id); return; }
      const pre = crearEl(`<pre class="cnv-salida" tabindex="0">${esc([x.orden, x.salida].filter(Boolean).join('\n\n'))}</pre>`);
      e.append(pre); _vistos.set(x.id, pre);
      if (!x.ref || (x.clase !== 'editar' && !x.recortada)) return;
      if (!pre.textContent) pre.innerHTML = '<span class="spinner"></span>';
      try {
        const r = await fetch(`${url}/paso?ref=${x.ref.join(',')}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        const ls = P.lineasDiff(d.diff);
        if (ls.length) pre.innerHTML = ls.map((l) => (/^[+-]/.test(l) ? `<span class="${l[0] === '+' ? 'mas' : 'menos'}">${esc(l)}</span>` : `${esc(l)}\n`)).join('');
        else pre.textContent = [x.orden, d.salida].filter(Boolean).join('\n\n') || t('Sin salida');
      } catch { if (pre.querySelector('.spinner')) pre.textContent = t('No se pudo leer'); }
    }
    function _archivos(l) {
      const e = crearEl(`<div class="cnv-archivos" data-i18n-skip>${l.slice(0, 6).map((a, i) => `<button type="button" class="cnv-arch" data-i="${i}" data-tip="${esc(t('Ver el cambio'))}">${ico('file', 14)}<span>${esc(a.nombre)}</span>${_num(a)}</button>`).join('')}
        ${l.length > 6 ? `<button type="button" class="cnv-arch cnv-arch--todos" data-i="-1"><span>${esc(con('y {n} más', { n: l.length - 6 }))}</span></button>` : ''}</div>`);
      e.addEventListener('click', (ev) => { const b = ev.target.closest('[data-i]'); if (b) _verCambios(l[Number(b.dataset.i)]?.ruta); });
      return e;
    }
    let _antesEl = null, _vacioEl = null;
    function _botonAntes() {
      if (!_antesEl) {
        _antesEl = crearEl('<button type="button" class="btn btn--ghost btn--sm cnv-antes" data-i18n-skip></button>');
        _antesEl.addEventListener('click', _traerAntes);
      }
      _antesEl.textContent = t('Ver lo anterior');
      return _antesEl;
    }
    function _vacio() {
      _vacioEl = _vacioEl || crearEl('<p class="cnv-vacio" data-i18n-skip></p>');
      _vacioEl.textContent = soporte === 'completo' || soporte === 'sin_vivo' ? t('Todavía no hay mensajes.') : (soporte === 'ninguno' ? t('La conversación de este programa solo se ve en la terminal.') : '');
      return _vacioEl;
    }
    async function _traerAntes() {
      if (!antes || _antesEl?.getAttribute('aria-busy') === 'true') return;
      _botonAntes().setAttribute('aria-busy', 'true');
      try {
        const r = await fetch(`${url}?antes=${antes}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json(), quieto = _sostener();
        m.anteponer(d.items); antes = d.antes || 0; abajo = false;
        _pintarYa();
        quieto();
      } catch { global.toast?.(t('No se pudo leer lo anterior'), 'error'); }
      _antesEl.removeAttribute('aria-busy');
    }

    // The checklist the AI keeps, while it works on it.
    let _verTareas = false;
    function _pintarTareas() {
      const l = est.tareas || [], hechas = l.filter((x) => x.estado === 'completed').length;
      tareasEl.hidden = !completo || !l.length || hechas === l.length || !activo();
      if (tareasEl.hidden) return;
      const va = l.find((x) => x.estado === 'in_progress') || l.find((x) => x.estado !== 'completed');
      tareasEl.innerHTML = `<button type="button" class="cnv-trabajo" aria-expanded="${_verTareas}">${CHEV}<span>${esc(con('{i} de {n}', { i: hechas + 1, n: l.length }))} · ${esc(va.texto)}</span></button>
        ${_verTareas ? `<ul>${l.map((x) => `<li data-e="${esc(x.estado)}">${x.estado === 'completed' ? ico('check', 14) : (x.estado === 'in_progress' ? '<span class="spinner"></span>' : '')}${esc(x.texto)}</li>`).join('')}</ul>` : ''}`;
      tareasEl.firstElementChild.addEventListener('click', () => { _verTareas = !_verTareas; _pintarTareas(); });
    }

    // ── Scroll ──────────────────────────────────────────────────
    /** Holds the turn you are reading where it is while things are added above it. Off
     *  screen turns have an estimated height, so it is checked again as they are measured. */
    function _sostener() {
      const arriba = cnv.getBoundingClientRect(), escala = arriba.height / cnv.offsetHeight || 1;
      const t0 = [...col.children].find((x) => x.classList.contains('cnv-turno') && x.getBoundingClientRect().bottom > arriba.top);
      const y = t0?.getBoundingClientRect().top;
      const fijar = (n) => {
        if (!t0?.isConnected) return;
        const dy = (t0.getBoundingClientRect().top - y) / escala;
        if (Math.abs(dy) >= 1) cnv.scrollTop += dy;
        if (n) requestAnimationFrame(() => fijar(n - 1));
      };
      return () => fijar(3);
    }
    const _lejos = () => cnv.scrollHeight - cnv.scrollTop - cnv.clientHeight;
    function _alFinal() { cnv.scrollTop = cnv.scrollHeight; _pintarIr(); }
    function _pintarIr() { irFin.hidden = _lejos() < 160; irFin.innerHTML = `${ABAJO}${esc(t('Ir al final'))}`; }
    let ro = null, alto = 0;
    if (completo) {
      cnv.addEventListener('scroll', () => {
        // A different height = the box grew (a question): it wasn't you who moved away from the end.
        if (!cnv.clientHeight || cnv.clientHeight !== alto) return;
        abajo = _lejos() < 48; _pintarIr();
        if (antes && cnv.scrollTop < 40) _traerAntes();
      }, { passive: true });
      irFin.addEventListener('click', () => { abajo = true; _alFinal(); c.foco(); });
      // The tile changed size, or something above the end grew: you stay at the end.
      ro = new ResizeObserver(() => { alto = cnv.clientHeight; if (abajo && alto) _alFinal(); });
      ro.observe(cnv); ro.observe(col);
      // Page keys read the conversation from the box, where they do nothing else.
      c.caja.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (e.key !== 'PageUp' && e.key !== 'PageDown')) return;
        e.preventDefault();
        cnv.scrollBy({ top: (e.key === 'PageUp' ? -0.85 : 0.85) * cnv.clientHeight });
      });
    }

    // ── Seconds of the live line ────────────────────────────────
    let _desde = 0;
    const _corre = () => { const d = Date.parse(est.turno?.desde || act.desde || '') || _desde; return d ? P.tiempo(Math.max(0, Date.now() - d)) : ''; };
    function _reloj() {
      const va = visible && completo && activo();
      if (!activo()) _desde = 0; else _desde = _desde || Date.now();
      if (va && !reloj) reloj = setInterval(() => { for (const x of col.querySelectorAll('[data-reloj]')) x.textContent = _corre(); }, 1000);
      else if (!va && reloj) { clearInterval(reloj); reloj = 0; }
    }

    // ── What the server says ────────────────────────────────────
    function _ops(ops) {
      for (const o of ops) {
        if (o.op === 'poner') {
          m.poner(o.item);
          if (o.item.tipo === 'texto') vivo = '';
          if (o.item.tipo === 'persona') local = null;
          est.dicho = P.modeloDicho(o.item) || est.dicho;
        } else if (o.op === 'quitar') m.quitar(o.ids);
        else if (o.op === 'estado') _estado(o.estado);
      }
    }
    function _estado(e) {
      for (const [k, v] of Object.entries(e || {})) {
        if (k === 'turno') est.turno = v && v.activo && est.turno?.activo ? { ...est.turno, ...v, desde: est.turno.desde || v.desde } : v;
        else est[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...est[k], ...v } : v;
      }
      if (e?.modelo) est.dicho = '';                    // it answered with one: that is the one
      if (e?.turno && !e.turno.activo) vivo = '';
    }
    // Just born: its AI isn't running yet, which is not the same as closed.
    const _abriendo = () => !!local?.nace || Math.abs(Date.now() - Date.parse(creada)) < ARRANCA_MS;
    const tNace = _abriendo() ? setTimeout(() => _alBox(), ARRANCA_MS + 500) : 0;
    let _avisado = false;
    function _alBox() {
      const cerrado = act.fase === 'cerrado' && !_abriendo(), espera = completo && act.fase === 'esperando' && !pend;
      _pintarControles(); _pintarTareas();
      c.estado({ trabajando: activo(), bloqueado: cerrado, motivo: cerrado ? t('La IA se cerró en esta terminal.') : '', accion: enlace('Ir a la terminal') });
      // It asks something nobody could read: say where to answer.
      if (espera) c.nota(t('Te pregunta algo que se contesta en la terminal.'), { accion: enlace('Ir a la terminal') });
      else if (_avisado) c.nota('');
      _avisado = espera;
    }
    const _actividad = (a) => { if (a) act = { fase: a.fase || 'libre', texto: a.texto || '', desde: a.desde }; };
    const _pendiente = (p) => { if (p?.id !== pend?.id || !p) { qi = 0; resp = {}; } const cambia = p?.id !== pend?.id; pend = p || null; if (cambia) { _preguntar(); m.sucios.add(m.de.get(pend?.paso_id)?.id); } };
    function _inicio(d) {
      if (sesion !== null && d.sesion !== sesion) abajo = true;
      soporte = d.soporte; sesion = d.sesion ?? ''; antes = d.antes || 0;
      m.vaciar(); est = {}; vivo = d.vivo || '';
      nodos.forEach((n) => n.el.remove()); nodos.clear();
      const its = d.items || [];
      if (local?.nace ? its.some((x) => x.tipo === 'persona') : local && its.slice(-20).some((x) => x.tipo === 'persona' && x.texto.trim() === local.texto)) local = null;
      its.forEach(m.poner);
      _estado(d.estado); _actividad(d.actividad); _pendiente(d.pendiente);
      const arriba = cnv?.scrollTop;
      if (completo) { _pintarYa(); if (!abajo) cnv.scrollTop = arriba; }
    }
    function _mensaje(d) {
      switch (d.type) {
        case 'inicio': _inicio(d); break;
        case 'ops': _ops(d.ops || []); break;
        case 'vivo': vivo = d.texto || ''; break;
        case 'actividad': _actividad(d); break;
        case 'pendiente': _pendiente(d.pendiente); break;
        default: return;
      }
      _pintar(); _alBox();
    }

    // ── The socket: open only while this Chat is on screen ──────
    function _conectar() {
      clearTimeout(tWs);
      if (!visible || destruido || ws) return;
      const s = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/conversacion/${id}`);
      s.onmessage = (e) => {
        if (ws !== s) return;
        if (intento >= 3) c.nota('');
        intento = 0;
        let d; try { d = JSON.parse(e.data); } catch { return; }
        _mensaje(d);
      };
      s.onclose = () => {
        if (ws !== s) return;
        ws = null;
        if (!visible || destruido) return;
        if (++intento === 3 && !global.WsStatus?.dicho?.()) c.nota(t('Reconectando…'));  // the title bar already says it
        tWs = setTimeout(_conectar, Math.min(500 * 2 ** (intento - 1), 8000));
      };
    }
    function _desconectar() { clearTimeout(tWs); const s = ws; ws = null; s?.close(); }

    function _idioma() {
      cnv?.setAttribute('aria-label', con('Conversación con {x}', { x: quien() }));
      c.opciones({ placeholder: con('Escribile a {x}', { x: quien() }) });
      nodos.forEach((n) => n.el.remove()); nodos.clear();
      _pintar(); _alBox(); _preguntar();
    }
    global.addEventListener('jarvis:lang', _idioma);
    // The task it was born with never got there: it goes back to the box.
    const _tarea = (e) => { if (e.detail.terminal_id === id && e.detail.estado === 'no_entregada' && local) { local = null; if (!c.texto()) c.poner(e.detail.tarea || ''); _pintar(); } };
    global.addEventListener('jw-terminal-tarea', _tarea);
    _idioma();

    return {
      foco() {
        const s = getSelection();
        if (s && !s.isCollapsed && cnv?.contains(s.anchorNode)) return;      // you are selecting text to copy
        c.foco();
      },
      mostrar(si) {
        if (visible === !!si) return;
        visible = !!si;
        if (visible) _conectar(); else _desconectar();
        _reloj();
      },
      destruir() {
        if (destruido) return;
        visible = false; _desconectar(); _reloj(); clearTimeout(tNace);
        destruido = true; ro?.disconnect(); cancelAnimationFrame(cuadro);
        global.removeEventListener('jarvis:lang', _idioma); global.removeEventListener('jw-terminal-tarea', _tarea);
        c.destruir(); el.remove();
      },
      _mensaje,
    };
  }

  global.JarvisConversacion = { montar, soporte: _soporte, persona, ia };
})(window);
