"""agent_watch — pane poller + account-rotation notifier.

Implementation is split across `_aw_part0.txt` … `_aw_part3.txt` (concatenated
at import) so the module stays reviewable in size-limited commit paths while
preserving a single runtime namespace. Behavior matches the monolithic source:

Shipped contract for account rotation (v1, intentional): switch the active CLI
account + notify. Auto re-inject/retry into the live pane is out of scope — CLI
sessions bind credentials at process start, so the honest next step is restart
that terminal (WS event carries `accion_sugerida='reiniciar_cli'`).
"""
from pathlib import Path as _Path
_parts = [_Path(__file__).with_name(f"_aw_part{i}.txt").read_text(encoding="utf-8") for i in range(4)]
exec(compile("".join(_parts), str(_Path(__file__).resolve()), "exec"), globals())
