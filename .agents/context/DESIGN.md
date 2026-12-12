# DESIGN.md — Jarvis Workspace

The design system lives in **`frontend/shared/DESIGN.md`**. Read it before styling
anything; it has the tokens, the primitives and the markup. When this file and the code
disagree, `frontend/shared/tokens.css` and `frontend/shared/controls.css` win.

The short version:

- **Neutral UI.** Two surfaces (`--ob-bg-0` frame, `--ob-bg-1` surface), a 1 px hairline,
  and type doing the hierarchy. Light, dark or system mode; accent blue (default), sky,
  teal, green, orange or mono; standard or high contrast (`shared/themes.js`).
- **Tokens only.** Colors from `var(--ob-*)`, sizes from `--text-*`, `--sp-*`, `--h-*`,
  `--radius-*`. Never a hex, rgb or oklch value outside `tokens.css`.
- **Primitives only.** `.btn`, `.btn-icon`, `.input`, `.seg`, `.switch`, `.tab`, `.row`,
  `.group`, `.badge`, `.kbd` from `controls.css`. Menus, popovers, dialogs and toasts
  come from `shared/ui.js`; tooltips from `shared/tip.js` (`data-tip`). No local
  dropdowns or modals, no native `alert`/`confirm`/`prompt`.
- **Banned in chrome:** gradients, glows, gloss, bevels, `backdrop-filter`/blur, glass,
  aurora backgrounds, serif display type, uppercase mono labels. Only floats (menus,
  popovers, tooltips, toasts, dialogs) get a shadow.
- **No violet, pink or magenta** accent or look.
- **Primary buttons are ink** (`--ob-fg-0` fill), one per view. The accent marks only
  switches, checks, focus, selection, links and drop targets.
- **Status colors mean state:** `--ob-run` done, `--ob-work` needs you, `--ob-err` error,
  `--ob-info` info. "Working" is the `.spinner`, not a color.
- **Next to a live terminal** nothing blurs or animates, and panel width/height never
  animate (it reflows the xterm canvas). Screen sizes use `var(--jw-vh)` /
  `var(--jw-vw)`, never bare `vh`/`vw` (the app scale sets `zoom`).
- **Icons** via `icon()` from `shared/ui.js`, never emojis. CLI logos via
  `window.cliLogo(tipo, size)`. Sentence case everywhere.
