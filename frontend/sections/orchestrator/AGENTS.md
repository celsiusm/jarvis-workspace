# sections/orchestrator/ — the «Jarvis» chat (panel tab)

The person says what has to be done; Jarvis splits it among the project's terminals and opens the ones it needs.

- `transporte.js` (`JarvisChat`, loads with the page) — the conversation without its look: one per project in `localStorage` `jarvis.chat.<pid>`, what waits its turn, and the question on its way. `ver()` → `{ pid, hilo, cola, turno, vivo, linea }`; window event `jw-jarvis` when it changes.
- `orchestrator.js` (`JarvisChatVista`, group `jarvis`) — paints it with the entry box and the look of `sections/composer/`. `orchestrator-pure.js` — `sugerencias(terminales)`: three things worth asking now; `remedio(code)`: an error code of `core/orq_cli.py` → the button that fixes it.

## Rules
- **The answer lives in the server** (`core/orq_turno.py`), not in the request: `POST /api/orchestrator/chat-stream` starts it with an id chosen here, `GET …/chat-stream/{pid}/{turno}` follows it from the beginning after a reload or a cut, `POST …/parar` stops it. Never resend a question to recover an answer: it could open the terminals twice.
- What is sent while it works waits its turn and can be taken back. «Nueva conversación» can be undone.
- Attachments and `@` files travel as PATHS, never contents.
- Its text is Markdown through `shared/markdown.js`; message bodies are `data-i18n-skip`.
- The terminals it opened report back with one line each (WS `task_event` with `origen: 'jarvis'`).
- Gone, don't bring back: quick replies, a greeting message, avatars, the orb.
