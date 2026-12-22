# sections/publicar/ — «Guardar» and «Publicar»

From the changed files to a version, and to GitHub. For somebody who barely knows git: say what will happen, never a git command. **Guardar** = a version on this computer (no GitHub remote); **Publicar** = to GitHub; **Subir** = push what was already saved.

- `publicar.js` (loads with the page) — the state, the title bar's `#jw-publicar`, actions without a dialog, `opciones()` (menu items about GitHub). `publicar-dialogo.js` — the dialog: what goes in, the message, where to → its progress; «Nueva versión»; what can go wrong. `publicar-pr.js` — the pull request popover. `publicar-pure.js` — what the bar shows, destinations, the sentence, the branch name.
- **State:** `GET /publicar/estado` every 10 s while visible (local, no network) is THE poll of the title bar and of «Cambios»: subscribe with `JarvisPublicar.alCambiar(cb)`, don't add another. GitHub is asked (`POST /publicar/refrescar`) when a project opens and every 10 min; `GET /publicar/pr/{n}` only while its checks run.
- **One button for it in the title bar**, with an edge and no fill (the fill is for the send button of the Chat and for this dialog), and only when there is something to save or push.
- **A publish is a server job** (`POST /publicar` → `GET /publicar/trabajo`): the dialog can be closed; «Reintentar» goes on from the failed step. `error.accion` decides the way out: `identidad` · `traer` · `conectar` · `instalar_gh` · `pr` · `sacar` · `nombre`.
- The message comes written and is the person's: nothing is added to it. `slugRama` must match `core/publicar.slug_rama` (same cases in both tests).
- A pull request is built without switching branches: other terminals are working in that folder.
