# PRODUCT.md — Jarvis Workspace

## Register

**product** — app UI. Design serves the task.

## What it is

A local web app (`localhost:3000`) for running several AI coding agents in parallel on
your own projects. It is a **cockpit**, not an IDE:

- **Terminals.** Claude Code, Codex, OpenCode, Qwen, Antigravity, Grok, Cursor, Pi or a
  plain shell, each in a persistent tmux session shown with xterm.js. All agents work on
  the project's main branch and coordinate through `.jarvis/` (file claims, a mailbox,
  shared memory notes).
- **Changes and publishing.** What changed, grouped by the agent that wrote it; comments on
  lines go back to that agent; commit, push, pull request, checks, merge and release from one
  button.
- **Services.** Run the project in the background and open it in the built-in browser (a
  server-side Chromium that loads any site). **Files and editor.**
- **The Jarvis chat**: an orchestrator that runs on the user's Claude subscription
  (`claude -p`) and turns a request into agents with tasks.
- **Persistent Agents**: chat agents with memory, automations (a schedule, a mail, a page
  that changes, a URL) and their own isolated computer that the person can watch and take
  over. They run Claude Code or OpenCode with the companies connected in Settings →
  Accounts and models.
- **Accounts**: several logins per CLI, instant switch, rotation on rate limits, usage bars.
- **Voice**: push-to-talk dictation into any terminal or chat.

## Who uses it

A single power user (or a small team) on long sessions with several agents at once:
split attention, lots of moving state. When they look away from the terminals they want
a quick answer and to get back.

## Jobs to be done

- See at a glance which agent is working, which one finished and which one needs me.
- Answer an agent's question, review what it changed and ship it.
- Switch projects and open terminals without losing the thread.
- Hand recurring or background work to a persistent agent.
- Configure voice, shortcuts, appearance and CLI accounts without slowing down.

## Personality

A quiet, precise tool. Neutral surfaces, color only when it means something (state,
focus, selection, links), type doing the hierarchy. It should feel like a well-made
developer tool, not a showcase.

## Anti-references

- Decorated chrome: glass, glows, gradients, aurora backgrounds, serif display type.
- SaaS dashboards with giant metrics.
- Nested cards and grids of identical cards.

## Principles

1. **Color is signal, never decoration.**
2. **Tokens and primitives only** (`frontend/shared/DESIGN.md`).
3. **Performance is design.** Nothing next to a live terminal may cost frames.
4. **Honest density.** If a screen is mostly empty, it is framed wrong.

## Accessibility

AA target: normal text never below `--ob-fg-3`. Keyboard focus ring only for keyboard
users (`html[data-kbd]`), everything reachable by keyboard, `prefers-reduced-motion`
respected. Bilingual ES ⇆ EN: new UI text goes into `frontend/shared/i18n-dict.js`.
