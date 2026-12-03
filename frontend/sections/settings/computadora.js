'use strict';
/* JARVIS — ⚙ → Computadora: «Esta computadora», la máquina detrás de los agentes.
   Como Grok Bot («cada computadora con su ajuste»): el nombre y el sistema, y las
   cuatro partes que los agentes pueden usar — su propio navegador, tu pantalla, un
   escritorio virtual para cada uno y las terminales de Jarvis — cada una con su
   interruptor, lo que le falta instalar (con el comando a copiar) y «Diagnosticar».
   Backend: GET/PUT /api/computadora, GET /api/computadora/diagnostico,
   POST /api/computadora/parar (routers/agentes_computadora.py).
   Lógica pura exportada para los tests de Node; settings.js llama a montar(sheet). */
(function (global) {
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ident = (s) => s;
  const ic = (n, s) => (global.icon ? global.icon(n, s || 16) : '');

  // ── PURO ──────────────────────────────────────────────────────────────────
  /** «Linux · Ubuntu 24.04.1 LTS · WSL · x86_64». */
  function resumenHost(h, t = ident) {
    if (!h) return '';
    return [h.distro || [h.so, h.version].filter(Boolean).join(' '), h.wsl ? 'WSL' : '', h.arquitectura || ''].filter(Boolean).join(' · ') || t('Sistema desconocido');
  }

  /** Estado de una parte: lista · falta instalar · apagada. */
  function estadoParte(p, t = ident) {
    if (!p) return { texto: '', nivel: 'off' };
    if (!p.activa) return { texto: t('Apagada'), nivel: 'off' };
    // Sin comando para instalar no es «falta instalar»: no hay DISPLAY, WSL sin interop, apagada por entorno…
    if (!p.disponible) return { texto: p.instalar ? t('Falta instalar') : t('No disponible'), nivel: 'work' };
    return { texto: t('Lista para usar'), nivel: 'run' };
  }

  /** «Falta: xdotool, DISPLAY» (o ''). */
  function faltanTexto(p, t = ident) {
    const xs = ((p && p.faltan) || []).map((f) => f.nombre || f.id).filter(Boolean);
    return xs.length ? t('Falta: {x}').replace('{x}', () => xs.join(', ')) : '';
  }

  /** Diagnóstico: las que fallan primero, después las que están bien. */
  function ordenarChecks(checks) {
    const xs = (checks || []).slice();
    return xs.filter((c) => !c.ok).concat(xs.filter((c) => c.ok));
  }

  const ICONO = { navegador: 'globe', pantalla: 'monitor', escritorio: 'cpu', terminales: 'terminal' };

  // ── DOM ───────────────────────────────────────────────────────────────────
  let _sheet = null, _datos = null, _diag = null, _cargando = false;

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

  function _pantallaEnUso() {
    const ags = global.JarvisAgentes?.agentes?.() || [];
    return ags.find((a) => a.pantalla_en_uso) || null;
  }

  function _pintar() {
    if (!_sheet) return;
    if (!_datos) {
      _sheet.innerHTML = `<div class="cmp">${_cargando ? '<span class="spinner"></span>' : `<p class="cmp-nota">${esc(_t('No pude leer esta computadora.'))}</p>`}</div>`;
      return;
    }
    const h = _datos.host || {};
    const usa = _pantallaEnUso();
    const parte = (p) => {
      const st = estadoParte(p, _t);
      const falta = faltanTexto(p, _t);
      return `<div class="group-row cmp-parte">
        <span class="cmp-ic">${ic(ICONO[p.id] || 'cpu')}</span>
        <div class="group-row__text">
          <span class="group-row__label">${esc(p.nombre)} <span class="cmp-est cmp-${st.nivel}"><span class="dot dot--${st.nivel === 'off' ? 'info cmp-off' : st.nivel}"></span>${esc(st.texto)}</span></span>
          <span class="group-row__desc">${esc(p.descripcion || '')}</span>
          ${p.nota ? `<span class="group-row__desc cmp-nota-p">${esc(p.nota)}</span>` : ''}
          ${falta ? `<span class="group-row__desc cmp-falta">${esc(falta)}</span>` : ''}
          ${p.instalar ? `<span class="cmp-cmd"><code>${esc(p.instalar)}</code><button class="btn btn--ghost btn--sm" type="button" data-cmp="copiar" data-v="${esc(p.instalar)}">${ic('copy', 14)}${esc(_t('Copiar comando'))}</button></span>` : ''}
          ${p.id === 'pantalla' && usa ? `<span class="cmp-uso">${esc(_t('{x} está usando tu pantalla').replace('{x}', () => usa.nombre))} <button class="btn btn--danger btn--sm" type="button" data-cmp="parar">${esc(_t('Parar'))}</button></span>` : ''}
        </div>
        <div class="group-row__control"><input type="checkbox" class="switch" role="switch" data-cmp="parte" data-id="${esc(p.id)}" ${p.activa ? 'checked' : ''} aria-label="${esc(p.nombre)}"></div>
      </div>`;
    };
    let diag = '';
    if (_diag) {
      diag = `<h3 class="group-title">${esc(_t('Diagnóstico'))}</h3><div class="group">${ordenarChecks(_diag.checks).map((c) => `<div class="group-row cmp-check">
        <span class="dot dot--${c.ok ? 'run' : 'err'}"></span>
        <div class="group-row__text"><span class="group-row__label">${esc(c.nombre)}</span>
          <span class="group-row__desc">${c.ok ? `<span class="mono">${esc(c.ruta || _t('Está'))}</span>` : esc(_t('No está'))}${(c.para || []).length ? ' · ' + esc(_t('para {x}').replace('{x}', () => c.para.join(', '))) : ''}</span></div></div>`).join('')}</div>`;
    }
    _sheet.innerHTML = `<div class="cmp">
      <h3 class="group-title">${esc(_t('Esta computadora'))}</h3>
      <div class="group"><div class="group-row">
        <span class="cmp-ic">${ic('monitor')}</span>
        <div class="group-row__text"><span class="group-row__label">${esc(h.nombre || '')}${h.usuario ? ` <span class="cmp-meta">· ${esc(h.usuario)}</span>` : ''}</span><span class="group-row__desc">${esc(resumenHost(h, _t))}</span></div>
        <div class="group-row__control"><button class="btn btn--sm" type="button" data-cmp="diagnosticar">${ic('refresh', 14)}${esc(_t('Diagnosticar'))}</button></div>
      </div></div>
      <h3 class="group-title">${esc(_t('Lo que pueden usar los agentes'))}</h3>
      <div class="group">${(_datos.partes || []).map(parte).join('')}</div>
      <p class="cmp-nota">${esc(_t('Una parte apagada desaparece para todos los agentes: no la ven ni pueden pedirla. «Tu pantalla» además necesita que cada agente tenga «Puede usar tu computadora».'))}</p>
      ${diag}
    </div>`;
  }

  async function cargar() {
    _cargando = true;
    _pintar();
    try { _datos = await _api('/api/computadora'); } catch (_) { _datos = null; }
    _cargando = false;
    _pintar();
  }

  function _onClick(e) {
    const b = e.target.closest('.cmp [data-cmp]');
    if (!b || b.tagName === 'INPUT') return;
    const c = b.dataset.cmp;
    if (c === 'copiar') {
      navigator.clipboard?.writeText(b.dataset.v || '').then(() => global.toast?.(_t('Copiado.'), 'success', 2000)).catch(() => {});
    } else if (c === 'diagnosticar') {
      b.setAttribute('aria-busy', 'true');
      _api('/api/computadora/diagnostico').then((d) => { _diag = d; if (d.partes) _datos.partes = d.partes; _pintar(); })
        .catch((err) => { b.removeAttribute('aria-busy'); global.toast?.(err.message, 'error'); });
    } else if (c === 'parar') {
      _api('/api/computadora/parar', { method: 'POST', body: {} }).then(() => { global.toast?.(_t('Listo: ningún agente usa tu pantalla.'), 'success'); _pintar(); })
        .catch((err) => global.toast?.(err.message, 'error'));
    }
  }

  async function _onChange(e) {
    const el = e.target;
    if (el.dataset.cmp !== 'parte') return;
    try { _datos = await _api('/api/computadora', { method: 'PUT', body: { [el.dataset.id]: el.checked } }); }
    catch (err) { global.toast?.(err.message, 'error'); el.checked = !el.checked; return; }
    _pintar();
  }

  /** settings.js: montar en la hoja de la sección. */
  function montar(sheet) {
    if (_sheet !== sheet) {
      _sheet = sheet;
      sheet.addEventListener('click', _onClick);
      sheet.addEventListener('change', _onChange);
    }
    _diag = null;
    cargar();
  }

  const api = { resumenHost, estadoParte, faltanTexto, ordenarChecks, montar, cargar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.JarvisComputadora = api;
})(typeof window !== 'undefined' ? window : globalThis);
