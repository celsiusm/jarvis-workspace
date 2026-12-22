// JARVIS — window.JarvisChatVista: the «Jarvis» tab. Same conversation and same entry box as
// the Chat of a terminal (sections/composer); what is said lives in transporte.js (JarvisChat).
(function (global) {
  'use strict';

  const P = global.JarvisChatPure, C = () => global.JarvisChat, Cnv = () => global.JarvisConversacion;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = (s) => global.ui.esc(s);
  const ico = (n, px = 14) => global.icon(n, px);
  const crearEl = (html) => { const d = document.createElement('template'); d.innerHTML = html.trim(); return d.content.firstElementChild; };
  const ABAJO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="m6 13 6 6 6-6"/></svg>';

  let el = null, col = null, cnv = null, irFin = null, caja = null, pid = null, cuadro = 0;
  let abajo = true;                    // reading the end: new things keep you there
  let hechos = new Map();              // what is on screen: key → { firma, el }

  function _armar() {
    const host = document.getElementById('orch-panel');
    host.replaceChildren(el = crearEl(`<div class="orch">
      <div class="orch-top"><button type="button" class="btn btn--ghost btn--sm" data-nueva>${ico('plus')}Nueva conversación</button></div>
      <div class="cnv" tabindex="0" role="log" aria-label="Conversación con Jarvis"><div class="cnv-col"></div></div>
      <div class="cnv-pie"><button type="button" class="btn btn--sm cnv-ir" hidden>${ABAJO}Ir al final</button></div></div>`));
    cnv = el.querySelector('.cnv'); col = cnv.firstElementChild; irFin = el.querySelector('.cnv-ir');
    el.querySelector('[data-nueva]').addEventListener('click', () => { C().nueva(); caja.foco(); });
    irFin.addEventListener('click', () => { _alFinal(); caja.foco(); });
    cnv.addEventListener('scroll', () => { if (cnv.clientHeight) { abajo = _lejos() < 48; irFin.hidden = _lejos() < 160; } }, { passive: true });
    const ro = new ResizeObserver(() => { if (abajo && cnv.clientHeight) _alFinal(); });
    ro.observe(cnv); ro.observe(col);
    for (const ev of ['jw-jarvis', 'jw-estados', 'jarvis:lang']) global.addEventListener(ev, pintar);
  }
  const _lejos = () => cnv.scrollHeight - cnv.scrollTop - cnv.clientHeight;
  function _alFinal() { cnv.scrollTop = cnv.scrollHeight; abajo = true; irFin.hidden = true; }

  function _caja() {
    caja?.destruir();
    caja = global.JarvisComposer.crear(el.querySelector('.cnv-pie'), {
      lugar: `jarvis.${pid}`, placeholder: 'Pedile algo a Jarvis', etiqueta: 'Mensaje para Jarvis', mic: true, zona: el,
      adjuntar: global.JarvisComposer.subir(() => 0),
      menciones: global.JarvisComposer.archivos(() => pid, { arroba: false }),
      historial: () => C().ver().hilo.filter((m) => m.rol === 'persona' && m.texto).map((m) => m.texto),
      frenar: () => C().parar(),
      async enviar(x) { abajo = true; return C().enviar(x); },
    });
  }

  // ── Paint ──────────────────────────────────────────────────────────
  function pintar() { if (el?.offsetParent && !cuadro) cuadro = requestAnimationFrame(_pintarYa); }
  function _pintarYa() {
    cancelAnimationFrame(cuadro); cuadro = 0;
    const v = C().ver();
    if (v.pid === null) return;
    if (v.pid !== pid) { pid = v.pid; hechos.clear(); abajo = true; _caja(); }
    const quedan = new Map();
    /** The element of `k`; made again only if what it shows changed (what you had selected stays). */
    const el1 = (k, datos, hacer) => {
      const firma = JSON.stringify([datos, global.JarvisI18n?.lang?.()]);
      let x = hechos.get(k);
      if (x?.firma !== firma) x = { firma, el: hacer() };
      quedan.set(k, x);
      return x.el;
    };
    const turno = (k, hijos) => { const s = el1(`t:${k}`, 0, () => crearEl('<section class="cnv-turno"></section>')); _ordenar(s, hijos); return s; };

    const filas = P.turnos(v.hilo).map((x) => [x.id, x.items.map((m) => el1(m.id, [m.texto, m.error], () => _mensaje(m)))]);
    if (v.turno) {
      if (!filas.length) filas.push(['vivo', []]);
      const ult = filas[filas.length - 1][1];
      if (v.vivo) ult.push(el1('vivo', v.vivo, () => Cnv().ia({ md: v.vivo })));
      ult.push(el1('linea', v.linea, () => crearEl(`<div class="cnv-trabajo" data-i18n-skip><span class="spinner"></span><span>${esc(v.linea || t('Pensando'))}</span></div>`)));
    }
    if (v.cola.length) filas.push(['cola', v.cola.map((m) => el1(m.id, 'cola', () => _enCola(m)))]);
    _ordenar(col, filas.length ? filas.map(([k, hijos]) => turno(k, hijos)) : [_vacio(el1)]);
    hechos = quedan;
    el.dataset.conv = v.hilo.length || v.cola.length ? '1' : '0';
    caja.estado({ trabajando: !!v.turno });
    if (abajo) _alFinal(); else irFin.hidden = _lejos() < 160;
  }
  function _ordenar(padre, hijos) {
    const van = new Set(hijos);
    for (const x of [...padre.children]) if (!van.has(x)) x.remove();
    hijos.forEach((x, i) => { if (padre.children[i] !== x) padre.insertBefore(x, padre.children[i] || null); });
  }

  function _persona(m, entrega) {
    const adj = m.adjuntos || [], imagen = (a) => /^image\//.test(a.tipo);
    return Cnv().persona({ texto: [m.texto, ...adj.filter((a) => !imagen(a)).map((a) => a.nombre)].filter(Boolean).join('\n'),
      imagenes: adj.filter(imagen).length, ts: entrega ? 0 : m.ts, entrega });
  }
  function _mensaje(m) {
    if (m.rol === 'persona') return _persona(m);
    if (m.rol === 'aviso') return crearEl(`<div class="cnv-aviso" data-i18n-skip>${esc(m.texto)}</div>`);
    if (m.error) {
      const r = P.remedio(m.error);
      const x = crearEl(`<div class="orch-mal"><div class="cnv-aviso cnv-aviso--err" data-i18n-skip>${esc(m.texto)}</div><span>
        <button type="button" class="btn btn--sm" data-h="${r.hacer}">${esc(t(r.texto))}</button>${r.hacer === 'reintentar' ? '' : `<button type="button" class="btn btn--ghost btn--sm" data-h="reintentar">${esc(t('Reintentar'))}</button>`}</span></div>`);
      x.addEventListener('click', (e) => { const b = e.target.closest('[data-h]'); if (b) _remediar(b.dataset.h, m.id); });
      return x;
    }
    const x = Cnv().ia({ md: m.texto, ts: m.ts });
    if (!m.terminales) return x;
    // What it opened, one press away.
    const l = crearEl(`<div class="cnv-archivos" data-i18n-skip>${m.terminales.map((a) => `<button type="button" class="cnv-arch" data-tid="${Number(a.id)}">${ico('terminal')}<span>${esc(a.nombre)}</span></button>`).join('')}</div>`);
    l.addEventListener('click', (e) => { const b = e.target.closest('[data-tid]'); if (b) _irA(b.dataset.tid); });
    x.firstElementChild.after(l);
    return x;
  }
  function _irA(tid) {
    if (global.JarvisEstados.fila(tid)) global.JarvisIrATerminal(pid, tid);
    else global.toast(t('Esa terminal ya no existe.'), 'info');
  }
  function _enCola(m) {
    const x = _persona(m, 'en_cola');
    const b = crearEl(`<button type="button" class="link">${esc(t('Quitar'))}</button>`);
    b.addEventListener('click', () => { const q = C().sacar(m.id); if (q && !caja.texto().trim()) caja.poner(q.texto); caja.foco(); });
    x.querySelector('small:last-of-type').append(' · ', b);
    return x;
  }
  async function _remediar(hacer, id) {
    if (hacer === 'cuentas') { global.JarvisSettings.open('cuentas'); return; }
    if (hacer === 'reintentar') { C().reintentar(id); return; }
    const CI = global.JarvisCliInstalar;
    if (!CI.cliPorId('claude')) await CI.refrescar();
    CI.instalar('claude');
  }

  /** Nothing said yet: what it is for, and three things to ask. */
  function _vacio(el1) {
    const sug = P.sugerencias(global.JarvisEstados.filas().filter((f) => String(f.project_id) === pid))
      .map((s) => t(s.plantilla).replace('{x}', () => s.x));
    return el1('vacio', sug, () => {
      const x = crearEl(`<div class="orch-vacio" data-i18n-skip><p>${esc(t('Contale qué hay que hacer. Jarvis lo reparte entre las terminales de este proyecto y abre las que falten.'))}</p>
        ${sug.map((s) => `<button type="button" class="row"><span class="row__title">${esc(s)}</span></button>`).join('')}</div>`);
      x.addEventListener('click', (e) => { const b = e.target.closest('.row'); if (b) { C().enviar(b.textContent); caja.foco(); } });
      return x;
    });
  }

  /** Its tab came to the front. */
  function mostrar() {
    if (!el) _armar();
    _pintarYa();
    if (abajo) _alFinal();
  }
  global.JarvisChatVista = {
    mostrar,
    foco() { mostrar(); caja?.foco(); },
    caja: () => caja?.caja || null,
  };
})(window);
