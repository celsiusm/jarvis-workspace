'use strict';
/* ⚙ → Agentes: can this machine give each agent its own computer, and what may
   the agents use. Two questions, nothing else:
     1. Is it available? Ready, or what is missing and the one command for it.
     2. What may they use? Two switches.
   Backend: GET (?refrescar=1) / PUT /api/computadora (routers/agentes_computadora.py).
   The pure part is exported for Node; settings.js calls montar(sheet). */
(function (global) {
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ident = (s) => s;
  const ic = (n, s) => (global.icon ? global.icon(n, s || 16) : '');

  // ── Pure ──────────────────────────────────────────────────────────────────
  /** What this machine can give: [{titulo, texto, nivel: run|work|err, comando}]. */
  function queHay(d, t = ident) {
    const c = (d && d.computadora) || {}, a = (d && d.aislamiento) || {};
    const falta = (xs) => t('Falta: {x}.').replace('{x}', () => (xs || []).join(', '));
    const filas = [];
    if (c.modo === 'escritorio') {
      filas.push({ titulo: t('Una computadora para cada agente'), nivel: 'run', comando: c.instalar || '',
        texto: c.instalar ? t('Lista, pero sin terminal.') : t('Lista: su propia pantalla, con navegador y terminal.') });
    } else if (c.modo === 'navegador') {
      filas.push({ titulo: t('Una computadora para cada agente'), nivel: c.instalar ? 'work' : 'run', comando: c.instalar || '',
        texto: c.instalar ? `${t('Por ahora, solo un navegador.')} ${falta(c.faltan)}` : t('En este sistema, un navegador propio.') });
    } else {
      filas.push({ titulo: t('Una computadora para cada agente'), nivel: 'err', texto: falta(c.faltan), comando: c.instalar || '' });
    }
    if (a.ok) filas.push({ titulo: t('Tus archivos, protegidos'), nivel: 'run', comando: '', texto: t('Un agente que solo toca su computadora no puede ver tus archivos.') });
    else {
      filas.push({ titulo: t('Tus archivos, protegidos'), nivel: 'work', comando: a.instalar || '',
        texto: `${a.instalar ? falta(a.faltan) : t('Este sistema no deja aislar programas.')} ${t('Mientras tanto, esos agentes preguntan antes de cada comando.')}` });
    }
    return filas;
  }

  /** What agents may use: [{id, titulo, texto, activa, comando}]. */
  function quePueden(d, t = ident) {
    const p = (d && d.partes) || {}, term = (d && d.terminales) || {};
    return [
      { id: 'computadora', titulo: t('Su computadora'), texto: t('Navegar, escribir y abrir programas en su propia pantalla, nunca en la tuya.'), activa: p.computadora !== false, comando: '' },
      { id: 'terminales', titulo: t('Las terminales de tus proyectos'), texto: t('Pasarle una tarea a una terminal. Preguntan antes de hacerlo.'), activa: p.terminales !== false, comando: term.instalar || '' },
    ];
  }

  // ── DOM ───────────────────────────────────────────────────────────────────
  let _sheet = null, _datos = null, _cargando = false;

  async function _api(ruta, opts = {}) {
    const r = await fetch(ruta, {
      method: opts.method || 'GET',
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    let d = null;
    try { d = await r.json(); } catch (_) {}
    if (!r.ok) throw new Error((d && d.detail) || `HTTP ${r.status}`);
    return d;
  }

  const _comando = (c) => (c ? `<span class="cmp-cmd"><code>${esc(c)}</code><button class="btn-icon btn-icon--sm" type="button" data-cmp="copiar" data-v="${esc(c)}" data-tip="${esc(_t('Copiar comando'))}" aria-label="${esc(_t('Copiar comando'))}">${ic('copy', 14)}</button></span>` : '');

  function _pintar() {
    if (!_sheet) return;
    if (!_datos) {
      _sheet.innerHTML = `<div class="cmp">${_cargando ? '<span class="spinner"></span>' : `<p class="cmp-nota">${esc(_t('No pude leer esta computadora.'))} <button class="link" type="button" data-cmp="revisar">${esc(_t('Reintentar'))}</button></p>`}</div>`;
      return;
    }
    const hay = queHay(_datos, _t), falta = hay.some((f) => f.nivel !== 'run' || f.comando);
    _sheet.innerHTML = `<div class="cmp">
      <h3 class="group-title">${esc(_t('En esta máquina'))}</h3>
      <div class="group">${hay.map((f) => `<div class="group-row"><span class="cmp-p"><span class="dot dot--${f.nivel}"></span></span>
        <div class="group-row__text"><span class="group-row__label">${esc(f.titulo)}</span><span class="group-row__desc">${esc(f.texto)}</span>${_comando(f.comando)}</div></div>`).join('')}</div>
      ${falta ? `<p class="cmp-nota"><button class="btn btn--sm" type="button" data-cmp="revisar">${ic('refresh', 14)}${esc(_t('Ya lo instalé, revisar'))}</button></p>` : ''}
      <h3 class="group-title">${esc(_t('Qué pueden usar los agentes'))}</h3>
      <div class="group">${quePueden(_datos, _t).map((p) => `<label class="group-row"><div class="group-row__text"><span class="group-row__label">${esc(p.titulo)}</span><span class="group-row__desc">${esc(p.texto)}</span>${_comando(p.comando)}</div>
        <div class="group-row__control"><input type="checkbox" class="switch" role="switch" data-cmp="parte" data-id="${p.id}" ${p.activa ? 'checked' : ''} aria-label="${esc(p.titulo)}"></div></label>`).join('')}</div>
      <p class="cmp-nota">${esc(_t('Qué carpetas toca cada uno y cuándo pregunta se elige en los ajustes de cada agente.'))}</p>
    </div>`;
  }

  async function cargar(refrescar) {
    _cargando = true;
    if (!_datos) _pintar();
    try { _datos = await _api(`/api/computadora${refrescar === true ? '?refrescar=1' : ''}`); } catch (_) { _datos = null; }
    _cargando = false;
    _pintar();
  }

  function _onClick(e) {
    const b = e.target.closest('.cmp button[data-cmp]');
    if (!b) return;
    e.preventDefault();
    if (b.dataset.cmp === 'copiar') {
      navigator.clipboard?.writeText(b.dataset.v || '').then(() => global.toast?.(_t('Copiado.'), 'success', 2000)).catch(() => {});
    } else if (b.dataset.cmp === 'revisar') {
      b.setAttribute('aria-busy', 'true');
      cargar(true);
    }
  }

  async function _onChange(e) {
    const el = e.target;
    if (el.dataset.cmp !== 'parte') return;
    try { _datos = await _api('/api/computadora', { method: 'PUT', body: { [el.dataset.id]: el.checked } }); }
    catch (err) { global.toast?.(err.message, 'error'); el.checked = !el.checked; }
  }

  /** settings.js: mount into the section's sheet. */
  function montar(sheet) {
    if (_sheet !== sheet) {
      _sheet = sheet;
      sheet.addEventListener('click', _onClick);
      sheet.addEventListener('change', _onChange);
    }
    cargar();
  }

  const api = { queHay, quePueden, montar, cargar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisComputadora = api;
})(typeof window !== 'undefined' ? window : globalThis);
