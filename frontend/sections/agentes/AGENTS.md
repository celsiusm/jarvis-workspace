# sections/agentes/ — persistent Agents, each with its own computer

The Agents view (`window.JarvisAgentes`) has NO frame of its own: the shell
(`shell/workspace.js`, `window.JarvisShell`) owns the sidebar rows, the URL
(`?agente=<id>`), the breadcrumb and the dock frame, and gives the section two hosts
(`#jw-agente-main`, `#jw-agente-dock`). The section paints ONLY inside them, plus floats.
Backend: `routers/agentes.py` (`/api/bots`, WS `/ws/bots/{id}/pantalla`), `routers/rutinas.py`,
`routers/agentes_computadora.py`, `core/agentes*.py`.

- **API for the shell:** `montar(hostMain, hostDock)`, `abrir(id)`, `cerrar()`, `estaAbierto()`,
  `actual()`, `nuevo()` (the dialog), `evento(d)` + `TIPOS_WS`, `agentes()` (cached list, decorated
  with `necesita`/`aviso`/`proxima_rutina`). Fires `jw-agentes` `{tipo, agente_id}` when a row changes.
- **Main host:** header (who · «Chat | Computadora» · model) + a grid with the transcript, the live
  screen and the composer. `.agv[data-vista="chat|pc"]` (localStorage `jarvis.ag.vista`) picks the
  layout; from 1100 px of CONTAINER width the chat stays next to the screen. Never a dialog.
- **Dock host:** who it is, Automatizaciones, Computadora, what it remembers — plain sections and rows.
- **Files**
  - `agentes-avatar.js` — pure: 6 soft shapes × 10 colors offered (`FORMAS`/`COLORES`, same lists as
    `core/agentes.py`; older shapes still draw, violet/pink map to blue/red). Moves only while working.
  - `agentes-pure.js` — pure: mood, row preview, transcript items, `fraseDePasos` (what it did as one
    sentence), `etiquetaVivo` (what it is doing), `fraseCompu` (the screen's status line), `tarjeta`
    (approval card), `puntoEnPantalla` / `queHaceLaTecla` (mouse and keyboard), markdown.
  - `agentes-plantillas.js` — pure: the examples of «¿De qué se ocupa?». Each fills instructions,
    what it can touch, permissions and its schedule. A `[gap]` is what the person still writes.
  - `agentes-compu.js` (`JarvisAgentesCompu`) — the live screen, taking control, receipts, delegations.
  - `agentes-rutinas.js` + `-pure.js` (`JarvisAgentesRutinas`) — «Automatizaciones»: one list and one
    dialog for the four triggers (code and API still say `rutina`), history, mail connection.
  - `agentes.js` — everything else: chat, dock, settings page, «Nuevo agente», WS events.
- **The live screen protocol:** JSON for state (`control`, `estado`, `nav`, `necesita`, `dialogo`,
  `portapapeles`, `bajada`, `err`) and binary frames = 16-byte little-endian header
  (`'J1', x, y, w, h, W, H, 0`) + JPEG of ONLY what changed. The client acknowledges each with
  `{"t":"ok"}` (2 in flight at most: a slow client gets fewer, merged frames) and paints them in order
  (decoding is async). Closed socket or hidden tab = the server captures nothing. Don't add polling.
- **Keyboard:** a hidden textarea receives it, so dead keys, ñ, AltGr and IMEs arrive as finished text;
  the rest go as keys. Paste comes from the `paste` event, copy comes back as `portapapeles`.
- **Chat order & queue:** `P.items(mensajes, ahora, t, { ocultar: colaIds })` orders by `meta.tras` (where
  a queued entry STARTED) and hides what is still queued. Stop hands unsent text back to the composer
  (`agente_cola.devolver`). Only the last 80 messages come with the agent (`?antes=` pages back).
- **Waiting on you:** approvals, «Acción necesaria» and a tool waiting for the control you took
  (`espera_control`). Approvals go through `P.nuevaAprobacion` / `P.finAprobacion`, never by patching
  `aprobaciones`; a pending card is never repainted (it would eat the click). `sin_aislar` says why
  it asks although the person chose «No pregunta» — then «Siempre» is not offered.
- **Rules:** user/agent text under `data-i18n-skip` and through `P.esc`/`P.md`; step titles are born on
  the server in Spanish and go through `t()`. Ctrl+Enter = allow once; «/» = composer; Esc = leave settings.
- **Verify:** the Node suites here + `pytest plotspace/tests/test_agentes*.py test_rutinas*.py`. In a
  browser use a sandbox server; `JARVIS_AGENTES_CLAUDE=<fake claude>` spends no quota.
