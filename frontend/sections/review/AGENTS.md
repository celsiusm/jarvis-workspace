# sections/review/ — «Cambios» (dock tab)

The changed files grouped by the agent that wrote them, each diff right under its file,
comments on lines, and discarding with undo. It does NOT commit: «Publicar» opens the
dialog of `sections/publicar/`.

- **Files:** `review.js` (DOM), `review.css`, `review-pure.js` (unified diff → numbered lines, who
  gets each comment — Node tests in `__tests__/`).
- **Public global:** `window.JarvisReview` = `init(pid)`, `onProjectChanged(pid)` (it also moves
  `JarvisPublicar`), `mostrarEnPane()`, `verArchivo(path)`.
- **No poll of its own:** `JarvisPublicar.alCambiar` hands the state every 10 s; the list is read
  again only when its `huella` (mtime+size of every changed file) moves. A repaint keeps the open
  diffs, the comment being written and the focus.
- **Endpoints** (`routers/review.py`): `GET /review` (groups `ag<tid>` · `otros` · `pr:<branch>` ·
  `gen`; +N −M; `tambien` = other agents that wrote there; `secreto` = by its name it holds keys) ·
  `GET /review/diff?path=` (one file; `protegido` for secrets) · `POST /review/comentar` ·
  `/review/ignorar` (a new file → `.gitignore`) · `/review/revert` + `/review/deshacer`.
- **Comments** live in localStorage `jarvis.cambios.notas.<pid>` until they are delivered: to the
  author of each file by default. The server refuses (with the reason) when that CLI isn't at its
  input prompt; nothing is lost then.
- One line-number column under 480 px (container query), old + new above it.
- **Who wrote what** (`routers/review.py`): live owners from agent_live (the anti-collision lock,
  10 min TTL) plus the first writer of every other file from the provenance ledger and
  `core/autoria`, active terminals only: a FINISHED agent keeps its group.
