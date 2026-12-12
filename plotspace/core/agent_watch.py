"""agent_watch — restored via sibling fragments (temporary assembly).

Full source lives in _aw_part0.txt … _aw_part3.txt next to this file.
This loader execs them so imports keep working while the single-file
body is rewritten in a follow-up commit.
"""
from pathlib import Path as _Path
_parts = [_Path(__file__).with_name(f"_aw_part{i}.txt").read_text(encoding="utf-8") for i in range(4)]
exec(compile("".join(_parts), str(_Path(__file__).resolve()), "exec"), globals())
