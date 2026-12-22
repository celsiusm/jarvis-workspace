// JARVIS — an agent's settings and the «Nuevo agente» dialog (window.JarvisAgentesAjustes).
// Settings show what a person needs: name, colour, what it takes care of, what it can touch; the rest
// waits under «Más opciones». Each field saves itself when you leave it.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const AV = global.JarvisAgentesAvatar;
  const PL = global.JarvisAgentesPlantillas;
  const { esc, fill } = P;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const ic = (n, px) => (global.icon ? global.icon(n, px || 16) : '');
  const _proyectos = () => (global.JarvisProyectos ? global.JarvisProyectos() : []) || [];
  const _nombreProy = (p) => p.name || p.nombre;

  let C = null;
  function init(ctx) { C = ctx; }

  const TOCA = [
    ['computadora', 'Solo su computadora', 'Su carpeta y su navegador. No ve tus archivos.'],
    ['proyectos', 'Su computadora y los proyectos que elijas', 'Lee y cambia los archivos de esos proyectos.'],
    ['maquina', 'Toda tu máquina', 'Todo lo que podés tocar vos.'],
  ];
  const _htmlToca = (nombre, actual, proyectos) => `<div class="group" role="radiogroup" aria-label="${esc(t('Qué puede tocar'))}">${TOCA.map(([k, tit, sub]) => `<label class="group-row"><input type="radio" class="radio" name="${nombre}" data-k="toca" value="${k}" ${actual === k ? 'checked' : ''}>
      <span class="group-row__text"><span class="group-row__label">${esc(t(tit))}</span><span class="group-row__desc">${esc(t(sub))}</span></span></label>${k === 'proyectos' ? proyectos : ''}`).join('')}</div>`;

  // When this machine can't really confine it, it is said (and it will ask before each command).
  function _notaAislamiento(a, opciones) {
    const ais = opciones.aislamiento || { ok: true };
    if (a.toca === 'maquina') return '';
    if (ais.ok) return a.cli === 'opencode' ? `<p class="aga-nota">${esc(t('Con un modelo de OpenCode el límite es más débil: por eso pregunta antes de ejecutar comandos.'))}</p>` : '';
    return `<p class="aga-nota aga-nota--wait">${ic('alert', 14)}<span>${esc((ais.faltan || []).length
      ? fill(t('Para encerrarlo de verdad falta instalar {x}. Hasta entonces pregunta antes de cada comando.'), { x: ais.faltan.join(', ') })
      : t('Este sistema no permite encerrarlo de verdad: pregunta antes de cada comando.'))}${ais.instalar ? ` <code data-i18n-skip>${esc(ais.instalar)}</code> <button class="link" type="button" data-a="copiar" data-v="${esc(ais.instalar)}">${esc(t('Copiar'))}</button>` : ''}</span></p>`;
  }

  // ── Settings ────────────────────────────────────────────────────
  let mas = false;                      // «Más opciones» stays open while you change things in it
  function pintar(host, a) {
    mas = false;
    host.innerHTML = `<div class="agv">
      <header class="head agv-head"><button class="btn-icon btn-icon--sm" type="button" data-a="volver" aria-label="${esc(t('Volver'))}" data-tip="${esc(t('Volver'))}" data-tip-kbd="Esc"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></button>
        <h2 class="head__title" data-i18n-skip></h2><span class="aga-ok" role="status"></span></header>
      <div class="aga"><div class="aga-in"></div></div></div>`;
    const cuerpo = host.querySelector('.aga-in');
    const titulo = () => { const h = host.querySelector('.head__title'); if (h) h.textContent = fill(t('Ajustes de {x}'), { x: a.nombre }); };
    titulo();
    const repintar = async () => {
      const foco = cuerpo.contains(document.activeElement) ? document.activeElement : null;
      const sel = foco && (foco.id ? `#${foco.id}` : foco.value !== undefined && foco.dataset.k ? `[data-k="${foco.dataset.k}"][value="${CSS.escape(foco.value)}"]` : null);
      cuerpo.innerHTML = _html(a, await C.opciones());
      if (sel) cuerpo.querySelector(sel)?.focus({ preventScroll: true });
    };
    const guardar = async (cambios, el) => {
      const r = await C.patch(cambios);
      if (el) el.setAttribute('aria-invalid', String(!r));
      if (!r) return null;
      const ok = host.querySelector('.aga-ok');
      if (ok) { ok.textContent = t('Guardado'); clearTimeout(ok._t); ok._t = setTimeout(() => { ok.textContent = ''; }, 2000); }
      return r;
    };
    cuerpo.addEventListener('toggle', (e) => { mas = e.target.open; }, true);
    cuerpo.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-c]');
      if (b && await guardar({ color: b.dataset.c })) { repintar(); return; }
      const s = e.target.closest('[data-sitio]');
      if (s && await guardar({ permisos: { ...a.permisos, sitios: (a.permisos.sitios || []).filter((x) => x !== s.dataset.sitio) } })) repintar();
    });
    cuerpo.addEventListener('keydown', (e) => { if (e.target.id === 'aga-nombre' && e.key === 'Enter') e.target.blur(); });
    // «change» = you left the field (or picked something).
    cuerpo.addEventListener('change', async (e) => {
      const el = e.target, k = el.dataset.k, id = Number(el.dataset.id);
      const con = (xs) => (xs || []).map(Number).filter((x) => x !== id).concat(el.checked ? [id] : []);
      if (k === 'nombre') {
        const v = el.value.trim();
        if (!v) { el.value = a.nombre; return; }
        if (await guardar({ nombre: v }, el)) titulo();
      } else if (k === 'instrucciones') guardar({ instrucciones: el.value }, el);
      else if (k === 'toca') { if (await guardar({ toca: el.value })) repintar(); }
      else if (k === 'proyecto') guardar({ proyectos: con(a.proyectos) });
      else if (k === 'equipo') guardar({ equipo: con(a.equipo) });
      else if (k === 'donde') guardar({ project_id: el.value || null });
      else if (k === 'pregunta') guardar({ permisos: { ...a.permisos, [el.value]: el.checked ? 'preguntar' : 'permitir' } });
    });
    repintar();
  }

  function _html(a, opciones) {
    const proys = _proyectos(), perm = a.permisos || {}, color = AV.colorDe(a);
    const otros = C.agentes().filter((o) => o.id !== a.id && !o.archivado);
    const eq = (a.equipo || []).map(Number), dados = (a.proyectos || []).map(Number);
    const pregunta = (k, tit, sub) => `<label class="group-row"><span class="group-row__text"><span class="group-row__label">${esc(t(tit))}</span>${sub ? `<span class="group-row__desc">${esc(t(sub))}</span>` : ''}</span>
      <input type="checkbox" class="switch" role="switch" data-k="pregunta" value="${k}" ${perm[k] === 'permitir' ? '' : 'checked'}></label>`;
    const marca = (k, id, nombre, on) => `<label class="aga-check"><input type="checkbox" class="check" data-k="${k}" data-id="${esc(id)}" ${on ? 'checked' : ''}><span data-i18n-skip>${esc(nombre)}</span></label>`;
    return `
      <label class="field"><span class="field__label">${esc(t('Nombre'))}</span><input class="input" id="aga-nombre" data-k="nombre" value="${esc(a.nombre)}" maxlength="40" autocomplete="off" spellcheck="false" data-i18n-skip></label>
      <div class="field"><span class="field__label">${esc(t('Color'))}</span><div class="aga-colores" role="radiogroup" aria-label="${esc(t('Color'))}">${AV.COLORES.map((c) => `<button type="button" role="radio" data-c="${c}" aria-checked="${c === color}" aria-label="${esc(t(AV.nombre(c)))}">${AV.svg({ color: c }, { size: 22 })}</button>`).join('')}</div></div>
      <label class="field"><span class="field__label">${esc(t('De qué se ocupa'))}</span><textarea class="textarea" id="aga-inst" data-k="instrucciones" rows="7" placeholder="${esc(t('Qué hace, cómo trabaja, qué tiene que evitar…'))}" data-i18n-skip>${esc(a.instrucciones || '')}</textarea></label>
      <section><h3 class="group-title">${esc(t('Qué puede tocar'))}</h3>${_htmlToca('aga-toca', a.toca,
        a.toca === 'proyectos' ? `<div class="aga-checks aga-cuales">${proys.map((p) => marca('proyecto', p.id, _nombreProy(p), dados.includes(Number(p.id)))).join('') || esc(t('Todavía no hay proyectos.'))}</div>` : '')}${_notaAislamiento(a, opciones)}</section>
      <details class="agr-mas"${mas ? ' open' : ''}><summary>${esc(t('Más opciones'))}</summary><div>
        <section><h3 class="group-title">${esc(t('Preguntarme antes de…'))}</h3><div class="group">${pregunta('comandos', 'Ejecutar comandos')}${pregunta('archivos', 'Cambiar archivos')}${pregunta('navegador', 'Hacer clic o escribir en una página', 'Abrir y leer páginas nunca pregunta.')}
          ${(perm.sitios || []).map((s) => `<div class="group-row"><span class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(s)}</span><span class="group-row__desc">${esc(t('En esta página no pregunta.'))}</span></span><button class="btn" type="button" data-sitio="${esc(s)}">${esc(t('Volver a preguntar'))}</button></div>`).join('')}</div></section>
        ${a.toca === 'maquina' ? `<label class="field"><span class="field__label">${esc(t('Dónde trabaja'))}</span><select class="input" id="aga-donde" data-k="donde"><option value="">${esc(t('En su carpeta'))}</option>${proys.map((p) => `<option value="${esc(p.id)}"${String(p.id) === String(a.project_id || '') ? ' selected' : ''} data-i18n-skip>${esc(_nombreProy(p))}</option>`).join('')}</select></label>` : ''}
        ${otros.length ? `<section><h3 class="group-title">${esc(t('Reparte trabajo entre'))}</h3><div class="aga-checks">${otros.map((o) => marca('equipo', o.id, o.nombre, eq.includes(o.id))).join('')}</div></section>` : ''}
        <p class="aga-nota">${esc(t('Su carpeta:'))} <code data-i18n-skip>${esc(P.rutaCorta(a.carpeta_propia))}</code></p>
      </div></details>`;
  }

  // ── New agent: what it is for, its name and what it can touch ───
  // A starting point fills everything; the model is picked in its entry box and the colour here.
  async function nuevo() {
    const proys = _proyectos();
    const st = { plantilla: null, toca: 'computadora', proy: proys.length === 1 ? String(proys[0].id) : '', auto: true, nombreMio: false, instMio: false };
    const opciones = await C.opciones();
    const nodo = document.createElement('div');
    nodo.className = 'agr-hoja';
    nodo.innerHTML = `
      <div class="field"><span class="field__label">${esc(t('¿De qué se ocupa?'))}</span>
        <div class="agn-pls">${PL.LISTA.map((p) => `<button type="button" class="btn btn--sm" data-pl="${p.id}" aria-pressed="false">${ic(p.icono, 14)}${esc(t(p.titulo))}</button>`).join('')}</div>
        <textarea class="textarea" id="agn-inst" rows="5" placeholder="${esc(t('Contáselo con tus palabras, o elegí un ejemplo de arriba.'))}" aria-label="${esc(t('¿De qué se ocupa?'))}" data-i18n-skip autofocus></textarea><div class="agn-auto"></div></div>
      <label class="field"><span class="field__label">${esc(t('Nombre'))}</span><input class="input" id="agn-nombre" maxlength="40" autocomplete="off" spellcheck="false" data-i18n-skip><span class="field__error" role="alert" hidden>${esc(t('Ponele un nombre'))}</span></label>
      <section><h3 class="field__label">${esc(t('Qué puede tocar'))}</h3>${_htmlToca('agn-toca', st.toca, '<div class="aga-cuales"></div>')}<div class="agn-nota"></div></section>`;
    const $ = (s) => nodo.querySelector(s);
    const inst = $('#agn-inst'), nombre = $('#agn-nombre'), falta = $('.field__error');
    const pintar = () => {
      const p = PL.de(st.plantilla);
      nodo.querySelectorAll('[data-pl]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pl === st.plantilla)));
      $(`[data-k="toca"][value="${st.toca}"]`).checked = true;
      $('.agn-auto').innerHTML = p && p.auto ? `<label class="agr-check"><input type="checkbox" class="check" ${st.auto ? 'checked' : ''}><span>${esc(t(p.auto.texto))}</span></label>`
        : p && p.despues ? `<p class="agr-nota">${esc(t(p.despues.texto))}</p>` : '';
      $('.aga-cuales').innerHTML = st.toca !== 'proyectos' ? '' : `<select class="input" id="agn-proy" aria-label="${esc(t('Proyecto'))}"><option value="">${esc(proys.length ? t('Elegí un proyecto') : t('Todavía no hay proyectos.'))}</option>${proys.map((x) => `<option value="${esc(x.id)}"${String(x.id) === st.proy ? ' selected' : ''} data-i18n-skip>${esc(_nombreProy(x))}</option>`).join('')}</select>`;
      $('.agn-nota').innerHTML = _notaAislamiento({ toca: st.toca, cli: 'claude' }, opciones);
    };
    nodo.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pl]');
      if (!b) { const c = e.target.closest('[data-a="copiar"]'); if (c) navigator.clipboard.writeText(c.dataset.v).then(() => C.toast(t('Copiado.'), 'success', 2000), () => {}); return; }
      const p = PL.de(b.dataset.pl);
      st.plantilla = st.plantilla === p.id ? null : p.id;
      const q = PL.de(st.plantilla);
      if (!st.nombreMio) nombre.value = q ? t(q.nombre) : '';
      if (!st.instMio) inst.value = q ? t(q.instrucciones) : '';
      st.toca = (q && q.toca) || 'computadora';
      st.auto = true;
      pintar();
      const hueco = /\[[^\]]+\]/.exec(inst.value);                  // what the person still has to write
      inst.focus();
      inst.setSelectionRange(hueco ? hueco.index : 0, hueco ? hueco.index + hueco[0].length : 0);
    });
    nodo.addEventListener('input', (e) => {
      if (e.target === inst) st.instMio = !!inst.value.trim();
      else if (e.target === nombre) { st.nombreMio = !!nombre.value.trim(); nombre.removeAttribute('aria-invalid'); falta.hidden = true; }
    });
    nodo.addEventListener('change', (e) => {
      if (e.target.dataset.k === 'toca') { st.toca = e.target.value; pintar(); }
      else if (e.target.id === 'agn-proy') { st.proy = e.target.value; e.target.removeAttribute('aria-invalid'); }
      else if (e.target.closest('.agn-auto')) st.auto = e.target.checked;
    });
    pintar();
    const crear = async () => {
      if (!nombre.value.trim()) { nombre.setAttribute('aria-invalid', 'true'); falta.hidden = false; nombre.focus(); return undefined; }
      if (st.toca === 'proyectos' && !st.proy) { const s = $('#agn-proy'); s.setAttribute('aria-invalid', 'true'); s.focus(); return undefined; }
      const p = PL.de(st.plantilla) || {};
      try {
        const a = await C.api('/api/bots', { method: 'POST', body: { nombre: nombre.value.trim(), instrucciones: inst.value.trim(), toca: st.toca,
          ...(st.toca === 'proyectos' ? { proyectos: [Number(st.proy)] } : {}), ...PL.permisos(p, st.toca), ...(await global.JarvisAgentesModelos.sinClaude() || {}) } });
        if (p.auto && st.auto) {
          await C.api(`/api/bots/${a.id}/rutinas`, { method: 'POST', body: { disparador: 'horario', nombre: t(p.auto.nombre), prompt: t(p.auto.prompt), cron: p.auto.cron } }).catch(C.falla);
        }
        return { a, despues: p.despues };
      } catch (e) { C.falla(e); return undefined; }
    };
    const r = await global.ui.dialogo({ titulo: t('Nuevo agente'), ancho: 'md', cuerpo: nodo, clase: 'agr-dlg',
      acciones: [{ texto: t('Cancelar'), valor: null }, { texto: t('Crear agente'), valor: 'ok', primaria: true }], alAceptar: crear });
    if (!r) return;
    await C.refrescarLista();
    C.irA(r.a.id);
    if (r.despues) global.JarvisAgentesRutinas.hoja(r.a, null, { disparador: r.despues.disparador });
  }

  global.JarvisAgentesAjustes = { init, pintar, nuevo };
})(typeof window !== 'undefined' ? window : globalThis);
