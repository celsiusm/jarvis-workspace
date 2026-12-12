# Contributing

Fork, branch, PR. Keep it small.

## Setup

Install from a clone (see [Install](README.md#install) — `./install.sh` from the repo
root does it all), then:

```bash
bash scripts/setup-hooks.sh   # blocks secrets; don't skip
```

## Tests

```bash
source venv/bin/activate
python -m pytest plotspace/tests/ -q
for t in $(find frontend -path '*__tests__*' -name '*.test.js' | sort); do node "$t" || break; done
```

No build step, no linter.

## Style

- Frontend: vanilla HTML/CSS/JS — no frameworks, no npm
- Design: read [`frontend/shared/DESIGN.md`](frontend/shared/DESIGN.md). Colors come from
  `var(--ob-*)` tokens, never raw hex; controls from `shared/controls.css`
- tmux/git: synchronous `subprocess.run` (async `create_subprocess_exec` hangs)
- After frontend edits, bump `?v=N` on the `<script>` / `<link>` in
  `frontend/shell/workspace.html`
- New UI text is written in Spanish and translated in `frontend/shared/i18n-dict.js`

## Don't commit

API keys, `.env`, `data/`. The pre-commit hook (`scripts/scan_secretos.py`) will stop you.
