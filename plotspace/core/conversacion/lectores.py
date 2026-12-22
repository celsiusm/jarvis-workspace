"""CLI transcript → neutral conversation items. Pure: no tmux, DB, disk or asyncio.

A reader takes one decoded JSON row and returns operations:
  {'op': 'poner', 'item': {...}}      insert or replace the item with that id
  {'op': 'quitar', 'ids': [...]}      the person rewound: those items left the conversation
  {'op': 'estado', 'estado': {...}}   partial session state (modelo, esfuerzo, modo, contexto, tareas, turno)
Items: persona, texto, pensamiento, paso, plan, pregunta, comando, aviso, compactado (shapes: frontend/sections/composer/AGENTS.md).
The formats are not documented by their CLIs: a row nobody knows is skipped, never an error.
"""
import json
import re

TOPE_TEXTO = 60_000        # a message
TOPE_SALIDA = 2_000        # preview of a tool's output; the whole of it is read on demand (`ref`)

_ANSI = re.compile(r'\x1b\[[0-9;?]*[ -/]*[@-~]')
_PEGADO = re.compile(r'\n*<pasted_content id="[^"]*">\n?(.*?)\n?</pasted_content id="[^"]*">\n?', re.S)
_RECORDATORIO = re.compile(r'<system-reminder>.*?</system-reminder>\s*', re.S)


def _etiqueta(nombre, s):
    m = re.search(rf'<{nombre}>(.*?)</{nombre}>', s, re.S)
    return _ANSI.sub('', m.group(1)).strip() if m else ''


def _corto(s, n=160):
    s = ' '.join(str(s or '').split())
    return s if len(s) <= n else s[:n - 1] + '…'


def _salida(s):
    s = _ANSI.sub('', str(s or ''))
    return {'salida': s[:TOPE_SALIDA], 'recortada': len(s) > TOPE_SALIDA}


def _contar(lineas):
    return (sum(1 for l in lineas if l.startswith('+') and not l.startswith('+++')),
            sum(1 for l in lineas if l.startswith('-') and not l.startswith('---')))


def _orden(s):
    """The whole command, only when the one-line `detalle` can't show it."""
    s = str(s or '')
    return {'orden': s[:8_000]} if len(s) > 160 or '\n' in s.strip() else {}


def _hora(o):
    return o.get('timestamp') or ''


# ─── Claude Code ─────────────────────────────────────────────────────────────

_CLASE = {'Read': 'leer', 'NotebookRead': 'leer', 'Edit': 'editar', 'MultiEdit': 'editar', 'NotebookEdit': 'editar',
          'Write': 'editar', 'Bash': 'comando', 'BashOutput': 'comando', 'KillShell': 'comando', 'Glob': 'buscar',
          'Grep': 'buscar', 'ToolSearch': 'buscar', 'WebFetch': 'web', 'WebSearch': 'web', 'Agent': 'agente',
          'Task': 'agente', 'Skill': 'otro'}
_TAREAS = {'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TodoWrite'}


class LectorClaude:
    """~/.claude/projects/<slug>/<session>.jsonl. Rows are NOT strictly in causal order (call-started and
    queue-operation are written at once, the rest ~100 ms later) and the file is a TREE (parentUuid)."""

    def __init__(self):
        self.items = {}            # id → item, in order
        self.padre = {}            # uuid → parentUuid
        self.de_uuid = {}          # uuid → ids of the items that row made
        self.tareas = {}           # id → {id, texto, estado}
        self.crear_tarea = {}      # tool_use_id → subject
        self.cola = []             # ids of queued persona items, oldest first
        self.empezados = set()     # tool ids already past their permission
        self.crudas = {}           # running tool id → (name, input), to match a permission request
        self.punta = None          # uuid of the last chained row

    def _poner(self, item, uuid=None):
        self.items[item['id']] = item
        if uuid:
            self.de_uuid.setdefault(uuid, []).append(item['id'])
        return {'op': 'poner', 'item': dict(item)}

    def fila(self, o, ref=None):
        t = o.get('type')
        if o.get('isSidechain'):
            return []
        ops = []
        u = o.get('uuid')
        if u:
            self.padre[u] = o.get('parentUuid') or o.get('logicalParentUuid')
        f = getattr(self, '_' + str(t).replace('-', '_'), None)
        if f:
            ops = f(o, ref) or []
        if u and t in ('user', 'assistant', 'system', 'attachment'):
            self.punta = u
        return ops

    # a new prompt that hangs from an older row = the person rewound (Esc before the first token, /rewind)
    def _rebobinar(self, o):
        p = o.get('parentUuid')
        if not p or not self.punta or p == self.punta:
            return []
        orden = list(self.padre)                       # file order: parallel tool calls make side branches that are NOT rewound
        if p not in self.padre:                                # further back than what was read
            ids = list(self.items)
            self.items.clear()
            return [{'op': 'quitar', 'ids': ids}] if ids else []
        despues = set(orden[orden.index(p) + 1:]) - {o.get('uuid')}
        ids = [i for uu in orden if uu in despues for i in self.de_uuid.get(uu, []) if i in self.items]
        for i in ids:
            self.items.pop(i, None)
        return [{'op': 'quitar', 'ids': ids}] if ids else []

    def _user(self, o, ref):
        c = (o.get('message') or {}).get('content')
        u, ts = o.get('uuid') or '', _hora(o)
        if o.get('isCompactSummary'):
            return []
        if isinstance(c, list):
            ops, textos, imagenes = [], [], 0
            for b in c:
                if b.get('type') == 'tool_result':
                    ops += self._resultado(o, b, ref)
                elif b.get('type') == 'text':
                    textos.append(b.get('text') or '')
                elif b.get('type') == 'image':
                    imagenes += 1
            if any(x.startswith('[Request interrupted by user') for x in textos):
                return ops + [self._poner({'id': u, 'tipo': 'aviso', 'nivel': 'info', 'clave': 'interrumpido',
                                           'texto': '', 'ts': ts}, u), self._turno(False)]
            if not textos and not imagenes:
                return ops
            c = '\n'.join(textos)
            return ops + self._persona(o, c, imagenes)
        return self._persona(o, c or '', 0) if isinstance(c, str) else []

    def _persona(self, o, c, imagenes):
        u, ts = o.get('uuid') or '', _hora(o)
        if o.get('isMeta') or c.startswith('<local-command-caveat>'):
            return []
        if '<command-name>' in c:
            return [self._poner({'id': u, 'tipo': 'comando', 'texto': (_etiqueta('command-name', c) + ' ' + _etiqueta('command-args', c)).strip(),
                                 'salida': '', 'ts': ts}, u)]
        if c.startswith('<local-command-std'):
            ult = next((i for i in reversed(list(self.items.values())) if i['tipo'] == 'comando'), None)
            if not ult:
                return []
            ult['salida'] = _etiqueta('local-command-stdout', c) or _etiqueta('local-command-stderr', c)
            return [self._poner(ult)]
        if c.startswith('<bash-input>'):
            return [self._poner({'id': u, 'tipo': 'comando', 'texto': '! ' + _etiqueta('bash-input', c), 'salida': '', 'ts': ts}, u)]
        if c.startswith('<bash-stdout>'):
            ult = next((i for i in reversed(list(self.items.values())) if i['tipo'] == 'comando'), None)
            if not ult:
                return []
            ult['salida'] = '\n'.join(x for x in (_etiqueta('bash-stdout', c), _etiqueta('bash-stderr', c)) if x)
            return [self._poner(ult)]
        if c.startswith('<task-notification>'):
            it = self.items.get(_etiqueta('tool-use-id', c))
            if it and it.get('segundo_plano'):
                it['estado'] = 'ok' if _etiqueta('status', c) == 'completed' else 'error'
                return [self._poner(it), {'op': 'estado', 'estado': {'turno': {'activo': True, 'desde': ts}}}]
            return [self._poner({'id': u, 'tipo': 'aviso', 'nivel': 'info', 'clave': 'segundo_plano',
                                 'texto': _etiqueta('summary', c), 'ts': ts}, u)]
        texto = _PEGADO.sub(lambda m: '\n' + m.group(1) + '\n', _RECORDATORIO.sub('', c)).strip('\n')
        if not texto.strip() and not imagenes:
            return []
        ops = self._rebobinar(o)
        if o.get('promptSource') == 'queued' and self.cola:          # it was already on screen as «en cola»
            ops.append({'op': 'quitar', 'ids': [self.cola.pop(0)]})
            self.items.pop(ops[-1]['ids'][0], None)
        estado = {'turno': {'activo': True, 'desde': ts}}
        if o.get('permissionMode'):
            estado['modo'] = o['permissionMode']
        return ops + [self._poner({'id': u, 'tipo': 'persona', 'texto': texto[:TOPE_TEXTO], 'imagenes': imagenes,
                                   'entrega': 'enviado', 'ts': ts}, u), {'op': 'estado', 'estado': estado}]

    def _permission_mode(self, o, ref):
        return [{'op': 'estado', 'estado': {'modo': o['permissionMode']}}] if o.get('permissionMode') else []

    def _custom_title(self, o, ref):
        return [{'op': 'estado', 'estado': {'titulo': _corto(o.get('customTitle'))}}]

    def _call_started(self, o, ref):
        i = o.get('toolUseId')
        self.empezados.add(i)
        it = self.items.get(i)
        if not it or it.get('estado') != 'corriendo':
            return []
        it['empezo'] = True
        return [self._poner(it)]

    def _queue_operation(self, o, ref):
        c, op = o.get('content') or '', o.get('operation')
        if op == 'enqueue':
            if c.startswith('<'):
                return []
            i = 'cola:' + _hora(o)
            self.cola.append(i)
            return [self._poner({'id': i, 'tipo': 'persona', 'texto': c[:TOPE_TEXTO], 'imagenes': 0, 'entrega': 'en_cola', 'ts': _hora(o)})]
        if op == 'remove':
            i = next((x for x in self.cola if self.items.get(x, {}).get('texto') == c[:TOPE_TEXTO]), None)
            if not i:
                return []
            self.cola.remove(i)
            if o.get('reason') == 'absorbed_mid_turn':                # read mid-turn: it NEVER gets a `user` row
                self.items[i]['entrega'] = 'enviado'
                return [self._poner(self.items[i])]
            self.items.pop(i)
            return [{'op': 'quitar', 'ids': [i]}]
        return []

    def _assistant(self, o, ref):
        m, u, ts = o.get('message') or {}, o.get('uuid') or '', _hora(o)
        if o.get('isApiErrorMessage'):
            t = '\n'.join(b.get('text', '') for b in m.get('content') or [])
            return [self._poner({'id': u, 'tipo': 'aviso', 'nivel': 'error', 'clave': 'api', 'codigo': o.get('apiErrorStatus'),
                                 'texto': t, 'ts': ts}, u), self._turno(False)]
        if m.get('model') == '<synthetic>':              # a filler Claude Code writes when it resumes: no model said it
            return []
        ops = []
        for n, b in enumerate(m.get('content') or []):
            t = b.get('type')
            if t == 'text' and (b.get('text') or '').strip():
                ops.append(self._poner({'id': f'{u}:{n}', 'tipo': 'texto', 'md': b['text'][:TOPE_TEXTO], 'ts': ts}, u))
            elif t == 'thinking' and (b.get('thinking') or '').strip():
                ops.append(self._poner({'id': f'{u}:{n}', 'tipo': 'pensamiento', 'texto': b['thinking'][:TOPE_TEXTO],
                                        'ms': o.get('thinkingDurationMs'), 'ts': ts}, u))
            elif t == 'tool_use':
                ops += self._llamada(b, u, ts)
        us = m.get('usage') or {}
        usados = sum(us.get(k) or 0 for k in ('input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'))
        e = {'modelo': m.get('model')}
        if o.get('effort'):
            e['esfuerzo'] = o['effort']
        if usados:
            e['contexto'] = {'usados': usados}
        ops.append({'op': 'estado', 'estado': e})
        return ops

    def _llamada(self, b, u, ts):
        n, e, i = b.get('name') or '?', b.get('input') or {}, b.get('id') or ''
        if n in _TAREAS:
            if n == 'TaskCreate':
                self.crear_tarea[i] = e.get('subject') or ''
            elif n == 'TaskUpdate' and str(e.get('taskId')) in self.tareas:
                k = str(e['taskId'])
                if e.get('status') == 'deleted':
                    self.tareas.pop(k)
                else:
                    self.tareas[k].update({k2: v for k2, v in (('estado', e.get('status')), ('texto', e.get('subject'))) if v})
            elif n == 'TodoWrite':
                self.tareas = {str(x): {'id': str(x), 'texto': d.get('content') or '', 'estado': d.get('status')}
                               for x, d in enumerate(e.get('todos') or [])}
            return [self._op_tareas()]
        self.crudas[i] = (n, e)
        base = {'id': i, 'ts': ts, 'estado': 'corriendo', 'empezo': i in self.empezados}      # not started = maybe waiting for a yes
        if n == 'AskUserQuestion':
            return [self._poner({**base, 'tipo': 'pregunta', 'preguntas': e.get('questions') or [], 'respuestas': None}, u)]
        if n == 'ExitPlanMode':
            return [self._poner({**base, 'tipo': 'plan', 'md': (e.get('plan') or '')[:TOPE_TEXTO], 'archivo': e.get('planFilePath')}, u)]
        clase = _CLASE.get(n) or ('mcp' if n.startswith('mcp__') else 'otro')
        arch = e.get('file_path') or e.get('notebook_path')
        if n == 'Write' and '/.claude/plans/' in (arch or ''):
            return []                                                # the plan comes in full with ExitPlanMode
        it = {**base, 'tipo': 'paso', 'clase': clase, 'herramienta': n, 'archivo': arch,
              'detalle': _corto(e.get('command') or e.get('pattern') or e.get('query') or e.get('url') or e.get('description')
                                or e.get('skill') or arch or (json.dumps(e, ensure_ascii=False) if e else '')),
              'que': _corto(e.get('description')) if n in ('Bash', 'Agent', 'Task') else '',
              **_orden(e.get('command') or (e.get('prompt') if n in ('Agent', 'Task') else ''))}
        return [self._poner(it, u)]

    def _resultado(self, o, b, ref):
        i = b.get('tool_use_id') or ''
        tur = o.get('toolUseResult')
        self.crudas.pop(i, None)
        if i in self.crear_tarea:
            t = (tur.get('task') if isinstance(tur, dict) else None) or {}
            if t.get('id'):
                self.tareas[str(t['id'])] = {'id': str(t['id']), 'texto': t.get('subject') or self.crear_tarea[i], 'estado': 'pending'}
            return [self._op_tareas()]
        it = self.items.get(i)
        if not it:
            return []
        c = b.get('content')
        txt = c if isinstance(c, str) else '\n'.join(x.get('text', '') for x in c or [] if isinstance(x, dict))
        negado = o.get('toolDenialKind')
        it['estado'] = ('interrumpido' if negado == 'user-rejected' else 'denegado' if negado else 'error' if b.get('is_error') else 'ok')
        if isinstance(tur, dict) and (tur.get('isAsync') or tur.get('backgroundTaskId')):
            it['estado'], it['segundo_plano'] = 'corriendo', True          # ends with its <task-notification>
            return [self._poner(it)]
        if it['tipo'] == 'pregunta':
            it['respuestas'] = tur.get('answers') if isinstance(tur, dict) else None
        elif it['tipo'] == 'paso':
            if isinstance(tur, dict) and isinstance(tur.get('structuredPatch'), list):
                l = [x for h in tur['structuredPatch'] for x in h.get('lines') or []]
                it['mas'], it['menos'] = _contar(l)
                if tur.get('type') == 'create':
                    it['mas'], it['nuevo'] = len((tur.get('content') or '').splitlines()), True
            elif it['clase'] == 'comando' and isinstance(tur, dict):
                txt = '\n'.join(x for x in (tur.get('stdout'), tur.get('stderr')) if x) or txt
            if it['estado'] != 'interrumpido' and (it['clase'] not in ('leer', 'editar') or it['estado'] != 'ok'):
                it.update(_salida(re.sub(r'</?tool_use_error>', '', txt)))
            it['ref'] = ref
        return [self._poner(it)]

    def _op_tareas(self):
        return {'op': 'estado', 'estado': {'tareas': [dict(t) for t in self.tareas.values()]}}

    def _turno(self, activo, ms=None):
        for it in self.items.values():
            if not activo and it.get('estado') == 'corriendo' and not it.get('segundo_plano'):
                it['estado'] = 'interrumpido'
        return {'op': 'estado', 'estado': {'turno': {'activo': activo, 'ms': ms}}}

    def _system(self, o, ref):
        s, u, ts = o.get('subtype'), o.get('uuid') or '', _hora(o)
        if s == 'turn_duration':
            return [{'op': 'estado', 'estado': {'turno': {'activo': False, 'ms': o.get('durationMs')}}}]
        if s == 'compact_boundary':
            return [self._poner({'id': u, 'tipo': 'compactado', 'auto': (o.get('compactMetadata') or {}).get('trigger') == 'auto', 'ts': ts}, u)]
        if s == 'informational':
            return [self._poner({'id': u, 'tipo': 'aviso', 'nivel': 'aviso' if o.get('level') == 'warning' else 'info',
                                 'clave': 'cli', 'texto': _ANSI.sub('', o.get('content') or ''), 'ts': ts}, u)]
        if s == 'local_command':
            return self._persona(o, o.get('content') or '', 0)
        return []


# ─── Codex ───────────────────────────────────────────────────────────────────

class LectorCodex:
    """$CODEX_HOME/sessions/Y/M/D/rollout-*.jsonl. Since 0.17x every visible thing is an `item_completed`; the raw
    `response_item` function_call is only used to show a command while it runs. Older `patch_apply_end` also read."""

    def __init__(self):
        self.items = {}
        self.sesion = None

    def _poner(self, it):
        self.items[it['id']] = it
        return {'op': 'poner', 'item': dict(it)}

    def fila(self, o, ref=None):
        p, ts = o.get('payload'), _hora(o)
        if not isinstance(p, dict):
            return []
        t, k = o.get('type'), p.get('type')
        if t == 'session_meta':
            self.sesion = p.get('id')
            return []
        if t == 'turn_context':
            return [{'op': 'estado', 'estado': {'modelo': p.get('model'), 'esfuerzo': p.get('effort')}}]
        if t == 'response_item':
            if k in ('function_call', 'custom_tool_call'):
                return self._llamada(p, k, ts)
            if k in ('function_call_output', 'custom_tool_call_output'):
                it = self.items.get(p.get('call_id'))
                if it and it.get('estado') == 'corriendo' and it['tipo'] == 'paso':      # no item_completed: refused or unknown tool
                    s = p.get('output') if isinstance(p.get('output'), str) else json.dumps(p.get('output'))
                    it.update(_salida(s), ref=ref, estado='denegado' if 'Rejected(' in s or 'aborted by user' in s else 'error')
                    return [self._poner(it)]
            return []
        if t != 'event_msg':
            return []
        if k == 'task_started':
            return [{'op': 'estado', 'estado': {'turno': {'activo': True, 'desde': ts},
                                                'contexto': {'ventana': p.get('model_context_window')}}}]
        if k == 'task_complete':
            return [{'op': 'estado', 'estado': {'turno': {'activo': False, 'ms': p.get('duration_ms')}}}]
        if k == 'turn_aborted':
            ops = []
            for it in self.items.values():
                if it.get('estado') == 'corriendo':
                    it['estado'] = 'interrumpido'
                    ops.append(self._poner(it))
            return ops + [self._poner({'id': 'corte:' + str(p.get('turn_id')), 'tipo': 'aviso', 'nivel': 'info', 'clave': 'interrumpido',
                                       'texto': '', 'ts': ts}), {'op': 'estado', 'estado': {'turno': {'activo': False, 'ms': p.get('duration_ms')}}}]
        if k == 'token_count' and p.get('info'):
            i = p['info']
            return [{'op': 'estado', 'estado': {'contexto': {'usados': (i.get('last_token_usage') or {}).get('total_tokens'),
                                                             'ventana': i.get('model_context_window')}}}]
        if k in ('error', 'stream_error'):
            return [self._poner({'id': 'err:' + ts, 'tipo': 'aviso', 'nivel': 'error', 'clave': 'api', 'texto': p.get('message') or '', 'ts': ts})]
        if k == 'patch_apply_end':
            return self._item({'type': 'FileChange', 'id': p.get('call_id'), 'changes': p.get('changes'),
                               'status': 'completed' if p.get('success') else 'failed'}, ts, ref, p)
        if k == 'item_completed':
            return self._item(p.get('item') or {}, ts, ref, p)
        return []

    def _llamada(self, p, k, ts):
        n, i = p.get('name'), p.get('call_id')
        try:
            a = json.loads(p.get('arguments') or '{}') if k == 'function_call' else {}
        except ValueError:
            a = {}
        if n == 'update_plan':
            return [{'op': 'estado', 'estado': {'tareas': [{'id': str(x), 'texto': s.get('step') or '', 'estado': s.get('status')}
                                                          for x, s in enumerate(a.get('plan') or [])]}}]
        if n == 'request_user_input':
            return [self._poner({'id': i, 'tipo': 'pregunta', 'estado': 'corriendo', 'preguntas': a.get('questions') or [], 'respuestas': None, 'ts': ts})]
        if n == 'apply_patch':
            fs = re.findall(r'^\*\*\* (?:Update|Add|Delete) File: (.+)$', p.get('input') or '', re.M)
            return [self._poner({'id': i, 'tipo': 'paso', 'clase': 'editar', 'herramienta': n, 'archivo': fs[0] if fs else None,
                                 'detalle': _corto(', '.join(fs)), 'que': '', 'estado': 'corriendo', 'ts': ts})]
        cmd = a.get('cmd') or a.get('command') or ''
        cmd = cmd if isinstance(cmd, str) else ' '.join(map(str, cmd))
        return [self._poner({'id': i, 'tipo': 'paso', 'clase': 'comando' if cmd else 'otro', 'herramienta': n, 'archivo': None,
                             'detalle': _corto(cmd), 'que': _corto(a.get('justification')), **_orden(cmd),
                             'estado': 'corriendo', 'ts': ts})]

    def _item(self, it, ts, ref, p):
        k, i = it.get('type'), it.get('id') or ts
        txt = lambda: '\n'.join(c.get('text') or '' for c in it.get('content') or [] if isinstance(c, dict))
        if k == 'UserMessage':
            img = sum(1 for c in it.get('content') or [] if 'image' in str(c.get('type')).lower())
            return [self._poner({'id': i, 'tipo': 'persona', 'texto': txt()[:TOPE_TEXTO], 'imagenes': img, 'entrega': 'enviado', 'ts': ts})]
        if k == 'AgentMessage':
            return [self._poner({'id': i, 'tipo': 'texto', 'md': txt()[:TOPE_TEXTO], 'ts': ts})]
        if k == 'Reasoning':
            s = '\n\n'.join(it.get('summary_text') or [])
            return [self._poner({'id': i, 'tipo': 'pensamiento', 'texto': s, 'ms': None, 'ts': ts})] if s else []
        if k == 'ContextCompaction':
            return [self._poner({'id': i, 'tipo': 'compactado', 'auto': None, 'ts': ts})]
        ms = (p.get('completed_at_ms') or 0) - (p.get('started_at_ms') or 0)
        if k == 'CommandExecution':
            c = it.get('command') or []
            pc = (it.get('parsed_cmd') or [{}])[0]
            clase = {'read': 'leer', 'list_files': 'buscar', 'search': 'buscar'}.get(pc.get('type'), 'comando')
            v = {**self.items.get(i, {}), 'id': i, 'tipo': 'paso', 'clase': clase, 'herramienta': 'exec', 'archivo': pc.get('path') if clase == 'leer' else None,
                 'detalle': _corto(c[-1] if c else ''), 'estado': 'ok' if it.get('exit_code') == 0 else 'error', 'ms': ms, 'ref': ref,
                 'ts': self.items.get(i, {}).get('ts') or ts}
            v.update(_salida(it.get('aggregated_output')))
            return [self._poner(v)]
        if k == 'FileChange':
            ops, ch = [], it.get('changes') or {}
            self.items.pop(i, None)
            if len(ch) != 1:
                ops.append({'op': 'quitar', 'ids': [i]})
            for n, (ruta, c) in enumerate(ch.items()):
                if c.get('type') == 'update':
                    mas, menos = _contar((c.get('unified_diff') or '').splitlines())
                else:
                    x = len((c.get('content') or c.get('unified_diff') or '').splitlines())
                    mas, menos = (x, 0) if c.get('type') == 'add' else (0, x)
                ops.append(self._poner({'id': i if len(ch) == 1 else f'{i}:{n}', 'tipo': 'paso', 'clase': 'editar', 'herramienta': 'apply_patch',
                                        'archivo': ruta, 'detalle': _corto(ruta), 'que': '', 'mas': mas, 'menos': menos, 'nuevo': c.get('type') == 'add',
                                        'estado': 'ok' if it.get('status') == 'completed' else 'error', 'ms': ms, 'ref': ref, 'ts': ts}))
            return ops
        return [self._poner({'id': i, 'tipo': 'paso', 'clase': 'otro', 'herramienta': k, 'archivo': None, 'detalle': _corto(it.get('query') or it.get('tool') or k),
                             'que': '', 'estado': 'ok', 'ms': ms, 'ref': ref, 'ts': ts})]


# ─── Everything about one step, on demand ────────────────────────────────────

def detalle(cli: str, fila: dict, tope: int = 400_000) -> dict:
    """{diff: [{archivo, lineas}], salida, recortada} from the row a step points to (`ref`)."""
    diff, salida = [], ''
    if cli == 'claude':
        t = fila.get('toolUseResult')
        c = next((b.get('content') for b in ((fila.get('message') or {}).get('content') or [])
                  if isinstance(b, dict) and b.get('type') == 'tool_result'), '')
        salida = c if isinstance(c, str) else '\n'.join(b.get('text') or '' for b in c or [] if isinstance(b, dict))
        if isinstance(t, dict):
            if isinstance(t.get('structuredPatch'), list) and t.get('filePath'):
                l = [x for h in t['structuredPatch'] for x in
                     [f"@@ -{h.get('oldStart')},{h.get('oldLines')} +{h.get('newStart')},{h.get('newLines')} @@"] + (h.get('lines') or [])]
                if t.get('type') == 'create':
                    l = ['+' + x for x in (t.get('content') or '').splitlines()]
                diff, salida = [{'archivo': t['filePath'], 'lineas': l}], ''
            elif 'stdout' in t or 'stderr' in t:
                salida = '\n'.join(x for x in (t.get('stdout'), t.get('stderr')) if x) or salida
    elif cli == 'codex':
        p = fila.get('payload') or {}
        it = p.get('item') or p
        for ruta, c in (it.get('changes') or {}).items():
            texto = c.get('unified_diff')
            if texto is None:
                signo = '-' if c.get('type') == 'delete' else '+'
                texto = '\n'.join(signo + x for x in (c.get('content') or '').splitlines())
            diff.append({'archivo': ruta, 'lineas': texto.splitlines()})
        if not diff:
            salida = it.get('aggregated_output') or (p.get('output') if isinstance(p.get('output'), str) else '')
    salida = _ANSI.sub('', salida or '')
    return {'diff': [{**d, 'lineas': d['lineas'][:4000]} for d in diff], 'salida': salida[:tope],
            'recortada': len(salida) > tope or any(len(d['lineas']) > 4000 for d in diff)}


LECTORES = {'claude': LectorClaude, 'codex': LectorCodex}
