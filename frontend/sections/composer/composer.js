// JARVIS — the entry box: the one control for telling an AI what to do. Same box in an
// empty project, «Nueva terminal», the Chat of a terminal, an Agent and the Jarvis chat.
//
//   await JarvisCargar('composer');                 (or "@composer" in a group of #jw-carga)
//   const c = JarvisComposer.crear(host, {
//     lugar: 'agente.3',          the draft's key (kept in this browser); none = no draft
//     placeholder, etiqueta,      etiqueta = its name for screen readers
//     enviar: async ({ texto, adjuntos }) => {},   false or throw Error('motivo') → everything
//                                 comes back to the box, with the reason under it and, if that
//                                 Error has `accion` { texto, alHacer }, a link next to it
//     conservar: true,            the text stays until enviar() resolves (opening a terminal)
//     frenar() {},                Stop: the button while it works and the box is empty, and Esc
//     controles: [                the row under the text; without `valor` it isn't painted
//       { id, etiqueta, valor, icono, abrir(boton, conTeclado) {} },          chip
//       { id, etiqueta, valor, opciones: [{ valor, texto }], elegir(v) {} },  two or three words
//     ],
//     adjuntar: async (file) => ({ … }),   what it returns reaches enviar() in `adjuntos`,
//                                 with nombre and tipo. throw Error('motivo') → said on the chip
//     menciones: async (q) => [{ valor, titulo, detalle }],            what «@» offers
//     comandos: async (q) => [{ valor, titulo, detalle, directo }],    what «/» offers;
//                                 `directo` = takes no argument: Enter runs it
//     historial: () => ['oldest', …, 'newest'],    ↑ in an empty box (default: what was sent here)
//     mic: true | (boton) => {},
//     boton: { texto: 'Empezar', vacio: 'Abrir' }, words instead of the arrow; `vacio` = the box
//                                 can be sent empty, and that is what it says then
//   });
//   c.el · c.foco() · c.texto() · c.poner(t) · c.insertar(t)            (undo keeps working)
//   c.controles([…]) · c.control(id, { valor })
//   c.estado({ trabajando, bloqueado, motivo, accion })     bloqueado: it can't be sent now, why, and what to do
//   c.nota(texto, { tono: 'err', accion: { texto, alHacer } })          one line under the box
//   c.preguntar({ titulo, detalle, codigo, diff, paso, varias, opciones: [{ valor, texto, detalle,
//     pideTexto: 'placeholder', vacioOk }], atras() {}, cancelar() {}, enlace: { texto, alHacer }, responder(valor, texto) {} })
//                                 the question takes the place of the text; null → it comes back
//                                 (diff: `codigo` is made of + and − lines)
//   c.destruir()
//   JarvisComposer.archivos(() => projectId, { arroba })   ready-made `menciones`
//   JarvisComposer.subir(() => terminalId)                 ready-made `adjuntar` → { ruta }
(function (global) {
  'use strict';

  const P = global.JarvisComposerPure;
  const LS = 'jarvis.borradores';
  const LINEAS = 10;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = (n, px) => global.icon?.(n, px) || '';
  const svg = (d, px = 16) => `<svg width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const FLECHA = svg('<path d="M12 19V5"/><path d="m5.5 11.5 6.5-6.5 6.5 6.5"/>');
  const CUADRO = svg('<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none"/>');
  const CHEV = svg('<path d="m6 9 6 6 6-6"/>', 12);

  const _enviados = new Map();       // place → what was sent from it in this visit
  let _uid = 0;

  const _todos = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch { return {}; } };
  function _guardar(lugar, b) {
    try { localStorage.setItem(LS, JSON.stringify(P.guardarBorrador(_todos(), lugar, b, Date.now()))); } catch { /* no storage: no drafts */ }
  }

  function crear(host, op = {}) {
    const uid = `cmp${++_uid}`;
    const el = document.createElement('div');
    el.className = 'cmp';
    el.innerHTML = `
      <div class="cmp-caja">
        <div class="cmp-escribir">
          <ul class="cmp-adjuntos" hidden></ul>
          <textarea class="cmp-ta" rows="1" spellcheck="false" autocomplete="off" data-i18n-skip></textarea>
          <div class="cmp-pie">
            <button class="btn-icon cmp-mas" type="button" hidden>${ico('plus', 16)}</button>
            <span class="cmp-controles" data-i18n-skip></span>
            <span class="cmp-fin">
              <button class="btn-icon cmp-mic" type="button" aria-pressed="false" hidden>${ico('mic', 16)}</button>
              <button class="btn btn--primary cmp-ir" type="button" data-i18n-skip></button>
            </span>
          </div>
          <input type="file" multiple hidden tabindex="-1" aria-hidden="true">
        </div>
        <div class="cmp-pregunta" role="group" tabindex="-1" data-i18n-skip hidden></div>
        <div class="cmp-soltar" aria-hidden="true"></div>
      </div>
      <p class="cmp-nota" role="status" data-i18n-skip></p>`;
    host.appendChild(el);
    const $ = (s) => el.querySelector(s);
    const caja = $('.cmp-caja'), ta = $('.cmp-ta'), ir = $('.cmp-ir'), mic = $('.cmp-mic'), mas = $('.cmp-mas'),
      file = $('input[type=file]'), notaEl = $('.cmp-nota'), preg = $('.cmp-pregunta'), escribirEl = $('.cmp-escribir');

    let controles = op.controles || [];
    let est = { trabajando: false, bloqueado: false, motivo: '' };
    let adj = [];                      // { id, nombre, tipo, file, mini, estado: 'subiendo'|'listo'|'error', motivo, datos, promesa, pegado }
    let hist = null;                   // where ↑ left you
    let nota = null;                   // { texto, tono, accion } set from outside or by a failed send
    let ocupado = 0;
    let vivo = true;
    let _tGuardar = 0, _ultimaTecla = 0;

    if (op.max) ta.maxLength = op.max;

    // ── Text ────────────────────────────────────────────────────
    /** Replaces a range as if it had been typed, so Ctrl+Z undoes it. */
    function _cambiar(desde, hasta, nuevo) {
      if (document.activeElement === ta && nuevo.length < 20000) {
        ta.setSelectionRange(desde, hasta);
        if (nuevo ? document.execCommand('insertText', false, nuevo) : (desde === hasta || document.execCommand('delete'))) return;
      }
      ta.setRangeText(nuevo, desde, hasta, 'end');
      _cambio();
    }
    const poner = (s) => { _cambiar(0, ta.value.length, String(s ?? '')); };
    const insertar = (s) => { _cambiar(ta.selectionStart, ta.selectionEnd, String(s ?? '')); };

    function _alto() {
      ta.style.height = 'auto';
      if (!ta.scrollHeight) { ta.style.height = ''; return; }          // hidden: measured when it is seen
      const cs = getComputedStyle(ta);
      const relleno = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const a = P.alto(ta.scrollHeight - relleno, parseFloat(cs.lineHeight) || 21, op.lineas || LINEAS);
      ta.style.height = `${a.px + relleno}px`;
      ta.style.overflowY = a.scroll ? 'auto' : 'hidden';
    }
    function _cambio() {
      if (nota?.deEnvio) nota = null;
      _alto(); _pintarBoton(); _pintarNota(); _guardarLuego();
    }
    function _guardarLuego() {
      if (!op.lugar) return;
      clearTimeout(_tGuardar);
      _tGuardar = setTimeout(_guardarYa, 300);
    }
    function _guardarYa() {
      clearTimeout(_tGuardar); _tGuardar = 0;
      if (!op.lugar) return;
      _guardar(op.lugar, { texto: ta.value,
        adjuntos: adj.filter((a) => a.estado === 'listo' && a.guardable).map((a) => ({ nombre: a.nombre, tipo: a.tipo, datos: a.datos })) });
    }

    // Going away saves only what changed here: the same box may be open in another window, with
    // newer text than this one.
    const _guardarPendiente = () => { if (_tGuardar) _guardarYa(); };

    // ── What the button does and says ───────────────────────────
    const _accion = () => P.accion({ texto: ta.value, adjuntos: adj.length, puedeVacio: !!op.boton?.vacio, ...est });
    function _pintarBoton() {
      const a = _accion();
      const hay = !!ta.value.trim() || adj.length > 0;
      const palabra = a === 'frenar' ? '' : (op.boton ? t(hay || !op.boton.vacio ? op.boton.texto : op.boton.vacio) : '');
      const nombre = a === 'frenar' ? t('Detener') : (palabra || t('Enviar'));
      const clave = `${a}|${palabra}|${nombre}`;
      if (ir.dataset.clave !== clave) {
        ir.dataset.clave = clave;
        ir.innerHTML = a === 'frenar' ? CUADRO : (palabra ? esc(palabra) : FLECHA);
        ir.classList.toggle('cmp-ir--palabra', !!palabra);
        ir.setAttribute('aria-label', nombre);
        ir.setAttribute('data-tip', nombre);
        ir.setAttribute('data-tip-kbd', a === 'frenar' ? 'Esc' : 'Enter');
      }
      ir.disabled = a === 'nada' && !est.bloqueado;
      ir.setAttribute('aria-disabled', String(a === 'nada'));
      if (est.bloqueado && a === 'nada') ir.setAttribute('data-tip', est.motivo || nombre);
      ir.setAttribute('aria-busy', String(ocupado > 0));
    }
    function _pintarNota() {
      const n = nota || (est.bloqueado && est.motivo ? { texto: est.motivo, accion: est.accion } : null)
        || (!q && _accion() === 'encolar' ? { texto: t('Se envía cuando termine') } : null);
      const clave = n ? `${n.tono || ''}|${n.texto}|${n.accion?.texto || ''}` : '';
      if (notaEl.dataset.clave === clave) return;
      notaEl.dataset.clave = clave;
      notaEl.classList.toggle('cmp-nota--err', n?.tono === 'err');
      notaEl.textContent = n ? n.texto : '';
      if (n?.accion) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'link'; b.textContent = n.accion.texto;
        b.addEventListener('click', () => n.accion.alHacer());
        notaEl.append(' ', b);
      }
    }

    // ── Send ────────────────────────────────────────────────────
    let _cadena = Promise.resolve();     // two sends in a row arrive in order
    function _apretar() {
      const a = _accion();
      if (a === 'frenar') { op.frenar?.(); return; }
      if (a === 'nada') { if (!ta.value.trim() && !adj.length) ta.focus(); return; }
      _enviar();
    }
    async function _enviar() {
      if (op.conservar && ocupado) return;
      if (adj.some((x) => x.estado === 'error')) {
        nota = { texto: t('Hay un archivo que no se pudo subir: sacalo o tocalo para probar de nuevo.'), tono: 'err', deEnvio: true };
        _pintarNota(); return;
      }
      const texto = ta.value.trim(), llevo = adj, escrito = ta.value;
      const vaciar = () => { adj = adj.filter((x) => !llevo.includes(x)); hist = null; if (ta.value) poner(''); _pintarAdj(); _guardarYa(); };
      if (!op.conservar) vaciar();
      ocupado++; _pintarBoton();
      const turno = _cadena.then(async () => {
        await Promise.all(llevo.map((x) => x.promesa));
        const malo = llevo.find((x) => x.estado === 'error');
        if (malo) throw new Error(malo.motivo || t('No se pudo subir'));
        return op.enviar?.({ texto, adjuntos: llevo.map((x) => ({ nombre: x.nombre, tipo: x.tipo, ...x.datos })) });
      });
      _cadena = turno.catch(() => {});
      let motivo = null, accion = null;
      try { if ((await turno) === false) motivo = ''; }
      catch (e) { motivo = e?.message || t('No se pudo enviar'); accion = e?.accion; }
      ocupado--;
      if (!vivo) { if (motivo === null && op.conservar && op.lugar) _guardar(op.lugar, { texto: '' }); return; }
      if (motivo === null) {
        if (texto) { const l = _enviados.get(op.lugar || uid) || []; if (l[l.length - 1] !== texto) l.push(texto); _enviados.set(op.lugar || uid, l.slice(-50)); }
        if (op.conservar) vaciar();
        else llevo.forEach(_soltarMini);
      } else {
        if (!op.conservar) {
          adj = [...llevo, ...adj];
          const ahora = ta.value;
          poner(ahora.trim() ? `${escrito.replace(/\s+$/, '')}\n\n${ahora}` : escrito);
          _pintarAdj();
        }
        if (motivo) nota = { texto: motivo, tono: 'err', deEnvio: true, accion };
      }
      _pintarBoton(); _pintarNota(); _guardarYa();
    }

    // ── Attachments ─────────────────────────────────────────────
    const lista = $('.cmp-adjuntos');
    const _soltarMini = (x) => { if (x.mini) { URL.revokeObjectURL(x.mini); x.mini = null; } };
    function _subir(x) {
      x.estado = 'subiendo'; x.motivo = '';
      x.promesa = Promise.resolve().then(() => op.adjuntar(x.file)).then((datos) => {
        x.datos = datos || {}; x.estado = 'listo';
        try { x.guardable = !(datos && Object.values(datos).some((v) => v instanceof Blob)); } catch { x.guardable = false; }
      }, (e) => { x.estado = 'error'; x.motivo = e?.message || t('No se pudo subir'); })
        .then(() => { if (vivo) { _pintarAdj(); _guardarLuego(); } });
    }
    function adjuntar(files, extra) {
      if (!op.adjuntar) return;
      for (const f of files) {
        const x = { id: ++_uid, nombre: f.name || t('Archivo sin nombre'), tipo: f.type || '', file: f,
          mini: /^image\//.test(f.type) ? URL.createObjectURL(f) : null, ...extra };
        adj.push(x);
        _subir(x);
      }
      _pintarAdj(); _cambio(); foco();
    }
    function _quitar(x) { adj = adj.filter((y) => y !== x); _soltarMini(x); _pintarAdj(); _cambio(); foco(); }
    function _pintarAdj() {
      lista.hidden = !adj.length;
      lista.textContent = '';
      for (const x of adj) {
        const li = document.createElement('li');
        li.className = `cmp-ad${x.estado === 'error' ? ' cmp-ad--err' : ''}`;
        const lineas = x.pegado ? x.pegado.split('\n').length : 0;
        const nombre = lineas > 1 ? t('Texto pegado · {n} líneas').replace('{n}', lineas) : (lineas ? t('Texto pegado') : x.nombre);
        const tip = x.estado === 'error' ? `${x.motivo}. ${t('Tocá para probar de nuevo')}` : (x.pegado ? t('Tocá para poner lo pegado en el texto') : '');
        const cara = x.estado === 'subiendo' ? '<span class="spinner"></span>' : (x.mini ? `<img src="${x.mini}" alt="">` : ico(x.estado === 'error' ? 'alert' : 'file', 14));
        li.innerHTML = `<${tip ? 'button type="button"' : 'span'} class="cmp-ad-t" ${tip ? `data-tip="${esc(tip)}"` : ''} data-i18n-skip>${cara}<span>${esc(nombre)}</span></${tip ? 'button' : 'span'}>
          <button type="button" class="btn-icon cmp-ad-x" aria-label="${esc(t('Quitar {x}').replace('{x}', () => nombre))}">${ico('x', 12)}</button>`;
        li.querySelector('.cmp-ad-x').addEventListener('click', () => _quitar(x));
        if (x.estado === 'error') li.querySelector('.cmp-ad-t').addEventListener('click', () => { if (x.file) { _subir(x); _pintarAdj(); } });
        else if (x.pegado) li.querySelector('.cmp-ad-t').addEventListener('click', () => { _quitar(x); foco(); ta.setRangeText(x.pegado, ta.selectionStart, ta.selectionEnd, 'end'); _cambio(); });
        lista.appendChild(li);
      }
      _pintarBoton();
    }
    mas.hidden = !op.adjuntar;
    mas.addEventListener('click', () => file.click());
    file.addEventListener('change', () => { adjuntar([...file.files]); file.value = ''; });
    ta.addEventListener('paste', (e) => {
      const d = e.clipboardData;
      if (!d || !op.adjuntar) return;
      const texto = d.getData('text/plain');
      if (d.files.length && !texto) { e.preventDefault(); adjuntar([...d.files]); return; }
      if (P.esPegadoLargo(texto)) {
        e.preventDefault();
        adjuntar([new File([texto], 'texto-pegado.txt', { type: 'text/plain' })], { pegado: texto });
      }
    });
    const zona = op.zona || el;
    const _conArchivos = (e) => !!op.adjuntar && [...(e.dataTransfer?.types || [])].includes('Files');
    const _arrastre = (e) => { if (!_conArchivos(e)) return; e.preventDefault(); el.classList.add('cmp--soltar'); };
    const _salir = (e) => { if (!zona.contains(e.relatedTarget)) el.classList.remove('cmp--soltar'); };
    const _soltar = (e) => { el.classList.remove('cmp--soltar'); if (!_conArchivos(e)) return; e.preventDefault(); e.stopPropagation(); adjuntar([...e.dataTransfer.files]); };
    zona.addEventListener('dragover', _arrastre);
    zona.addEventListener('dragleave', _salir);
    zona.addEventListener('drop', _soltar);

    // ── «@» and «/» ─────────────────────────────────────────────
    let sug = null;                      // { disp, items, i, pop, nodo }
    let _vez = 0;
    async function _sugerir() {
      const disp = document.activeElement === ta && ta.selectionStart === ta.selectionEnd ? P.disparador(ta.value, ta.selectionStart) : null;
      const pedir = disp && (disp.tipo === 'comando' ? op.comandos : op.menciones);
      const vez = ++_vez;
      if (!pedir) { _cerrarSug(); return; }
      let items = [];
      try { items = (await pedir(disp.q)) || []; } catch { /* nothing to offer */ }
      if (vez !== _vez || !vivo) return;
      if (!items.length) { _cerrarSug(); return; }
      if (!sug) {
        const nodo = document.createElement('div');
        nodo.className = 'cmp-sug'; nodo.id = `${uid}-sug`; nodo.setAttribute('data-i18n-skip', '');
        nodo.addEventListener('pointerdown', (e) => e.preventDefault());      // the caret stays in the text
        nodo.addEventListener('click', (e) => { const r = e.target.closest('[data-i]'); if (r) { sug.i = Number(r.dataset.i); _elegirSug(false); } });
        nodo.addEventListener('mousemove', (e) => { const r = e.target.closest('[data-i]'); if (r && Number(r.dataset.i) !== sug.i) { sug.i = Number(r.dataset.i); _marcarSug(); } });
        const r = caja.getBoundingClientRect();
        const pop = global.ui.popover({ getBoundingClientRect: () => caja.getBoundingClientRect() }, nodo,
          { lado: r.top > global.innerHeight / 2 ? 'top' : 'bottom', foco: false, role: 'listbox', clase: 'cmp-sug-pop', onClose: () => { sug = null; ta.removeAttribute('aria-activedescendant'); ta.removeAttribute('aria-controls'); } });
        pop.el.setAttribute('aria-label', t(disp.tipo === 'comando' ? 'Comandos' : 'Archivos del proyecto'));
        sug = { nodo, pop };
        ta.setAttribute('aria-controls', nodo.id);
      }
      Object.assign(sug, { disp, items, i: 0 });
      sug.nodo.innerHTML = items.map((x, i) => `<div class="cmp-op" role="option" id="${uid}-s${i}" data-i="${i}"><span>${esc(x.titulo ?? x.valor)}</span>${x.detalle ? `<small>${esc(x.detalle)}</small>` : ''}</div>`).join('');
      _marcarSug();
      sug.pop.reubicar();
    }
    function _marcarSug() {
      [...sug.nodo.children].forEach((f, i) => f.setAttribute('aria-selected', String(i === sug.i)));
      sug.nodo.children[sug.i]?.scrollIntoView({ block: 'nearest' });
      ta.setAttribute('aria-activedescendant', `${uid}-s${sug.i}`);
    }
    function _cerrarSug() { _vez++; sug?.pop.close(false); }
    function _elegirSug(correr) {
      const { disp, items, i } = sug, x = items[i];
      _cerrarSug();
      ta.focus();
      const fin = disp.desde + 1 + disp.q.length;
      const pegado = /^\s/.test(ta.value.slice(fin));
      _cambiar(disp.desde, fin, x.valor + (pegado || (correr && x.directo) ? '' : ' '));
      if (correr && x.directo && disp.tipo === 'comando') _enviar();
    }

    // ── Keys ────────────────────────────────────────────────────
    ta.addEventListener('input', () => { hist = null; _cambio(); _sugerir(); });
    ta.addEventListener('click', () => { if (sug) _sugerir(); });
    ta.addEventListener('blur', () => { if (sug) _cerrarSug(); _guardarPendiente(); });
    ta.addEventListener('keydown', (e) => {
      _ultimaTecla = performance.now();
      if (e.isComposing || e.keyCode === 229) return;          // the IME owns the keys
      const mod = e.ctrlKey || e.metaKey || e.altKey;
      if (sug && !mod) {
        const n = P.mover(sug.i, e.key, sug.items.length);
        if (n != null) { e.preventDefault(); sug.i = n; _marcarSug(); return; }
        if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); e.stopPropagation(); _elegirSug(e.key === 'Enter'); return; }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); if (!e.repeat && _accion() !== 'frenar') _apretar(); return; }
      if (e.key === 'Escape' && !mod && _accion() === 'frenar' && op.frenar) { e.preventDefault(); e.stopPropagation(); op.frenar(); return; }
      if (mod || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const paso = P.pasoHistorial(e.key, { lista: op.historial?.() || _enviados.get(op.lugar || uid) || [], i: hist, texto: ta.value });
      if (!paso) return;
      e.preventDefault();
      poner(paso.texto);
      hist = paso.i;                      // after poner(): its «input» forgets it
    });
    ir.addEventListener('click', _apretar);
    // A press on the box's empty space writes, like the text itself.
    caja.addEventListener('pointerdown', (e) => {
      if (preg.hidden && !e.target.closest('button, textarea, input, .cmp-ad')) { e.preventDefault(); foco(); }
    });

    // ── Mic ─────────────────────────────────────────────────────
    mic.hidden = !op.mic;
    mic.addEventListener('click', () => {
      if (typeof op.mic === 'function') { op.mic(mic); return; }
      ta.focus();
      global.JarvisCargar('voz').then(() => global.JarvisVoz.alternar(ta)).catch(() => {});
    });
    const _voz = (e) => {
      const si = !!e.detail?.grabando && e.detail.caja === ta;
      if (mic.getAttribute('aria-pressed') === String(si)) return;
      mic.setAttribute('aria-pressed', String(si));
      _rotulos();
    };
    global.addEventListener('jw-voz', _voz);

    // ── The row of controls ─────────────────────────────────────
    const fila = $('.cmp-controles');
    function _pintarControles() {
      const con = document.activeElement?.closest?.('[data-ctl]')?.dataset.ctl;
      fila.textContent = '';
      for (const c of controles) {
        if (c.valor == null || c.valor === '') continue;
        if (c.opciones) {
          const g = document.createElement('span');
          g.className = 'seg cmp-seg'; g.dataset.ctl = c.id;
          g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', t(c.etiqueta));
          g.innerHTML = c.opciones.map((o) => `<button type="button" role="radio" data-v="${esc(o.valor)}" aria-checked="${o.valor === c.valor}" tabindex="${o.valor === c.valor ? 0 : -1}">${esc(t(o.texto))}</button>`).join('');
          const poner1 = (v) => { if (v === c.valor) return; c.valor = v; _pintarControles(); fila.querySelector(`[data-ctl="${CSS.escape(c.id)}"] [aria-checked="true"]`)?.focus(); c.elegir?.(v); };
          g.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { poner1(b.dataset.v); if (e.detail) foco(); } });
          g.addEventListener('keydown', (e) => {
            const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
            if (!d) return;
            e.preventDefault();
            const i = c.opciones.findIndex((o) => o.valor === c.valor);
            poner1(c.opciones[(i + d + c.opciones.length) % c.opciones.length].valor);
          });
          fila.appendChild(g);
          continue;
        }
        const b = document.createElement(c.abrir ? 'button' : 'span');
        b.className = c.abrir ? 'btn btn--ghost btn--sm cmp-ctl' : 'cmp-dato';
        b.dataset.ctl = c.id;
        b.setAttribute('data-tip', t(c.etiqueta || ''));
        b.innerHTML = `${c.icono || ''}<span>${esc(c.valor)}</span>${c.abrir ? CHEV : ''}`;
        if (c.abrir) {
          b.type = 'button';
          b.setAttribute('aria-haspopup', 'menu');
          b.setAttribute('aria-label', `${t(c.etiqueta || '')}: ${c.valor}`);
          if (c.kbd) b.setAttribute('data-tip-kbd', c.kbd);
          b.addEventListener('click', (e) => c.abrir(b, e.detail === 0));
        }
        fila.appendChild(b);
      }
      if (con) fila.querySelector(`[data-ctl="${CSS.escape(con)}"]`)?.focus?.();
    }

    // ── A question takes the place of the text ──────────────────
    let q = null;                         // { ...what was asked, marcadas: Set, desde: when keys count }
    function preguntar(p) {
      if (!p) {
        if (!q) return;
        const tenia = preg.contains(document.activeElement);
        q = null; preg.hidden = true; escribirEl.hidden = false; preg.textContent = '';
        _alto(); _pintarNota();
        if (tenia) ta.focus();
        return;
      }
      const tenia = el.contains(document.activeElement);
      const ahora = performance.now();
      _cerrarSug();
      // Keys that were on their way to the text must not answer: they count once you pause.
      q = { ...p, marcadas: new Set(), desde: ahora + (ahora - _ultimaTecla < 1500 ? 800 : 250), escribe: null };
      escribirEl.hidden = true; preg.hidden = false;
      preg.setAttribute('aria-label', q.titulo || t('Te pregunta'));
      preg.innerHTML = `
        <div class="cmp-q-cab"><b>${esc(q.titulo || '')}</b>${q.paso ? `<span class="cmp-q-paso">${esc(q.paso)}</span>` : ''}</div>
        ${q.detalle ? `<p class="cmp-q-det">${esc(q.detalle)}</p>` : ''}
        ${q.codigo ? `<pre class="cmp-q-cod" tabindex="0">${q.diff ? _diff(q.codigo) : esc(q.codigo)}</pre>` : ''}
        <div class="cmp-q-ops">${(q.opciones || []).map((o, i) => `
          <button type="button" class="cmp-q-op" data-i="${i}" ${q.varias && !o.pideTexto ? 'role="checkbox" aria-checked="false"' : ''}>
            ${q.varias ? `<span class="${o.pideTexto ? 'cmp-q-hueco' : 'cmp-q-chk'}" aria-hidden="true"></span>` : (i < 9 ? `<span class="kbd" aria-hidden="true">${i + 1}</span>` : '')}
            <span class="cmp-q-tx"><span>${esc(o.texto)}</span>${o.detalle ? `<small>${esc(o.detalle)}</small>` : ''}</span></button>`).join('')}</div>
        <div class="cmp-q-libre" hidden><textarea class="textarea" rows="2"></textarea></div>
        <div class="cmp-q-pie">
          ${q.enlace ? `<button type="button" class="link" data-q="enlace">${esc(q.enlace.texto)}</button>` : ''}
          <span class="cmp-fin">${q.cancelar ? `<button type="button" class="btn btn--ghost" data-q="cancelar">${esc(t('Cancelar'))}</button>` : ''}${q.atras ? `<button type="button" class="btn btn--ghost" data-q="atras">${esc(t('Atrás'))}</button>` : ''}
          <button type="button" class="btn btn--primary" data-q="listo" ${q.varias ? '' : 'hidden'}>${esc(t('Listo'))}</button></span>
        </div>`;
      preg.querySelector('.cmp-q-pie').hidden = !q.enlace && !q.atras && !q.varias && !q.cancelar;
      _pintarNota();
      if (tenia) _focoPregunta();
    }
    const _diff = (s) => s.split('\n').map((l) => `<span class="${l[0] === '+' ? 'mas' : 'menos'}">${esc(l)}</span>`).join('');
    const _ops = () => [...preg.querySelectorAll('.cmp-q-op')];
    const _focoPregunta = () => (_ops()[P.opcionInicial(q?.opciones)] || preg).focus({ preventScroll: true });
    function _responder(valor, texto) {
      const p = q;
      if (!p || p.dicho) return;
      p.dicho = true;
      preg.setAttribute('aria-busy', 'true');
      Promise.resolve(p.responder?.(valor, texto)).catch(() => {}).finally(() => { p.dicho = false; preg.removeAttribute('aria-busy'); });
    }
    function _opcion(i) {
      const o = q.opciones[i];
      if (!o) return;
      if (o.pideTexto) {
        q.escribe = i;
        const l = preg.querySelector('.cmp-q-libre'), x = l.querySelector('textarea');
        l.hidden = false; x.placeholder = o.pideTexto; x.setAttribute('aria-label', o.pideTexto);
        preg.querySelector('.cmp-q-pie').hidden = false; preg.querySelector('[data-q="listo"]').hidden = false;
        _ops().forEach((b, k) => b.classList.toggle('es-esta', k === i));
        x.focus();
        return;
      }
      if (!q.varias) { _responder(o.valor); return; }
      const b = _ops()[i];
      if (q.marcadas.has(i)) q.marcadas.delete(i); else q.marcadas.add(i);
      b.setAttribute('aria-checked', String(q.marcadas.has(i)));
      b.focus();
    }
    function _listo() {
      const libre = q.escribe != null ? preg.querySelector('.cmp-q-libre textarea').value.trim() : '';
      if (q.varias) { if (q.marcadas.size || libre) _responder([...q.marcadas].map((i) => q.opciones[i].valor), libre); return; }
      if (q.escribe != null && (libre || q.opciones[q.escribe].vacioOk)) _responder(q.opciones[q.escribe].valor, libre);
    }
    preg.addEventListener('click', (e) => {
      if (!q || performance.now() < q.desde - 550) return;
      const b = e.target.closest('.cmp-q-op');
      if (b) { _opcion(Number(b.dataset.i)); return; }
      const a = e.target.closest('[data-q]')?.dataset.q;
      if (a === 'enlace') q.enlace.alHacer(); else if (a === 'atras') q.atras(); else if (a === 'cancelar') q.cancelar(); else if (a === 'listo') _listo();
    });
    // One highlight: the mouse moves the same one the arrows do.
    preg.addEventListener('mousemove', (e) => {
      const b = e.target.closest('.cmp-q-op');
      if (b && b !== document.activeElement && _ops().includes(document.activeElement)) b.focus({ preventScroll: true });
    });
    preg.addEventListener('keydown', (e) => {
      if (!q || e.isComposing) return;
      const ahora = performance.now();
      if (ahora < q.desde) { e.preventDefault(); e.stopPropagation(); q.desde = Math.max(q.desde, ahora + 400); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const enLibre = e.target.closest('.cmp-q-libre');
      if (enLibre) {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); _listo(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const i = q.escribe; q.escribe = null; enLibre.hidden = true; _ops().forEach((b) => b.classList.remove('es-esta')); if (!q.varias) preg.querySelector('[data-q="listo"]').hidden = true; _ops()[i]?.focus(); }
        return;
      }
      // Letters are a sentence that started somewhere else: its spaces and its Enter must not answer.
      if (e.key.length === 1 && !/[1-9 ]/.test(e.key)) { e.preventDefault(); q.desde = ahora + 500; return; }
      if (e.key === ' ' && !q.varias) { e.preventDefault(); return; }
      const n = P.numero(e.key, q.opciones.length);
      if (n != null) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) _opcion(n); return; }
      if (e.key === 'Escape' && q.cancelar) { e.preventDefault(); e.stopPropagation(); q.cancelar(); return; }
      const bs = _ops(), i = bs.indexOf(document.activeElement);
      const m = P.mover(i, e.key, bs.length);
      if (m != null) { e.preventDefault(); bs[m].focus(); return; }
      if (e.key === 'Enter' && q.varias && i >= 0 && !q.opciones[i].pideTexto && q.marcadas.size) { e.preventDefault(); e.stopPropagation(); _listo(); }
    });

    // ── Words (they follow the language) ────────────────────────
    function _rotulos() {
      ta.placeholder = t(op.placeholder || '');
      ta.setAttribute('aria-label', t(op.etiqueta || op.placeholder || 'Mensaje'));
      ta.setAttribute('aria-autocomplete', op.menciones || op.comandos ? 'list' : 'none');
      const grabando = mic.getAttribute('aria-pressed') === 'true';
      for (const [b, s] of [[mas, 'Adjuntar'], [mic, grabando ? 'Terminar de dictar' : 'Dictar']]) { b.setAttribute('aria-label', t(s)); b.setAttribute('data-tip', t(s)); }
      $('.cmp-soltar').textContent = t('Soltá para adjuntar');
    }
    const _idioma = () => { _rotulos(); _pintarControles(); _pintarBoton(); _pintarAdj(); _pintarNota(); };
    global.addEventListener('jarvis:lang', _idioma);
    global.addEventListener('pagehide', _guardarPendiente);
    // The box is measured when it gets a size: born hidden, or narrower than before.
    let _ancho = 0;
    const ro = new ResizeObserver(() => { const w = ta.clientWidth; if (w && w !== _ancho) { _ancho = w; _alto(); } });
    ro.observe(ta);

    function foco() {
      if (q) { _focoPregunta(); return; }
      ta.focus({ preventScroll: true });
    }

    // ── Born with what was left written here ────────────────────
    if (op.lugar) {
      const b = P.leerBorrador(_todos(), op.lugar);
      if (b.texto) ta.value = b.texto;
      if (op.adjuntar) adj = b.adjuntos.map((a) => ({ id: ++_uid, nombre: a.nombre, tipo: a.tipo, datos: a.datos, estado: 'listo', guardable: true }));
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
    _idioma();
    _alto();

    return {
      el, foco, poner, insertar, preguntar, adjuntar,
      texto: () => ta.value,
      caja: ta,
      controles(l) { controles = l || []; _pintarControles(); },
      control(id, cambios) { const c = controles.find((x) => x.id === id); if (c) { Object.assign(c, cambios); _pintarControles(); } },
      opciones(cambios) { Object.assign(op, cambios); mas.hidden = !op.adjuntar; mic.hidden = !op.mic; _idioma(); },
      estado(e) { est = { ...est, ...e }; _pintarBoton(); _pintarNota(); },
      nota(texto, o) { nota = texto ? { texto, ...o } : null; _pintarNota(); },
      destruir() {
        if (!vivo) return;
        _guardarPendiente(); vivo = false; _cerrarSug(); ro.disconnect();
        adj.forEach(_soltarMini);
        zona.removeEventListener('dragover', _arrastre); zona.removeEventListener('dragleave', _salir); zona.removeEventListener('drop', _soltar);
        global.removeEventListener('jw-voz', _voz); global.removeEventListener('jarvis:lang', _idioma); global.removeEventListener('pagehide', _guardarPendiente);
        el.remove();
      },
    };
  }

  // ── Ready-made pieces ─────────────────────────────────────────
  /** «@»: the project's files by name. The tree is asked for once per burst of typing. */
  function archivos(proyecto, { arroba = true } = {}) {
    let pedido = null, de = null, ts = 0;
    return async (q) => {
      const id = proyecto(), F = global.JarvisAbrirRapido;
      if (!id) return [];
      if (!pedido || de !== id || Date.now() - ts > 15000) {
        de = id; ts = Date.now();
        pedido = fetch(`/api/projects/${id}/files/tree`).then((r) => (r.ok ? r.json() : { children: [] })).then((d) => F.aplanar(d.children));
        pedido.catch(() => { pedido = null; });
      }
      return F.filtrar(q, await pedido, 20).map((f) => {
        const corte = f.path.lastIndexOf('/');
        const ruta = /\s/.test(f.path) && arroba ? `"${f.path}"` : f.path;
        return { valor: (arroba ? '@' : '') + ruta, titulo: f.path.slice(corte + 1), detalle: corte > 0 ? f.path.slice(0, corte) : '' };
      });
    };
  }
  /** Uploads to this machine and hands back the path a CLI can read (0 = no terminal yet). */
  function subir(terminal) {
    return async (file) => {
      const fd = new FormData();
      fd.append('archivo', file, file.name || 'archivo');
      const r = await fetch(`/api/terminals/${terminal() || 0}/upload-media`, { method: 'POST', body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : `HTTP ${r.status}`);
      return { ruta: d.path };
    };
  }

  global.JarvisComposer = { crear, archivos, subir };
})(window);
