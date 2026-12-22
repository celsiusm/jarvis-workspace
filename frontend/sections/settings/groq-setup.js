'use strict';
/* JARVIS — «Transcripción más rápida con Groq» (Settings → Voz): the dialog that saves a
   free Groq key. Optional: without it dictation is transcribed on this computer
   (core/stt_proc.py), so nothing asks for the key on its own. The key goes to the server
   once (POST /api/voice/groq-key) and never comes back. */
(function (global) {
  const CLAVE_URL = 'https://console.groq.com/keys';

  function clavePareceGroq(s) { return /^gsk_[A-Za-z0-9]{20,}$/.test(String(s || '').trim()); }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { CLAVE_URL, clavePareceGroq }; return; }

  const _t = (s) => (global.JarvisI18n?.t ? global.JarvisI18n.t(s) : s);
  const _esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** → Promise<true | null> (true = the key was saved). */
  function abrir() {
    const nodo = document.createElement('div');
    nodo.className = 'gq-body';
    nodo.innerHTML = `
      <a class="link" href="${CLAVE_URL}" target="_blank" rel="noopener noreferrer">${_esc(_t('1. Crear una clave en Groq (no pide tarjeta)'))} →</a>
      <label class="field"><span class="field__label">${_esc(_t('2. Pegala acá'))}</span>
        <input class="input input--mono" type="password" autocomplete="off" spellcheck="false" placeholder="gsk_…">
        <span class="field__error" hidden></span></label>`;
    const inp = nodo.querySelector('input'), err = nodo.querySelector('.field__error');
    const mal = (m) => { err.hidden = false; err.textContent = _t(m); inp.setAttribute('aria-invalid', 'true'); inp.focus(); };
    return global.ui.dialogo({
      titulo: _t('Transcripción más rápida con Groq'), ancho: 'sm', cuerpo: nodo,
      descripcion: _t('Tu voz pasa a transcribirse en los servidores de Groq en vez de en esta computadora.'),
      acciones: [{ texto: _t('Cancelar'), valor: null }, { texto: _t('Guardar'), valor: true, primaria: true }],
      alAceptar: async () => {
        const key = inp.value.trim();
        if (!clavePareceGroq(key)) { mal('Eso no parece una clave de Groq: empieza con gsk_.'); return undefined; }
        const r = await fetch('/api/voice/groq-key', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }).catch(() => null);
        if (!r || !r.ok) { mal('No se pudo guardar. Probá de nuevo.'); return undefined; }
        global.toast?.(_t('Listo: tu voz se transcribe con Groq'), 'success');
        return true;
      },
    });
  }

  global.JarvisGroqSetup = { abrir };
})(typeof window !== 'undefined' ? window : globalThis);
