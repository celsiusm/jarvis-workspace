// JARVIS — the account at the foot of the list: whose subscription is being used and how much
// of its window is gone. Pressed, a popover with the accounts this project uses.
// Data: GET /api/cuentas and /api/cuentas/uso — every 5 minutes (the server caches as long)
// and when an account changes. Pure parts in sidebar-pure.js.
(function (global) {
  'use strict';
  const P = global.JarvisSidebarPure;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const esc = global.ui.esc;
  let _estado = null, _usos = {}, _pop = null, _nodo = null;

  const _json = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const cuentas = () => P.cuentasPlanas(_estado);
  const _boton = () => document.getElementById('sb-cuenta');

  async function refrescar() {
    const [e, u] = await Promise.all([_json('/api/cuentas'), _json('/api/cuentas/uso')]);
    if (e) _estado = e;
    if (u?.cuentas) _usos = u.cuentas;
    pintar();
  }

  function pintar() {
    const b = _boton(), r = P.resumenPie(cuentas(), _usos);
    if (!b) return;
    b.hidden = !r;
    if (r) {
      const v = P.ventanaPrincipal(r.uso), pct = v ? Math.round(v.usado) : null;
      const plan = P.nombrePlan(r.plan);
      b.innerHTML = `<span class="sb-cara" aria-hidden="true"><span class="sb-letra sb-letra--redonda">${esc(P.inicial(r.nombre))}</span></span>
        <span class="sb-n">${esc(r.nombre)}</span>${pct == null ? '' : `<span class="sb-uso ${P.claseUso(pct)}">${pct}%</span>`}`;
      b.dataset.tip = [[r.nombre, plan].filter(Boolean).join(' · '), pct == null ? '' : `${P.etiquetaVentana(v, t)}: ${pct}% ${t('usado')}`].filter(Boolean).join('\n');
    }
    if (_nodo) _pintarPop();
  }

  const _NOTA = { no_soportado: 'Este CLI no informa su uso', token_vencido: 'Se actualiza la próxima vez que la uses' };
  function _barra(v) {
    const pct = Math.max(0, Math.min(100, Math.round(v.usado)));
    return `<div class="sbp-w"><span class="sbp-wl">${esc(P.etiquetaVentana(v, t))}</span>
      <span class="sbp-bar ${P.claseUso(pct)}"><i style="width:${pct}%"></i></span><span class="sbp-wp">${pct}%</span></div>`;
  }
  function _pintarPop() {
    const pid = String(global.JarvisShell?.proyecto?.());
    const tipos = [...new Set(global.JarvisEstados.filas().filter((a) => String(a.project_id) === pid).map((a) => a.tipo_ia))];
    const filas = P.usoWorkspace(cuentas(), _usos, tipos);
    _nodo.innerHTML = `<div class="sbp-h">${esc(t('Uso en este proyecto'))}</div>${filas.map(({ cuenta, uso }) => {
      const vs = (uso?.ventanas || []).filter((v) => v.usado != null);
      return `<div class="sbp-c"><div class="sbp-ch">${global.cliLogo(cuenta.tipo, 14)}<b>${esc(cuenta.label || cuenta.email || cuenta.tipo)}</b>${uso?.plan ? `<small>${esc(P.nombrePlan(uso.plan))}</small>` : ''}</div>
        ${vs.length ? vs.map(_barra).join('') : `<p class="sbp-nota">${esc(t(_NOTA[uso?.estado] || 'Sin datos de uso'))}</p>`}</div>`;
    }).join('') || `<p class="sbp-nota">${esc(t('Este proyecto todavía no usa ninguna IA con cuenta.'))}</p>`}
      <div class="sbp-acts"><button class="row" type="button" data-cuentas>${global.icon('key')}<span class="row__title">${esc(t('Cambiar o conectar cuentas'))}</span></button></div>`;
    _pop?.reubicar?.();
  }
  function abrir() {
    _nodo = document.createElement('div');
    _nodo.className = 'sbp';
    _nodo.dataset.i18nSkip = '';
    _pintarPop();
    _nodo.addEventListener('click', (e) => {
      if (!e.target.closest('[data-cuentas]')) return;
      _pop?.close();
      global.JarvisSettings?.open?.('cuentas');
    });
    const p = global.ui.popover(_boton(), _nodo, { lado: 'top', alinear: 'start', pad: true, onClose: () => { _pop = _nodo = null; } });
    if (!p.el) { _nodo = null; return; }
    _pop = p;
    refrescar();
  }

  function init() {
    _boton()?.addEventListener('click', abrir);
    for (const ev of ['cuenta_agregada', 'cuentas_update', 'cuenta_rotada']) global.JarvisEventos?.on(ev, refrescar);
    global.addEventListener('jarvis:lang', pintar);
    refrescar();
    setInterval(() => { if (!document.hidden) refrescar(); }, 300000);
  }
  global.JarvisCuenta = { refrescar, cuentas };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window);
