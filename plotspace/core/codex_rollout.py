# plotspace/core/codex_rollout.py
"""Reads what Codex writes about its own session: `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<ISO>-<uuid>.jsonl`.

Codex edits with `apply_patch`, which no hook reports, but every edit ends up in that append-only file with its
absolute path: that is how Jarvis knows who changed what. No network, no DB; who follows it is codex_watch.py.

  line 0       {"type":"session_meta","payload":{"id":<uuid>,"cwd":<folder>,"source":"cli"|"exec"|…,"timestamp":…}}
  edit, 0.17x  {"type":"event_msg","payload":{"type":"item_completed","item":{"type":"FileChange","status":"completed",
                "changes":{<path>:{"type":"add|delete","content":…} | {"type":"update","unified_diff":…}}}}}
  edit, older  {"type":"event_msg","payload":{"type":"patch_apply_end","success":true,"changes":{…"unified_diff"…}}}

`--ephemeral` writes no rollout: Jarvis never passes it.
"""
import json
from datetime import datetime


def parse_linea(linea):
    """Una línea del rollout JSONL → dict, o None si no parsea / no es objeto."""
    try:
        o = json.loads(linea)
    except Exception:
        return None
    return o if isinstance(o, dict) else None


def session_meta(o):
    """{id, cwd, origen, inicio} if `o` is the first line of a rollout, else None. `origen`: who runs it (`cli`,
    `exec`…, None for a sub-agent); `inicio`: epoch, 0 if it doesn't say."""
    if not isinstance(o, dict) or o.get('type') != 'session_meta':
        return None
    p = o.get('payload')
    if not isinstance(p, dict):
        return None
    try:
        inicio = datetime.fromisoformat(str(p.get('timestamp')).replace('Z', '+00:00')).timestamp()
    except ValueError:
        inicio = 0.0
    return {'id': p.get('id'), 'cwd': p.get('cwd'), 'inicio': inicio,
            'origen': p.get('source') if isinstance(p.get('source'), str) else None}


_metas: dict = {}              # path → session_meta: the first line never changes


def leer_meta(ruta):
    """The session_meta of a rollout on disk, or None while it isn't written."""
    if ruta not in _metas:
        try:
            with open(ruta, encoding='utf-8', errors='replace') as f:
                m = session_meta(parse_linea(f.readline()))
        except OSError:
            return None
        if not m or not m['cwd']:
            return None
        if len(_metas) > 5000:
            _metas.clear()
        _metas[ruta] = m
    return _metas[ruta]


def patch_changes(o):
    """The `changes` ({path: {type, unified_diff | content}}) of a row that is a finished edit, else None. A failed
    edit changed nothing: None."""
    p = o.get('payload') if isinstance(o, dict) else None
    if not isinstance(p, dict):
        return None
    if p.get('type') == 'patch_apply_end':
        ch = None if p.get('success') is False else p.get('changes')
    elif p.get('type') == 'item_completed':
        it = p.get('item')
        ch = it.get('changes') if isinstance(it, dict) and it.get('type') == 'FileChange' and it.get('status') == 'completed' else None
    else:
        ch = None
    return ch if isinstance(ch, dict) else None


def diff_antes_despues(unified_diff):
    """(antes, despues) de un `unified_diff`: el lado viejo (contexto + líneas
    borradas) y el nuevo (contexto + líneas agregadas), sin el prefijo. Es lo que
    necesita la detección de símbolos (`simbolos_perdidos(antes, despues)`): un
    símbolo que estaba y se fue aparece solo en las líneas '-' → en antes y no en
    despues. Las cabeceras de hunk (`@@`, `---`, `+++`) se descartan."""
    antes, despues = [], []
    for l in (unified_diff or '').splitlines():
        if l.startswith('@@') or l.startswith('---') or l.startswith('+++'):
            continue
        if l.startswith('-'):
            antes.append(l[1:])
        elif l.startswith('+'):
            despues.append(l[1:])
        else:
            c = l[1:] if l.startswith(' ') else l      # contexto (o línea vacía)
            antes.append(c)
            despues.append(c)
    return '\n'.join(antes), '\n'.join(despues)


def changes_a_ops(changes):
    """`changes` → [{op, path, antes, despues, sobrescritura}], what agent_live.registrar_op_externa takes. A new
    file is all `despues`; a deleted one, all `antes`."""
    ops = []
    for path, info in (changes or {}).items():
        if not isinstance(info, dict) or not path:
            continue
        if isinstance(info.get('content'), str):
            antes, despues = (info['content'], '') if info.get('type') == 'delete' else ('', info['content'])
        else:
            antes, despues = diff_antes_despues(info.get('unified_diff'))
        ops.append({'op': 'write', 'path': path, 'antes': antes, 'despues': despues,
                    'sobrescritura': info.get('type') == 'add'})
        if info.get('move_path'):
            ops.append({'op': 'write', 'path': info['move_path'], 'antes': '', 'despues': despues, 'sobrescritura': False})
    return ops
