# Jarvis design system

Who uses it: one person (or a small team) in long sessions with several AIs at once, who looks away and comes back wanting a quick answer: who needs me, what ended, what changed. They may know nothing about git or code.

A workbench: regions that touch, separated by one line. The terminals are the subject; everything around them stays quiet. Values live in `tokens.css`, controls in `controls.css`, tooltips in `tip.js`, floats in `ui.js`, appearance in `themes.js`.

## Rules
- **Colour is news.** Chrome is grey. Amber = it needs you, red = it failed, green = added / running, accent = what you press, what has focus, what you haven't seen. Nothing else gets a colour (CLI logos, avatars, diffs and terminal output are content).
- **State shows where it happens**, once: on the terminal's header and on its row. No status bar, no counters, no summary of who is doing what.
  | State | Mark | Words | Surface |
  |---|---|---|---|
  | needs you | — | «Te espera» | header and row in `--wait-bg` |
  | failed | — | «Error» | header and row in `--err-bg` |
  | working | `.spinner` | — | — |
  | finished, not seen | `.dot--accent` | — | — |
  | nothing to say | nothing | nothing | — |
- **Regions are square and flush**: no cards, gutters, shadows or boxes inside boxes. A title and rows with a line between beats a frame. Only what floats (menu, popover, dialog, toast) has a shadow, and only what you press or what floats is rounded.
- **One filled button per view.** The rest are `.btn` (edge) or `.btn--ghost`. If you see two filled, one of them isn't the thing to do.
- **Say it in words.** A bare icon needs `data-tip`, and only for actions people already know (close, more, copy). Anything new or important carries its name.
- **Fewer things.** A control that one good default covers is not added. Secondary actions go in «⋯». What can't be used now isn't shown (or is disabled, with the reason in its tooltip).
- **Text**: Hanken Grotesk for the interface, JetBrains Mono for code, paths and branches. Weights 400, 500, 600. Sentence case. Hierarchy comes from `--text` / `--muted`, not from size. What can't be used now goes at half opacity (the controls do it); placeholders are `--muted`.
- **Contrast**: text 4.5:1 on every surface it can sit on, edges that carry meaning (`--control`) 3:1. State is never colour alone.
- **Next to a terminal** nothing animates its width or height and nothing blurs. Motion is ≤ 160 ms and explains a change; the spinner is the only loop.
- **Focus**: fields show it with their edge; the rest gets `--focus-ring` only while the keyboard is driving (`html[data-kbd]`). Never a ring after a mouse press.
- No gradients, glow, glass, violet or pink. The Jarvis mark is used as it is.

## Tokens
| Group | Tokens |
|---|---|
| Surfaces | `--content` what you work on · `--chrome` what surrounds it · `--raised` floats and the composer (`--raised-hover`) · `--field` inside a text field · `--screen` terminal canvas |
| Overlays | `--hover` · `--selected` · `--scrim` |
| Lines | `--line` between regions and rows · `--edge` secondary buttons and floats · `--control` (`--control-hover`) fields, checkboxes |
| Text | `--text` · `--muted` · `--link` |
| Accent | `--accent` (`--accent-hover`) fill · `--on-accent` · `--accent-line` focus, dot · `--accent-bg` (`-strong`) |
| State | `--wait` `--err` `--ok`, each with `-bg` · `--err-solid` / `--on-err` destructive button |
| Type | `--text-sm` 12/16 · `--text-base` 13/18 **the interface** · `--text-md` 14/21 reading · `--text-lg` 16/22 titles · `--text-xl` 20/26 · each with `--leading-*` · `--font-ui` `--font-mono` |
| Space | `--sp-0_5` 2 · `--sp-1` 4 · `--sp-1_5` 6 · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-5` 20 · `--sp-6` 24 · `--sp-8` 32 · `--sp-10` 40 |
| Heights | `--h-xs` 18 tags · `--h-sm` 24 in headers · `--h-md` 28 **rows, buttons, menu items** · `--h-lg` 32 fields, dialog buttons · `--h-bar` 38 · `--h-head` 32 every header strip |
| Radii | `--radius-xs` 4 rows, icon buttons · `--radius-sm` 6 buttons, fields · `--radius` 8 menus, messages, code · `--radius-lg` 10 dialogs, composer · `--radius-pill` |
| Rest | `--shadow-pop` `--shadow-dialog` · `--dur-1..3` 80 120 160 · `--ease-out` · `--z-*` |

No hex, rgb or px font sizes outside `tokens.css`. `.tone-dark` on an element gives it the dark set whatever the mode: a dark terminal in the light app wears it (header, menus of its header, lines).

## Controls
```html
<button class="btn btn--primary">Publicar</button>   <button class="btn">Cancelar</button>   <button class="btn btn--ghost btn--sm">Deshacer</button>
<button class="btn btn--danger">Eliminar</button>    <button class="btn btn--danger btn--primary">Eliminar</button> <!-- only to confirm -->
<button class="btn" aria-busy="true">Guardando</button>  <!-- spinner, same width -->
<button class="btn-icon btn-icon--sm" data-tip="Cerrar" data-tip-kbd="Ctrl W" aria-label="Cerrar">…</button>  <!-- toggle: aria-pressed -->
<label class="field"><span class="field__label">Nombre</span><input class="input"><span class="field__error">…</span></label>
<span class="input-wrap">${icon('search')}<input class="input input--sm" placeholder="Buscar"></span>  <textarea class="textarea"></textarea>
<div class="seg" role="radiogroup"><button role="radio" aria-checked="true">Terminal</button><button role="radio" aria-checked="false">Chat</button></div>
<input type="checkbox" class="switch" role="switch">  <input type="checkbox" class="check">  <input type="radio" class="radio">
<header class="head"><h2 class="head__title">Aurora</h2><span class="head__actions">…</span></header>   <h3 class="section-title">Proyectos</h3>
<div class="tabs" role="tablist"><button class="tab" role="tab" aria-selected="true">Cambios</button></div>
<button class="row" aria-selected="true">${icon('file')}<span class="row__title">app.js</span><span class="row__meta">+14</span></button>
<h3 class="group-title">Avisos</h3><div class="group"><div class="group-row"><div class="group-row__text"><span class="group-row__label">…</span>
  <span class="group-row__desc">…</span></div><div class="group-row__control">…</div></div></div>
<span class="badge">4</span> <span class="tag">main</span> <span class="kbd">Ctrl K</span> <span class="dot dot--accent"></span> <span class="spinner"></span> <a class="link">…</a>
<div class="empty-state">${icon('file', 20)}<p class="empty-state__title">…</p><p class="empty-state__desc">…</p><div class="empty-state__actions">…</div></div>
```

## Floats (`ui.js`)
```js
ui.menu(btn, [{ label, icon, kbd, checked, danger, items, onSelect }, '-', { group: '…' }], { lado: 'bottom', alinear: 'end', teclado: e.detail === 0 });
ui.popover(btn, nodo, { lado, alinear, pad: true });                       // .close() .reubicar()
await ui.dialogo({ titulo, descripcion, cuerpo, ancho: 'sm|md|lg', acciones: [{ texto, valor, primaria }], alAceptar });
await confirmar('¿Eliminar?', { titulo, confirmText, peligro: true });   await pedirTexto('Nombre', { valor });
toast('Guardado', 'success', null, { accion: { texto: 'Deshacer', alHacer } });
```
Anchors are an Element, a DOMRect or `{x, y}`. Prefer «Deshacer» in a toast over asking first. Tooltips: `data-tip`, `data-tip-kbd`, `data-tip-side`; a native `title` on a control is upgraded; one that repeats the visible label doesn't show.

## Appearance (`themes.js`)
`JarvisThemes.actual()` → `{ modo: 'system'|'light'|'dark', acento: 'blue'|'teal'|'ink', contraste: 'std'|'high' }` · `.aplicar({…})` · `.modoEfectivo()` · window event `theme-changed`. Per mode: `:root[data-mode="light"] .x`.
