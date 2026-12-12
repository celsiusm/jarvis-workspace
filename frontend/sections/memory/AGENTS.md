# sections/memory/ — the shared project memory (UI)

The human's window onto `.jarvis/memory/` (agents write the files; see the protocol in
each project's CLAUDE.md). Since 2026-12 it renders **inside Settings → Memoria**, not as
an overlay.

- **Files:** `memory.js` (DOM), `memory.css`, `memory-meta.js` (pure: categories, state
  filter, links/backlinks, health marks, relative dates, the mini markdown — Node tests in
  `__tests__/`).
- **Public global:** `window.JarvisMemory` = `init(pid)`, `onProjectChanged(pid)`,
  `montar(el, {projectId})`, `desmontar()`, `tecla(e) → bool` (Settings forwards keys),
  `abrir()` (compat: opens Settings → Memoria).
- **Layout:** list pane (search `/`, «Nueva memoria» `N`, a state filter menu, the linter's
  health summary — «N de M sin problemas» + one toggle per problem kind that filters the
  list — and `.row--2l` rows grouped by category) · reader pane (path bar with copy-link /
  delete / Editar, title, meta line, tags, rendered markdown, «Enlaza a» / «Citada por»).
  Editor = markdown source + live preview (Ctrl S saves, Esc cancels); composer = title,
  tags, content + preview (Ctrl ↵ creates). Below 720 px one pane at a time.
- **Orphans are information, not a problem** (`INFORMATIVOS` / `esProblema` in
  memory-meta.js): the protocol asks for ONE short note, never for links, so an orphan
  doesn't dent «N de M sin problemas», paints no warning dot and its chip count is
  neutral (`.mem-prob--info`); the chip still filters them.
- **Composer category**: a «Categoría» menu (Automática by default = inferred from the
  tags by the backend); `POST …/memory` takes `categoria` when it's a valid id.
- **Categories are the PROJECT's**: `GET …/memory` returns `categorias` ([{id, nombre}]);
  `memory.js` passes them to `JarvisMemoryMeta.fijarCategorias()` and the list grouping
  and the menu use `categorias()`. The built-in `CATEGORIAS` is only the fallback for a
  server that doesn't send the field.
- **Keys:** ↑ ↓ / j k move, E edits, N new, `/` search, Esc cancels an edit (else Settings closes).
- **Endpoints:** `GET/POST /api/projects/{id}/memory`, `GET/PUT/DELETE …/memory/{slug}`,
  `GET …/memory/salud`.
- **Removed (2026-12) — don't bring back:** the full-screen overlay, the force graph
  (`memory-graph.js`), the Live swarm map (`live-state.js`, `/api/projects/{id}/live`
  lost its last UI caller), the Resumen dashboard, the recall feed (`/memory/uso`) and the
  altimeter, category hues/constellations. The swarm's live state is in the sidebar and
  `jv estado`.
