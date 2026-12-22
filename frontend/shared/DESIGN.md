# Jarvis design system — «control desk»

Terminals are **screens on a desk**. The screens are the deepest surface; the desk around
them (sidebar, bar, gutters) is slate; panels (dock, editor, chat, settings) lie on the desk
one step lighter; things you open (menus, dialogs) are lighter still. At a glance you know
what is a terminal, what is a panel and what is floating. Color only means something. Files:
`shared/tokens.css` (tokens + fonts), `shared/controls.css` (primitives), `shared/tip.js`
(tooltips), `shared/ui.js` (toast, dialog, menu, popover), `shared/themes.js` (Mode × Accent
× Contrast).

## Rules (do / don't)

- **Do** build from the primitives below; never a local button/input/menu family.
- **Do** use tokens only: `var(--ob-*)`, `--text-*`, `--sp-*`, `--h-*`, `--radius-*`,
  `--shadow-*`, `--dur-*`. No hex/rgb/oklch outside `tokens.css`, no px font sizes.
- **Everything on the desk is a panel**: 1 px `--ob-line-1`, `--radius`, `--terminal-gap`
  between neighbors (terminal cards, dock, editor, agent view). The desk itself has no lines.
- **Don't** use gradients, glows, gloss, inner bevels, `backdrop-filter` or decorative
  `@keyframes` in chrome. Only floats (menu, popover, tooltip, toast, dialog) get a shadow.
- **One primary button per view** (`.btn--primary`, accent fill): the thing to press. Two
  blue buttons on one screen = one of them isn't primary.
- **The accent** otherwise marks only: switch on, checkbox/radio, progress, range thumb,
  text-input focus border, the focused terminal, selection, links, the "unseen" dot, drop
  targets. Never panels, idle borders, nav rows or icons.
- **Fewer boxes.** A section title + rows beats a card inside a card. If a control can be
  removed because one good default covers it, remove it.
- **Status colors** mean state only: `--ob-run` done/success · `--ob-work` *needs you* ·
  `--ob-err` error · `--ob-info` info. "Working" is not a color: it is `.spinner`.
- **No violet/pink/magenta look.** The accent swatches are blue (default), sky, teal,
  green, orange and mono. Agent identity colors (`--ag-*`) are avatar content only.
- **Type**: Hanken Grotesk (UI) and JetBrains Mono (code, paths, terminal), both vendored. Weights
  400/500/600 only. Sentence case; **no uppercase mono labels, no letter-spaced caps, no
  serif**. Normal text never below `--ob-fg-3`; `--ob-fg-4` = placeholder/disabled only.
- **Focus**: never a ring for mouse users. Text inputs show focus with an accent border.
  Everything else gets `--focus-ring` only while `html[data-kbd]` is set (Tab pressed;
  cleared on any pointer press) — automatic for the primitives and plain `<button>`s.
- **Motion** only explains change: 100–200 ms fades/2–4 px rises. The only infinite
  animation is the spinner. Never animate width/height (xterm rule).
- **Icon-only buttons need a tooltip** (`data-tip`, plus `data-tip-kbd` for the shortcut).
- `cursor: default` on controls (the app is a tool); `pointer` only on `.link`.
- Rows 32 px, nothing clickable under 24 px, text ≥ 12 px (11 only inside a badge), numbers `font-variant-numeric: tabular-nums`.

## Tokens

| Group | Tokens |
|---|---|
| Surfaces | `--ob-bg-terminal` **screen** (graphite in both modes) · `--ob-bg-0` **desk** (sidebar, bar, gutters) · `--ob-bg-1` **panel** (dock, editor, chat, settings, terminal header) · `--ob-bg-2` **raised** (menus, popovers, dialogs, groups, inputs, composer) · `--ob-bg-3` hover on raised · `--ob-bg-4` pressed · `--ob-bg-void` inputs (light) |
| Overlays | `--ob-hover` (row/ghost hover) · `--ob-active` (selected row, active tab) · `--ob-overlay` (dialog scrim) |
| Lines | `--ob-line-1` dividers, card border · `--ob-line-2` control borders · `--ob-line-3` hover border |
| Text | `--ob-fg-0` titles · `--ob-fg-1` body · `--ob-fg-2` secondary · `--ob-fg-3` meta (floor) · `--ob-fg-4` placeholder |
| Accent | `--ob-accent` fill (+ `-hover`, `-press`) · `--ob-accent-fg` as text (links) · `--ob-on-accent` text on fill · `--ob-accent-08/14/24/40` tints |
| Status | `--ob-run` `--ob-work` `--ob-err` `--ob-info` + `-08` tints (badge backgrounds) · `--ob-err-solid`/`--ob-on-err` (destructive primary) |
| Terminal | `--ob-term-fg/-cursor/-sel` + the 16 ANSI `--ob-term-<color>[-b]` (fixed; read by `terminal.js`) |
| Type | `--font-ui` `--font-mono` · `--text-2xs..3xl` (11 12 13 **14** 15 17 22 26 34) with `--leading-*` (14 16 18 **20** 23 24 28 34 42) |
| Space | `--sp-0_5` 2 · `--sp-1` 4 · `--sp-1_5` 6 · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-5` 20 · `--sp-6` 24 · `--sp-8` 32 · `--sp-10` 40 |
| Heights | `--h-xs` 22 · `--h-sm` 26 · **`--h-md` 32** (default) · `--h-lg` 36 · `--h-xl` 40 |
| Radii | `--radius-xs` 5 (kbd, badge, tag) · `--radius-sm` 7 (buttons, inputs, rows, tabs) · `--radius` 10 (cards, panels, menus, toasts) · `--radius-lg` 12 (groups, composer) · `--radius-xl` 16 (dialogs) · `--radius-pill` (switch, avatar, dot, count badge only) |
| Elevation | `--shadow-pop` (menus, popovers, toasts) · `--shadow-dialog` · fixed chrome: none |
| Motion | `--dur-1` 100 · `--dur-2` 150 · `--dur-3` 200 · `--ease-out` · `--ease-in-out` |
| Z | `--z-modal` 1000 · `--z-popover` 1050 · `--z-toast` 1100 · `--z-tooltip` 1300 |

Light/dark, accent and contrast are attributes on `<html>` (`data-mode`, `data-accent`,
`data-contrast`) written by `themes.js` — style per mode with
`:root[data-mode="light"] .x { … }`, never with the old `data-theme` names.

## Type scale

| Use | Recipe |
|---|---|
| Default UI (rows, buttons, inputs, menus, tabs) | `400 var(--text-base)/var(--leading-base)` (500 for controls) |
| Secondary rows, section headers, tooltips | `var(--text-sm)/var(--leading-sm)`, headers 500 `--ob-fg-3` |
| Meta, kbd, timestamps | `500 var(--text-xs)/var(--leading-xs)` |
| Chat messages, dialog body | `var(--text-md)/var(--leading-md)` |
| Dialog / panel title | `600 var(--text-lg)/var(--leading-lg)`, `letter-spacing: -0.005em` |
| Page title | `600 var(--text-xl)/var(--leading-xl)`, `-0.01em` |
| Paths, branches, hashes | `var(--font-mono)` `--text-xs` |

## Primitives (`shared/controls.css`)

```html
<!-- Buttons: default = secondary. Sizes: --sm 26 · default 32 · --lg 36 -->
<button class="btn btn--primary">Commit</button>
<button class="btn">Cancelar</button>
<button class="btn btn--ghost btn--sm">Deshacer</button>
<button class="btn btn--danger">Eliminar</button>
<button class="btn btn--danger btn--primary">Eliminar</button>   <!-- only in a confirm -->
<button class="btn">${icon('plus')}Nuevo agente <span class="kbd">Ctrl \</span></button>
<button class="btn" aria-busy="true">${icon('refresh')}Guardando</button>  <!-- spinner, same width -->

<!-- Icon button: tooltip mandatory; toggle via aria-pressed; status dot, never a number -->
<button class="btn-icon" data-tip="Panel" data-tip-kbd="Ctrl P" aria-label="Panel">${icon('panel-right')}</button>
<button class="btn-icon btn-icon--sm" aria-pressed="true" data-tip="Fijar">…</button>
<button class="btn-icon" data-tip="Bandeja">${icon('message')}<span class="dot dot--work"></span></button>

<!-- Inputs: focus = accent border, no ring; invalid via aria-invalid -->
<label class="field"><span class="field__label">Nombre</span>
  <input class="input" placeholder="Backend"><span class="field__error">…</span></label>
<span class="input-wrap">${icon('search')}<input class="input input--sm" placeholder="Buscar…"><span class="kbd">/</span></span>
<textarea class="textarea"></textarea>

<!-- Segmented (mode, diff view, scopes, small enums) -->
<div class="seg" role="radiogroup"><button role="radio" aria-checked="true">Unificado</button><button role="radio" aria-checked="false">Dividido</button></div>

<!-- Switch / checkbox / radio: native inputs -->
<input type="checkbox" class="switch" role="switch" checked>
<input type="checkbox" class="check"> <input type="radio" class="radio" name="x">

<!-- Tabs: pane tabs (dock header) and page tabs (bottom ink bar) -->
<div class="tabs" role="tablist"><button class="tab" role="tab" aria-selected="true">Navegador</button>
  <button class="tab" role="tab">Jarvis<span class="dot dot--accent"></span></button></div>
<div class="tabs tabs--page" role="tablist">…</div>

<!-- Rows: 32 default, --lg 36, --2l 48; selection via aria-selected/aria-current -->
<button class="row" aria-selected="true">${icon('folder')}<span class="row__title">demo-app</span><span class="row__meta">main</span></button>
<div class="row row--2l"><span class="row__text"><span class="row__title">Título</span><span class="row__meta">meta</span></span>
  <span class="row__actions"><button class="btn-icon btn-icon--sm" data-tip="Más">…</button></span></div>

<!-- Settings-style group (one level, no cards inside cards) -->
<h3 class="group-title">Alertas</h3>
<div class="group"><div class="group-row">
  <div class="group-row__text"><span class="group-row__label">Sonido</span><span class="group-row__desc">…</span></div>
  <div class="group-row__control"><input type="checkbox" class="switch" checked></div></div></div>

<!-- Small things -->
<span class="badge">4</span> <span class="badge badge--attn">2</span> <span class="badge badge--err">1</span>
<span class="tag">main</span> <span class="kbd">Ctrl K</span>
<span class="dot dot--run"></span> (--work --err --info --accent) <span class="spinner"></span>
<a class="link">Ver cambios →</a>

<!-- Empty state -->
<div class="empty-state">${icon('terminal', 20)}<p class="empty-state__title">…</p>
  <p class="empty-state__desc">…</p><div class="empty-state__actions">…</div></div>
```

## Tooltips (`shared/tip.js`)

- Put `data-tip="Texto"` (+ `data-tip-kbd="Ctrl K"`, several chords as `"Ctrl K / Ctrl P"`)
  on the trigger. Optional `data-tip-side="top|bottom|left|right"`; default: bottom, right
  inside the collapsed sidebar rail, top near the bottom of the screen.
- 500 ms open delay; skip-delay (instant) while moving across a toolbar; hides on leave,
  press, any key, wheel/scroll, blur. Mouse and keyboard focus only (never touch).
- **Native `title` is upgraded automatically** on `button`, `a`, `summary`, `[role]`
  elements, `.btn`, `.btn-icon` (also on HTML injected later). Opt out with
  `data-tip-skip`. Text inputs and plain spans (e.g. the CLI logo carrying the terminal's
  real name) keep their native title; add class `tip-auto` to opt a span in.
- A tooltip that only repeats the label already visible on the trigger is skipped (so text
  buttons don't echo themselves; in the collapsed rail, where labels hide, they do show).
- Text is translated by `i18n.js` (`data-tip` is in its attribute list) — write Spanish
  as for any other string and add it to `i18n-dict.js`.
- API: `JarvisTip.mostrar(el)`, `JarvisTip.ocultar()`, `JarvisTip.convertir(root)`.

## Menu, popover, dialog, toast (`shared/ui.js`, also on `window.ui`)

```js
// Menu: anchor = Element | DOMRect | {x, y} (context menu at the pointer)
const m = ui.menu(btn, [
  { group: 'Terminal' },
  { label: 'Renombrar', icon: 'edit', kbd: 'F2', onSelect: () => … },
  { label: 'Mosaico', checked: true, onSelect: … },
  { label: 'Dividir', items: [{ label: 'Horizontal', onSelect: … }] },   // submenu
  '-',
  { label: 'Cerrar', icon: 'x', danger: true, onSelect: … },
], { lado: 'bottom', alinear: 'end', teclado: e.detail === 0 /* opened by keyboard */ });
// keyboard: ↑ ↓ Home End, type-ahead, Enter/Space, → submenu, ← / Esc back; click outside closes;
// pressing the anchor again closes it (toggle). m.close().

// Popover: any content, anchored; Esc / click outside close; focus moves in and returns.
const p = ui.popover(btn, nodo, { lado: 'bottom', alinear: 'start', pad: true });   // p.close(), p.reubicar()

// Dialog: resolves with the clicked action's valor (Enter = primary), null on Esc/scrim/close
const v = await ui.dialogo({ titulo: 'Renombrar', descripcion: '…', cuerpo: nodo, ancho: 'sm'|'md'|'lg',
  acciones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', valor: 'ok', primaria: true }],
  alAceptar: () => leerFormulario() /* return undefined to keep it open */ });
await confirmar('¿Eliminar?', { titulo: 'Eliminar', confirmText: 'Eliminar', peligro: true });
await pedirTexto('Nombre nuevo', { valor: 'Backend' });

toast('Guardado', 'success');                                   // info | success | warning | error
toast('3 archivos descartados', 'info', null, { accion: { texto: 'Deshacer', alHacer } });
```

Menus and popovers are `position: fixed` on `<body>`, placed with the same pure
`JarvisTip._pure.colocar()` (flip + 8 px clamp) and corrected for the app scale (`zoom`).

## Appearance (`shared/themes.js`)

`JarvisThemes.actual()` → `{ modo: 'system'|'light'|'dark', acento, contraste: 'std'|'high' }` ·
`JarvisThemes.aplicar({ …partial })` · `JarvisThemes.modoEfectivo()` → `'dark'|'light'` ·
`window` event `theme-changed` (detail: the appearance + `modoEfectivo`) whenever it changes,
including the OS switching while in System. Stored in `localStorage['jarvis.apariencia']`.
