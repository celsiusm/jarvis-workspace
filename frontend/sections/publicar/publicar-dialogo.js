// JARVIS — the «Guardar» / «Publicar» dialog: one screen (what goes in · the message ·
// where to) that turns into its own progress and closes by itself when all went well. Also
// «Nueva versión» and the dialogs for what can go wrong.
//
// The work runs in the server as a job (POST /publicar → GET /publicar/trabajo): the
// dialog can be closed and opened again while it runs, and «Reintentar» goes on from the
// step that failed. A failure is shown once: opening again starts from what there is now.
// What the person wrote or unticked is kept while the changes are the same.
(function (global) {
  'use strict';
  const J = global.JarvisPublicar;
  const P = global.JarvisPublicarPure;
  const { api, esc, T, Th, ico, decir } = J._u;

  const _borradores = new Map();      // project → {mensaje, de: [paths it is about], fuera: Set, repo, privado}
  let _d = null;                      // the open dialog: {nodo, pid, api(), cerrar(), titulo()}
  let _aparte = null;                 // the body of the last «No se trajo nada»

  const kDestino = (pid) => `jarvis.publicar.destino.${pid}`;
  const leer = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };

  // ── The frame ───────────────────────────────────────────────────────
  function _marco(titulo) {
    if (_d) return _d;
    const nodo = document.createElement('div');
    nodo.className = 'pbd';
    nodo.innerHTML = `<div class="pbd-c"><p class="pbd-carga"><span class="spinner"></span>${esc(T('Mirando los cambios…'))}</p></div><p class="pbd-frase" data-i18n-skip hidden></p><div class="dialog__footer pbd-pie" hidden></div>`;
    const pid = J.pid(), d = { nodo, pid, cerrado: false, api: (ruta, cuerpo) => api(ruta, cuerpo, pid) };
    const caja = () => nodo.closest('.dialog');
    d.titulo = (t) => { const h = caja()?.querySelector('.dialog__title'); if (h) h.textContent = t; };
    d.cerrar = () => caja()?.querySelector('.dialog__close')?.click();
    /** Closes, and then opens something else: one dialog at a time. */
    d.pasarA = (abrirOtro) => { d.fin.then(abrirOtro); d.cerrar(); };
    d.cuerpo = nodo.querySelector('.pbd-c');
    d.pie = nodo.querySelector('.pbd-pie');
    /** The sentence that says what will happen: always in sight, over the buttons. */
    d.frase = (h) => { const f = nodo.querySelector('.pbd-frase'); f.hidden = !h; f.innerHTML = h; };
    d.botones = (bs) => {
      bs = bs.filter(Boolean);
      d.pie.hidden = !bs.length;
      d.pie.replaceChildren(...bs.map((b) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `btn btn--lg${b.primaria ? ' btn--primary' : b.ghost ? ' btn--ghost' : ''}${b.izq ? ' pbd-izq' : ''}`;
        el.innerHTML = `${b.icono ? ico(b.icono, 16) : ''}<span>${esc(b.texto)}</span>`;
        el.disabled = !!b.apagado;
        el.addEventListener('click', () => b.hacer(el));
        if (b.id) el.id = b.id;
        if (b.menu) el.setAttribute('aria-haspopup', 'menu');
        return el;
      }));
      return d.pie.children;
    };
    // Its buttons are its own, so Enter in a field is too.
    nodo.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || ev.isComposing || !ev.target.matches('input:not([type="checkbox"], [type="radio"])')) return;
      ev.preventDefault(); d.pie.querySelector('.btn--primary:not(:disabled)')?.click();
    });
    d.fin = global.ui.dialogo({ titulo, cuerpo: nodo, acciones: [], clase: 'pbd-dialogo' }).then(() => { d.cerrado = true; if (_d === d) _d = null; });
    _d = d;
    return d;
  }

  /** What a notice offers is about its own project: goes back there if another is on screen. */
  async function _en(pid, hacer) {
    if (String(pid) !== String(J.pid())) await global.JarvisIrAProyecto?.(pid);
    if (String(pid) === String(J.pid())) hacer();
  }

  /** At the left of the foot: what else can be done with GitHub, by its name. */
  function _masDeGitHub(d, subirAca) {
    const xs = J.opciones();
    if (!xs.length) return null;
    if (!J.estado()?.remoto) return { texto: T('Subir a GitHub…'), ghost: true, izq: true, hacer: subirAca || (() => d.pasarA(xs[0].onSelect)) };
    return { texto: T('Más de GitHub'), ghost: true, izq: true, menu: true, hacer: (b) => global.ui.menu(b, xs.map((x) => ({ ...x, onSelect: () => d.pasarA(x.onSelect) })), { lado: 'top' }) };
  }

  // ── Opening ─────────────────────────────────────────────────────────
  /** opts: {destino?, sumar?, fallo? (the failed job, from its toast)} */
  async function abrir(opts = {}) {
    if (_d || J.pid() == null) return;
    const d = _marco(J.estado()?.remoto ? T('Publicar') : T('Guardar'));
    try {
      const { trabajo } = await d.api('/trabajo');
      if (d.cerrado) return;
      if (trabajo?.estado === 'corriendo' || (opts.fallo && trabajo?.id === opts.fallo)) { _seguir(d, trabajo); return; }
      const datos = await d.api('/preparar');
      if (d.cerrado) return;
      if (datos.sin_versiones) _empezar(d, datos); else _formulario(d, datos, opts);
    } catch (e) {
      d.cuerpo.innerHTML = `<p class="pbd-nota pbd-nota--mal">${ico('alert', 16)}<span>${esc(e.message || e)}</span></p>`;
      d.botones([{ texto: T('Cerrar'), hacer: d.cerrar }]);
    }
  }

  // ── The first time ──────────────────────────────────────────────────
  function _empezar(d, datos) {
    d.titulo(T('Guardar'));
    d.cuerpo.innerHTML = `
      <p class="pbd-p">${esc(T('Es la primera vez en este proyecto: se guardan todos los archivos como están ahora, en esta computadora. Desde acá, Jarvis te muestra qué cambia.'))}</p>
      <p class="pbd-chico">${esc(datos.tiene_ignore ? T('Lo que tu .gitignore deja afuera sigue afuera.') : T('Dependencias, claves (.env) y archivos temporales quedan afuera.'))}</p>${datos.identidad === false ? _identidadHtml() : ''}`;
    d.botones([{ texto: T('Cancelar'), hacer: d.cerrar }, { texto: T('Guardar'), primaria: true, hacer: async (b) => {
      b.setAttribute('aria-busy', 'true');
      if (!(await _guardarIdentidad(d))) { b.removeAttribute('aria-busy'); return; }
      const r = await d.api('/iniciar', {}).catch((e) => ({ ok: false, error: { texto: String(e.message || e) } }));
      b.removeAttribute('aria-busy');
      if (!r.ok) {
        if (r.error.codigo === 'identidad' && !d.nodo.querySelector('.pbd-id')) d.cuerpo.insertAdjacentHTML('beforeend', _identidadHtml());
        else _aviso(d, r.error);
        return;
      }
      J.poner(r.estado, d.pid);
      d.cerrar();
      global.toast(r.archivos === 1 ? T('Quedó guardado 1 archivo') : T('Quedaron guardados {n} archivos', { n: r.archivos }), 'success', 9000,
        { accion: { texto: T('Subir a GitHub'), alHacer: () => _en(d.pid, () => abrir({ destino: 'subir' })) } });
    } }]);
  }

  function _identidadHtml() {
    return `<fieldset class="pbd-id"><legend>${esc(T('¿Con qué nombre firmamos tus versiones?'))}</legend>
      <div class="pbd-dos"><label class="field"><span class="field__label">${esc(T('Tu nombre'))}</span><input class="input" data-id="nombre" autocomplete="name"></label>
      <label class="field"><span class="field__label">${esc(T('Tu email'))}</span><input class="input" data-id="email" type="email" autocomplete="email"></label></div>
      <p class="field__hint">${esc(T('Queda guardado en esta computadora. En un repositorio público, ese email se ve.'))}</p></fieldset>`;
  }
  /** true when there is nothing to save or it was saved. */
  async function _guardarIdentidad(d) {
    const f = d.nodo.querySelector('.pbd-id');
    if (!f) return true;
    const v = (k) => f.querySelector(`[data-id="${k}"]`);
    const r = await d.api('/identidad', { nombre: v('nombre').value, email: v('email').value }).catch(() => null);
    if (r?.ok) { f.remove(); return true; }
    const malo = v('nombre').value.trim() ? v('email') : v('nombre');
    malo.setAttribute('aria-invalid', 'true'); malo.focus();
    malo.addEventListener('input', () => malo.removeAttribute('aria-invalid'), { once: true });
    return false;
  }

  function _aviso(d, error) {
    d.nodo.querySelector('.pbd-nota--mal')?.remove();
    const p = document.createElement('p');
    p.className = 'pbd-nota pbd-nota--mal';
    p.innerHTML = `${ico('alert', 16)}<span>${esc(decir(error))}</span>`;
    d.cuerpo.appendChild(p);
    p.scrollIntoView({ block: 'nearest' });
  }

  // ── The form ────────────────────────────────────────────────────────
  function _formulario(d, datos, opts) {
    const pid = d.pid, e = datos.estado, grupos = datos.grupos;
    J.poner(e, d.pid);
    d.titulo(e.remoto || opts.destino === 'subir' ? T('Publicar') : T('Guardar'));
    const nada = !grupos.some((g) => g.id !== 'gen' && !String(g.id).startsWith('pr:')) && !e.subir;
    if (nada && (e.remoto || opts.destino !== 'subir')) {
      d.cuerpo.innerHTML = `<div class="empty-state">${ico('check', 20)}<p class="empty-state__title">${esc(e.remoto ? T('Todo publicado') : T('Todo guardado'))}</p><p class="empty-state__desc">${esc(T('No hay cambios nuevos en este proyecto.'))}</p></div>`;
      d.botones([_masDeGitHub(d), { texto: T('Cerrar'), hacer: d.cerrar }]);
      return;
    }
    const previo = _borradores.get(pid), escrito = previo && P.sigueElMensaje(previo.de, grupos) ? previo.mensaje : '';
    const inicial = P.seleccionInicial(grupos);
    const todos = new Set(grupos.flatMap((g) => g.archivos.map((f) => f.path)));
    const c = {
      estado: e, sel: previo?.fuera ? new Set([...inicial].filter((p) => !previo.fuera.has(p))) : inicial,
      mensaje: '', aMano: !!escrito, repo: previo?.repo || datos.repo_sugerido, privado: previo?.privado !== false, publico: datos.publico === true,
      gh: datos.gh, sinGh: !(datos.gh.conectado && e.remoto?.tipo === 'github'), prs: datos.prs || [], sumarElegido: opts.sumar,
    };
    const ultimoCommit = datos.commits[0]?.asunto || '';
    // Written by itself from the names of the files: it costs nothing, and it follows
    // the ticks until the person writes their own.
    const filas = grupos.flatMap((g) => g.archivos);
    const propuesto = () => P.mensajeDeArchivos(filas.filter((f) => c.sel.has(f.path)), datos.mensajes);
    c.mensaje = escrito || propuesto();
    // The agents' work goes first in the list; tool output and what a PR already has, folded.
    const abiertos = new Set(grupos.filter((g) => g.id !== 'gen' && !String(g.id).startsWith('pr:')).map((g) => g.id));

    const ctx = () => {
      const base = { ...c, elegidos: c.sel.size };
      base.sumar = null;
      if (c.destino === 'pr' && e.en_base) {
        const rama = c.sumarElegido ?? P.prQueCorresponde(new Set([...c.sel, ...(datos.archivos_locales || [])]), c.prs);
        base.sumar = c.prs.find((p) => p.rama === rama && p.propia) || null;
        const titulo = c.mensaje.trim() || (c.sel.size ? '' : ultimoCommit);
        base.ramaNueva = titulo ? P.ramaLibre(P.slugRama(titulo), datos.ramas) : '';
      }
      return base;
    };
    c.destino = opts.destino || P.destinoInicial({ ...c, elegidos: c.sel.size }, leer(kDestino(pid)),
      e.en_base && !!P.prQueCorresponde(new Set([...c.sel, ...(datos.archivos_locales || [])]), c.prs));

    d.cuerpo.innerHTML = `
      ${datos.en_curso ? `<p class="pbd-nota pbd-nota--mal">${ico('alert', 16)}<span>${esc(T('Hay un {op} a medio hacer en este proyecto. Que lo termine quien lo empezó y volvé a intentar.', { op: datos.en_curso }))}</span></p>` : ''}
      <section class="pbd-s" ${grupos.length || datos.commits.length ? '' : 'hidden'}><div class="pbd-sh"><h3>${esc(T('Qué entra'))}</h3><span class="pbd-cuenta"></span></div><div class="pbd-arch" data-i18n-skip></div></section>
      <section class="pbd-s pbd-msg"><div class="pbd-sh"><h3><label for="pbd-mensaje"></label></h3>
        <button type="button" class="btn btn--ghost btn--sm" id="pbd-sugerir" data-tip="${esc(T('Lee los cambios y lo escribe. Usa un poco de tu cuota de Claude.'))}">${ico('sparkles', 14)}<span>${esc(T('Que lo escriba Claude'))}</span></button></div>
        <textarea class="textarea" id="pbd-mensaje" rows="2" autofocus spellcheck="true"></textarea></section>
      <section class="pbd-s pbd-donde"><div class="pbd-sh" ${e.remoto ? '' : 'hidden'}><h3>${esc(T('A dónde va'))}</h3></div>
        <div class="seg seg--block" role="radiogroup" aria-label="${esc(T('A dónde va'))}" ${e.remoto ? '' : 'hidden'}>
          <button type="button" role="radio" data-destino="subir">${esc(T('GitHub'))}</button>
          <button type="button" role="radio" data-destino="pr">${esc(T('Pull request'))}</button>
          <button type="button" role="radio" data-destino="commit">${esc(T('Solo esta computadora'))}</button></div>
        <div class="pbd-extra"></div></section>
      ${datos.identidad === false ? _identidadHtml() : ''}`;

    const q = (s) => d.cuerpo.querySelector(s);
    const area = q('#pbd-mensaje');
    area.value = c.mensaje;

    function archivos() {
      const filas = [];
      for (const g of grupos) {
        const enPr = String(g.id).startsWith('pr:');
        const n = g.archivos.filter((f) => c.sel.has(f.path)).length;
        const ab = abiertos.has(g.id);
        const nombre = g.terminal_id != null ? g.nombre : g.id === 'gen' ? T('Generado por herramientas')
          : enPr ? (g.pr ? T('Ya está en el PR {n}', { n: g.pr }) : T('Ya está en la rama {r}', { r: g.rama })) : T('Otros cambios');
        const solo = grupos.length === 1 && g.id === 'otros';      // nothing to tell apart
        if (!solo) filas.push(`<div class="pbd-g"><input type="checkbox" class="check" data-g="${esc(g.id)}" ${n && n === g.archivos.length ? 'checked' : ''} ${n && n < g.archivos.length ? 'data-parcial' : ''} aria-label="${esc(nombre)}">
          <button type="button" class="pbd-gn" data-abrir="${esc(g.id)}" aria-expanded="${ab}">${g.terminal_id != null ? global.cliLogo(g.tipo_ia, 14) : ''}<b>${esc(nombre)}</b><span>${g.archivos.length}</span>${ab ? '' : ico('dots-h', 14)}</button></div>`);
        if (!ab && !solo) continue;
        for (const f of g.archivos) {
          const corte = f.path.replace(/\/$/, '').lastIndexOf('/') + 1;
          filas.push(`<label class="pbd-f${solo ? ' pbd-f--solo' : ''}"><input type="checkbox" class="check" data-f="${esc(f.path)}" ${c.sel.has(f.path) ? 'checked' : ''} ${f.estado === 'U' ? 'disabled' : ''}>
            <span class="pbd-fn" title="${esc(f.path)}"><span>${esc(f.path.slice(corte))}</span><small>${esc(f.path.slice(0, corte).replace(/\/$/, ''))}</small></span>${_marca(f)}</label>`);
        }
      }
      if (!grupos.length || (!c.sel.size && !grupos.some((g) => abiertos.has(g.id)))) {
        filas.unshift(...datos.commits.map((x) => `<div class="pbd-commit">${ico('check', 14)}<span>${esc(x.asunto)}</span><code>${esc(x.sha)}</code></div>`));
      }
      const caja = q('.pbd-arch'), arriba = caja.scrollTop;
      caja.innerHTML = filas.join('');
      caja.scrollTop = arriba;
      caja.querySelectorAll('[data-parcial]').forEach((x) => { x.indeterminate = true; });
    }

    function pie() {
      const x = ctx(), no = P.destinos(x);
      if (no[c.destino]) c.destino = P.destinoInicial(x, c.destino);
      const hay = [...todos].length;
      q('.pbd-cuenta').textContent = hay && c.sel.size === hay ? '' : hay ? T('{a} de {b} archivos', { a: c.sel.size, b: hay }) : e.subir === 1 ? T('1 versión guardada sin subir') : T('{n} versiones guardadas sin subir', { n: e.subir });
      q('.pbd-msg').hidden = !c.sel.size && c.destino !== 'pr';
      q('.pbd-msg label').textContent = c.destino === 'pr' ? T('Qué cambia (es el título del PR)') : T('Qué cambia');
      if (!c.aMano) area.value = c.mensaje = propuesto();
      area.placeholder = c.sel.size ? T('Ej.: agrega el carrito con su contador') : ultimoCommit;
      q('#pbd-sugerir').hidden = !c.sel.size || !datos.con_claude;
      d.cuerpo.querySelectorAll('[data-destino]').forEach((b) => {
        const k = b.dataset.destino;
        b.setAttribute('aria-checked', String(k === c.destino));
        b.disabled = !!no[k];
        if (no[k]) b.setAttribute('data-tip', T(no[k])); else b.removeAttribute('data-tip');
      });
      const faltaGh = c.destino === 'subir' && !e.remoto && !c.gh.conectado;
      _extra(x, faltaGh);
      d.frase(faltaGh ? '' : P.frases(x).map((f) => Th(f.t, f.v)).join(' '));
      const v = P.verbo(x);
      d.botones([c.destino === 'subir' && !e.remoto ? null : _masDeGitHub(d, () => _formulario(d, datos, { destino: 'subir' })), { texto: T('Cancelar'), hacer: d.cerrar },
        faltaGh ? { texto: T('Conectar GitHub'), primaria: true, hacer: () => { _recordar(); d.pasarA(J.conectar); } }
          : { texto: T(v.t, v.v), primaria: true, id: 'pbd-ir', apagado: !!no[c.destino] || !!datos.en_curso, hacer: enviar }]);
    }

    let _extraClave = '';
    function _extra(x, faltaGh) {
      const cont = q('.pbd-extra');
      const propios = c.destino === 'pr' && e.en_base ? c.prs.filter((p) => p.propia) : [];
      const clave = JSON.stringify([c.destino, faltaGh, !!e.remoto, propios.length, x.sumar?.rama]);
      if (clave === _extraClave) return;
      _extraClave = clave;
      let h = '';
      if (faltaGh) {
        h = `<div class="pbd-nota">${ico('globe', 16)}<div><p>${esc(T('Este proyecto todavía no está en GitHub. Conectá tu cuenta y Jarvis crea el repositorio.'))}</p>
          <p class="pbd-chico">${esc(c.gh.instalado ? T('Se abre una terminal con el inicio de sesión de GitHub.') : T('Se abre una terminal que instala GitHub CLI e inicia sesión.'))}</p>${_enlazarHtml()}</div></div>`;
      } else if (c.destino === 'subir' && !e.remoto) {
        h = `<div class="pbd-repo"><label class="field"><span class="field__label">${esc(T('Nombre del repositorio'))}</span><input class="input input--mono" id="pbd-repo" spellcheck="false" autocomplete="off"></label>
          <label class="pbd-priv"><input type="checkbox" class="switch" role="switch" id="pbd-priv" ${c.privado ? 'checked' : ''}><span>${esc(T('Privado'))}</span></label></div>${_enlazarHtml()}`;
      } else if (propios.length) {
        h = `<div class="pbd-cual" role="radiogroup" aria-label="${esc(T('Qué pull request'))}">${propios.map((p) => `<label><input type="radio" class="radio" name="pbd-cual" value="${esc(p.rama)}" ${x.sumar?.rama === p.rama ? 'checked' : ''}><span>${esc(T('Sumar al PR {n}', { n: p.numero || '' }))}</span><small data-i18n-skip>${esc(p.titulo || p.rama)}</small></label>`).join('')}
          <label><input type="radio" class="radio" name="pbd-cual" value="" ${x.sumar ? '' : 'checked'}><span>${esc(T('Un pull request nuevo'))}</span></label></div>`;
      } else if (c.destino === 'pr' && c.sinGh && e.remoto?.tipo === 'github') {
        h = `<p class="pbd-chico">${esc(T('Conectá GitHub para abrir, seguir y mezclar los pull requests desde acá.'))} <button type="button" class="pbd-link" data-conectar>${esc(T('Conectar GitHub'))}</button></p>`;
      }
      cont.innerHTML = h;
      const r = cont.querySelector('#pbd-repo');
      if (r) { r.value = c.repo; r.addEventListener('input', () => { c.repo = r.value.trim(); r.removeAttribute('aria-invalid'); pie(); }); }
      cont.querySelector('#pbd-priv')?.addEventListener('change', (ev) => { c.privado = ev.target.checked; pie(); });
      cont.querySelectorAll('[name="pbd-cual"]').forEach((i) => i.addEventListener('change', () => { c.sumarElegido = i.value; pie(); }));
      cont.querySelector('[data-conectar]')?.addEventListener('click', () => { _recordar(); d.pasarA(J.conectar); });
      _cablearEnlace(cont);
    }
    function _enlazarHtml() {
      return `<details class="pbd-enlace"><summary>${esc(T('Ya tengo un repositorio'))}</summary><div class="pbd-fila"><input class="input input--mono" id="pbd-url" placeholder="https://github.com/…" aria-label="${esc(T('Link del repositorio'))}" spellcheck="false" autocomplete="off"><button type="button" class="btn">${esc(T('Usar este'))}</button></div><p class="field__error" hidden></p></details>`;
    }
    function _cablearEnlace(cont) {
      const det = cont.querySelector('.pbd-enlace');
      det?.querySelector('button').addEventListener('click', async (ev) => {
        const b = ev.currentTarget, err = det.querySelector('.field__error');
        b.setAttribute('aria-busy', 'true');
        const r = await d.api('/remoto', { url: det.querySelector('input').value }).catch((x) => ({ ok: false, error: { texto: String(x.message || x) } }));
        b.removeAttribute('aria-busy');
        if (!r.ok) { err.textContent = decir(r.error); err.hidden = false; return; }
        _recordar();
        const nuevos = await d.api('/preparar');
        if (!d.cerrado) _formulario(d, nuevos, { destino: 'subir' });
      });
    }

    function _recordar() {
      c.mensaje = area.value;
      const fuera = new Set([...inicial].filter((p) => !c.sel.has(p)));
      _borradores.set(pid, { mensaje: c.aMano ? c.mensaje : '', de: [...c.sel], fuera, repo: c.repo, privado: c.privado });
    }
    d.fin.then(() => { if (!d.enviado) _recordar(); });

    async function enviar(b) {
      const x = ctx();
      const mensaje = area.value.trim() || (c.sel.size ? '' : ultimoCommit);
      if (c.sel.size && !mensaje) { area.setAttribute('aria-invalid', 'true'); area.focus(); global.toast(T('Contá en una línea qué cambia'), 'info'); return; }
      b.setAttribute('aria-busy', 'true');
      if (!(await _guardarIdentidad(d))) { b.removeAttribute('aria-busy'); return; }
      guardar(kDestino(pid), c.destino);
      _recordar();
      const r = await d.api('', { destino: c.destino, archivos: [...c.sel], excluir: P.excluidos(grupos, c.sel), mensaje,
        ...(x.sumar ? { sumar: x.sumar.rama } : c.destino === 'pr' && e.en_base && x.ramaNueva ? { rama: x.ramaNueva } : {}),
        ...(c.destino === 'subir' && !e.remoto ? { repo: { nombre: c.repo, privado: c.privado } } : {}) }, pid)
        .catch((err) => ({ ok: false, error: { texto: String(err.message || err) } }));
      b.removeAttribute('aria-busy');
      if (d.cerrado) return;
      if (!r.ok) {
        if (r.error.codigo === 'identidad' && !q('.pbd-id')) { d.cuerpo.insertAdjacentHTML('beforeend', _identidadHtml()); q('.pbd-id input').focus(); return; }
        if (r.error.codigo === 'nombre') q('#pbd-repo')?.setAttribute('aria-invalid', 'true');
        _aviso(d, r.error);
        return;
      }
      d.enviado = true;
      _seguir(d, r.trabajo);
    }

    // Wiring
    area.addEventListener('input', () => { c.mensaje = area.value; c.aMano = true; area.removeAttribute('aria-invalid'); if (c.destino === 'pr') pie(); });
    area.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); d.pie.querySelector('#pbd-ir')?.click(); } });
    q('.pbd-arch').addEventListener('change', (ev) => {
      const t = ev.target;
      if (t.dataset.f) { if (t.checked) c.sel.add(t.dataset.f); else c.sel.delete(t.dataset.f); }
      else if (t.dataset.g) {
        const g = grupos.find((y) => y.id === t.dataset.g);
        const juntos = P.deUnClic(g);             // what may hold a key is ticked one by one
        const marcar = juntos.some((x) => !c.sel.has(x));
        g.archivos.forEach((f) => c.sel.delete(f.path));
        if (marcar) juntos.forEach((x) => c.sel.add(x));
      }
      const foco = t.dataset.f ? `[data-f="${CSS.escape(t.dataset.f)}"]` : `[data-g="${CSS.escape(t.dataset.g)}"]`;
      archivos(); pie();
      q(foco)?.focus({ preventScroll: true });
    });
    q('.pbd-arch').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-abrir]');
      if (!b) return;
      if (abiertos.has(b.dataset.abrir)) abiertos.delete(b.dataset.abrir); else abiertos.add(b.dataset.abrir);
      archivos();
    });
    d.cuerpo.querySelectorAll('[data-destino]').forEach((b) => b.addEventListener('click', () => { c.destino = b.dataset.destino; pie(); }));
    q('#pbd-sugerir').addEventListener('click', async (ev) => {
      const b = ev.currentTarget;
      b.setAttribute('aria-busy', 'true');
      const r = await d.api('/sugerir', { archivos: [...c.sel] }).catch((x) => ({ ok: false, error: { texto: String(x.message || x) } }));
      b.removeAttribute('aria-busy');
      if (d.cerrado) return;
      if (!r.ok) { global.toast(decir(r.error), 'warning'); return; }
      area.value = c.mensaje = r.mensaje;
      c.aMano = true;
      area.removeAttribute('aria-invalid');
      area.focus();
      pie();
    });
    archivos();
    pie();
    area.focus();
    if (!c.aMano) area.select();                // typing replaces the one that wrote itself
    if (datos.publico == null && c.gh.conectado && e.remoto?.tipo === 'github') {
      d.api('/visibilidad').then((v) => { if (!d.cerrado && v.publico && area.isConnected) { c.publico = true; pie(); } }).catch(() => {});
    }
  }

  function _marca(f) {
    if (f.estado === 'U') return `<em class="mal">${esc(T('en conflicto'))}</em>`;
    if (f.secreto) return `<em class="ojo">${esc(T('puede tener claves'))}</em>`;
    const est = f.estado === 'A' ? T('nuevo') : f.estado === 'D' ? T('borrado') : f.estado === 'R' ? T('renombrado') : '';
    const nums = f.mas == null ? (f.n ? T('{n} archivos', { n: f.n }) : '') : f.estado === 'D' ? '' : `<span class="mas">+${f.mas}</span>${f.menos ? ` <span class="menos">−${f.menos}</span>` : ''}`;
    return `${est ? `<em>${esc(est)}</em>` : ''}<span class="pbd-num">${nums}</span>`;
  }

  // ── Progress ────────────────────────────────────────────────────────
  const PASO = { ok: () => `<span class="pbp-ico ok">${ico('check', 16)}</span>`, error: () => `<span class="pbp-ico mal">${ico('x', 16)}</span>`,
    corriendo: () => '<span class="pbp-ico"><span class="spinner"></span></span>', espera: () => '<span class="pbp-ico"><span class="dot"></span></span>' };

  function _pasosHtml(t) {
    return `<ol class="pbd-pasos">${t.pasos.map((p) => `<li class="${p.estado}">${PASO[p.estado]()}<span>${esc(p.texto)}</span></li>`).join('')}</ol>`;
  }

  /** Follow the job until it ends — in the dialog while it is open, with a toast if not. */
  async function _seguir(d, trabajo) {
    let t = trabajo;
    const esVersion = t.tipo === 'version';
    if (!d.cerrado) { d.enviado = true; d.titulo(esVersion ? T('Publicando la versión') : t.destino === 'commit' ? T('Guardando') : T('Publicando')); d.botones([]); d.frase(''); }
    J.refrescar();
    while (t && t.estado === 'corriendo') {
      if (!d.cerrado) d.cuerpo.innerHTML = _pasosHtml(t);
      await new Promise((r) => setTimeout(r, 500));
      try { t = (await d.api('/trabajo')).trabajo; } catch (_) { /* a hiccup: ask again */ }
    }
    if (!t) return;
    J.refrescar();
    if (t.estado === 'listo') {
      _sinMensaje(d.pid);
      const x = _dicho(t);
      // Only what still needs the person stays on screen.
      if (!d.cerrado && (x.abrir || (t.resultado.omitidos || []).length)) { _final(d, t); return; }
      if (!d.cerrado) d.cerrar();
      const url = x.url || x.abrir;
      global.toast(x.titulo, 'success', url ? 9000 : 5000, url ? { accion: { texto: T('Ver en GitHub'), alHacer: () => global.open(url, '_blank', 'noopener') } } : {});
    } else if (d.cerrado) {
      global.toast(t.error.texto, 'error', 10000, { accion: { texto: T('Ver'), alHacer: () => _en(d.pid, () => abrir({ fallo: t.id })) } });
    } else _fallo(d, t);
  }

  function _dicho(t) {
    const r = t.resultado;
    if (t.tipo === 'version') return { titulo: T('Versión {v} publicada', { v: r.version }), url: r.url, abrir: r.abrir_url,
      texto: r.abrir_url ? T('La versión quedó marcada en GitHub. Falta publicarla con sus notas.') : T('Ya se puede descargar desde GitHub.') };
    if (r.abrir_url || r.sin_gh || (t.destino === 'pr' && !r.url)) {
      return { titulo: T('La rama está en GitHub'), abrir: r.abrir_url,
        texto: r.abrir_url ? T('Falta un paso: crear el pull request. El título y la descripción ya van escritos.') : T('Abrí el pull request desde la página del repositorio.') };
    }
    if (t.destino === 'pr') return { titulo: r.existente ? T('PR {n} actualizado', { n: r.numero }) : T('PR {n} abierto', { n: r.numero }), url: r.url };
    if (t.destino === 'subir') return { titulo: T('Guardado y subido a GitHub'), url: r.commit_url || r.repo_url };
    return { titulo: T('Guardado') };
  }

  /** Something is left to say or to do: files that stayed out, or a last step on GitHub. */
  function _final(d, t) {
    const x = _dicho(t), omit = t.resultado.omitidos || [];
    d.titulo(x.titulo);
    d.cuerpo.innerHTML = `${_pasosHtml(t)}${x.texto ? `<p class="pbd-p">${esc(x.texto)}</p>` : ''}${omit.length
      ? `<p class="pbd-nota">${ico('info', 16)}<span>${esc(T('Quedaron afuera'))}: ${omit.map((o) => `<code class="pb-cod">${esc(o.path)}</code> (${esc(o.motivo)})`).join(', ')}</span></p>` : ''}`;
    d.botones([
      ...(x.url ? [{ texto: T('Ver en GitHub'), icono: 'external-link', hacer: () => global.open(x.url, '_blank', 'noopener') }] : []),
      { texto: T('Cerrar'), hacer: d.cerrar, primaria: !x.abrir },
      ...(x.abrir ? [{ texto: T('Terminar en GitHub'), icono: 'external-link', primaria: true, hacer: () => { global.open(x.abrir, '_blank', 'noopener'); d.cerrar(); } }] : []),
    ]);
    d.pie.lastElementChild?.focus();
  }

  /** Its changes are saved: the message went with them. What was unticked stays unticked. */
  function _sinMensaje(pid) { const b = _borradores.get(pid); if (b) _borradores.set(pid, { ...b, mensaje: '' }); }

  function _fallo(d, t) {
    const er = t.error;
    d.titulo(T('No se pudo completar'));
    const volver = async () => { if (t.tipo === 'version') { d.pasarA(version); return; } const p = await d.api('/preparar'); if (!d.cerrado) _formulario(d, p, { destino: t.destino }); };
    const reintentar = (cuerpo) => async (b) => {
      b?.setAttribute('aria-busy', 'true');
      const r = await d.api('/trabajo/reintentar', cuerpo || {}).catch((x) => ({ ok: false, error: { texto: String(x.message || x) } }));
      if (r.ok) _seguir(d, r.trabajo); else { b?.removeAttribute('aria-busy'); _aviso(d, r.error); }
    };
    const hecho = t.pasos.some((p) => p.estado === 'ok' && p.id !== 'revisar');
    if (hecho) _sinMensaje(d.pid);
    d.cuerpo.innerHTML = `${_pasosHtml(t)}<div class="pbd-error"><p class="pbd-et">${esc(er.texto)}</p>${er.hacer ? `<p>${esc(er.hacer)}</p>` : ''}
      ${(er.archivos || []).length && er.codigo !== 'clave' ? `<ul>${er.archivos.slice(0, 12).map((a) => `<li><code class="pb-cod">${esc(a)}</code></li>`).join('')}</ul>` : ''}
      ${hecho ? `<p class="pbd-chico">${esc(T('Lo que ya se hizo queda hecho: no se pierde nada.'))}</p>` : ''}
      ${er.salida ? `<details ${['hook', 'otro', 'no_mezclo'].includes(er.codigo) ? 'open' : ''}><summary>${esc(T('Detalle técnico'))}</summary><pre data-i18n-skip>${esc(er.salida)}</pre></details>` : ''}</div>`;
    const cerrar = { texto: T('Cerrar'), hacer: d.cerrar };
    const bs = [cerrar];
    if (er.accion === 'traer') {
      bs.push({ texto: T('Traer y seguir'), primaria: true, hacer: async (b) => { b.setAttribute('aria-busy', 'true'); const ok = await J.traer(); b.removeAttribute('aria-busy'); if (ok) reintentar()(b); else d.cerrar(); } });
    } else if (er.accion === 'conectar' || er.accion === 'instalar_gh') {
      bs.push({ texto: T('Reintentar'), hacer: reintentar() }, { texto: T('Conectar GitHub'), primaria: true, hacer: () => d.pasarA(J.conectar) });
    } else if (er.accion === 'pr') {
      bs.push({ texto: T('Abrir un pull request'), primaria: true, hacer: async () => { const p = await d.api('/preparar'); if (!d.cerrado) _formulario(d, p, { destino: 'pr' }); } });
    } else if (er.accion === 'sacar') {
      bs.push({ texto: T('No es una clave, seguir'), hacer: reintentar({ sin_revisar: true }) },
        { texto: T('Sacar del envío'), primaria: true, hacer: async () => {
          const b = _borradores.get(d.pid) || {};
          _borradores.set(d.pid, { ...b, fuera: new Set([...(b.fuera || []), ...er.archivos]) });
          volver();
        } });
    } else if (er.accion === 'nombre') {
      bs.push({ texto: T('Elegir otro nombre'), primaria: true, hacer: volver });
    } else {
      if (!hecho) bs.push({ texto: T('Volver'), hacer: volver });
      bs.push({ texto: T('Reintentar'), primaria: true, hacer: reintentar() });
    }
    d.botones(bs);
  }

  // ── «Nueva versión» ─────────────────────────────────────────────────
  async function version() {
    if (_d) return;
    const d = _marco(T('Nueva versión'));
    let v;
    try {
      const { trabajo } = await d.api('/trabajo');
      if (trabajo?.estado === 'corriendo') { _seguir(d, trabajo); return; }
      v = await d.api('/version');
    } catch (e) { v = { ok: false, error: { texto: String(e.message || e) } }; }
    if (d.cerrado) return;
    const e = v.estado || {};
    const no = !v.ok ? decir(v.error) : !e.remoto ? T('Este proyecto todavía no está en GitHub.')
      : e.rama !== e.base ? T('Las versiones salen de {b} y ahora estás en {r}.', { b: e.base, r: e.rama || '—' })
        : v.ultimo && !v.commits ? T('No hay nada nuevo desde {v}.', { v: v.ultimo }) : '';
    if (no) {
      d.cuerpo.innerHTML = `<div class="empty-state">${ico('info', 20)}<p class="empty-state__desc">${esc(no)}</p></div>`;
      d.botones([{ texto: T('Cerrar'), hacer: d.cerrar }]);
      return;
    }
    const porque = { major: T('Hay cambios que rompen algo de lo anterior.'), minor: T('Hay cosas nuevas.'), patch: T('Son arreglos.') }[v.salto] || T('Es la primera.');
    d.cuerpo.innerHTML = `
      <p class="pbd-p">${esc(v.ultimo ? (v.commits === 1 ? T('La última es {v}. Desde entonces hay 1 cambio.', { v: v.ultimo }) : T('La última es {v}. Desde entonces hay {n} cambios.', { v: v.ultimo, n: v.commits })) : T('Una versión es un punto con nombre del proyecto que la gente puede descargar.'))}</p>
      <label class="field"><span class="field__label">${esc(T('Versión'))}</span><input class="input input--mono" id="pbd-v" autofocus spellcheck="false" autocomplete="off"><span class="field__hint">${esc(porque)}</span></label>
      <label class="field"><span class="field__label">${esc(T('Notas: qué trae'))}</span><textarea class="textarea pbd-notas" id="pbd-notas" rows="9"></textarea></label>
      ${e.n ? `<p class="pbd-chico">${esc(e.n === 1 ? T('Hay 1 archivo sin guardar: no entra en esta versión.') : T('Hay {n} archivos sin guardar: no entran en esta versión.', { n: e.n }))}</p>` : ''}`;
    const inp = d.cuerpo.querySelector('#pbd-v'), notas = d.cuerpo.querySelector('#pbd-notas');
    inp.value = v.propuesta; notas.value = v.notas;
    const pinta = () => {
      const val = inp.value.trim(), ok = /^v?\d+\.\d+\.\d+$/.test(val), usada = v.etiquetas.includes(val);
      inp.toggleAttribute('aria-invalid', !ok || usada);
      if (!ok || usada) inp.setAttribute('aria-invalid', 'true');
      const f = [];
      if (!ok) f.push(esc(T('La versión tiene que ser como v1.2.3.')));
      else if (usada) f.push(esc(T('La versión {v} ya existe.', { v: val })));
      else {
        f.push(Th(v.publico === true ? 'Se publica {v} en {repo}, que es público: la puede ver y descargar cualquiera.'
          : v.publico === false ? 'Se publica {v} en {repo}, que es privado: la ve quien tenga acceso.' : 'Se publica {v} en {repo}.', { v: val, repo: e.remoto.repo }));
        if (v.archivos.length) f.push(Th('Cambia el número en {f}.', { f: v.archivos.join(', ') }));
        if (e.subir) f.push(Th(e.subir === 1 ? 'También sube 1 cambio guardado que no estaba en GitHub.' : 'También suben {s} cambios guardados que no estaban en GitHub.', { s: e.subir }));
        if (v.sucios.length) f.push(Th('{f} tiene cambios sin guardar, así que su número no se toca.', { f: v.sucios.join(', ') }));
      }
      d.frase(f.join(' '));
      d.botones([{ texto: T('Cancelar'), hacer: d.cerrar }, { texto: T('Publicar {v}', { v: ok ? val : '' }).trim(), primaria: true, apagado: !ok || usada, hacer: async (b) => {
        b.setAttribute('aria-busy', 'true');
        const r = await d.api('/version', { version: val, notas: notas.value }).catch((x) => ({ ok: false, error: { texto: String(x.message || x) } }));
        b.removeAttribute('aria-busy');
        if (r.ok) _seguir(d, r.trabajo);
        else if (r.error.accion === 'traer') { d.cerrar(); global.toast(decir(r.error), 'warning', 9000, { accion: { texto: T('Traer'), alHacer: () => _en(d.pid, () => J.traer()) } }); }
        else if (r.error.codigo === 'identidad' && !d.nodo.querySelector('.pbd-id')) { d.cuerpo.insertAdjacentHTML('beforeend', _identidadHtml()); _primeroIdentidad(d, b); }
        else _aviso(d, r.error);
      } }]);
    };
    inp.addEventListener('input', pinta);
    pinta();
    inp.focus(); inp.select();
  }
  function _primeroIdentidad(d, b) {
    const f = d.nodo.querySelector('.pbd-id');
    f.addEventListener('change', async () => { if ([...f.querySelectorAll('input')].every((i) => i.value.trim())) await _guardarIdentidad(d); });
    f.querySelector('input').focus();
    b.blur();
  }

  // ── What stopped «Traer» or «Mezclar» ───────────────────────────────
  function traba(er, titulo) {
    const n = document.createElement('div');
    n.className = 'pbd-error';
    n.innerHTML = `<p class="pbd-et">${esc(er.texto)}</p>${er.hacer ? `<p>${esc(er.hacer)}</p>` : ''}${(er.archivos || []).length
      ? `<ul>${er.archivos.slice(0, 15).map((a) => `<li><code class="pb-cod">${esc(a)}</code></li>`).join('')}</ul>` : ''}${er.salida ? `<details open><summary>${esc(T('Detalle técnico'))}</summary><pre data-i18n-skip>${esc(er.salida)}</pre></details>` : ''}`;
    _aparte = n;
    return global.ui.dialogo({ titulo, cuerpo: n, acciones: [{ texto: T('Entendido'), valor: null, primaria: true }] });
  }
  async function trabaTraer(er) {
    const n = document.createElement('div');
    n.className = 'pbd-error';
    n.innerHTML = `<p class="pbd-et">${esc(er.texto)}</p><p>${esc(er.hacer)}</p><ul>${er.archivos.slice(0, 15).map((a) => `<li><code class="pb-cod">${esc(a)}</code></li>`).join('')}</ul>`;
    const conflicto = er.codigo === 'conflicto';
    _aparte = n;
    const v = await global.ui.dialogo({ titulo: T('No se trajo nada'), cuerpo: n, acciones: [{ texto: T('Cerrar'), valor: null },
      conflicto ? { texto: T('Pedírselo a una IA'), valor: 'agente', primaria: true } : { texto: T('Guardar mis cambios'), valor: 'guardar', primaria: true }] });
    if (v === 'guardar') abrir({ destino: 'commit' });
    if (v === 'agente') global.JarvisPublicarPr.elegirAgente(document.getElementById('pb-traer') || document.getElementById('jw-publicar'), (dest) => global.JarvisPublicarPr.pedir({ motivo: 'conflicto', archivos: er.archivos, ...dest }));
  }

  /** Another project comes: what is on screen is about the one that goes. A job that is
   *  running goes on, and tells how it ended in a notice. */
  function cerrar() {
    _d?.cerrar();
    _aparte?.closest('.dialog')?.querySelector('.dialog__close')?.click();
  }

  global.JarvisPublicarDialogo = { abrir, version, traba, trabaTraer, cerrar };
})(window);
