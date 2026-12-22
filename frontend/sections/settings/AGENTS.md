# sections/settings/ — Configuración

A full-screen PAGE over the workspace (sidebar «Configuración», Ctrl+, or
`JarvisSettings.open(section, row?)`). Seven sections, one concept each.

- `secciones.js` (pure) — which sections exist (`apariencia · avisos · voz · atajos · cuentas ·
  agentes · memoria`), where old ids land (`VIEJAS`: `modelos`, `computadora`, `teclado`,
  `extensiones`…) and `FILAS`, what the search and the command palette find. A new row = one
  line there + its `data-key` in the page.
- `settings.js` — the frame, Apariencia, Avisos, Voz, Atajos. `piezas` = the row builders
  (`.group/.group-row`) the other files use.
- `cuentas.js` — accounts: usage, «Usar», rotation and the linking dialog (4 flows). Loops only
  while the page is open. `uso-cuentas.js` = pure usage math + bars.
- `modelos.js|css` — «Otras compañías»: API keys, local servers, OpenCode. A saved key without
  OpenCode installed says «Falta instalar OpenCode» (`/api/bots/proveedores` → `falta`).
- `computadora.js|css` — «Agentes»: what agents can use on this computer (`data-cmp`).
- `groq-setup.js` — `JarvisGroqSetup.abrir()`, the optional Groq key dialog. Dictation never
  asks for it: the local voice is the default.
- Memoria is rendered by `sections/memory/`.

## Rules
- The «Cambiar» buttons ARE `.set-keybind[data-id]` (restore: `.set-keybind-reset`): the capture
  engine in `workspace.js` finds them by class.
- Pages are painted with `_t()`; on `jarvis:lang` Settings repaints itself.
- Esc closes the page unless something above it owns the key (dialog, menu, capture, search text).
- «Usar» switches the CLI's account FOR REAL: mock `/api/cuentas*` in QA.
- Gone, don't bring back: Extensiones (plugins and skills viewer), voice greeting, sound tones,
  pill options, «Uso» as its own page.
