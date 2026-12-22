# frontend/ — what you need to know here

Vanilla HTML/CSS/JS, no build. Each section's JS, CSS and tests live together in `sections/<name>/`, with an `AGENTS.md` when there is something to know. Read [`shared/DESIGN.md`](shared/DESIGN.md) before you style anything.

## Map
```
shell/    workspace.html  the page        workspace.js  start, changing project; the only file that knows every section
          eventos.js  JarvisEventos: live channel, what each WS message does     estados.js  JarvisEstados: how every terminal is
          teclas.js  JarvisTeclas: shortcuts     controles.js  JarvisControls: keys the person can change     barra.js  title bar
          modo.js  JarvisShell: project ⇄ agent, URLs ?id= / ?agente=     paleta.js  Ctrl+K     voz*.js  dictation
          foco-hover.js  FocoHover: the mouse points
shared/   tokens.css base.css controls.css  design system     ui.js  icons, toast, menu, popover, dialog     tip.js  tooltips
          i18n.js i18n-dict.js  ES⇄EN     cargar.js  loading on first use     markdown.js  safe Markdown     themes.js escala.js
          notify.js sonido-fin.js  notices     nombre-terminal.js ruta-corta.js abrir-rapido.js cli-instalar.js  helpers
sections/ sidebar (the list) · terminals · composer (entry box, Chat) · panel (right panel, updater) · review (Cambios) · publicar
          files + editor (Archivos) · browser · orchestrator (Jarvis tab) · servicios (Ejecutar) · agentes · settings (Ajustes) · memory · proyecto-nuevo
vendor/   xterm.js 5.3 + addons, Hanken Grotesk, JetBrains Mono, each with its license
```

## The screen
- **Title bar**: `barra.js` paints project / branch; `#jw-servicios` and `#jw-publicar` are painted by their sections. **List** (248 px; folds to 44 with Ctrl+Shift+B, by itself under 800 px or when the open panel leaves the middle under 700). **Middle**: terminals, or an agent (the project stays alive underneath). **Panel** (closed by default): Cambios · Archivos · Navegador · Jarvis; a file opens inside it.
- Ajustes and the project's memory are views under the title bar (`JarvisPagina`), one at a time.
- Parts talk through one global each and window events (`jw-estados`, `jw-proyectos`, `jw-modo`, `jw-panel`…); never reach into another section's internals. Changing project doesn't reload the page: `workspace.js` calls `onProjectChanged(id)` on each.

## Hard rules
- **States come from ONE place**: `JarvisEstados` (`de(id)`, `filas()`, event `jw-estados`; marks `espera` · `error` · `trabajando` · `fin` · ''). It reads `GET /api/agentes` every 4 s plus the WS event `terminal_estado`. Never add a poll per terminal; a hidden tab polls nothing.
- **Next to a live terminal** nothing blurs, and nothing animates its width or height: each step reflows every xterm. A panel opens at its final size; whoever changes sizes calls `TerminalLayout.relayoutAll()`.
- **Focus**: resting the mouse on a terminal makes it the target of dictation at once and of the keyboard after 200 ms, but doesn't select it (owner's rule). Focus is never taken from something you write in; typing in another terminal gives 800 ms of grace. After an action the keyboard goes back somewhere useful: `JarvisTarjetas.enfocar()`.
- **A new shortcut** is a row of `TABLA` in `teclas.js` (Ajustes lists that table) and must work with a terminal focused: letters a shell uses (Ctrl+B, C, D, E, J, L, R, T, W…) stay theirs. All stand down while a dialog is open.
- **One entry box** for telling an AI anything: `JarvisComposer`. What is typed for a terminal goes through its endpoints (`/api/terminals/{id}/conversacion/…`), never as raw keys. The Jarvis chat gets file paths, not contents.
- **Files open one way**: `JarvisAbrirArchivo(path, line, col)`.
- **Zoom**: the app scale is `zoom` on `<html>`, and `vh`/`vw` ignore it. Use `var(--jw-vh)` / `var(--jw-vw)`, and container queries for what depends on width.
- The microphone and the speech model are touched only when the voice key or a mic button is pressed.

## Serving and loading
- `/static` is versioned by CONTENT (`core/estaticos.py`): write plain `/static/x.js` in `workspace.html`; the server adds `?v=<hash>`.
- What the first paint doesn't need goes in a group of the `#jw-carga` block and loads with `JarvisCargar('group')` (`@other` = load that one first). `puente()` right below leaves a stand-in, so callers don't change: a method called from outside its group must be in it (`cargar.test.js` checks), and a group's CSS can't hold rules others need.
- `localStorage`: every read and write in try/catch, keys `jarvis.<thing>[.<projectId>]`, and tolerate old values.

## Text (ES ⇄ EN)
Write Spanish in the code and its English in `shared/i18n-dict.js`. In English the engine translates text nodes, `placeholder`, `aria-label`, `title` and `data-tip`, matched whole.
- Dynamic text is a template with the same markers on both sides: `"hace {t}": "{t} ago"`.
- It never sees terminals, `document.title`, notifications, canvas or `[data-i18n-skip]` (put that on anything the person or an AI wrote): there use `JarvisI18n.t('frase {x}').replace('{x}', () => v)` (a function: `v` may contain `$&`).

## Checking your work
Pure logic goes in UMD modules (`module.exports` or a `_pure` object) with a Node suite in `__tests__/`. Then look at it: dark and light, 1440 and 1100 px, Spanish and English (skill `qa-browser-jarvis`).
