# sections/publicar/ — from the changed files to GitHub

The top bar's `#jw-publicar`, the «Publicar» and «Nueva versión» dialogs and the pull request
panel. Texts are for someone who barely knows git: say what will happen, never a git command.

- **Files:** `publicar.js` (state + poll + bar + actions without a dialog), `publicar-dialogo.js`
  (form → progress → result; the ways out of an error), `publicar-pr.js` (PR panel, choosing an
  agent), `publicar-pure.js` (what the bar shows, destinations, the sentence, the branch name —
  Node-tested), `publicar.css` (pb- bar, eager) · `publicar-dialogo.css` (pbd- dialog · pbp- panel).
- **State:** `GET /publicar/estado` every 10 s while visible (local, no network) → window event
  `jw-cambios` {pid, estado}. GitHub is asked (`POST /publicar/refrescar`) when a project opens and
  every 10 min; `GET /publicar/pr/{n}` every 20 s only while its checks run.
- **One blue button:** with «Cambios» open, its own Publicar is primary and the bar's isn't.
- **A publish is a server job** (`POST /publicar` → `GET /publicar/trabajo`): the dialog can be
  closed; «Reintentar» goes on from the failed step. `error.accion` decides the button: identidad ·
  traer · conectar · instalar_gh · pr · sacar · nombre.
- `slugRama` must match `core/publicar.slug_rama` (same test cases on both sides).
- localStorage: `jarvis.publicar.destino.<pid>`. The unsent form is kept in memory per project.
