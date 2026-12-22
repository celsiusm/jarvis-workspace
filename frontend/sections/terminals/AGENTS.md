# sections/terminals/ — the terminals

xterm.js is a mirror of a tmux session that lives in the server: closing the page, or a tile, never ends the program.

- **A tile** (`terminal-tarjeta.js`, `JarvisTarjetas`): its header (logo · name · what it is doing · its state · «Terminal | Chat» · ⋯ · close), which one is current, rename, hide, close with «Deshacer». How it is comes from `JarvisEstados` and nowhere else.
- **Where they go**: `terminal-vista.js` (`JarvisVista`, «Todas | Una»; tabs can be reordered) and `terminal-layout.js` (`TerminalLayout`). Automatic by default: as few rows as it takes for every tile to be readable. What the person arranged is kept; when it would leave a tile unusable a temporary arrangement shows, never saved. A hidden tile is `display:none` and keeps its size.
- **One terminal** (`terminal.js`): `crearTerminal`, `desconectarTerminal`, `reconectarTerminal`, `refitTerminal`. One file per job around it; its header lists them.
- **A new one**: `quick-picker.js` (`QuickPicker`, the dialog and its box) and `arranque.js` (the same box in the empty project), both on `sections/composer/`. The task travels in `POST …/terminals/batch` (`tarea`, `adjuntos`, or `reanudar` for an earlier conversation) and the SERVER hands it over when the CLI is ready (WS `terminal_tarea`). In a plain shell it is typed, without Enter.

## Rules
- **Size**: only `refitTerminal(id, force)`, never `term.resize()` nor a size sent to tmux by hand: both have to agree (minimum 20 × 5: a tiny tile cuts its content), in device pixels and with the app's own zoom. Every resize makes a CLI draw itself again: one per change, none while something is dragged (`TerminalLayout.setInteracting`).
- **Input** goes through `inst.escribir(text)` (it waits for the socket), never `ws.send`. The whole screen again is `inst.resembrar()`: reset and refresh together, or it shows twice.
- **The mouse** is the program's if it asked for it (Claude Code, vim, htop): it selects and copies by itself (OSC 52). With Shift, or in a shell, the selection is xterm's. It is asked on every event (`terminal-raton.js`, on internals of the vendored xterm 5.3).
- **xterm never answers the CLI's questions** («what terminal are you?», cursor, colours): tmux already did, and a second answer arrives as typed text (`terminal-consultas.js`).
- **Paste** with `TerminalPapel.pegar(id, text)`: marks only when the program asked for them, or a password prompt gets them as keys. Text wins over a picture; a file is uploaded and its PATH is pasted; `\x16` (the CLI reads the clipboard itself) only if the upload fails.
- **Ctrl+C** copies and clears the selection, so the next one interrupts.
- **Output**: the page acknowledges what xterm has read (`{type:'ack'}`) and the server stops reading past its limit: xterm drops data beyond 50 MB, and that breaks the screen for good.
- **Canvas**: `resize()` erases it and the browser may paint seconds later: `TerminalRender.pintarYa` in the same task. No WebGL: a page has about 16 contexts and the oldest go black.
- **Local echo** only in a shell: a CLI redraws from where it believes the cursor is.
- The Chat lives in `.terminal-chat`, a SIBLING of the terminal over the same box; inside it, the terminal's paste and wheel listeners would take its events.
- Colours: only the `--term-*` tokens. A tile showing a dark terminal wears `.tone-dark`; one showing its Chat doesn't.
- **Find** reads what xterm keeps: a CLI at full screen (Claude Code) has no history there, so it says so and offers the Chat.
- Next to a canvas: no blur, gradient or glow, and no animated width.
- Another window may own a terminal's size (one owner at a time): `terminal-avisos.js` covers all of them with one message.

## Keys (`localStorage`)
`jarvis.terminal.vista.<id>` · `jarvis.terminales.vista.<pid>` · `jarvis.terminales.activa.<pid>` · `jarvis.terminals.layout.<pid>` · `jarvis.nueva.ia` · `jarvis.vista.nueva` · `jarvis.terminal.clara` (light terminals).

## Verify
The Node suites here, and `plotspace/tests/e2e/bateria_terminales.py` on your own server (its header says how). By hand: open, move, resize, close and undo; Chat and back; two projects. `terminalesXterm` (id → `{ term, … }`) reads the buffer. With a real CLI at full screen, look for a blank or doubled screen after each resize.
