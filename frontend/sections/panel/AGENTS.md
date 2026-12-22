# sections/panel/ — right dock + updater

- `panel.js` — `window.JarvisDock`: tabs `preview · review · files · jarvis` («Navegador · Cambios ·
  Archivos · Jarvis»), splitter, maximize, badges. ONE width for every tab, remembered per project
  (`jarvis.dock.width.<pid>`) and per maximized terminal; nobody resized it → `anchoDefecto` (420,
  down to 360 in a small window; min 300). Tab names become icons + tooltips when they don't fit
  (container query in `panel.css`). `revealTab` opens a tab without remembering it. In agent mode
  the dock shows `#jw-agente-dock`. The pre-paint script in `workspace.html` repeats the defaults.
- `updater.js` — `JarvisUpdater`: the row at the foot of the sidebar («Actualización lista» = a local
  commit → restart; «Actualización disponible» = the upstream is ahead → download + restart), the
  news dialog (commit subjects as they are), the wait, and the float shown when the server goes down
  by itself. `buscarYAvisar()` = look now and say the result. Dialogs use the shared `.dialog`.
- `strip.js` — pure: the sidebar rail (automatic under 720 px).
- `launcher-state.js` — pure helpers shared by «Nueva terminal» and «Nuevo proyecto».

Never animate the dock's width (xterm). Tests: `__tests__/*.test.js`.
