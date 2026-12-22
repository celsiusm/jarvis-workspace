# plotspace/core/herencia.py
"""What a closed agent left uncommitted, for `jv estado`.

Leaving changes uncommitted is the normal end of a task (the person reviews them
and publishes), so this is information, not an alarm: whoever arrives knows whose
those changes are.

  · Only what git says is changed counts.
  · A file belongs to the LAST agent that wrote it; if that one is alive, it is
    work in progress.
  · Without provenance nobody is guessed: a wrong name is worse than none.
"""


def calcular(sucios, ediciones, vivos) -> list:
    """[{tid, nombre, archivos}] — lo sucio cuyo último escritor ya no está vivo.

    Pura: el caller trae el árbol sucio, el libro de provenance y quién vive."""
    # Build output and scratch files are nobody's work (see politica_commit).
    from plotspace.core import politica_commit
    sucios = {p for p in (sucios or ()) if politica_commit.hay_que_commitear(p)}
    vivos = set(vivos or ())
    if not sucios:
        return []

    # Último escritor por archivo. Solo writes: leer no da propiedad.
    ultimo = {}
    for e in (ediciones or ()):
        if not isinstance(e, dict) or e.get('op') != 'write':
            continue
        path, tid = e.get('path'), e.get('tid')
        if not path or tid is None or path not in sucios:
            continue
        try:
            ts = float(e.get('ts') or 0)
        except (TypeError, ValueError):
            ts = 0.0
        previo = ultimo.get(path)
        if previo is None or ts >= previo['ts']:
            ultimo[path] = {'ts': ts, 'tid': tid, 'nombre': e.get('nombre') or ''}

    por_agente = {}
    for path, d in ultimo.items():
        if d['tid'] in vivos:
            continue                          # está vivo: no es herencia, es trabajo
        entrada = por_agente.setdefault(
            d['tid'], {'tid': d['tid'],
                       'nombre': d['nombre'] or f"terminal {d['tid']}",
                       'archivos': []})
        entrada['archivos'].append(path)
    for h in por_agente.values():
        h['archivos'].sort()
    return [por_agente[k] for k in sorted(por_agente)]


# ─── Capa impura: el árbol de verdad ──────────────────────────────────────────

def sucios_de(ruta_proyecto) -> set:
    """Changed files of a project. set() without a repository or if git fails:
    with no data nothing is declared."""
    from plotspace.core import git_estado, gitutil
    if not ruta_proyecto or gitutil.ubicar(ruta_proyecto) is None:
        return set()
    try:
        rc, filas = git_estado.cambios(ruta_proyecto)
    except Exception:
        return set()
    return {f['path'] for f in filas} if rc == 0 else set()


def de_proyecto(project_id, ruta_proyecto, vivos) -> list:
    """Herencia vigente de un proyecto, con el libro de provenance real.

    Best-effort: any error returns [] — `jv estado` must answer anyway."""
    try:
        from plotspace.core import provenance
        return calcular(sucios_de(ruta_proyecto),
                        provenance.ediciones(pid=project_id), vivos)
    except Exception as e:
        print(f'[herencia] no pude calcular la de {project_id}: {e}')
        return []

