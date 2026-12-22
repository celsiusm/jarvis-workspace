// JARVIS — OrchestratorPanel: the «Jarvis» chat in the dock. A plain thread: the
// person's turns as neutral bubbles on the right, Jarvis as plain text (Markdown,
// shared/markdown.js), a live row (spinner + what it is doing) while it works, and one
// composer («Adjuntar» · send/stop; @ mentions a file). An empty chat says what it is
// for and suggests three things from the project's state (orchestrator-pure.js).
// UI only: sending and voice live in shell/workspace.js, which drives the instance
// through window.jarvisPanel (addMessage / setMessages / updateMessage /
// clearMessages / setSphereState / setBusy / setTypingStatus) and receives the person's
// actions through window._orchOn* callbacks.

const _orchT = (s) => (window.JarvisI18n?.t ? window.JarvisI18n.t(s) : s);
const orchEsc = (s) => window.JarvisMarkdown.escapar(s);
const _orchIc = (n, px = 16) => window.icon?.(n, px) || '';
const ORCH_ENVIAR = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
const ORCH_PARAR = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>';
const ORCH_BAJAR = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

/* ══════════════════════════════════════════════════════════════
   OrchestratorPanel
   options: { messages, sphereState, onSend, onStop, onNueva }
══════════════════════════════════════════════════════════════ */
class OrchestratorPanel {
  constructor(el, opts = {}) {
    this.el              = el;
    this.messages        = opts.messages        || [];
    this.sphereState     = opts.sphereState     || 'idle';
    this.onSend          = opts.onSend          || (() => {});
    this.onStop          = opts.onStop          || (() => {});
    this.onNueva         = opts.onNueva         || (() => {});

    this._userScrolled   = false;
    this._unreadCount    = 0;        // new messages while scrolled up

    this._build();
    this._refs();
    this._bindEvents();
    this._renderMessages();
    this._updateSphere(this.sphereState);
  }

  /* ── HTML skeleton ─────────────────────────────────────────── */
  _build() {
    this.el.className = 'orch-panel';
    this.el.setAttribute('role', 'complementary');
    this.el.setAttribute('aria-label', 'Jarvis');
    this.el.dataset.state = this.sphereState;

    this.el.innerHTML = `
      <div class="orch-top"><button class="btn btn--ghost btn--sm" id="orch-btn-new" type="button">${_orchIc('plus', 14)}Nueva conversación</button></div>

      <div class="orch-messages-wrap">
        <main class="orch-messages" id="orch-messages" role="log" aria-label="Conversación" aria-live="polite" tabindex="0"></main>
        <!-- New messages while scrolled up: click → jump to the end. -->
        <button class="btn btn--sm orch-scroll-down" id="orch-scroll-down" type="button" hidden aria-label="Ir al último mensaje">
          ${ORCH_BAJAR}<span class="orch-scroll-down-count">0 nuevos</span>
        </button>
      </div>

      <footer class="orch-composer">
        <div class="orch-float-menu" id="orch-mention-menu" role="listbox" aria-label="Archivos del proyecto"></div>
        <div class="orch-input-box">
          <div class="orch-image-preview" id="orch-image-preview">
            <img id="orch-preview-img" alt="Imagen adjunta">
            <button class="btn-icon btn-icon--sm orch-preview-remove" id="orch-preview-remove" type="button"
                    data-tip="Quitar imagen" aria-label="Quitar imagen">${_orchIc('x', 14)}</button>
          </div>
          <textarea id="orch-textarea" class="orch-textarea" placeholder="Pedile algo a Jarvis" rows="1"
                    aria-label="Mensaje para Jarvis" autocomplete="off" spellcheck="true"></textarea>
          <div class="orch-input-bar">
            <button class="btn btn--ghost btn--sm" id="orch-adjuntar" type="button" aria-haspopup="menu">${_orchIc('plus', 14)}Adjuntar</button>
            <input type="file" id="orch-file-input" accept="image/*" hidden aria-hidden="true">
            <button class="orch-send-btn" id="orch-send-btn" type="button" disabled
                    data-tip="Enviar" data-tip-kbd="Enter" data-tip-side="top" aria-label="Enviar">${ORCH_ENVIAR}</button>
          </div>
        </div>
      </footer>
    `;
  }

  /* ── Cache refs ────────────────────────────────────────────── */
  _refs() {
    const q = id => this.el.querySelector(id);
    this.$messages       = q('#orch-messages');
    this.$textarea       = q('#orch-textarea');
    this.$sendBtn        = q('#orch-send-btn');
    this.$mentionMenu    = q('#orch-mention-menu');
    this.$adjuntar       = q('#orch-adjuntar');
    this.$fileInput      = q('#orch-file-input');
    this.$imgPreview     = q('#orch-image-preview');
    this.$previewImg     = q('#orch-preview-img');
    this.$previewRm      = q('#orch-preview-remove');
    this._pendingImg     = null;
  }

  /* ── Events ────────────────────────────────────────────────── */
  _bindEvents() {
    const ta = this.$textarea;

    ta.addEventListener('input', () => {
      this._autosize();
      this._updateSendBtn();
      this._checkMenuTriggers();
    });

    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        const archivo = this.$mentionMenu.classList.contains('open') && this.$mentionMenu.querySelector('[role="option"]');
        if (archivo) archivo.click(); else this._send();   // choosing a file, not sending yet
        return;
      }
      if (e.key === 'Escape') { this._closeMenus(); return; }
      if ((e.key === 'Tab' || e.key === 'ArrowDown') && this.$mentionMenu.classList.contains('open')) {
        e.preventDefault();
        this.el.querySelector('.orch-float-menu.open .orch-float-menu-item')?.focus();
      }
    });

    // Push-to-talk: the global listener lives in workspace.js (window._orchOnMicHold /
    // _orchOnMicRelease); the panel only reacts through setSphereState.

    this.$sendBtn.addEventListener('click', () => {
      if (this._busy) this.onStop();
      else this._send();
    });

    this.$messages.addEventListener('scroll', () => {
      const c = this.$messages;
      // Hidden pane (dock on another tab → display:none): dimensions are 0 and
      // the math would always say "at the bottom"; ignore to keep the reader's place.
      if (c.clientHeight === 0) return;
      this._userScrolled = (c.scrollTop + c.clientHeight) < (c.scrollHeight - 80);
      if (!this._userScrolled) this._resetUnreadIndicator();
    }, { passive: true });

    this.el.querySelector('#orch-scroll-down')?.addEventListener('click', () => {
      this.$messages.scrollTop = this.$messages.scrollHeight;
      this._resetUnreadIndicator();
    });

    // Float menus: ↑ ↓ between items, Enter/Space picks, Esc back to the textarea.
    const navMenu = (menu, e) => {
      const items = [...menu.querySelectorAll('.orch-float-menu-item:not(.orch-mention-skeleton)')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
        return true;
      }
      if (e.key === 'Escape') { e.preventDefault(); this._closeMenus(); ta.focus(); return true; }
      return false;
    };
    this.$mentionMenu.addEventListener('keydown', e => navMenu(this.$mentionMenu, e));

    // Image attach (button, file picker, drag & drop anywhere on the panel)
    this.$adjuntar.addEventListener('click', (e) => window.ui?.menu?.(this.$adjuntar, [
      { label: _orchT('Una imagen'), icon: 'image', onSelect: () => this.$fileInput?.click() },
      { label: _orchT('Un archivo del proyecto'), icon: 'file', kbd: '@', onSelect: () => { ta.value += '@'; ta.focus(); this._updateSendBtn(); this._checkMenuTriggers(); } },
    ], { lado: 'top', alinear: 'start', teclado: e.detail === 0 }));
    this.$fileInput?.addEventListener('change', e => {
      this._handleImageFile(e.target.files[0]);
      e.target.value = '';   // the same file can be picked again
    });
    this.$previewRm?.addEventListener('click', () => this._clearImage());
    this.el.addEventListener('dragover', e => {
      if (e.dataTransfer.types?.includes('Files')) { e.preventDefault(); this.el.classList.add('drag-over'); }
    });
    this.el.addEventListener('dragleave', e => {
      if (!this.el.contains(e.relatedTarget)) this.el.classList.remove('drag-over');
    });
    this.el.addEventListener('drop', e => {
      e.preventDefault();
      this.el.classList.remove('drag-over');
      const file = [...(e.dataTransfer.files || [])].find(f => f.type.startsWith('image/'));
      if (file) this._handleImageFile(file);
    });

    this.el.querySelector('#orch-btn-new').addEventListener('click', () => this.onNueva());

    // Suggestions and the button of a failed answer (delegated: the thread re-renders)
    this.$messages.addEventListener('click', e => {
      const sug = e.target.closest('[data-q]');
      if (sug) { this.onSend(sug.dataset.q); return; }
      const fix = e.target.closest('[data-accion]');
      if (fix) this.messages.find(m => String(m.id) === fix.dataset.accion)?.accion?.alHacer?.();
    });
    // The empty chat follows what happens in the project (the sidebar's one poll).
    window.addEventListener('jw-agentes-vivos', () => this._pintarSugerencias());

    document.addEventListener('click', e => {
      if (!this.el.contains(e.target)) this._closeMenus();
    }, true);
  }

  /* ── Textarea autosize (1–8 lines) ─────────────────────────── */
  _autosize() {
    const ta = this.$textarea;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 22 * 8 + 4) + 'px';
  }

  _updateSendBtn() {
    if (this._busy) { this.$sendBtn.disabled = false; return; }
    this.$sendBtn.disabled = !this.$textarea.value.trim() && !this._pendingImg;
  }

  // While Jarvis works, send becomes STOP (cancels the query; actions that
  // already started are completed).
  setBusy(busy) {
    this._busy = !!busy;
    this.$sendBtn.classList.toggle('is-stop', this._busy);
    this.$sendBtn.innerHTML = this._busy ? ORCH_PARAR : ORCH_ENVIAR;
    // In Spanish: the i18n engine translates them (and follows the change).
    const t = this._busy ? 'Detener' : 'Enviar';
    this.$sendBtn.setAttribute('aria-label', t);
    this.$sendBtn.setAttribute('data-tip', t);
    if (this._busy) this.$sendBtn.removeAttribute('data-tip-kbd');
    else this.$sendBtn.setAttribute('data-tip-kbd', 'Enter');
    this._updateSendBtn();
  }

  // The live row's text: which context Jarvis got and which file it is reading.
  setTypingStatus(texto) {
    if (!this.$messages) return;
    if (!this.$messages.querySelector('.orch-typing')) this._showTyping();
    const linea = this.$messages.querySelector('.orch-typing .orch-typing-status');
    if (linea) linea.textContent = texto || _orchT('Pensando…');   // the row is data-i18n-skip
  }

  /* ── Menu triggers ─────────────────────────────────────────── */
  _checkMenuTriggers() {
    const val    = this.$textarea.value;
    const pos    = this.$textarea.selectionStart;
    const before = val.slice(0, pos);

    const atMatch = /(?:^|\s)@(\S*)$/.exec(before);
    if (atMatch) this._loadFileMentions(atMatch[1]); else this._closeMenus();
  }

  async _loadFileMentions(query) {
    this.$mentionMenu.innerHTML = `
      <div class="orch-float-menu-item orch-mention-skeleton" aria-hidden="true"><span class="spinner"></span><span>Buscando archivos…</span></div>`;
    this._openMenu(this.$mentionMenu);

    const archivos = await window._orchGetFiles?.(query) ?? [];
    if (!/(?:^|\s)@(\S*)$/.test(this.$textarea.value.slice(0, this.$textarea.selectionStart))) return;   // moved on meanwhile
    this.$mentionMenu.innerHTML = '';
    if (archivos.length === 0) { this._closeMenu(this.$mentionMenu); return; }

    for (const f of archivos) {
      const item = document.createElement('div');
      item.className = 'orch-float-menu-item';
      item.setAttribute('role', 'option');
      item.setAttribute('tabindex', '0');
      item.setAttribute('data-i18n-skip', '');
      const name = f.path.split('/').pop();
      const carpeta = f.path.slice(0, -name.length).replace(/\/$/, '');
      item.innerHTML = `<span>${orchEsc(name)}</span>${carpeta ? `<strong>${orchEsc(carpeta)}</strong>` : ''}`;
      const pick = () => this._pickFile(f.path);
      item.addEventListener('click', pick);
      item.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
      });
      this.$mentionMenu.appendChild(item);
    }
    this._openMenu(this.$mentionMenu);
  }

  _pickFile(path) {
    const ta  = this.$textarea;
    const pos = ta.selectionStart;
    const rep = ta.value.slice(0, pos).replace(/@\S*$/, path + ' ');
    ta.value  = rep + ta.value.slice(pos);
    ta.selectionStart = ta.selectionEnd = rep.length;
    ta.focus();
    this._autosize();
    this._updateSendBtn();
    this._closeMenus();
  }

  _openMenu(menu)  { menu.classList.add('open'); }
  _closeMenu(menu) { menu.classList.remove('open'); }
  _closeMenus()    { this._closeMenu(this.$mentionMenu); }

  /* ── Send ──────────────────────────────────────────────────── */
  _send() {
    if (this._busy) return;
    const text = this.$textarea.value.trim();
    if (!text && !this._pendingImg) return;
    const img = this._pendingImg;
    this._clearImage();
    this.$textarea.value = '';
    this._autosize();
    this._updateSendBtn();
    this._closeMenus();
    this.onSend(text, img?.base64, img?.mediaType);
  }

  /* ── Image attach ──────────────────────────────────────────── */
  _handleImageFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const dataUrl  = e.target.result;
      const [header, data] = dataUrl.split(',');
      const mediaType = header.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
      this._pendingImg = { base64: data, mediaType };
      if (this.$previewImg) this.$previewImg.src = dataUrl;
      this.$imgPreview?.classList.add('on');
      this._updateSendBtn();
      this.$textarea.focus();
    };
    reader.readAsDataURL(file);
  }

  _clearImage() {
    this._pendingImg = null;
    if (this.$previewImg) this.$previewImg.src = '';
    this.$imgPreview?.classList.remove('on');
    this._updateSendBtn();
  }

  /* ══════════════════════════════════════════════════════════
     PUBLIC API
  ══════════════════════════════════════════════════════════ */

  setSphereState(state) {
    this.sphereState = state;
    this._updateSphere(state);
    if (state === 'processing' || state === 'responding') this._showTyping();
    else this._hideTyping();
    const composer = this.el.querySelector('.orch-composer');
    if (state === 'listening') composer?.setAttribute('data-recording', 'true');
    else composer?.removeAttribute('data-recording');
  }

  // Live row at the end of the thread (idempotent).
  _showTyping() {
    if (!this.$messages) return;
    if (this.$messages.querySelector('.orch-typing')) return;
    this.$messages.querySelector('.orch-empty')?.remove();
    const el = document.createElement('div');
    el.className = 'orch-typing';
    el.setAttribute('role', 'status');
    el.innerHTML = `<span class="spinner"></span><span class="orch-typing-status" data-i18n-skip>${orchEsc(_orchT('Pensando…'))}</span>`;
    this.$messages.appendChild(el);
    this._syncConv();
    if (!this._userScrolled) {
      requestAnimationFrame(() => { this.$messages.scrollTop = this.$messages.scrollHeight; });
    }
  }
  _hideTyping() {
    const fila = this.$messages?.querySelector('.orch-typing');
    fila?.remove();
    if (fila && this._isHeroState()) this._renderMessages();   // a dictation that sent nothing
    this._syncConv();
  }

  addMessage(msg) {
    if (msg.role === 'jarvis') this._hideTyping();
    const enHero = !!this.$messages.querySelector('.orch-empty');
    this.messages.push(msg);
    if (enHero) this._renderMessages();
    else this._appendMessage(msg);
    // The live row always stays last.
    const typing = this.$messages.querySelector('.orch-typing');
    if (typing) this.$messages.appendChild(typing);
    this._syncConv();
    if (!this._userScrolled) {
      requestAnimationFrame(() => { this.$messages.scrollTop = this.$messages.scrollHeight; });
    } else {
      this._unreadCount++;
      this._renderUnreadIndicator();
    }
  }

  // Updates a message ALREADY rendered (by id): the streaming reveals the answer
  // piece by piece without re-creating the row. `extras`: {error, accion}.
  updateMessage(id, content, extras) {
    const m = this.messages.find(x => x.id === id);
    if (m) Object.assign(m, { content }, extras);
    const art = this.$messages?.querySelector(`article[data-id="${CSS.escape(String(id))}"]`);
    if (art) {
      if (extras && m) { art.classList.toggle('error', !!m.error); art.innerHTML = this._buildMsgHTML(m); }
      else { const body = art.querySelector('.orch-msg-body'); if (body) body.innerHTML = window.JarvisMarkdown.html(content); }
    }
    if (!this._userScrolled) {
      requestAnimationFrame(() => { this.$messages.scrollTop = this.$messages.scrollHeight; });
    }
  }

  _renderUnreadIndicator() {
    const btn = this.el.querySelector('#orch-scroll-down');
    if (!btn) return;
    if (this._unreadCount > 0) {
      const lbl = btn.querySelector('.orch-scroll-down-count');
      // The word goes through i18n (a "{n} nuevo" template would match any «X nuevo»).
      if (lbl) lbl.textContent = `${this._unreadCount} ${_orchT(this._unreadCount === 1 ? 'nuevo' : 'nuevos')}`;
      btn.hidden = false;
    } else {
      btn.hidden = true;
    }
  }
  _resetUnreadIndicator() {
    this._unreadCount = 0;
    this._renderUnreadIndicator();
  }

  setMessages(msgs) {
    this.messages = [...msgs];
    this._renderMessages();
  }

  clearMessages() {
    this.messages = [];
    this._renderMessages();
  }

  /* ══════════════════════════════════════════════════════════
     PRIVATE RENDER
  ══════════════════════════════════════════════════════════ */

  // data-state on .orch-panel; the placeholder says it is listening (the live text
  // appears in the box itself).
  _updateSphere(state) {
    this.el.dataset.state = state;
    if (this.$textarea) this.$textarea.placeholder = state === 'listening' ? 'Te estoy escuchando…' : 'Pedile algo a Jarvis';
  }

  // data-conv on .orch-panel: '1' with a conversation, '0' on the empty state.
  _syncConv() {
    const activo = !this._isHeroState() || !!this.$messages?.querySelector('.orch-typing');
    this.el.dataset.conv = activo ? '1' : '0';
  }

  _isHeroState() { return this.messages.length === 0; }

  _renderMessages() {
    this.$messages.innerHTML = '';
    this._syncConv();
    if (this._isHeroState()) {
      const empty = document.createElement('div');
      empty.className = 'orch-empty';
      empty.innerHTML = `
        <p class="orch-empty-d">Pedile trabajo en tus palabras: abre las terminales que hagan falta, les reparte las tareas y te cuenta cómo van.</p>
        <div class="orch-sugs" role="group" aria-label="Sugerencias" data-i18n-skip></div>`;
      this.$messages.appendChild(empty);
      this._pintarSugerencias(true);
      return;
    }
    this.messages.forEach(m => this._appendMessage(m));
    requestAnimationFrame(() => { this.$messages.scrollTop = this.$messages.scrollHeight; });
  }

  // Three suggestions from the project's state. The count of changed files is asked for
  // once per empty chat; the terminals come from the sidebar's poll.
  _pintarSugerencias(pedirCambios) {
    const box = this.$messages?.querySelector('.orch-sugs');
    if (!box) return;
    const pid = window.JarvisShell?.proyecto?.();
    if (pedirCambios) {
      this._cambios = 0;
      if (pid) fetch(`/api/projects/${encodeURIComponent(pid)}/review/conteo`).then(r => (r.ok ? r.json() : null))
        .then(d => { this._cambios = d?.n || 0; this._pintarSugerencias(); }).catch(() => {});
    }
    const terminales = (window.JarvisSidebar?.agentes?.() || []).filter(a => String(a.project_id) === String(pid));
    const html = window.JarvisChatPure.sugerencias({ terminales, cambios: this._cambios }).map(s => {
      const t = orchEsc(_orchT(s.plantilla).replace('{x}', () => s.x));
      return `<button class="row orch-sug" type="button" data-q="${t}">${_orchIc(s.icono)}<span class="row__title">${t}</span></button>`;
    }).join('');
    if (box._html !== html) box.innerHTML = box._html = html;
  }

  _appendMessage(msg) {
    const art = document.createElement('article');
    const jarvis = msg.role === 'jarvis';
    art.className = 'orch-msg' + (msg.error ? ' error' : '');
    art.dataset.id   = msg.id ?? '';
    art.dataset.role = jarvis ? 'jarvis' : 'user';
    // Author + content translated here: the i18n observer can't split
    // "Author: text" (one attribute) and the body is a no-translate zone.
    const cont = jarvis ? _orchT(msg.content) : msg.content;
    art.setAttribute('aria-label', `${_orchT(jarvis ? 'Jarvis' : 'Vos')}: ${cont}`);
    art.innerHTML = this._buildMsgHTML(msg);
    this.$messages.appendChild(art);
  }

  _buildMsgHTML(msg) {
    // The person's text goes as typed; Jarvis writes Markdown.
    const cuerpo = msg.role === 'jarvis' ? window.JarvisMarkdown.html(msg.content) : orchEsc(msg.content).replace(/\n/g, '<br>');
    const accion = msg.accion ? `<button class="btn btn--sm orch-accion" type="button" data-accion="${orchEsc(msg.id)}">${orchEsc(_orchT(msg.accion.texto))}</button>` : '';
    return `<div class="orch-msg-body${msg.role === 'jarvis' ? ' md' : ''}" data-i18n-skip>${cuerpo}</div>${accion}`;
  }
}

/* ══════════════════════════════════════════════════════════════
   Wiring with workspace.js: mounts on #orch-panel, exposes window.jarvisPanel
══════════════════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  const container = document.getElementById('orch-panel');
  if (!container) return;

  // Starts on the empty state; workspace.js loads the real thread with setMessages().
  const panel = new OrchestratorPanel(container, {
    messages:    [],
    sphereState: 'idle',
    onSend(text, imagenBase64, mediaType) { window._orchOnSend?.(text, imagenBase64, mediaType); },
    onStop() { window._orchOnStop?.(); },
    onNueva() { window._orchOnNueva?.(); },
  });

  window.jarvisPanel = panel;
});
