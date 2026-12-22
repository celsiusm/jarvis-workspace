// JARVIS — an agent's automations (window.JarvisAgentesRutinas): what it does on its own. For the
// person it is ONE thing: when, and what it does. Behind it, core/rutinas.py and vigilancias.py
// (which watch the mail and the pages without spending tokens).
//   htmlFilas()  the rows of the panel        hoja()  the dialog to create and edit
//   the history, the connected mailboxes and the chat's line when the agent creates one.
(function (global) {
  'use strict';

  const P = global.JarvisAgentesPure;
  const R = global.JarvisAgentesRutinasPure;
  const { esc, fill } = P;
  const t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const lang = () => (global.JarvisI18n?.lang ? global.JarvisI18n.lang() : 'es');
  const ic = (n, px) => (global.icon ? global.icon(n, px || 16) : '');
  const UI = () => global.ui || {};
  const ICONO = { reloj: 'clock', sobre: 'mail', globo: 'globe', enlace: 'link' };
  const _icono = (disparador) => ICONO[P.ICONO_DISPARADOR[disparador]] || 'clock';
  const _fecha = (iso) => { const v = Date.parse(iso); return Number.isNaN(v) ? '' : new Date(v).toLocaleString(lang() === 'en' ? 'en-US' : 'es-AR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); };
  const ruta = (rid, resto) => `/api/rutinas/${encodeURIComponent(rid)}${resto || ''}`;
  const rutaCorreo = (cid, resto) => `/api/correo/conexiones/${encodeURIComponent(cid)}${resto || ''}`;

  let C = null;
  const D = { por: {}, conexiones: null, proveedores: null, privacidad: null, historial: null };

  function init(ctx) { C = ctx; }

  // ── Data ────────────────────────────────────────────────────────
  async function cargar(aid, forzar) {
    if (!C || aid == null) return null;
    const ya = D.por[aid];
    if (ya && !forzar && Date.now() - ya.ts < 4000) return ya;
    try {
      const d = await C.api(`/api/bots/${aid}/rutinas`);
      D.por[aid] = { rutinas: d.rutinas || [], zona: d.zona || '', ts: Date.now() };
    } catch (_) { if (!ya) D.por[aid] = { rutinas: [], zona: '', ts: 0, error: true }; }
    return D.por[aid];
  }
  function _rutina(rid) {
    for (const k in D.por) { const r = D.por[k].rutinas.find((x) => x.id === rid); if (r) return r; }
    return null;
  }
  async function conexiones(forzar) {
    if (D.conexiones && !forzar) return D.conexiones;
    try { D.conexiones = (await C.api('/api/correo/conexiones')).conexiones || []; } catch (_) { D.conexiones = D.conexiones || []; }
    return D.conexiones;
  }
  async function proveedores() {
    if (D.proveedores) return D.proveedores;
    try {
      const d = await C.api('/api/correo/proveedores');
      D.proveedores = R.ordenarProveedores(d.proveedores || []);
      D.privacidad = d.privacidad || null;
    } catch (_) { return []; }
    return D.proveedores;
  }

  // ── Panel ───────────────────────────────────────────────────────
  function _fila(r) {
    const pista = P.pistaRutina(r, Date.now(), t);
    const ult = R.ultima(r, Date.now(), t), abajo = R.sinRepetir(r.nombre, pista.texto);
    return `<div class="agd-rut${r.activa ? '' : ' off'}">${ic(_icono(r.disparador))}
      <button class="agd-rut-b" type="button" data-a="rut-editar" data-rid="${esc(r.id)}" data-i18n-skip><b>${esc(r.nombre)}</b>${abajo ? `<span class="${pista.nivel}">${esc(abajo)}</span>` : ''}${ult ? `<span class="${ult.nivel}">${esc(ult.texto)}</span>` : ''}</button>
      <button class="btn-icon btn-icon--sm agd-mas" type="button" data-a="rut-menu" data-rid="${esc(r.id)}" aria-haspopup="menu" aria-label="${esc(t('Más opciones'))}" data-tip="${esc(t('Más opciones'))}">${ic('dots-h')}</button>
      <input type="checkbox" class="switch" role="switch" data-a="rut-sw" data-rid="${esc(r.id)}" ${r.activa ? 'checked' : ''} aria-label="${esc(r.nombre)}" data-i18n-skip></div>`;
  }
  function htmlFilas(a) {
    const d = D.por[a.id];
    if (!d) return '<div class="agd-cargando"><span class="spinner"></span></div>';
    if (d.error) return `<p class="agd-nota">${esc(t('No pude leer sus automatizaciones.'))}</p>`;
    return d.rutinas.map(_fila).join('') || `<p class="agd-nota">${esc(t('Lo que hace solo: a una hora, cada tanto, o cuando cambia una página o llega un correo.'))}</p>`;
  }

  /** What a line of the chat depends on. */
  const estadoDe = (rid) => { const r = _rutina(rid); return r ? [r.nombre, r.cuando, r.activa] : Object.keys(D.por).length; };
  // The chat's line when the agent created one, with its state of now.
  function htmlCreada(it, det) {
    const me = it.meta || {}, d = det && D.por[det.id];
    const r = d ? d.rutinas.find((x) => x.id === me.rutina_id) : null;
    const cuando = r ? r.cuando : (me.cuando || {})[lang()] || (me.cuando || {}).es || '';
    const estado = d && !d.error && !r ? t('La borraste') : r && !r.activa ? t('Apagada') : '';
    return `<div class="cnv-aviso agv-linea" data-mid="${it.id}">${ic(_icono((r && r.disparador) || me.disparador), 14)}<span>${esc(t('Creó una automatización'))}: <span data-i18n-skip>«${esc((r && r.nombre) || me.rutina || '')}» · ${esc(cuando)}</span>${estado ? ` · ${esc(estado)}` : ''}
      ${r ? `<button class="link" type="button" data-a="rut-editar" data-rid="${esc(r.id)}">${esc(t('Editar'))}</button>` : ''}</span></div>`;
  }

  // ── What agentes.js hands over (data-a: rut-*, correo-*, silenciar) ──
  async function accion(b, det) {
    const rid = b.dataset.rid;
    switch (b.dataset.a) {
      case 'rut-nueva': if (det) hoja(det, null); break;
      case 'rut-editar': { const r = _rutina(rid) || await C.api(ruta(rid)).catch(C.falla); if (r && det) hoja(det, r); break; }
      case 'rut-sw': _activa(rid, b.checked); break;
      case 'rut-activa': _activa(rid, b.dataset.v === '1'); break;
      case 'rut-menu': _menu(b, det, rid); break;
      case 'rut-ejecutar': ejecutar(rid); break;
      case 'silenciar': silenciar(rid); break;
      case 'correo-conectar': conectarCorreo(null); break;
      case 'correo-editar': conectarCorreo(b.dataset.cid || null); break;
      default: break;
    }
  }

  function _actualizarLocal(r) {
    const d = r && D.por[r.agente_id];
    if (!d) return;
    const i = d.rutinas.findIndex((x) => x.id === r.id);
    if (i >= 0) d.rutinas[i] = r; else d.rutinas.push(r);
  }
  async function _activa(rid, activa) {
    try { _actualizarLocal(await C.api(ruta(rid), { method: 'PATCH', body: { activa } })); } catch (e) { C.falla(e); }
    C.repintar();
  }
  /** Runs it once, now. → true if it started. */
  async function ejecutar(rid, callado) {
    try {
      const res = (await C.api(ruta(rid, '/ejecuciones'), { method: 'POST' })).resultado;
      if (res?.estado && !['ok', 'en_cola', 'corriendo'].includes(res.estado)) { C.toast(res.detalle || t('No se pudo probar.'), res.estado === 'vacio' ? 'info' : 'warning'); return false; }
    } catch (e) { C.falla(e); return false; }
    if (!callado) C.toast(fill(t('Corriendo «{x}»…'), { x: (_rutina(rid) || {}).nombre || '' }), 'info', 3000);
    return true;
  }
  async function silenciar(rid) {
    try { _actualizarLocal(await C.api(ruta(rid, '/silenciar'), { method: 'POST', body: { minutos: 60 } })); C.toast(t('Silenciada por 1 hora.'), 'info', 3000); } catch (e) { C.falla(e); }
    C.repintar();
  }

  function _menu(btn, det, rid) {
    const r = _rutina(rid);
    if (!r) return;
    UI().menu(btn, [
      { label: t('Probar ahora'), icon: 'play', onSelect: () => ejecutar(rid) },
      { label: t('Editar'), icon: 'edit', onSelect: () => hoja(det, r) },
      { label: t('Historial'), icon: 'history', onSelect: () => historial(r) },
      ...(r.disparador === 'webhook' ? [{ label: t('Nueva dirección'), icon: 'refresh', onSelect: () => _nuevaUrl(r) }] : []),
      '-', { label: t('Eliminar'), icon: 'trash', danger: true, onSelect: () => _eliminar(r) },
    ], { lado: 'bottom', alinear: 'end' });
  }
  async function _eliminar(r) {
    if (!(await global.confirmar(fill(t('Se borra «{x}» y su historial.'), { x: r.nombre }), { titulo: t('¿Eliminar la automatización?'), confirmText: t('Eliminar'), peligro: true }))) return;
    try {
      await C.api(ruta(r.id), { method: 'DELETE' });
      const d = D.por[r.agente_id];
      if (d) d.rutinas = d.rutinas.filter((x) => x.id !== r.id);
    } catch (e) { C.falla(e); }
    C.repintar();
  }

  // The address of a webhook is seen ONCE (the server keeps only its hash).
  async function _nuevaUrl(r) {
    try { _mostrarUrl((await C.api(ruta(r.id, '/webhook'), { method: 'POST' })).webhook_url); } catch (e) { C.falla(e); }
  }
  function _mostrarUrl(url) {
    const n = document.createElement('div');
    n.className = 'agr-url';
    n.innerHTML = `<div class="agr-url-c"><code data-i18n-skip>${esc(url)}</code><button class="btn" type="button">${ic('copy', 14)}${esc(t('Copiar'))}</button></div>
      <p class="agr-nota">${esc(t('Guardala ahora: por seguridad no se vuelve a mostrar. Sirve para programas de esta máquina; un servicio de internet no llega hasta acá sin un túnel.'))}</p>
      <pre class="agr-ej" data-i18n-skip>curl -X POST ${esc(url)} -d '{"texto":"hola"}'</pre>`;
    n.querySelector('button').addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); C.toast(t('Copiado.'), 'success', 2000); } catch (_) {} });
    UI().dialogo({ titulo: t('La dirección que la dispara'), cuerpo: n, ancho: 'md', acciones: [{ texto: t('Listo'), valor: 'ok', primaria: true }] });
  }

  // ── One automation: when, and what it does ──────────────────────
  const CUANDO = [['hora', 'A una hora'], ['cada', 'Cada tanto'], ['pagina', 'Cambia una página'], ['correo', 'Llega un correo']];
  const OTRAS = [['cron', 'Con una expresión cron'], ['webhook', 'Cuando un programa llama a una dirección']];
  const REPETIR = [['dia', 'Todos los días'], ['habiles', 'Días hábiles'], ['semana', 'Algunos días'], ['una_vez', 'Una sola vez']];
  const opciones = (xs, v) => xs.map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t(n))}</option>`).join('');

  async function hoja(det, r, opts) {
    const d = await cargar(det.id);
    const f = R.formDe(r, { disparador: opts?.disparador, zona: d?.zona || '', ahora: Date.now() });
    const _correo = async () => { const cs = await conexiones(); if (!f.conexion_id && cs.length) f.conexion_id = cs[0].id; };
    if (f.disparador === 'correo') await _correo();
    const editar = !!r;
    let previa = null, sucio = false, mas = false, debPrevia = null;
    const nodo = document.createElement('div');
    nodo.className = 'agr-hoja';
    const $ = (s) => nodo.querySelector(s);
    const fam = () => R.familia(f);
    const vigila = () => P.esVigilancia(f);

    const campo = (rotulo, k, o) => `<label class="field"><span class="field__label">${esc(t(rotulo))}</span><input class="input${o?.mono ? ' input--mono' : ''}" type="${o?.tipo || 'text'}" data-campo="${k}" value="${esc(k.startsWith('preset.') ? f.preset[k.slice(7)] : f[k])}" ${o?.at || ''} spellcheck="false" data-i18n-skip>${o?.pista ? `<span class="field__hint">${esc(t(o.pista))}</span>` : ''}</label>`;
    const lista = (rotulo, k, xs, v) => `<label class="field"><span class="field__label">${esc(t(rotulo))}</span><select class="input" data-campo="${k}">${opciones(xs, v)}</select></label>`;
    const check = (k, texto) => `<label class="agr-check"><input type="checkbox" class="check" data-campo="${k}" ${f[k] ? 'checked' : ''}><span>${esc(t(texto))}</span></label>`;

    const cuandoHtml = () => {
      const p = f.preset;
      switch (fam()) {
        case 'hora': {
          const modo = f.disparador === 'una_vez' ? 'una_vez' : p.modo;
          return `<div class="agr-fila">${lista('Repetir', 'modo', REPETIR.filter(([k]) => !editar || (k === 'una_vez') === (modo === 'una_vez')), modo)}
              ${modo === 'una_vez' ? campo('Día', 'fecha', { tipo: 'date' }) + campo('A las', 'hora', { tipo: 'time' }) : campo('A las', 'preset.hora', { tipo: 'time' })}</div>
            ${modo === 'semana' ? `<div class="agr-dias" role="group" aria-label="${esc(t('Días'))}">${R.DIAS.map(([n, l]) => `<button type="button" class="btn btn--sm" data-h="dia" data-v="${n}" aria-pressed="${(p.dias || []).includes(n)}">${esc(t(l))}</button>`).join('')}</div>` : ''}`;
        }
        case 'cada': return `<div class="agr-fila">${campo('Cada cuánto', 'preset.cada', { tipo: 'number', at: p.modo === 'minutos' ? `min="${R.MIN_MINUTOS}" max="59"` : 'min="1" max="23"' })}
            <label class="field"><span class="field__label">&nbsp;</span><select class="input" data-campo="modo" aria-label="${esc(t('Unidad'))}">${opciones([['minutos', 'minutos'], ['horas', 'horas']], p.modo)}</select></label></div>`;
        case 'pagina': return `${campo('Dirección de la página', 'url', { at: `placeholder="${esc(t('tienda.com/producto'))}" autocomplete="off" inputmode="url" autofocus`,
            pista: 'Sólo páginas públicas de internet: las de esta máquina o de tu red no se pueden vigilar.' })}
            <div class="agr-fila">${lista('Qué mirar', 'que_mirar', [['texto', 'Cualquier cambio'], ['numero', 'Un precio o un número'], ['existe', 'Que aparezca un texto']], f.que_mirar)}
              ${f.que_mirar === 'existe' ? campo('Qué texto', 'buscar', { at: `placeholder="${esc(t('hay stock'))}"` }) : ''}</div>`;
        case 'correo': {
          const cs = D.conexiones || [];
          return cs.length ? `<div class="agr-fila"><label class="field"><span class="field__label">${esc(t('Qué correo'))}</span><select class="input" data-campo="conexion_id" data-i18n-skip>${opciones(cs.map((c) => [c.id, c.direccion + (c.estado === 'ok' ? '' : ` · ${t('revisar')}`)]), f.conexion_id)}</select></label>
              ${campo('Sólo de (opcional)', 'solo_de', { at: 'placeholder="ana@x.com, @cliente.com"' })}</div>
              <button class="link" type="button" data-h="correos">${esc(t('Correos conectados'))}</button>`
            : `<div class="agr-falta"><p class="agr-nota">${esc(t('Primero conectá el correo que tiene que mirar.'))}</p><button class="btn" type="button" data-h="conectar">${esc(t('Conectar un correo'))}</button></div>`;
        }
        case 'cron': return campo('Expresión cron', 'preset.cron', { mono: true, at: 'placeholder="0 8 * * 1-5"' });
        default: return `<p class="agr-nota">${esc(t(editar ? 'Corre cuando un programa llama a su dirección. Si la perdiste, pedí una nueva en «Más opciones» de la lista.' : 'Al crearla te doy una dirección. Cuando un programa la llama, corre con lo que le mandaron.'))}</p>`;
      }
    };
    const queHtml = () => {
      const pide = !(vigila() && f.accion === 'avisar');
      const rotulo = f.accion === 'si_importa' ? 'Qué te importa' : vigila() ? 'Qué tiene que hacer con eso' : 'Qué tiene que hacer';
      const ej = f.accion === 'si_importa' ? 'Un cliente que se queja, una factura que vence…' : f.disparador === 'correo' ? 'Leé el correo y, si es de un cliente, armá una respuesta.' : 'Revisá mis pendientes y mandame un resumen corto.';
      return (vigila() ? lista('Entonces', 'accion', [['avisar', 'Me avisa'], ['si_importa', 'Me avisa sólo si importa'], ['agente', 'Se pone a trabajar']], f.accion) : '')
        + (pide ? `<label class="field"><span class="field__label">${esc(t(rotulo))}</span><textarea class="textarea" data-campo="prompt" rows="3"${editar ? '' : ' autofocus'} placeholder="${esc(t(ej))}" data-i18n-skip>${esc(f.prompt)}</textarea></label>` : '');
    };
    const masHtml = () => {
      const k = fam(), gmail = ((D.conexiones || []).find((c) => c.id === f.conexion_id) || {}).proveedor === 'gmail';
      return `${campo('Nombre', 'nombre', { at: `maxlength="80" placeholder="${esc(R.nombreSugerido(f, t))}"` })}
        ${editar ? '' : `<div class="field"><span class="field__label">${esc(t('También puede empezar'))}</span><div class="agr-dias">${OTRAS.map(([v, n]) => `<button type="button" class="btn btn--sm" data-h="cuando" data-v="${v}" aria-pressed="${k === v}">${esc(t(n))}</button>`).join('')}</div></div>`}
        ${['hora', 'cada', 'cron'].includes(k) ? campo('Zona horaria', 'zona', { at: 'list="agr-zonas" placeholder="UTC"' }) + `<datalist id="agr-zonas">${_zonas().map((z) => `<option value="${esc(z)}">`).join('')}</datalist>` : ''}
        ${k === 'correo' ? campo('Nunca de', 'nunca_de', { at: 'placeholder="@promos.com"' }) + check('ignorar_masivos', 'Ignorar newsletters y envíos masivos') + check('ignorar_leidos', 'Ignorar los que ya leíste') + (gmail ? check('solo_principal', 'Sólo la pestaña Principal de Gmail') : '') : ''}
        ${k === 'pagina' ? `<div class="agr-fila">${campo('Revisar cada (minutos)', 'intervalo_min', { tipo: 'number', at: 'min="5" max="1440"' })}${campo('Sólo esta parte (selector CSS)', 'selector', { mono: true, at: 'placeholder="#precio"' })}</div>` : ''}
        ${k === 'webhook' || (vigila() && f.accion !== 'avisar') ? check('confiar', 'Puede actuar sin preguntar, aunque el pedido venga de afuera') : ''}`;
    };

    const pintar = () => {
      const foco = nodo.contains(document.activeElement) ? document.activeElement.dataset.campo : null;
      const k = fam();
      nodo.innerHTML = `
        ${editar ? '' : `<div class="field"><span class="field__label">${esc(t('Cuándo'))}</span><div class="seg seg--block" role="radiogroup" aria-label="${esc(t('Cuándo'))}">${CUANDO.map(([v, n]) => `<button type="button" role="radio" data-h="cuando" data-v="${v}" aria-checked="${k === v}">${esc(t(n))}</button>`).join('')}</div></div>`}
        ${cuandoHtml()}<p class="agr-nota agr-previa" data-i18n-skip hidden></p>${queHtml()}
        <details class="agr-mas"${mas ? ' open' : ''}><summary>${esc(t('Más opciones'))}</summary><div>${masHtml()}</div></details>
        <p class="field__error agr-err" role="alert" hidden></p>`;
      $('.agr-mas').addEventListener('toggle', (e) => { mas = e.target.open; });
      _verPrevia();
      if (foco) $(`[data-campo="${CSS.escape(foco)}"]`)?.focus();
    };
    // When it runs next, before saving.
    const _verPrevia = () => {
      const el = $('.agr-previa'), p = previa;
      const x = p && (p.valido ? ((p.proximas_texto || {})[lang()] || [])[0] : null);
      el.textContent = !p ? '' : p.valido ? (x ? fill(t('La próxima: {x}'), { x }) : '') : p.error || t('Ese horario no es válido.');
      el.classList.toggle('err', !!p && !p.valido);
      el.hidden = !el.textContent;
    };
    const pedirPrevia = () => {
      clearTimeout(debPrevia);
      if (!['horario', 'una_vez'].includes(f.disparador)) { previa = null; _verPrevia(); return; }
      debPrevia = setTimeout(async () => {
        const body = f.disparador === 'horario' ? { cron: R.cronDe(f.preset) } : { en: `${f.fecha}T${f.hora}` };
        if (f.zona) body.zona = f.zona;
        if (f.disparador === 'horario' && !body.cron) previa = { valido: false, error: t('Completá cuándo corre.') };
        else { try { previa = await C.api('/api/rutinas/vista-previa', { method: 'POST', body }); } catch (e) { previa = { valido: false, error: e.message }; } }
        if (nodo.isConnected) _verPrevia();
      }, 200);
    };
    const error = (m) => { const el = $('.agr-err'); el.textContent = m || ''; el.hidden = !m; };

    nodo.addEventListener('input', (e) => {
      const k = e.target.dataset.campo;
      if (!k || e.target.tagName === 'SELECT') return;
      const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      sucio = true; error('');
      if (k.startsWith('preset.')) f.preset[k.slice(7)] = v; else f[k] = v;
      if (['fecha', 'hora', 'zona'].includes(k) || k.startsWith('preset.')) pedirPrevia();
    });
    nodo.addEventListener('change', (e) => {
      const k = e.target.dataset.campo, v = e.target.value;
      if (k === 'url') { f.url = R.urlCompleta(v); e.target.value = f.url; return; }
      if (!k || e.target.tagName !== 'SELECT') return;
      sucio = true;
      if (k === 'modo') {
        if (v === 'una_vez') f.disparador = 'una_vez';
        else { f.disparador = 'horario'; f.preset.modo = v; if (v === 'minutos' && f.preset.cada < R.MIN_MINUTOS) f.preset.cada = 30; if (v === 'horas' && f.preset.cada > 23) f.preset.cada = 2; }
      } else f[k] = v;
      pintar(); pedirPrevia();
    });
    nodo.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-h]');
      if (!b) return;
      const h = b.dataset.h;
      if (h === 'cuando') {
        R.elegirFamilia(f, b.dataset.v);
        if (f.disparador === 'correo') await _correo();
        previa = null; pintar(); pedirPrevia();
        $(`[data-h="cuando"][data-v="${b.dataset.v}"]`).focus();
      } else if (h === 'dia') {
        const n = Number(b.dataset.v), ds = new Set(f.preset.dias || []);
        if (ds.has(n)) ds.delete(n); else ds.add(n);
        f.preset.dias = [...ds];
        b.setAttribute('aria-pressed', String(ds.has(n)));
        sucio = true; pedirPrevia();
      } else if (h === 'conectar') { const c = await conectarCorreo(null); if (c) { f.conexion_id = c.id; pintar(); } } else if (h === 'correos') { await listaCorreos(); pintar(); }
    });
    pintar();
    pedirPrevia();

    // → the automation, or undefined with the reason in sight. `apagada`: only to try it.
    const guardar = async (apagada) => {
      const c = R.cuerpo(f, { editar, t });
      if (c.error) { error(c.error); return undefined; }
      if (apagada) c.cuerpo.activa = false;
      try {
        const res = editar ? await C.api(ruta(r.id), { method: 'PATCH', body: c.cuerpo }) : await C.api(`/api/bots/${det.id}/rutinas`, { method: 'POST', body: c.cuerpo });
        _actualizarLocal(res);
        C.repintar();
        return res;
      } catch (e) { error(e.message); return undefined; }
    };
    const probar = async (cerrar) => {
      const res = editar && !sucio ? r : await guardar(!editar);
      if (!res) return;
      cerrar();
      if (res.webhook_url) _mostrarUrl(res.webhook_url);
      const va = await ejecutar(res.id, true);
      if (editar) { if (va) C.toast(fill(t('Corriendo «{x}»…'), { x: res.nombre }), 'info', 3000); return; }
      C.toast(fill(t(va ? 'Corriendo «{x}» una vez. Quedó guardada y apagada.' : '«{x}» quedó guardada y apagada.'), { x: res.nombre }), 'info', 9000,
        { accion: { texto: t('Prenderla'), alHacer: () => _activa(res.id, true) } });
    };
    const res = await _dialogo(nodo, { titulo: editar ? r.nombre : t('Nueva automatización'),
      acciones: [...(editar ? [{ texto: t('Eliminar'), act: 'eliminar', peligro: true }] : []), { texto: t('Probar ahora'), act: 'probar' }, { texto: editar ? t('Guardar') : t('Crear'), valor: 'ok', primaria: true }],
      alAceptar: () => guardar(false) }, { probar, eliminar: (cerrar) => { cerrar(); _eliminar(r); } });
    if (!editar && res?.webhook_url) _mostrarUrl(res.webhook_url);
  }

  function _zonas() { try { return Intl.supportedValuesOf('timeZone'); } catch (_) { return []; } }

  // A dialog with buttons in its footer that decide for themselves when it closes: they get `cerrar`.
  function _dialogo(nodo, o, propias) {
    return UI().dialogo({ cuerpo: nodo, ancho: 'md', clase: 'agr-dlg', ...o, alMontar: (terminar) => {
      nodo.closest('.dialog').addEventListener('click', async (e) => {
        const b = e.target.closest('.dialog__footer [data-act]');
        const hacer = b && propias[b.dataset.act];
        if (!hacer) return;
        e.stopPropagation();
        if (b.getAttribute('aria-busy') === 'true') return;
        b.setAttribute('aria-busy', 'true');
        try { await hacer(() => terminar(null)); } finally { b.removeAttribute('aria-busy'); }
      }, true);
    } });
  }

  // ── History, and what a watch found ─────────────────────────────
  async function historial(r) {
    const n = document.createElement('div');
    n.innerHTML = '<div class="agd-cargando"><span class="spinner"></span></div>';
    const pintar = async () => {
      const vigila = P.esVigilancia(r);
      const [ej, ha] = await Promise.all([C.api(ruta(r.id, '/ejecuciones?n=20')).then((x) => x.ejecuciones, () => []),
        vigila ? C.api(ruta(r.id, '/hallazgos?n=20')).then((x) => x.hallazgos, () => []) : []]);
      const vacio = (x) => `<p class="agr-nota">${esc(t(x))}</p>`;
      const corridas = ej.map((x) => {
        const s = P.estadoCorrida(x.estado, t);
        return `<div class="group-row"><div class="group-row__text"><span class="group-row__label${s.punto === 'err' ? ' err' : ''}">${s.punto === 'spin' ? '<span class="spinner"></span> ' : ''}${esc(s.texto)}</span>
          <span class="group-row__desc" data-i18n-skip>${esc([_fecha(x.inicio), x.estado === 'saltada' ? t('Jarvis estaba apagado') : R.duracion(x), x.estado === 'saltada' ? '' : x.detalle].filter(Boolean).join(' · '))}</span></div>
          ${x.entrada_id || x.mensaje_id ? `<div class="group-row__control"><button class="link" type="button" data-ver="${esc(x.mensaje_id || x.entrada_id)}">${esc(t('Ver en la conversación'))}</button></div>` : ''}</div>`;
      }).join('');
      n.innerHTML = (vigila ? `<h3 class="group-title">${esc(t('Lo que encontró'))}</h3>${ha.length ? `<div class="group">${ha.map((x) => `<div class="group-row"><div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(R.lineaHallazgo(x, t))}</span>
          <span class="group-row__desc" data-i18n-skip>${esc([_fecha(x.ts), P.recorte(x.resumen?.fragmento, 120)].filter(Boolean).join(' · '))}</span></div></div>`).join('')}</div>` : vacio('Todavía no encontró nada nuevo.')}<h3 class="group-title agr-otro">${esc(t('Cada vez que corrió'))}</h3>` : '')
        + (corridas ? `<div class="group">${corridas}</div>` : vacio('Todavía no corrió.'));
    };
    n.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ver]');
      if (!b) return;
      n.closest('.dialog').querySelector('.dialog__close').click();
      C.verMensaje(Number(b.dataset.ver));
    });
    D.historial = { rid: r.id, pintar };
    pintar();
    await UI().dialogo({ titulo: fill(t('Historial de «{x}»'), { x: r.nombre }), cuerpo: n, ancho: 'md' });
    D.historial = null;
  }

  // ── Connecting a mailbox ────────────────────────────────────────
  async function conectarCorreo(cid) {
    const provs = await proveedores();
    let con = null;
    if (cid) { try { con = await C.api(rutaCorreo(cid)); } catch (e) { C.falla(e); return null; } }
    const f = { proveedor: con?.proveedor || 'gmail', direccion: con?.direccion || '', clave: '', usuario: con && con.usuario !== con.direccion ? con.usuario : '',
      servidor: con?.servidor || '', puerto: con?.puerto || '', seguridad: con?.seguridad || 'tls' };
    let prueba = null;
    const nodo = document.createElement('div');
    nodo.className = 'agr-hoja';
    const prov = () => provs.find((p) => p.id === f.proveedor) || {};
    const manual = () => f.proveedor === 'imap' || f.proveedor === 'proton_bridge';
    const pintar = () => {
      const p = prov(), ayuda = (p.ayuda || {})[lang()] || (p.ayuda || {}).es || '';
      const campo = (rotulo, k, tipo, at) => `<label class="field"><span class="field__label">${esc(t(rotulo))}</span><input class="input" type="${tipo}" data-campo="${k}" ${k === 'clave' ? '' : `value="${esc(f[k] || p[k] || '')}"`} ${at || ''} spellcheck="false" data-i18n-skip></label>`;
      nodo.innerHTML = `
        ${con ? '' : `<label class="field"><span class="field__label">${esc(t('Proveedor'))}</span><select class="input" data-campo="proveedor" data-i18n-skip>${provs.map((x) => `<option value="${esc(x.id)}"${x.id === f.proveedor ? ' selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></label>`}
        ${ayuda ? `<p class="agr-nota" data-i18n-skip>${esc(ayuda)}${p.url_clave ? ` <a class="link" href="${esc(p.url_clave)}" target="_blank" rel="noopener noreferrer">${esc(t('Crear la contraseña de aplicación'))}</a>` : ''}</p>` : ''}
        ${p.soportado === false ? '' : `<div class="agr-fila">${campo('Dirección', 'direccion', 'email', 'placeholder="ana@gmail.com" autocomplete="off"')}
          ${campo('Contraseña de aplicación', 'clave', 'password', `autocomplete="new-password" placeholder="${esc(con?.tiene_clave ? t('Vacía: queda la que está') : '')}"`)}</div>
        ${manual() ? `<div class="agr-fila">${campo('Servidor IMAP', 'servidor', 'text', 'placeholder="imap.ejemplo.com"')}${campo('Puerto', 'puerto', 'number')}
          <label class="field"><span class="field__label">${esc(t('Cifrado'))}</span><select class="input" data-campo="seguridad" data-i18n-skip><option value="tls">TLS</option><option value="starttls"${f.seguridad === 'starttls' ? ' selected' : ''}>STARTTLS</option></select></label></div>
          ${campo('Usuario (si no es la dirección)', 'usuario', 'text', 'autocomplete="off"')}` : ''}`}
        ${D.privacidad ? `<p class="agr-nota" data-i18n-skip>${esc(D.privacidad[lang()] || D.privacidad.es || '')}</p>` : ''}
        <p class="${prueba && !prueba.ok ? 'field__error' : 'agr-nota'} agr-err" role="status" data-i18n-skip${prueba ? '' : ' hidden'}>${prueba ? esc(prueba.ok ? prueba.mensajes === 1 ? t('Anda: hay 1 correo en la bandeja.') : fill(t('Anda: hay {n} correos en la bandeja.'), { n: prueba.mensajes }) : prueba.detalle || t('No se pudo conectar.')) : ''}</p>`;
    };
    const cuerpo = () => {
      const p = prov(), b = { proveedor: f.proveedor, direccion: f.direccion.trim(), nombre: con?.nombre || p.nombre || '' };
      if (f.clave || !con) b.clave = f.clave;
      if (f.usuario.trim()) b.usuario = f.usuario.trim();
      if (manual()) Object.assign(b, { servidor: String(f.servidor || p.servidor || '').trim(), puerto: Number(f.puerto || p.puerto || 993), seguridad: f.seguridad });
      return b;
    };
    nodo.addEventListener('input', (e) => { const k = e.target.dataset.campo; if (k) f[k] = e.target.value; });
    nodo.addEventListener('change', (e) => { if (e.target.dataset.campo === 'proveedor') { prueba = null; pintar(); nodo.querySelector('select').focus(); } });
    pintar();
    const guardar = async () => {
      if (prov().soportado === false) return undefined;
      try {
        const res = con ? await C.api(rutaCorreo(con.id), { method: 'PATCH', body: cuerpo() }) : await C.api('/api/correo/conexiones', { method: 'POST', body: cuerpo() });
        if (con) await C.api(rutaCorreo(con.id, '/probar'), { method: 'POST' }).catch(() => {});
        await conexiones(true);
        C.toast(t('Correo conectado.'), 'success', 2500);
        C.repintar();
        return res;
      } catch (e) { prueba = { ok: false, detalle: e.message }; pintar(); return undefined; }
    };
    return _dialogo(nodo, { titulo: con ? con.direccion : t('Conectar un correo'),
      acciones: [{ texto: t('Probar'), act: 'probar' }, { texto: con ? t('Guardar') : t('Conectar'), valor: 'ok', primaria: true }], alAceptar: guardar }, { probar: async () => {
      if (prov().soportado === false) return;
      try { prueba = con && !f.clave ? await C.api(rutaCorreo(con.id, '/probar'), { method: 'POST' }) : await C.api('/api/correo/conexiones/probar', { method: 'POST', body: cuerpo() }); }
      catch (e) { prueba = { ok: false, detalle: e.message }; }
      const clave = f.clave;
      pintar();
      const el = nodo.querySelector('[data-campo="clave"]');
      if (el) el.value = clave;
    } });
  }

  async function listaCorreos() {
    const n = document.createElement('div');
    const pintar = async () => {
      const cs = await conexiones(true);
      n.innerHTML = cs.length ? `<div class="group">${cs.map((c) => `<div class="group-row"><div class="group-row__text"><span class="group-row__label" data-i18n-skip>${esc(c.direccion)}</span>
            <span class="group-row__desc${c.estado === 'ok' ? '' : ' err'}" data-i18n-skip>${esc(c.estado === 'ok' ? (c.ultimo_chequeo ? fill(t('Revisado {x}'), { x: P.relativo(c.ultimo_chequeo, Date.now(), t) }) : t('Conectado')) : c.detalle || c.estado)}</span></div>
          <div class="group-row__control"><button class="btn" type="button" data-c="editar" data-id="${esc(c.id)}">${esc(t('Editar'))}</button><button class="btn btn--ghost" type="button" data-c="quitar" data-id="${esc(c.id)}">${esc(t('Quitar'))}</button></div></div>`).join('')}</div>`
        : `<p class="agr-nota">${esc(t('Ningún correo conectado.'))}</p>`;
    };
    n.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-c]');
      if (!b) return;
      if (b.dataset.c === 'editar') await conectarCorreo(b.dataset.id);
      else {
        const url = rutaCorreo(b.dataset.id);
        try { await C.api(url, { method: 'DELETE' }); } catch (err) {
          if (err.status !== 409) { C.falla(err); return; }
          const xs = (err.datos?.rutinas || []).map((x) => x.nombre).join(', ');
          if (!(await global.confirmar(fill(t('La usan: {x}. Esas automatizaciones se apagan.'), { x: xs }), { titulo: t('¿Quitar el correo?'), confirmText: t('Quitar'), peligro: true }))) return;
          try { await C.api(`${url}?forzar=1`, { method: 'DELETE' }); } catch (e2) { C.falla(e2); return; }
        }
        C.repintar();
      }
      pintar();
    });
    await pintar();
    const v = await UI().dialogo({ titulo: t('Correos conectados'), cuerpo: n, ancho: 'md', acciones: [{ texto: t('Conectar otro'), valor: 'otro' }, { texto: t('Listo'), valor: null, primaria: true }] });
    if (v === 'otro') await conectarCorreo(null);
  }

  // ── WS events → did something in sight change? ──────────────────
  async function evento(d) {
    if (d.type === 'conexion_estado') {
      const c = (D.conexiones || []).find((x) => x.id === d.id);
      if (c) Object.assign(c, { estado: d.estado, detalle: d.detalle });
      const aids = Object.keys(D.por).filter((k) => D.por[k].rutinas.some((r) => r.conexion?.id === d.id));
      for (const k of aids) await cargar(Number(k), true);
      return aids.length > 0;
    }
    if (D.historial && D.historial.rid === d.rutina_id) D.historial.pintar();
    if (d.agente_id == null || !D.por[d.agente_id]) return false;
    await cargar(d.agente_id, true);
    return true;
  }

  global.JarvisAgentesRutinas = { init, cargar, htmlFilas, htmlCreada, estadoDe, accion, hoja, evento };
})(typeof window !== 'undefined' ? window : globalThis);
