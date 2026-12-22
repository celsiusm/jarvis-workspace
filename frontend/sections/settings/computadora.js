'use strict';
/* JARVIS — Ajustes → Agentes: what the agents may use, and what this computer still
   lacks for it (with the one command that installs it). When nothing is missing, nothing
   is said about it. Backend: GET (?refrescar=1) / PUT /api/computadora
   (routers/agentes_computadora.py). The pure part is exported for Node. */
(function (global) {
  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => global.JarvisMarkdown.escapar(s);
  const ident = (s) => s;

  // ── Pure ──────────────────────────────────────────────────────────────────
  /** What is missing on this machine: [{titulo, texto, comando}] (empty = all there). */
  function faltantes(d, t = ident) {
    const c = (d && d.computadora) || {}, a = (d && d.aislamiento) || {}, term = (d && d.terminales) || {};
    const falta = (xs) => t('Falta: {x}.').replace('{x}', () => (xs || []).join(', '));
    const out = [];
    if (c.instalar || (c.modo !== 'escritorio' && c.modo !== 'navegador')) {
      out.push({ titulo: t('Una computadora completa para cada agente'), comando: c.instalar || '',
        texto: c.modo === 'escritorio' ? t('Ya tienen pantalla y navegador; con esto suman una terminal.')
          : c.modo === 'navegador' ? `${t('Por ahora tienen solo un navegador.')} ${falta(c.faltan)}` : falta(c.faltan) });
    }
    if (!a.ok) {
      out.push({ titulo: t('Que tus archivos queden fuera de su alcance'), comando: a.instalar || '',
        texto: `${a.instalar ? falta(a.faltan) : t('Este sistema no deja aislar programas.')} ${t('Mientras tanto, preguntan antes de cada comando.')}` });
    }
    if (term.instalar) out.push({ titulo: t('Abrir terminales'), comando: term.instalar, texto: falta(['tmux']) });
    return out;
  }

  const api = { faltantes };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  // ── DOM ───────────────────────────────────────────────────────────────────
  async function _api(o = {}) {
    const r = await fetch(`/api/computadora${o.refrescar ? '?refrescar=1' : ''}`, o.body
      ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o.body) } : undefined);
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(d?.detail || `HTTP ${r.status}`);
    return d;
  }

  function montar(h) {
    const { grupo, fila, sw } = global.JarvisSettings.piezas;
    let d = null;
    const comando = (c) => (c ? `<span class="cmp-cmd"><code data-i18n-skip>${esc(c)}</code><button class="btn-icon btn-icon--sm" type="button" data-copiar="${esc(c)}"
      data-tip="${esc(_t('Copiar'))}" aria-label="${esc(_t('Copiar'))}">${global.icon('copy', 14)}</button></span>` : '');

    function pintar() {
      const partes = d.partes || {}, faltan = faltantes(d, _t);
      h.innerHTML = grupo('Qué pueden usar',
        fila('La computadora de cada agente', 'Tiene su propia pantalla para navegar y abrir programas. Nunca usa la tuya.', sw('cmp-computadora', partes.computadora !== false, 'La computadora de cada agente')) +
        fila('Las terminales de tus proyectos', 'Para pasarles tareas. Te preguntan antes.', sw('cmp-terminales', partes.terminales !== false, 'Las terminales de tus proyectos')))
        + (faltan.length ? `${grupo('Falta instalar', faltan.map((f) => `<div class="group-row"><div class="group-row__text">
            <span class="group-row__label">${esc(f.titulo)}</span><span class="group-row__desc">${esc(f.texto)}</span>${comando(f.comando)}</div></div>`).join('')
            + `<div class="cmp-pie"><button class="btn" type="button" data-revisar>${esc(_t('Ya lo instalé, revisar'))}</button></div>`)}` : '');
      for (const id of ['computadora', 'terminales']) {
        h.querySelector(`#cmp-${id}`).addEventListener('change', async (e) => {
          const on = e.target.checked;
          try { d = await _api({ body: { [id]: on } }); }
          catch (err) { global.toast?.(err.message, 'error'); e.target.checked = !on; }
        });
      }
    }
    async function cargar(refrescar) {
      try { d = await _api({ refrescar }); if (h.isConnected) pintar(); }
      catch {
        if (h.isConnected) h.innerHTML = `<p class="sx-espera">${esc(_t('No se pudo leer esta computadora.'))} <button class="btn btn--sm" type="button" data-revisar>${esc(_t('Reintentar'))}</button></p>`;
      }
    }
    h.addEventListener('click', (e) => {
      const c = e.target.closest('[data-copiar]'), r = e.target.closest('[data-revisar]');
      if (c) navigator.clipboard?.writeText(c.dataset.copiar).then(() => global.toast?.(_t('Copiado'), 'success', 2000)).catch(() => {});
      if (r) { r.setAttribute('aria-busy', 'true'); cargar(true); }
    });
    h.innerHTML = '<p class="sx-espera"><span class="spinner"></span></p>';
    cargar();
  }

  global.JarvisComputadora = { ...api, montar };
})(typeof window !== 'undefined' ? window : globalThis);
