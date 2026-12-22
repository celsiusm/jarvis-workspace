# sections/settings/ — «Ajustes»

A view under the title bar (`pagina.js`, `JarvisPagina`; the project's memory uses it too). `JarvisSettings.open(page?, row?)`.

- `secciones.js` (pure) — the five pages (`general` · `avisos` · `atajos` · `cuentas` · `agentes`), where old ids land (`VIEJAS`) and what the search and Ctrl+K find (`FILAS`). A new row = one line there + the same `data-key` in the page.
- `settings.js` — the frame, General, Avisos y voz, Atajos. `piezas` = the row builders the other files use.
- `cuentas.js` + `uso-cuentas.js` — the person's subscriptions: whose, how much is used, connecting, what to do at the limit. `modelos.js` — «Otros modelos», for the Agents. `computadora.js` — what the Agents may use and what this machine lacks. `groq-setup.js` — `JarvisGroqSetup.abrir()`, the optional Groq key: dictation is local by default.

## Rules
- Atajos lists `JarvisTeclas.lista()`: never write a shortcut by hand here. The «Cambiar» buttons ARE `.set-keybind[data-id]` (restore: `.set-keybind-reset`): the capture in `shell/controles.js` finds them by class.
- A row says what its name doesn't, or nothing. No row for what a good default covers.
- A key leaves the browser once, when saved; the server only returns its last four characters.
- «Usar» switches the CLI's account FOR REAL: mock `/api/cuentas*` when you test.
- Loops (accounts) run only while the page is open. Texts go through `_t()`; on `jarvis:lang` it repaints itself.
- Esc closes the view unless something above it owns the key (dialog, menu, capture, text in the search).
