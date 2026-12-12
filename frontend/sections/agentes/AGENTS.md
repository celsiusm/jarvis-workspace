# sections/agentes/ — persistent Agents (Grok Bot look)

The Agents view (`window.JarvisAgentes`) has NO frame of its own: the shell
(`shell/workspace.js`, `window.JarvisShell`) owns the sidebar row list, the URL
(`?agente=<id>`), the breadcrumb and the dock frame, and gives the section two
hosts. The section paints ONLY inside them (plus floating menus, popovers and
dialogs): never `#jw-strip`, `#jw-bar`, terminal cards or the dock frame.
Backend: `plotspace/routers/agentes.py` (`/api/bots`), `routers/rutinas.py`
(`/api/rutinas`, `/api/correo`), `routers/agentes_computadora.py`
(`/api/computadora`, receipts, delegations) and `plotspace/core/agentes*.py`.

- **API for the shell:** `montar(hostMain, hostDock)` (once; falls back to
  `#jw-agente-main`/`#jw-agente-dock` on the first `abrir()`), `abrir(id)`,
  `cerrar()`, `estaAbierto()`, `actual()` (last opened id), `nuevo()` (the «Nuevo
  agente» dialog), `evento(d)` + `TIPOS_WS` (workspace.js forwards those WS types),
  `agentes()` (cached list, decorated with `necesita` / `aviso` / `proxima_rutina`
  so `P.animo()` sees «Acción necesaria», watcher notices and upcoming routines).
  It fires `window` event `jw-agentes` `{tipo, agente_id}` when a row's state may
  have changed (list, read, needs, notice). To open another agent it calls
  `JarvisShell.abrirAgente(id)` (or `abrir(id)` without a shell); the details
  toggle uses `JarvisShell.dock(open?)`; settings update `JarvisShell.breadcrumb()`.
- **Files:**
  - `agentes-avatar.js` — **pure UMD**: the avatar SVG (`svg(agente, {size, animo, quieto})`),
    12 soft shapes + antenna × 12 identity colors. Like Grok Bot the avatar IS the
    state but stays still: it only moves while working (`animo 'trabajando'`),
    a «!» badge when it needs you (`esperando`), a dot when a watcher brought
    something (`aviso`).
  - `agentes-pure.js` — **pure UMD**: mood (`animo`, `necesita`), row preview/chip,
    transcript items (`items()`: bubbles, time separators, folded steps, requests,
    `rol 'rutina'` markers, `aviso` cards by `meta.tipo` — `TARJETAS`), routine
    hint (`pistaRutina`), relative time, approval card content (+ `terceros`,
    `vence()`), mail/page/action-needed/delegation card content, safe markdown.
  - `agentes-rutinas-pure.js` — **pure UMD**: the «Cuándo corre» editor
    (`cronDe`/`presetDe`), form ⇄ POST body (`formDe`/`cuerpo`), hits in one line,
    run duration, «Silenciar 1 h» storage.
  - `agentes.js` — the chat (main host) and the details (dock host), the settings
    page, the model chooser, «Nuevo agente», WS events.
  - `agentes-rutinas.js` (`window.JarvisAgentesRutinas`) — «Rutinas»/«Vigilancias»
    groups, the routine sheet with live preview (`POST /api/rutinas/vista-previa`),
    history/hits, the mail-connection wizard and list, «Próximas», the
    «Creó una rutina» card.
  - `agentes-compu.js` (`window.JarvisAgentesCompu`) — the «Computadora» group,
    the live view (a large dialog: tabs, take/hand back control, source switch
    navegador ⇄ escritorio ⇄ tu pantalla), receipts and delegations.
  - `agentes.css` — everything above with design-system tokens only
    (`shared/DESIGN.md`); the only own values are radii (`--agv-r-*`). Your bubbles
    and the send button use the agent color mixed 70/30 with `--ob-bg-terminal`.
  - `__tests__/agentes.test.js`, `__tests__/agentes-rutinas.test.js` — Node tests.
- **Chat order & queue:** `P.items(mensajes, ahora, t, { ocultar: colaIds })` orders by `meta.tras`
  (where a queued entry STARTED) and hides what is still queued — the queue strip shows it. Stop hands
  unsent text back to the composer (`agente_cola.devolver`). Only the last 80 messages come with the
  agent; scrolling near the top pages back with `?antes=` keeping the view (`_masViejos`).
- **Waiting on you:** approvals, «Acción necesaria» and an acting tool waiting for the control you took
  (`espera_control`, from `agente_estado.control`: live row «Espera que le devuelvas…» + «Devolver el
  control»). Approvals go through `P.nuevaAprobacion` / `P.finAprobacion` on `agente_aprobacion[_fin]`
  (the list AND the `pendientes` count, on the open chat and its row) and repaint the header avatar
  (`_pintarAvatarTope`), the send button and the dock — never patch `aprobaciones` alone. Cards of category
  `automatizacion` (routines / asking another agent in a turn a mail, page or webhook triggered) have
  their own titles in `P.tarjeta`. A schedule runs at most every `R.MIN_MINUTOS` (5): `cuerpo()` and the
  server preview say why. The model list (`_cargarModelos`) lasts 10 min, is refetched on `jw-modelos` (⚙ → Modelos
  connected/removed a company) and polls while OpenCode is still listing (`error: 'cargando'`).
- **Rules:** a pending approval card is never repainted (it would eat the click);
  user/agent text always under `data-i18n-skip` and through `P.esc`/`P.md`; new
  texts go to `shared/i18n-dict.js`; step titles are born on the server and
  translated with `t()`. Ctrl+Enter = allow the oldest card once; «/» focuses the
  composer; Esc leaves the settings page. Watcher hits play `JarvisSonido.probar
  ('VIGILANCIA')` (tone in `shared/sonido-fin.js`) when sound is on.
- **Verification:** the two Node suites + `python -m pytest plotspace/tests/test_agentes*.py
  plotspace/tests/test_rutinas*.py -q`. Browser QA on a sandbox server with
  `JARVIS_AGENTES_CLAUDE=<fake claude>`: until the shell mounts the hosts, inject
  `#jw-agente-main` + `#jw-agente-dock` and call `JarvisAgentes.montar(...)` then `abrir(id)`.
