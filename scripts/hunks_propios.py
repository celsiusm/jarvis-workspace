#!/usr/bin/env python3
"""Filtering of a `git diff -U0` to keep ONLY your own hunks.

WHY
---
All agents work on the same branch and the same working tree, so
`git add <file>` does not mean "mine": it drags the WHOLE file with the
other's uncommitted work inside. It already happened, and it was documented
in the project MAILBOX: an agent filtered its hunks by LINE NUMBER ("mine
are above 4400") and took out someone else's function that lived at 5739,
because the zones are interleaved, not in per-agent blocks.

The conclusion they reached the hard way is the right one: filter by
CONTENT and with `-U0` (minimal hunks; with -U3 the neighbor's line gets
stuck on). What was missing was the DATA — knowing what text each one
wrote. The provenance ledger (`plotspace/core/provenance.py`) now has that,
fed by the CLI hook.

GOLDEN INVARIANT
----------------
When in doubt, the hunk is NOT mine. Leaving out a change of your own costs
a second commit; taking someone else's erases another agent's work.

Pure stdlib (like guard_propiedad.py): the hooks and the commit script have
to work even when the venv is not activated.
"""
import re

# Lines too common to attribute a hunk to anyone: they show up in anyone's
# diff. Without this, a hunk that only closes a brace gets taken by the
# first one who passes.
_TRIVIALES = {'', '}', '{', '};', ')', '(', '),', '];', '[', ']', ',', ';',
              '*/', '/*', '"""', "'''", 'return', 'pass', 'else:', 'else {',
              '});', '})', '>', '<div>', '</div>'}
_LARGO_MIN = 8          # less than this identifies no one

_RE_HUNK = re.compile(r'^@@ ', re.MULTILINE)


def _significativa(linea: str) -> bool:
    s = linea.strip()
    return len(s) >= _LARGO_MIN and s not in _TRIVIALES


def partir_diff(diff_texto):
    """(header, [hunk, ...]). The header is the `diff --git`/`---`/
    `+++`/`index` lines git needs to know which file to apply to."""
    texto = diff_texto or ''
    if not texto:
        return '', []
    pos = [m.start() for m in _RE_HUNK.finditer(texto)]
    if not pos:
        return texto, []
    cabecera = texto[:pos[0]]
    hunks = []
    for i, inicio in enumerate(pos):
        fin = pos[i + 1] if i + 1 < len(pos) else len(texto)
        hunks.append(texto[inicio:fin])
    return cabecera, hunks


def _lineas(hunk: str, signo: str):
    otro = '-' if signo == '+' else '+'
    out = []
    for linea in (hunk or '').splitlines()[1:]:      # [0] is the `@@ ... @@`
        if not linea.startswith(signo):
            continue
        if linea.startswith(signo * 3) or linea.startswith(otro * 3):
            continue                                 # '+++ b/x' / '--- a/x'
        out.append(linea[1:].strip())
    return out


def lineas_agregadas(hunk):
    return _lineas(hunk, '+')


def lineas_quitadas(hunk):
    return _lineas(hunk, '-')


def _aparece(linea: str, fragmentos) -> bool:
    """Is this line inside some fragment the agent wrote?
    It is compared WITHOUT indentation: the CLI reports the text just as it
    inserted it, and a later reformat must not break attribution."""
    objetivo = linea.strip()
    if not objetivo:
        return False
    for f in fragmentos or ():
        if not f:
            continue
        if objetivo in f:
            return True
        # line-by-line comparison, tolerant of indentation
        if any(objetivo == l.strip() for l in str(f).splitlines()):
            return True
    return False


def hunk_es_mio(hunk, fragmentos_mios, fragmentos_ajenos=()) -> bool:
    """Did I produce this hunk? It requires positive evidence and the absence
    of other people's evidence — a mixed hunk is left out on purpose."""
    agregadas = [l for l in lineas_agregadas(hunk) if _significativa(l)]
    quitadas = [l for l in lineas_quitadas(hunk) if _significativa(l)]
    candidatas = agregadas or quitadas          # a hunk that only deletes counts
    if not candidatas:
        return False
    if any(_aparece(l, fragmentos_ajenos) for l in candidatas):
        return False                            # ambiguous or outright someone else's
    # A removed line that only someone else touched is THEIR deletion glued to
    # my addition (adjacent lines -> one hunk): taking the hunk whole would
    # commit their deletion under my name. (A removed line I also touched —
    # I replaced text another agent wrote earlier — is still mine.)
    if any(_aparece(l, fragmentos_ajenos) and not _aparece(l, fragmentos_mios)
           for l in quitadas):
        return False
    return any(_aparece(l, fragmentos_mios) for l in candidatas)


# ─── Mixed hunks: two agents on ADJACENT lines ───────────────────────────────
#
# git merges changes on contiguous lines into ONE -U0 hunk, so with two agents
# editing neighbouring lines neither could commit by hunk. A -U0 hunk is a
# block replacement (old lines -> new lines); when the provenance proves that
# the block is "mine, then theirs" (or the reverse) at exactly ONE cut point,
# that cut gives two independent sub-hunks and mine can be staged alone.
# Every significant line must have evidence for exactly one side (mine XOR
# someone else's) and the cut must be UNIQUE: a trivial line ('}', blank) on
# the boundary could belong to either side -> two valid cuts -> not split.

_RE_CABECERA_HUNK = re.compile(r'^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$')


def _clase(linea, fragmentos_mios, fragmentos_ajenos):
    mio = _aparece(linea, fragmentos_mios)
    ajeno = _aparece(linea, fragmentos_ajenos)
    if mio and not ajeno:
        return 'mio'
    if ajeno and not mio:
        return 'ajeno'
    return None                       # both or neither: no evidence


def _rango(inicio, n):
    """-U0 header range: a block of n lines starting at `inicio`; an empty
    block is written as "after line inicio-1" with count 0."""
    return f'{inicio},{n}' if n else f'{inicio - 1},0'


def partir_hunk_mixto(hunk, fragmentos_mios, fragmentos_ajenos=()):
    """My sub-hunk of a mixed -U0 hunk (text, applicable alone with
    --unidiff-zero), or None when it cannot be split SAFELY."""
    lineas = (hunk or '').split('\n')
    m = _RE_CABECERA_HUNK.match(lineas[0])
    if not m:
        return None
    cuerpo = [l for l in lineas[1:] if l != '']
    if any(l.startswith('\\') for l in cuerpo):
        return None                   # "\ No newline at end of file": not worth the risk
    viejas = [l[1:] for l in cuerpo if l.startswith('-')]
    nuevas = [l[1:] for l in cuerpo if l.startswith('+')]
    # A -U0 hunk is all removals, then all additions (no context lines).
    if cuerpo != ['-' + l for l in viejas] + ['+' + l for l in nuevas]:
        return None
    a, b = int(m.group(1)), int(m.group(2) if m.group(2) is not None else 1)
    c, d = int(m.group(3)), int(m.group(4) if m.group(4) is not None else 1)
    if b != len(viejas) or d != len(nuevas):
        return None
    if b == 0:
        a += 1                        # pure insertion: "-a,0" means after line a
    if d == 0:
        c += 1

    def clases(lineas_):
        return [_clase(l, fragmentos_mios, fragmentos_ajenos) if _significativa(l) else '-'
                for l in lineas_]
    cv, cn = clases(viejas), clases(nuevas)
    if None in cv or None in cn:
        return None                   # a significant line nobody (or everybody) owns

    def lado(cls):
        sig = {x for x in cls if x != '-'}
        return sig.pop() if len(sig) == 1 else None

    cortes = []
    for i in range(b + 1):
        for j in range(d + 1):
            if (i, j) in ((0, 0), (b, d)):
                continue
            l1, l2 = lado(cv[:i] + cn[:j]), lado(cv[i:] + cn[j:])
            if l1 and l2 and l1 != l2:
                cortes.append((i, j, l1))
    if len(cortes) != 1:
        return None
    i, j, l1 = cortes[0]
    if l1 == 'mio':
        va, vn, ia, ic = viejas[:i], nuevas[:j], a, c
    else:
        va, vn, ia, ic = viejas[i:], nuevas[j:], a + i, c + j
    cab = f'@@ -{_rango(ia, len(va))} +{_rango(ic, len(vn))} @@{m.group(5)}'
    return '\n'.join([cab] + ['-' + l for l in va] + ['+' + l for l in vn]) + '\n'


def renumerar(hunks):
    """The same -U0 hunks with their NEW line numbers as they are once the others are
    left out. `git apply --unidiff-zero` places a pure insertion by that number and has
    no line to check it against: with the one of the whole diff it lands lines away."""
    out, corrido = [], 0
    for h in hunks:
        cab, _, cuerpo = h.partition('\n')
        m = _RE_CABECERA_HUNK.match(cab)
        if not m:
            out.append(h)
            continue
        a, b = int(m.group(1)), int(m.group(2) if m.group(2) is not None else 1)
        d = int(m.group(4) if m.group(4) is not None else 1)
        c = a + corrido + (1 if b == 0 else 0) - (1 if d == 0 else 0)
        out.append(f'@@ -{a},{b} +{c},{d} @@{m.group(5)}\n{cuerpo}')
        corrido += d - b
    return out


def filtrar_parche(diff_texto, fragmentos_mios, fragmentos_ajenos=()):
    """Patch applicable with `git apply --cached --unidiff-zero` containing
    ONLY my hunks, or None if there are none. A hunk where my change and
    someone else's are glued (adjacent lines) contributes only my part when
    partir_hunk_mixto can prove the split."""
    cabecera, hunks = partir_diff(diff_texto)
    mios = []
    for h in hunks:
        if hunk_es_mio(h, fragmentos_mios, fragmentos_ajenos):
            mios.append(h)
            continue
        sub = partir_hunk_mixto(h, fragmentos_mios, fragmentos_ajenos)
        if sub:
            mios.append(sub)
    if not mios:
        return None
    parche = cabecera + ''.join(renumerar(mios))
    return parche if parche.endswith('\n') else parche + '\n'
