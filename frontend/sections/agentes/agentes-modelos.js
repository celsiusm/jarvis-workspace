// JARVIS — which model an agent uses (window.JarvisAgentesModelos): the menu behind the entry box's
// chip. It lists what the person CAN use, by company: their Claude subscription and what OpenCode
// sees with what they connected in Ajustes → Modelos. Picking a model picks the engine too.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const { esc, fill } = P;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const ic = (n, px) => (global.icon ? global.icon(n, px || 16) : '');
  const VALE_MS = 10 * 60 * 1000;            // like the server's own cache
  const VIA = { suscripcion: 'Tu suscripción', gratis: 'Gratis', clave: 'Tu clave', local: 'En esta máquina', compatible: 'Tu servicio', opencode: 'Desde OpenCode' };

  let C = null;
  let L = null;                              // { estado: 'cargando'|'ok'|'error', grupos, error, opencode, ts, viejo }
  let abierto = null;                        // { nodo, cli, modelo, alElegir, pop }

  function init(ctx) {
    C = ctx;
    // Settings connected or removed a company: ask again next time.
    global.addEventListener('jw-modelos', () => { if (L) L.viejo = true; });
  }

  async function cargar(refrescar) {
    if (L && (L.estado === 'cargando' || (L.estado === 'ok' && !refrescar && !L.viejo && Date.now() - L.ts < VALE_MS))) return;
    L = { estado: 'cargando', grupos: L?.grupos || [], opencode: L ? L.opencode : true };       // the previous list stays in sight
    pintar();
    try {
      const d = await C.api(`/api/bots/modelos/todos${refrescar ? '?refrescar=1' : ''}`);
      L = { estado: 'ok', grupos: d.grupos || [], error: d.error, opencode: d.opencode !== false, ts: Date.now() };
      // OpenCode is still listing (the first time takes a while): Claude shows already.
      if (d.error === 'cargando') { L.viejo = true; setTimeout(() => { if (abierto) cargar(); }, 4000); }
    } catch (e) { L = { estado: 'error', grupos: [], error: e.message }; }
    pintar();
  }

  const etiqueta = (a) => P.etiquetaModelo(a.cli, a.modelo, t);

  /** The first model that can be used on a machine without Claude (null: Claude is there). */
  async function sinClaude() {
    cargar();
    for (let i = 0; i < 40 && (!L || L.estado === 'cargando'); i++) await new Promise((r) => setTimeout(r, 250));
    const gs = (L && L.grupos) || [];
    if (!gs.length || gs.some((g) => g.cli === 'claude')) return null;
    return gs[0].modelos[0] ? { cli: gs[0].cli, modelo: gs[0].modelos[0].id } : null;
  }

  function _lista(q) {
    const { cli, modelo } = abierto;
    const fila = (gcli, id, nombre, nota, on) => `<button class="row" type="button" role="option" data-m="elegir" data-cli="${esc(gcli)}" data-v="${esc(id)}" aria-selected="${!!on}">
      <span class="row__title" data-i18n-skip>${esc(nombre)}</span>${nota ? `<span class="row__meta">${esc(t(nota))}</span>` : ''}${on ? ic('check', 14) : ''}</button>`;
    const nota = (html) => `<p class="agm-nota">${html}</p>`;
    const reintentar = `<button class="link" type="button" data-m="reintentar">${esc(t('Reintentar'))}</button>`;
    if (L.estado === 'cargando' && !L.grupos.length) return nota(`<span class="spinner"></span> ${esc(t('Buscando tus modelos…'))}`);
    if (L.estado === 'error') return nota(`${esc(t('No pude leer tus modelos.'))} ${reintentar}`);
    const grupos = P.filtrarGrupos(L.grupos, q);
    let h = '';
    if (!q && modelo && !P.grupoDe(L.grupos, cli, modelo)) h += fila(cli, modelo, P.etiquetaModelo(cli, modelo, t), '', true);
    h += grupos.map((g) => `<div class="agm-g"><span data-i18n-skip>${esc(g.nombre)}</span><span>${esc(t(VIA[g.via] || ''))}</span></div>`
      + g.modelos.slice(0, 120).map((m) => fila(g.cli, m.id, m.nombre, m.gratis && g.via !== 'gratis' ? 'Gratis' : m.nota, g.cli === cli && m.id === modelo)).join('')).join('');
    // Any other model, by its id.
    if (/^[\w.-]+\/\S+$/.test(q) && !P.grupoDe(L.grupos, 'opencode', q)) h += fila('opencode', q, fill(t('Usar {x}'), { x: q }), '', false);
    else if (!grupos.length) h += nota(esc(q ? t('Ningún modelo coincide.') : t('Todavía no hay modelos: conectá una compañía.')));
    if (!q && !L.grupos.some((g) => g.cli === 'opencode')) {
      if (L.opencode === false) h += nota(`${esc(t('Los modelos gratis y los de otras compañías usan OpenCode, que no está instalado.'))} <button class="link" type="button" data-m="instalar">${esc(t('Instalar OpenCode'))}</button>`);
      else if (L.error === 'cargando' || L.estado === 'cargando') h += nota(`<span class="spinner"></span> ${esc(t('Buscando los modelos de OpenCode…'))}`);
      else if (L.error) h += nota(`${esc(t('No pude leer los modelos de OpenCode.'))} ${reintentar}`);
    }
    return h;
  }

  function pintar() {
    if (!abierto || !L) return;
    const l = abierto.nodo.querySelector('.agm-l'), q = abierto.nodo.querySelector('input');
    const muchos = L.grupos.reduce((n, g) => n + g.modelos.length, 0) > 8;
    q.parentElement.hidden = !muchos;
    l.innerHTML = _lista(q.value.trim());
    abierto.pop?.reubicar();
    if (!q.value) l.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  function menu(btn, a, alElegir) {
    const nodo = document.createElement('div');
    nodo.className = 'agm';
    nodo.innerHTML = `<span class="input-wrap" hidden>${ic('search', 14)}<input class="input input--sm" type="search" placeholder="${esc(t('Buscar un modelo o una compañía'))}" aria-label="${esc(t('Buscar un modelo o una compañía'))}" autocomplete="off" spellcheck="false"></span>
      <div class="agm-l" role="listbox" aria-label="${esc(t('Modelo'))}"></div>
      <div class="agm-pie"><button class="row" type="button" data-m="conectar">${ic('plus')}<span class="row__title">${esc(t('Conectar otras compañías'))}</span></button></div>`;
    abierto = { nodo, cli: a.cli || 'claude', modelo: a.modelo || '', alElegir };
    nodo.addEventListener('input', pintar);
    nodo.addEventListener('click', (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const que = b.dataset.m;
      if (que === 'reintentar') { cargar(true); return; }
      const { alElegir: listo, pop } = abierto;
      pop.close();
      if (que === 'elegir') listo({ cli: b.dataset.cli, modelo: b.dataset.v });
      else if (que === 'conectar') global.JarvisSettings?.open?.('modelos');
      else if (que === 'instalar') global.JarvisCliInstalar?.instalar?.('opencode');
    });
    cargar();
    abierto.pop = global.ui.popover(btn, nodo, { lado: 'top', alinear: 'start', onClose: () => { abierto = null; } });
    pintar();
    (nodo.querySelector('.input-wrap').hidden ? nodo.querySelector('[aria-selected="true"], .row') : nodo.querySelector('input'))?.focus();
  }

  global.JarvisAgentesModelos = { init, etiqueta, menu, sinClaude };
})(typeof window !== 'undefined' ? window : globalThis);
