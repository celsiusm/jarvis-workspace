# sections/agentes/ — persistent Agents, each with its own computer

The centre is the conversation; the right panel is what the agent has. The section has NO frame of its own: `shell/modo.js` owns the URL (`?agente=<id>`) and gives it two hosts (main and panel); the sidebar paints the rows. Backend: `routers/agentes.py` (`/api/bots`, WS `/ws/bots/{id}/pantalla`), `routers/rutinas.py`, `routers/agentes_computadora.py`, `core/agentes*.py`.

- **API for the shell:** `montar(hostMain, hostDock)`, `abrir(id)`, `cerrar()`, `estaAbierto()`, `actual()`, `nuevo()` (the dialog), `evento(d)` + `TIPOS_WS`, `agentes()` (cached list), `caja()` (its text field, for dictation; null in the settings). Fires `jw-agentes` `{tipo, agente_id}` when a row changes. The sidebar asks `JarvisAgentesPure.estado(a)` (`espera` · `error` · `trabajando` · `fin` · ''), the same names as terminals, and `previa(a)` (last message, no Markdown).
- **Files**
  - `agentes.js` — state, hosts, header, entry box, queue, panel, WS events.
  - `agentes-chat.js` — paints the transcript by turns, with the look of `sections/composer/conversacion.css` and `JarvisConversacion.persona / ia`. Only what changed is repainted.
  - `agentes-modelos.js` — the model menu of the entry box, and what to say when there is no Claude.
  - `agentes-ajustes.js` — settings (each field saves on change or on leaving it) and «Nuevo agente».
  - `agentes-compu.js` — the live screen, control, receipts, delegated tasks.
  - `agentes-rutinas.js` + `-pure.js` — «Automatizaciones»: rows, one dialog for the five triggers (code and API say `rutina`), history, mail connection.
  - `agentes-pure.js` — no DOM: row state, transcript items and turns, `fraseDePasos` (what it did, in a sentence), `pregunta` (an approval for the box), mouse and keyboard of the screen.
  - `agentes-avatar.js` — one still shape, 8 colours (same list as `COLORES` in `core/agentes.py`). `agentes-plantillas.js` — the starting points; a `[gap]` is what the person still writes.
- **Entry box** is `JarvisComposer` (place `agente.<id>`). An approval REPLACES it (`caja.preguntar`), in «Chat» and in «Computadora»; it is asked once per id, never repainted. `sin_aislar` says why it asks although the person chose «No pregunta»: then «Siempre» is not offered.
- **Order and queue:** `P.items(mensajes, ahora, t, { ocultar: colaIds })` orders by `meta.tras` (where a queued entry STARTED) and hides what is still queued. Stop keeps what was written and hands unsent text back to the box (`agente_cola.devolver`). Only the last 80 messages come with the agent (`?antes=` pages back).
- **Control of the computer:** the first click on the screen (or Enter) takes it, «Devolver» gives it back, and so does leaving the agent, with a notice. Meanwhile the agent's acting tools wait (`espera_control`).
- **Live screen protocol:** JSON for state (`control`, `estado`, `nav`, `necesita`, `dialogo`, `portapapeles`, `bajada`, `err`) and binary frames = 16-byte little-endian header (`'J1', x, y, w, h, W, H, 0`) + JPEG of ONLY what changed. The client acknowledges each with `{"t":"ok"}` (2 in flight at most) and paints them in order. Closed socket or hidden tab = the server captures nothing. Don't add polling.
- **Keyboard on the screen:** a hidden textarea receives it, so dead keys, ñ, AltGr and IMEs arrive as finished text; the rest go as keys. Paste comes from the `paste` event, copy comes back as `portapapeles`.
- **Automations:** «Probar ahora» on a new one creates it switched off and runs it once. A skipped run says so and why. Cards («needs you») close themselves when solved: `resolver_avisos` in `core/agentes_computadora.py`.
- **Cost:** a working agent moves only its spinner. No animated avatars, no timers that repaint the page.
- **Errors of the CLI** are turned into words by `agentes_flujo.error_claro`; the raw text stays under «Ver el error original».
- **Text:** what the person or the agent wrote goes under `data-i18n-skip` and through `P.esc` or `.md`; step titles are born on the server in Spanish and go through `t()`.
- **Verify:** the Node suites here + `pytest plotspace/tests/test_agentes*.py test_rutinas*.py test_vigilancias.py`. In a browser use a sandbox server; `JARVIS_AGENTES_CLAUDE=<fake claude>` spends no quota.
