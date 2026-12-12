# sections/orchestrator/ — the «Jarvis» dock chat

UI of the orchestrator chat (thread, live state, composer). The **logic** for
sending, recording and TTS lives in the shell (`workspace.js`) via callbacks
`window._orchOn*`.

- **Files:** `orchestrator.js`, `orchestrator.css`
- **Served at:** `/static/sections/orchestrator/`
- **Public global:** `window.jarvisPanel` (the panel instance). The shell drives it
  directly: `addMessage(msg)` · `setMessages(msgs)` · `updateMessage(id, content)`
  (token streaming) · `clearMessages()` · `setSphereState(idle|listening|processing|responding)`
  · `setBusy(bool)` (send ⇄ stop → `onStop`) · `setTypingStatus(text)` (the live row's
  text: context received, file being read) · `$textarea` (partial STT is written there).
- **Consumes from the shell:** `window._orchOnSend`, `_orchOnStop`, `_orchGetFiles`,
  `_orchOnHeaderAction('new-thread')` (defined in `workspace.js`).

## Look (redesign 2026-12, ade-diseno §8.6 — same recipe as the Agentes chat)
- **Header** (40 px): «Jarvis» 13/600 · the state (nothing idle; `dot--info` +
  «Escuchando»; spinner + «Pensando»/«Respondiendo») · one icon button «Nueva conversación»
  (same as `/clear`). No orb, no `⋯` menu.
- **Thread**: user turns are neutral bubbles on the right (`--ob-active`, radius 12,
  14/22, max 85%); Jarvis is plain text 14/22 with inline `code`. Quick replies are
  `.btn--sm`. No avatars, author lines, times or day dividers. The live row is a
  `.spinner` + the `setTypingStatus` text, always last.
- **Empty state** (`.orch-empty`): «Jarvis» 16/600, one line of description and three
  suggestion `.row`s (→ `onQuickReply`). While listening it shows «Te estoy escuchando…»
  + the live transcript (read from `$textarea` in an rAF that stops itself); while
  processing «Pensando…».
- **The welcome greeting is NOT a turn**: `workspace.js` injects «¿Qué hacemos, señor?»
  as a message (`setMessages` / `nuevaConversacion`). `_isWelcomeMsg()` (id `welcome-*`
  or that exact text in Spanish or its CURRENT dictionary English — never a hardcoded
  English copy, it goes stale) makes a chat with only it render as the empty state, and
  it is never drawn inside a real thread.
- **Follow-up of its own agents**: `task_event` carries `origen`; for `'jarvis'` (launched
  or re-tasked from this chat) `workspace.js` adds one Jarvis line per closure —
  «{n} terminó su tarea.» / «{n} se trabó: {m}» / «{n} tuvo un error: {m}» — and badges
  the tab. Terminals the person opened stay out of the chat (Inbox/Activity cover them).
- **`/` menu**: `/clear` = new thread; `/status` is SENT on pick (no second Enter).
- **Mentioned files**: the message goes as written — the orchestrator reads files
  itself (Read/Glob/Grep, cwd = the project). The browser does NOT paste file
  contents into the prompt any more (it used to add up to 15 KB per message).
- **Composer**: one box (`--ob-bg-2`, 1 px `--ob-line-2`, radius 12; focus-within
  `--ob-line-3`; recording → `--ob-info` border). Textarea 14/22, 1–8 lines; toolbar
  row: attach · @ file · / command (`.btn-icon--sm` with `data-tip`) and a 28 px
  circular INK send (stop square while busy). `@` and `/` open `.orch-float-menu`
  (menu look, ↑ ↓ / Enter / Esc).
- **Width**: `.orch-panel` is a container; ≥ 640 px (wide dock or maximized) the thread
  and the composer become a centered 720 px column.
- **Removed — don't bring back**: starfield/constellation canvas, orb + halo/vignette/
  grain, serif greeting, «Red de agentes» eyebrow, liquid-glass pills, gradients, glow,
  breathing animations, the day divider, the telemetry row and composer hints.
- **i18n**: chrome is written in Spanish and translated by `shared/i18n-dict.js` (the
  engine observes the DOM). Message bodies carry `data-i18n-skip`; Jarvis' own texts
  are translated by `workspace.js` before `addMessage`.

## Verification
QA with `?qa=1`: open the Jarvis dock tab (empty state), inject turns through
`window.jarvisPanel.addMessage(...)`, `setSphereState('processing')`,
`setTypingStatus('…')`, maximize the dock. Bump `?v=N` of `orchestrator.js`/`.css` in
`shell/workspace.html`.
