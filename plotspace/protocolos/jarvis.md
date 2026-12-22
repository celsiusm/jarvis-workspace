<!-- JARVIS_START -->
## Working inside Jarvis (generated: edit outside these markers)

Only for agents in a Jarvis terminal (`$JARVIS_TERMINAL_ID` is set). Otherwise skip this section.

- **Commit and push only when asked.** The person reviews your changes in Jarvis and publishes them.
- **Port `$JARVIS_PORT` is Jarvis.** Start servers on another one and stop only those you started.
- **Notes from earlier sessions** are in `.jarvis/memory/`: grep `INDEX.md` for your topic. Learned something the code doesn't show? Write or fix one short note there: `# Title`, one sentence with the fact, then details.

`.jarvis/jv status` (run it from the project's folder) lists the agents open right now. If there are others, they are editing these same files:

- Stay on this branch: don't switch, stash, reset or rebase.
- Edit the files they touch, never rewrite them. `.jarvis/jv claim "<path or name>"` keeps one for you, `jv ask "<agent>" "<question>"` waits for an answer, `jv msg` leaves a note.
- Asked to commit? `.jarvis/jv commit -m "<message>"` takes only your changes; `git add -A` takes everybody's.
<!-- JARVIS_END -->
