# sections/panel/ — the panel on the right, and updates

- `panel.js` (`JarvisDock`) — tabs `review` · `files` · `preview` · `jarvis` (Cambios · Archivos · Navegador · Jarvis). Closed by default; open or not, tab and widths are remembered per project (`jarvis.dock.<what>.<pid>`). Contents live in `workspace.html` and are shown or hidden, never rebuilt.
  - Two widths: the normal one, and the wide one while a file or a page is open. Who opens it says so: `JarvisDock.pedirLugar('archivo', true)`, and `false` when it closes. CSS keeps the terminals at 340 px or more.
  - It fires `jw-panel` {abierto, amplio, max, ancho} BEFORE it is measured, so the list folds in the same step. Never animate its width.
  - A terminal somebody asks for is always seen: `JarvisDock.dejarVer()`. With an agent on screen the panel shows `#jw-agente-dock`.
  - The inline script after the panel in `workspace.html` repeats these keys, so it is born open: change both.
- `updater.js` (`JarvisUpdater`, group `novedades`) — the update row at the foot of the list, the news, the wait while the server restarts, and the notice when it goes down by itself. Two sources: a commit since the server started (a restart applies it) and commits still to download. The news are the subjects of the `feat:` `fix:` `perf:` commits, as they are.
- `launcher-state.js` — pure: how many terminals fit, which folder dialog to use.
