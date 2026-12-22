# sections/review/ — «Cambios» (panel tab)

The changed files grouped by who wrote them, each diff right under its file, comments on lines, and discarding with undo. It does NOT commit: that is the title bar's button (`sections/publicar/`).

- `review.js` (DOM) · `review-pure.js` (unified diff → numbered lines, who gets each comment). Global: `JarvisReview` = `init`, `onProjectChanged`, `mostrarEnPane`, `verArchivo(path)`.
- **No poll of its own:** `JarvisPublicar.alCambiar` hands the project's state every 10 s; the list is read again only when its `huella` (fingerprint of the changed files) moves. A repaint touches only what changed: open diffs, the comment being written and the keyboard stay.
- **Endpoints** (`routers/review.py`): `GET /review` (groups `ag<terminal>` · `otros` · `pr:<branch>` · `gen`; `tambien` = others who wrote there; `secreto` = by its name it holds keys) · `GET /review/diff?path=` (`protegido` = its content isn't shown) · `POST /review/comentar` · `/ignorar` (a new file → `.gitignore`) · `/revert` · `/deshacer` · `/olvidar`.
- **Comments** stay in `localStorage` `jarvis.cambios.notas.<pid>` until they are delivered: to the author of each file by default. The server refuses, with the reason, when that CLI isn't at its prompt.
- **Discarding copies the tree first** (`core/descartes.py`, 7 days); without a copy nothing is discarded.
- **Who wrote what:** live ownership (`agent_live`, expires in 10 min) plus `core/autoria`, which remembers it for 14 days, so a finished terminal keeps its group. A block of Jarvis in an instruction file isn't a change of the person (`protocolo_proyecto.es_de_jarvis`).
- One column of line numbers under 480 px (container query).
