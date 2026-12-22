// JARVIS — the pull request panel: popover of the bar's «PR 12» chip. Title, checks,
// conversation, «Mezclar» (only when GitHub would accept it, with the reason when not),
// «Que lo arregle una IA» on a failing check.
(function (global) {
  'use strict';
  const J = global.JarvisPublicar;
  const { api, esc, T, Th, ico, decir } = J._u;
  const P = global.JarvisPublicarPure;

  const LUZ = { ok: () => `<span class="pbp-ico ok">${ico('check', 14)}</span>`, fallo: () => `<span class="pbp-ico mal">${ico('x', 14)}</span>`,
    corriendo: () => '<span class="pbp-ico"><span class="spinner"></span></span>', omitido: () => '<span class="pbp-ico"><span class="dot"></span></span>' };

  function _meta(pr) {
    const out = [];
    if (pr.archivos) out.push(pr.archivos === 1 ? T('1 archivo') : T('{n} archivos', { n: pr.archivos }));
    if (pr.aprobado) out.push(T('Aprobado'));
    else if (pr.pidieron_cambios) out.push(T('Pidieron cambios'));
    const n = (pr.comentarios || 0) + (pr.revisiones || 0);
    if (n) out.push(n === 1 ? T('1 comentario') : T('{n} comentarios', { n }));
    return out;
  }

  function _checkHtml(c) {
    const est = c.estado === 'fallo' ? T('falló') : c.estado === 'omitido' ? T('no corrió') : '';
    return `<div class="pbp-check" data-check="${esc(c.id)}">${LUZ[c.estado]()}
      <span class="pbp-cn" data-i18n-skip>${esc(c.nombre)}</span>
      <span class="pbp-ct">${esc([est, P.duracion(c.segundos)].filter(Boolean).join(' · '))}</span>
      ${c.url ? `<button type="button" class="btn-icon btn-icon--sm" data-abrir="${esc(c.url)}" data-tip="${esc(T('Ver en GitHub'))}" aria-label="${esc(T('Ver en GitHub'))}">${ico('external-link', 14)}</button>` : ''}
      ${c.estado === 'fallo' ? `<button type="button" class="btn btn--sm pbp-arreglar" data-arreglar="${esc(c.id)}">${esc(T('Que lo arregle una IA'))}</button>` : ''}
    </div>`;
  }

  /** The panel's HTML for one PR (merged ones offer «Traer lo mezclado»). */
  function html(pr, abiertos) {
    const mezclado = pr.estado === 'MERGED';
    const checks = pr.checks || [];
    const bien = checks.filter((c) => c.estado === 'ok' || c.estado === 'omitido');
    const otros = checks.filter((c) => !bien.includes(c));
    const verBien = !otros.length && bien.length <= 4 || abiertos;
    return `<article class="pbp" data-pr="${esc(pr.numero)}">
      <header class="pbp-h">
        <div class="pbp-t"><b>PR ${esc(pr.numero)}</b> <span data-i18n-skip>${esc(pr.titulo)}</span></div>
        ${mezclado ? '' : `<button type="button" class="btn-icon btn-icon--sm" data-refrescar data-tip="${esc(T('Actualizar'))}" aria-label="${esc(T('Actualizar'))}">${ico('refresh', 14)}</button>`}
        ${pr.url ? `<button type="button" class="btn-icon btn-icon--sm" data-abrir="${esc(pr.url)}" data-tip="${esc(T('Ver en GitHub'))}" aria-label="${esc(T('Ver en GitHub'))}">${ico('external-link', 14)}</button>` : ''}
      </header>
      <p class="pbp-m" data-i18n-skip><code class="pb-cod">${esc(pr.rama)}</code> → <code class="pb-cod">${esc(pr.base)}</code></p>
      ${_meta(pr).length ? `<p class="pbp-m">${esc(_meta(pr).join(' · '))}</p>` : ''}
      ${mezclado ? '' : `<div class="pbp-checks">${otros.map(_checkHtml).join('')}${
        verBien ? bien.map(_checkHtml).join('')
          : bien.length ? `<button type="button" class="pbp-bien" data-bien>${LUZ.ok()}${esc(bien.length === 1 ? T('1 check bien') : T('{n} checks bien', { n: bien.length }))}</button>` : ''}${
        checks.length ? '' : `<p class="pbp-nada">${esc(pr.checks ? T('Este repositorio no corre checks en los pull requests.') : pr._falla ? T('No se pudo leer cómo está: {m}', { m: pr._falla }) : T('Mirando cómo está…'))}</p>`}</div>`}
      <footer class="pbp-f">${mezclado
        ? `<span class="pbp-ok">${LUZ.ok()}${esc(T('Mezclado en {b}', { b: pr.base }))}</span><button type="button" class="btn btn--sm btn--primary" data-traer>${esc(T('Traer lo mezclado'))}</button>`
        : `${pr.por_que ? `<span class="pbp-pq">${esc(pr.por_que)}</span>` : ''}<button type="button" class="btn btn--sm${pr.mezclable && ['ok', 'sin'].includes(pr.resumen) ? ' btn--primary' : ''}" data-mezclar ${pr.mezclable ? '' : 'disabled'}>${esc(T('Mezclar'))}</button>`}
      </footer></article>`;
  }

  /** Paint every PR of the current work into `cont` and wire it once. */
  function pintar(cont) {
    const e = J.estado() || {};
    const prs = [...(e.mezclado ? [e.mezclado] : []), ...(e.prs || [])];
    const nuevo = prs.map((p) => html(p, cont._bien === p.numero)).join('');
    if (cont._html !== nuevo) { cont._html = nuevo; cont.innerHTML = nuevo; }
    if (!cont._cableado) { cont._cableado = true; cont.addEventListener('click', _click); }
    return prs.length;
  }

  async function _click(ev) {
    const b = ev.target.closest('button');
    const cont = ev.currentTarget;
    const art = b?.closest('.pbp');
    if (!b || !art) return;
    const num = Number(art.dataset.pr);
    const pr = [J.estado()?.mezclado, ...(J.estado()?.prs || [])].find((p) => p && p.numero === num);
    if (b.dataset.abrir) { if (/^https:\/\//.test(b.dataset.abrir)) global.open(b.dataset.abrir, '_blank', 'noopener'); return; }
    if ('bien' in b.dataset) { cont._bien = num; pintar(cont); return; }
    if ('traer' in b.dataset) { await J.traer(b); return; }
    if ('refrescar' in b.dataset) {
      b.setAttribute('aria-busy', 'true');
      const d = await J.verPr(num);
      b.removeAttribute('aria-busy');
      if (!d.ok) global.toast(decir(d.error), 'error', 8000);
      return;
    }
    if (b.dataset.arreglar) { _elegirAgente(b, (dest) => _pedir({ motivo: 'check', pr: num, check: b.dataset.arreglar, ...dest })); return; }
    if ('mezclar' in b.dataset && pr) _mezclar(pr, b);
  }

  async function _mezclar(pr, b) {
    const pid = J.pid();
    const aviso = pr.resumen === 'fallo' ? T('Ojo: hay un check que falla.') + ' ' : pr.resumen === 'corriendo' ? T('Ojo: los checks todavía no terminaron.') + ' ' : '';
    const ok = await global.confirmar(aviso + (pr.propia
      ? T('Sus cambios pasan a {b} en GitHub y la rama {r} se borra.', { b: pr.base, r: pr.rama })
      : T('Sus cambios pasan a {b} en GitHub.', { b: pr.base })),
    { titulo: T('¿Mezclar el PR {n}?', { n: pr.numero }), confirmText: T('Mezclar'), cancelText: T('Cancelar') });
    if (!ok || pid !== J.pid()) return;
    b.setAttribute('aria-busy', 'true');
    try {
      const d = await api(`/pr/${pr.numero}/mezclar`, { sha: pr.sha }, pid);
      if (d.ok) {
        J.poner(d.estado, pid);
        if (d.traidos == null) global.toast(T('PR {n} mezclado. Para traerlo, primero guardá lo que tenés a medias.', { n: pr.numero }), 'success', 9000);
        else global.toast(T('PR {n} mezclado: ya lo tenés acá', { n: pr.numero }), 'success');
      } else {
        global.JarvisPublicarDialogo?.traba?.(d.error, T('No se mezcló'));
        if (pid === J.pid()) J.verPr(pr.numero);
      }
    } catch (e) { global.toast(String(e.message || e), 'error'); }
    b.removeAttribute('aria-busy');
  }

  // ── Handing something to an agent ───────────────────────────────────
  const SHELLS = new Set(['manual', 'shell', 'bash', 'zsh', '']);
  /** This project's terminals with an AI, from the one source of states. */
  function agentes() {
    return (global.JarvisEstados?.filas?.() || []).filter((a) => String(a.project_id) === String(J.pid()) && !a.cerrada && !a.servicio && !SHELLS.has(a.tipo_ia || ''));
  }
  const _nota = (a) => ({ trabajando: T('trabajando'), espera: T('Te espera'), error: T('Error') }[a.marca] || '');
  /** Menu: a live terminal, or a new agent. cb({terminal_id}|{cli}). */
  function _elegirAgente(ancla, cbElegido, o = {}) {
    const pid = J.pid(), cb = (x) => { if (pid === J.pid()) cbElegido(x); };      // the project changed under the menu
    const vivos = agentes();
    const clis = (global.JarvisClisEstado?.clis || []).filter((c) => c.instalado && c.id !== 'cursor' && c.id !== 'pi');
    const items = [];
    if (vivos.length) items.push({ group: T('Mandárselo a') });
    for (const a of vivos) {
      items.push({ label: a.nombre + (a.id === o.sugerido ? ` · ${T('lo escribió')}` : ''), icon: global.cliLogo(a.tipo_ia, 16), hint: _nota(a), onSelect: () => cb({ terminal_id: a.id, nombre: a.nombre }) });
    }
    if (o.nuevo !== false && clis.length) {
      if (items.length) items.push('-');
      items.push({ group: T('Una terminal nueva') });
      for (const c of clis) items.push({ label: c.nombre, icon: global.cliLogo(c.id, 16), onSelect: () => cb({ cli: c.id, nombre: c.nombre }) });
    }
    if (!items.length) { global.toast(T('No hay ninguna IA abierta en este proyecto'), 'info'); return; }
    global.ui.menu(ancla, items, { alinear: 'end' });
  }
  async function _pedir(cuerpo) {
    try {
      const { nombre, ...resto } = cuerpo;
      const d = await api('/pedir', resto);
      if (d.ok) {
        global.toast(resto.cli ? T('Abrí «{n}» con esa tarea', { n: d.terminal }) : T('Se lo mandé a {n}', { n: d.terminal || nombre }), 'success');
        return true;
      }
      global.toast(d.terminal ? T('No se lo pude mandar a {n}: {m}.', { n: d.terminal, m: d.error.texto }) : decir(d.error), 'warning', 9000);
    } catch (e) { global.toast(String(e.message || e), 'error'); }
    return false;
  }

  let _pop = null;
  function popover(ancla) {
    const cont = document.createElement('div');
    cont.className = 'pbp-lista';
    pintar(cont);
    ancla.removeAttribute('data-tip');              // it would cover the panel
    const quitar = J.alCambiar(() => { if (cont.isConnected && !pintar(cont)) _pop?.close?.(); });
    _pop = global.ui.popover(ancla, cont, { alinear: 'end', clase: 'pbp-pop', foco: false, onClose: () => { quitar(); J.pintar(); } });
    if (!_pop.el) { quitar(); J.pintar(); return; }
    const pr = J.estado()?.prs?.[0];
    if (pr) J.verPr(pr.numero).then(() => _pop.reubicar?.());
  }

  global.JarvisPublicarPr = { popover, agentes, elegirAgente: _elegirAgente, pedir: _pedir };
})(window);
