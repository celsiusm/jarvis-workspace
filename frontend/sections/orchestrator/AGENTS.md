# sections/orchestrator/ — the «Jarvis» chat in the dock

UI only: sending, voice and errors live in `shell/workspace.js` (`window._orchOnSend / _orchOnStop /
_orchOnNueva / _orchGetFiles`), which drives `window.jarvisPanel`: `addMessage` · `setMessages` ·
`updateMessage(id, text, {error, accion})` · `clearMessages` · `setBusy` · `setTypingStatus` ·
`setSphereState`.

- `orchestrator-pure.js` — `sugerencias({terminales, cambios})`: three things worth asking given
  the project's state; `remedio(codigo)`: the engine's error code → the button that fixes it
  (connect an account · install Claude Code · retry).
- Jarvis' text is Markdown through `shared/markdown.js` (escapes first); the person's text is
  plain. Message bodies are `data-i18n-skip`: the shell translates its own texts first.
- Composer: «Adjuntar» (an image · a project file, same as `@`) and send/stop. Enter with the `@`
  list open picks the file. Mentioned files are NOT pasted into the prompt.
- An empty chat is one line + the suggestions; there is no greeting message.
- Agents launched from here report back with one line per closure (`task_event`, `origen: 'jarvis'`).
- Gone, don't bring back: `/` commands, quick replies, header title, avatars, orb.
