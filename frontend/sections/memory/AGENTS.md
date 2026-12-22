# sections/memory/ — «Memoria del proyecto» (inside Settings)

A list of notes and the note: read, write, correct, delete, search. The notes are
`.jarvis/memory/*.md`; agents write them too.

- `memory.js` (DOM) — `window.JarvisMemory` = `init`, `onProjectChanged`, `montar(el, {projectId})`,
  `desmontar()`, `tecla(e) → bool` (Settings forwards every key), `abrir()`. An unsaved draft
  survives leaving the page.
- `memory-meta.js` (pure) — `partir/armar` keep the frontmatter out of the editor and intact on
  disk; search, dates, links. Text is rendered by `shared/markdown.js`.
- Endpoints: `GET/POST /api/projects/{id}/memory`, `GET/PUT/DELETE …/memory/{slug}`.
- Gone, don't bring back: the graph, categories and health panels, tags in the composer. The
  linter (`core/memoria_lint.py`) still archives lessons nobody confirmed, on its own.
