# Contributing

Fork, branch, pull request. Keep it small. For something big, open an issue first.

## Setup

```bash
git clone https://github.com/YOUR-USER/jarvis-workspace && cd jarvis-workspace
./install.sh --no-start       # or by hand: README.md, "Requirements"
bash scripts/setup-hooks.sh   # blocks keys and secrets; don't skip it
```

`scripts/sandbox.sh 5790` starts an isolated Jarvis with a demo project, so you never test on the one
you use. `Ctrl+C` removes it.

## Tests

```bash
source venv/bin/activate
python -m pip install pytest
python -m pytest plotspace/tests/ -q
for t in $(find frontend -path '*__tests__*' -name '*.test.js' | sort); do node "$t" || break; done
```

No build step, no linter. For anything a person sees, use it in a browser too: dark and light, Spanish and
English, a narrow window.

## Style

- Read the `AGENTS.md` of the folder you touch: [root](AGENTS.md), [`frontend/`](frontend/AGENTS.md),
  [`plotspace/`](plotspace/AGENTS.md), and each section's. They are short and say what breaks.
- Frontend: plain HTML, CSS and JavaScript. No framework, no npm, no CDN.
- Design: [`frontend/shared/DESIGN.md`](frontend/shared/DESIGN.md). Colors and sizes are tokens
  (`var(--text)`, `var(--line)`, `var(--sp-2)`…), never raw values; controls come from
  `shared/controls.css`.
- tmux and git from Python: synchronous `subprocess.run` with a timeout, in a thread.
- Interface text is written in Spanish and translated in `frontend/shared/i18n-dict.js`. Code, comments
  and commits, in English.
- Commits: `feat(area): …`, `fix(area): …`. People read those subjects as the update notes, so write them for
  a person.
- Commits and pull requests carry no signature of an AI tool (`Co-Authored-By`, "Generated with", session
  links): you are the author.

## Don't commit

API keys, `.env`, `data/`. The pre-commit hook (`scripts/scan_secretos.py`) stops you.
