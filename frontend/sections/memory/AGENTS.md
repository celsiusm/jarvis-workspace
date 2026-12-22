# sections/memory/ — «Memoria del proyecto»

What the AIs know about this project: a list of notes and the open one, to read, correct, write or delete. It opens from the project's menu (`JarvisMemory.abrir()`), as a view of its own (`settings/pagina.js`). The notes are `.jarvis/memory/*.md`; agents write them too.

- `memory.js` (DOM) · `memory-meta.js` (pure): `partir` / `armar` keep the frontmatter out of the editor and intact on disk. A note needs none: `# Title` and a sentence are enough.
- An unsaved draft survives closing the view.
- Endpoints: `GET/POST /api/projects/{id}/memory`, `GET/PUT/DELETE …/memory/{slug}`. The server rebuilds `INDEX.md`; nobody edits it.
- Gone, don't bring back: the graph, categories and health panels, tags in the editor.
