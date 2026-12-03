# sections/review/ — Review (dock tab)

Uncommitted changes grouped by agent, the diff of the selected file, and a commit of an
explicit selection (never `git add -A`).

- **Files:** `review.js` (DOM), `review.css`, `review-grupos.js` (pure: artifacts group,
  `+N −M` text, the group checkbox state — Node tests in `__tests__/`).
- **Public global:** `window.JarvisReview` = `init(pid)`, `onProjectChanged(pid)`,
  `mostrarEnPane()` (dock `onTabShown('review')`), `verArchivo(path)`.
- **Endpoints:** `GET /api/projects/{id}/review` + `/review/by-agent` (12 s poll while
  visible and the commit message is empty), `/review/file?path=` (Monaco diff; text
  fallback), `POST /review/commit` (with `agente` when the selection is one agent's →
  hunk commit), `/review/revert` (confirm + Undo toast → `/review/deshacer`), `/review/pr`.
- **Look (2026-12):** header «Cambios» + counts (`+`/`−` are the only color) · branch +
  last commit line · filter `.input--sm` · groups with a native `.check` (indeterminate on
  a partial selection) · 28 px file rows (status letter, mono path, stat, open-in-editor
  `.btn-icon--sm` on hover) · commit bar: message, discard icon, ink «Commit (n)». The
  «updated N s ago» text lives in the refresh button's tooltip. Rows are keyboard
  reachable (↑ ↓, Space selects, Enter opens the diff). Below 560 px (container query)
  list and diff stack.
- Strings use the file's `_L(es, en)` helper (no dictionary entries needed); the
  router's user-facing errors go through `idioma_ui.L()`.
- **Grouping by agent** (`routers/review.py`): live owners from agent_live (the
  anti-collision lock, 10 min TTL) **plus** the first writer of every other file from the
  provenance ledger, active terminals only (`duenos_con_libro`) — a FINISHED agent keeps
  its group. Both are in memory: after a server restart everything is «Sin atribuir»
  until agents write again. A new folder is one porcelain row («web/»); when an owner
  wrote inside it, it is listed file by file (`expandir_carpetas_untracked`) and
  `_untracked()` knows both granularities (commit / discard of `web/index.html` work).
  Those files are only in `/by-agent`: `_statDe` takes their status and `+N −M` from
  there (`JarvisReviewGrupos.statDeEntrada`).
- Paths shown right-aligned (`direction: rtl` ellipsis) get `&lrm;` on BOTH ends — a trailing `/` of an
  untracked folder otherwise jumps to the front («/.jarvis»).
- A commit git refuses (hook, no `user.name/email`) unstages what the Review staged; the no-identity case
  returns one sentence with the two `git config` commands (`review._error_commit`).
