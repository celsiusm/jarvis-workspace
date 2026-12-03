// JARVIS — OrchestratorPanel: the «Jarvis» chat in the dock (redesign 2026-12,
// ade-diseno §8.6). A plain thread: the user's turns as neutral bubbles on the
// right, Jarvis as plain text, a live row (spinner + what it is doing) while it
// works, and one composer box (attach · @ file · / command · send/stop).
// UI only: sending, voice and TTS live in shell/workspace.js, which drives the
// instance through window.jarvisPanel (addMessage / setMessages /
// updateMessage / clearMessages / setSphereState / setBusy / setTypingStatus)
// and receives the user's actions through window._orchOn* callbacks.

/* ── Icons (1.5 stroke, currentColor) ─────────────────────────── */
const _orchSvg = (d, n = 16, extra = '') =>
  `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`;
const ORCH_SVG = {
  nuevo:   _orchSvg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
  attach:  _orchSvg('<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>'),
  mention: _orchSvg('<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94"/>'),
  slash:   _orchSvg('<path d="M9 18 15 6"/>'),
  send:    _orchSvg('<path d="M12 19V5"/><path d="m5 12 7-7 7 7"/>', 16, ' stroke-width="2"'),
  stop:    '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
  down:    _orchSvg('<path d="m6 9 6 6 6-6"/>', 14),
  x:       _orchSvg('<path d="M6 6l12 12M18 6L6 18"/>', 14),
  estado:  _orchSvg('<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>'),
  claude:  _orchSvg('<path d="M4 17l6-5-6-5M12 19h8"/>'),
  mas:     _orchSvg('<path d="M12 5v14M5 12h14"/>'),
  spark:   _orchSvg('<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z"/>'),
};

// Icon of a suggestion / quick reply from its label (no changes needed in the caller).
function orchChipIcon(label) {
  const l = (label || '').toLowerCase();
  if (l.includes('estado') || l.includes('status')) return ORCH_SVG.estado;
  if (l.includes('claude') || l.includes('terminal')) return ORCH_SVG.claude;
  if (l.startsWith('+') || l.includes('nueva') || l.includes('nuevo') || l.includes('new')) return ORCH_SVG.mas;
  return ORCH_SVG.spark;
}

/* ── Escape HTML ──────────────────────────────────────────────── */
function orchEsc(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ── Inline markdown (code, em) — escapes FIRST ───────────────── */
function orchParseContent(text) {
  return orchEsc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br>');
}

const _orchT = (s) => (window.JarvisI18n?.t ? window.JarvisI18n.t(s) : s);

// The three suggestions of the empty chat (sent as a message on click).
const ORCH_SUGERENCIAS = ['Ver estado', 'Lanzar Claude Code', 'Nueva terminal'];

/* ══════════════════════════════════════════════════════════════
   OrchestratorPanel
   options: { messages, sphereState, onSend, onStop, onQuickReply, onHeaderAction }
══════════════════════════════════════════════════════════════ */
class OrchestratorPanel {
  constructor(el, opts = {}) {
    this.el              = el;
    this.messages        = opts.messages        || [];
    this.sphereState     = opts.sphereState     || 'idle';
    this.onSend          = opts.onSend          || (() => {});
    this.onStop          = opts.onStop          || (() => {});
    this.onQuickReply    = opts.onQuickReply    || (() => {});
    this.onHeaderAction  = opts.onHeaderAction  || (() => {});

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
      <header class="orch-header">
        <span class="orch-title">Jarvis</span>
        <span class="orch-state" id="orch-state" aria-live="polite"></span>
        <button class="btn-icon btn-icon--sm orch-nuevo" id="orch-btn-new" type="button"
                data-tip="Nueva conversación" aria-label="Nueva conversación">${ORCH_SVG.nuevo}</button>
      </header>

      <div class="orch-messages-wrap">
        <main class="orch-messages" id="orch-messages" role="log" aria-label="Conversación" aria-live="polite" tabindex="0"></main>
        <!-- New messages while scrolled up: click → jump to the end. -->
        <button class="btn btn--sm orch-scroll-down" id="orch-scroll-down" type="button" hidden aria-label="Ir al último mensaje">
          ${ORCH_SVG.down}<span class="orch-scroll-down-count">0 nuevos</span>
        </button>
      </div>

      <footer class="orch-composer">
        <div class="orch-float-menu" id="orch-mention-menu" role="listbox" aria-label="Archivos del proyecto"></div>
        <div class="orch-float-menu" id="orch-slash-menu" role="listbox" aria-label="Comandos disponibles">
          <div class="orch-float-menu-item" role="option" tabindex="0" data-val="clear">
            <span>Limpiar el chat</span><strong>/clear</strong>
          </div>
          <div class="orch-float-menu-item" role="option" tabindex="0" data-val="status">
            <span>Ver el estado del workspace</span><strong>/status</strong>
          </div>
        </div>

        <div class="orch-input-box">
          <div class="orch-image-preview" id="orch-image-preview">
            <img id="orch-preview-img" alt="Imagen adjunta">
            <button class="btn-icon btn-icon--sm orch-preview-remove" id="orch-preview-remove" type="button"
                    data-tip="Quitar imagen" aria-label="Quitar imagen">${ORCH_SVG.x}</button>
          </div>
          <textarea id="orch-textarea" class="orch-textarea" placeholder="Pedile algo a Jarvis" rows="1"
                    aria-label="Mensaje para Jarvis" autocomplete="off" spellcheck="true"></textarea>
          <div class="orch-input-bar">
            <button class="btn-icon btn-icon--sm" id="orch-icon-attach" type="button" data-tip="Adjuntar imagen" data-tip-side="top"
                    aria-label="Adjuntar imagen">${ORCH_SVG.attach}</button>
            <input type="file" id="orch-file-input" accept="image/*" hidden aria-hidden="true">
            <button class="btn-icon btn-icon--sm" id="orch-icon-mention" type="button" data-tip="Mencionar un archivo" data-tip-kbd="@"
                    data-tip-side="top" aria-label="Mencionar un archivo">${ORCH_SVG.mention}</button>
            <button class="btn-icon btn-icon--sm" id="orch-icon-slash" type="button" data-tip="Comandos" data-tip-kbd="/"
                    data-tip-side="top" aria-label="Comandos">${ORCH_SVG.slash}</button>
            <span class="orch-input-sp"></span>
            <button class="orch-send-btn" id="orch-send-btn" type="button" disabled
                    data-tip="Enviar" data-tip-kbd="Enter" data-tip-side="top" aria-label="Enviar">${ORCH_SVG.send}</button>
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
    this.$slashMenu      = q('#orch-slash-menu');
    this.$state          = q('#orch-state');
    this.$iconAttach     = q('#orch-icon-attach');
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
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this._send(); return; }
      if (e.key === 'Escape') { this._closeMenus(); return; }
      if ((e.key === 'Tab' || e.key === 'ArrowDown') && (this.$mentionMenu.classList.contains('open') || this.$slashMenu.classList.contains('open'))) {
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
    this.$slashMenu.querySelectorAll('.orch-float-menu-item').forEach(item => {
      item.addEventListener('click',   () => this._pickSlash(item.dataset.val));
      item.addEventListener('keydown', e => {
        if (navMenu(this.$slashMenu, e)) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this._pickSlash(item.dataset.val); }
      });
    });
    this.$mentionMenu.addEventListener('keydown', e => navMenu(this.$mentionMenu, e));

    // Image attach (button, file picker, drag & drop anywhere on the panel)
    this.$iconAttach?.addEventListener('click', () => this.$fileInput?.click());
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

    this.el.querySelector('#orch-icon-mention')?.addEventListener('click', () => {
      ta.value += '@'; ta.focus(); this._checkMenuTriggers();
    });
    this.el.querySelector('#orch-icon-slash')?.addEventListener('click', () => {
      if (!ta.value.trim()) { ta.value = '/'; ta.focus(); this._checkMenuTriggers(); }
    });
    this.el.querySelector('#orch-btn-new')?.addEventListener('click', () => this.onHeaderAction('new-thread'));

    // Suggestions / quick replies (delegated: the thread is re-rendered often)
    this.$messages.addEventListener('click', e => {
      const b = e.target.closest('[data-q]');
      if (b && this.$messages.contains(b)) this.onQuickReply(b.dataset.q);
    });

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
    this.$sendBtn.innerHTML = this._busy ? ORCH_SVG.stop : ORCH_SVG.send;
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

    const atMatch = /@(\w*)$/.exec(before);
    if (atMatch) {
      this._closeMenu(this.$slashMenu);
      this._loadFileMentions(atMatch[1]);
    } else if (/^\/\w*$/.test(before.trimStart())) {
      this._openMenu(this.$slashMenu);
      this._closeMenu(this.$mentionMenu);
    } else {
      this._closeMenus();
    }
  }

  async _loadFileMentions(query) {
    this.$mentionMenu.innerHTML = `
      <div class="orch-float-menu-item orch-mention-skeleton" aria-hidden="true"><span class="spinner"></span><span>Buscando archivos…</span></div>`;
    this._openMenu(this.$mentionMenu);

    const archivos = await window._orchGetFiles?.(query) ?? [];
    this.$mentionMenu.innerHTML = '';
    if (archivos.length === 0) { this._closeMenu(this.$mentionMenu); return; }

    for (const f of archivos) {
      const item = document.createElement('div');
      item.className = 'orch-float-menu-item';
      item.setAttribute('role', 'option');
      item.setAttribute('tabindex', '0');
      item.setAttribute('data-i18n-skip', '');
      const name = f.path.split('/').pop();
      item.innerHTML = `<span>${orchEsc(name)}</span><strong>${orchEsc(f.path)}</strong>`;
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
    const rep = ta.value.slice(0, pos).replace(/@\w*$/, path + ' ');
    ta.value  = rep + ta.value.slice(pos);
    ta.selectionStart = ta.selectionEnd = rep.length;
    ta.focus();
    this._autosize();
    this._updateSendBtn();
    this._closeMenus();
  }

  _openMenu(menu)  { menu.classList.add('open'); }
  _closeMenu(menu) { menu.classList.remove('open'); }
  _closeMenus()    { this._closeMenu(this.$mentionMenu); this._closeMenu(this.$slashMenu); }

  _pickSlash(val) {
    this._closeMenus();
    if (val === 'clear') {
      this.$textarea.value = '';
      this._autosize();
      this._updateSendBtn();
      this.onHeaderAction('new-thread');
      return;
    }
    // The rest go to Jarvis as the message. They take no arguments, so picking
    // one sends it (it used to be typed into the box and wait for another Enter).
    this.$textarea.value = `/${val}`;
    this._send();
    this.$textarea.focus();
  }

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
    // The live row shows only once there is a conversation; in the empty
    // state the empty state itself switches to «Pensando…».
    const heroUp = !!this.$messages?.querySelector('.orch-empty');
    if ((state === 'processing' || state === 'responding') && !heroUp) this._showTyping();
    else this._hideTyping();
    this._updateHeroVoice(state);
    const composer = this.el.querySelector('.orch-composer');
    if (composer) {
      if (state === 'listening') composer.setAttribute('data-recording', 'true');
      else composer.removeAttribute('data-recording');
    }
  }

  // Empty state ⇄ voice: while Jarvis listens, the description becomes
  // «Te estoy escuchando…» + the live transcript (read from the textarea,
  // where workspace.js writes the partial STT); while processing, «Pensando…».
  _updateHeroVoice(state) {
    const empty = this.$messages?.querySelector('.orch-empty');
    if (!empty) { this._stopTranscriptEcho(); return; }
    const label = empty.querySelector('.orch-voice-label');
    const tr    = empty.querySelector('.orch-voice-transcript');
    if (state === 'listening') {
      empty.dataset.voice = 'listening';
      if (label) label.textContent = 'Te estoy escuchando…';
      this._startTranscriptEcho(tr);
    } else if (state === 'processing' || state === 'responding') {
      empty.dataset.voice = 'thinking';
      if (label) label.textContent = 'Pensando…';
      this._stopTranscriptEcho();
      if (tr) tr.textContent = (this.$textarea?.value || '').trim();
    } else {
      delete empty.dataset.voice;
      this._stopTranscriptEcho();
      if (tr) tr.textContent = '';
    }
  }

  _startTranscriptEcho(tr) {
    this._stopTranscriptEcho();
    if (!tr) return;
    const tick = () => {
      if (!tr.isConnected) { this._stopTranscriptEcho(); return; }
      tr.textContent = (this.$textarea?.value || '').trim();
      this._echoRaf = requestAnimationFrame(tick);
    };
    tick();
  }
  _stopTranscriptEcho() {
    if (this._echoRaf) cancelAnimationFrame(this._echoRaf);
    this._echoRaf = null;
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
    this.$messages?.querySelector('.orch-typing')?.remove();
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

  // Updates the content of a message ALREADY rendered (by id) — the
  // orchestrator's streaming reveals the answer token by token without
  // re-creating the row.
  updateMessage(id, content) {
    const m = this.messages.find(x => x.id === id);
    if (m) m.content = content;
    const art = this.$messages?.querySelector(`article[data-id="${CSS.escape(String(id))}"]`);
    if (art) {
      const body = art.querySelector('.orch-msg-body');
      if (body) body.innerHTML = orchParseContent(content);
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

  // State in the header: nothing when idle, «Escuchando» (info dot) or a
  // spinner + «Pensando» / «Respondiendo». data-state stays on .orch-panel.
  _updateSphere(state) {
    this.el.dataset.state = state;
    const st = this.$state || this.el.querySelector('#orch-state');
    if (!st) return;
    const txt = { listening: 'Escuchando', processing: 'Pensando', responding: 'Respondiendo' }[state];
    st.innerHTML = !txt ? ''
      : `${state === 'listening' ? '<span class="dot dot--info"></span>' : '<span class="spinner"></span>'}<span>${orchEsc(txt)}</span>`;
  }

  // data-conv on .orch-panel: '1' with a conversation, '0' on the empty state.
  _syncConv() {
    const activo = !this._isHeroState() || !!this.$messages?.querySelector('.orch-typing');
    this.el.dataset.conv = activo ? '1' : '0';
  }

  // workspace.js injects the welcome greeting as a MESSAGE (setMessages /
  // nuevaConversacion). A chat with only that greeting renders as the EMPTY
  // STATE until a real user turn arrives.
  _isWelcomeMsg(m) {
    if (!m || m.role !== 'jarvis') return false;
    if (String(m.id || '').startsWith('welcome')) return true;
    const c = (m.content || '').trim().replace(/\s+/g, ' ');
    // Compared with the dictionary's CURRENT English: the hardcoded «What shall we
    // build, sir?» went stale and «Nueva conversación» drew the greeting inside
    // the thread, above the first turn (E2E 2026-12).
    return c === '¿Qué hacemos, señor?' || c === _orchT('¿Qué hacemos, señor?');
  }
  _isHeroState() {
    if (this.messages.length === 0) return true;
    return this.messages.length === 1 && this._isWelcomeMsg(this.messages[0]);
  }

  _renderMessages() {
    this.$messages.innerHTML = '';
    this._syncConv();

    if (this._isHeroState()) {
      const empty = document.createElement('div');
      empty.className = 'orch-empty';
      empty.innerHTML = `
        <p class="orch-empty-t">Jarvis</p>
        <p class="orch-empty-d orch-greet-sub">Pedile algo con la voz o escribiendo: coordina los agentes de este proyecto y les reparte el trabajo.</p>
        <div class="orch-voice" aria-hidden="true">
          <p class="orch-voice-label">Te estoy escuchando…</p>
          <p class="orch-voice-transcript" data-i18n-skip></p>
        </div>
        <div class="orch-sugs" role="group" aria-label="Sugerencias">
          ${ORCH_SUGERENCIAS.map(s => `
            <button class="row orch-sug" type="button" data-q="${orchEsc(s)}">${orchChipIcon(s)}<span class="row__title">${orchEsc(s)}</span></button>`).join('')}
        </div>`;
      this.$messages.appendChild(empty);
      this._updateHeroVoice(this.sphereState);
      return;
    }

    this.messages.forEach(m => this._appendMessage(m));
    requestAnimationFrame(() => { this.$messages.scrollTop = this.$messages.scrollHeight; });
  }

  _appendMessage(msg) {
    // The welcome greeting is the empty state, not a turn: once the
    // conversation starts it isn't repeated at the top of the thread.
    if (this._isWelcomeMsg(msg)) return;
    const art = document.createElement('article');
    const jarvis = msg.role === 'jarvis';
    art.className = 'orch-msg';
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
    const replies = (msg.quickReplies?.length)
      ? `<div class="orch-quick-replies" role="group" aria-label="Respuestas rápidas">
           ${msg.quickReplies.map(r => `
             <button class="btn btn--sm orch-chip" type="button" data-q="${orchEsc(r)}">${orchChipIcon(r)}<span>${orchEsc(r)}</span></button>`).join('')}
         </div>`
      : '';
    return `<div class="orch-msg-body" data-i18n-skip>${orchParseContent(msg.content)}</div>${replies}`;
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
    onQuickReply(text) { window._orchOnSend?.(text); },
    onStop() { window._orchOnStop?.(); },
    onHeaderAction(action) { window._orchOnHeaderAction?.(action); },   // 'new-thread'
  });

  window.jarvisPanel = panel;
});
