# plotspace/tests/test_agentes_delegar.py
"""«Delegar a una terminal» (core/agentes_delegar): un Agente le pasa una tarea
a una terminal de Jarvis por el MISMO camino del orquestador (spawn_terminal +
tarea: origen registrado, territorio, tarea pegada con su cierre sentinel), el
chat muestra el marcador «Le pasó la tarea a…» con el id de la terminal, y el
cierre del sentinel (task_event) vuelve como resultado al agente que espera.
Sin tmux: la sesión y el pegado se reemplazan por fakes."""
import asyncio
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

import plotspace.routers.orchestrator as orch
from plotspace.core import agentes as A
from plotspace.core import agentes_computadora as C
from plotspace.core import agentes_delegar as D
from plotspace.core import agentes_flujo as F
from plotspace.core import agentes_herramientas as H
from plotspace.core.database import get_db


# ─── Puras ────────────────────────────────────────────────────────────────────

LISTA = [{'id': 1, 'nombre': 'jarvis-workspace', 'ruta': '/p/j', 'seccion': 'active'},
         {'id': 2, 'nombre': 'Web', 'ruta': '/p/w', 'seccion': 'pinned'},
         {'id': 3, 'nombre': 'web-viejo', 'ruta': '/p/v', 'seccion': 'archived'}]


def test_resolver_proyecto():
    R = D.resolver_proyecto
    assert R(2, LISTA)[0]['nombre'] == 'Web' and R('#1', LISTA)[0]['id'] == 1
    assert R('web', LISTA)[0]['id'] == 2                      # exacto (sin mayúsculas)
    assert R('jarvis', LISTA)[0]['id'] == 1                   # una parte única
    assert R('web-viejo', LISTA)[0]['id'] == 3                # archivado, pero exacto
    p, err = R('nada', LISTA)
    assert p is None and 'No encuentro' in err and '#2 «Web»' in err
    p, err = R('', LISTA)
    assert p is None and 'Decime en qué proyecto' in err
    assert R('', LISTA, defecto_pid=2)[0]['id'] == 2          # el proyecto del agente
    assert R(None, LISTA[:1])[0]['id'] == 1                   # el único
    assert R(9, LISTA)[1] == 'No hay ningún proyecto #9.'
    dos = LISTA + [{'id': 4, 'nombre': 'Web API', 'ruta': '/p/a', 'seccion': 'active'}]
    p, err = R('we', dos)
    assert p is None and 'varios' in err


def test_textos():
    assert D.normalizar_cli('Claude Code') == 'claude' and D.normalizar_cli(None) == 'claude'
    assert D.normalizar_cli('codex') == 'codex' and D.normalizar_cli('vim') is None
    t = D.texto_proyectos([{**LISTA[0], 'terminales': [{'id': 7, 'nombre': 'Backend', 'tipo_ia': 'claude',
                                                        'fase': 'trabajando', 'esperando': False}]},
                           {**LISTA[2], 'terminales': []}], agente_pid=1)
    assert '#1 «jarvis-workspace» ← trabajás acá' in t and 'terminal #7 «Backend» (claude) — trabajando' in t
    assert '(archivado)' in t and '(sin terminales abiertas)' in t
    assert D.texto_proyectos([]).startswith('La persona no tiene')
    assert D.texto_proyectos(LISTA[:1], instalados=['claude', 'codex']).startswith(
        'CLIs instalados para terminal_tarea: claude, codex.')
    assert D.clis_instalados(lambda b: '/x' if b in ('claude', 'cursor-agent') else None) == ['claude', 'cursor']
    assert D.normalizar_cli('gemini') is None, 'no hay con qué lanzarlo: abriría una consola vacía'
    r = D.resultado_texto('Backend', 'claude', 7, 'Web', 'hecha', 'tests verdes', ['abc feat: x'], ['$ ok'])
    assert r.startswith('«Backend» (Claude Code, terminal #7 en «Web») cerró la tarea: TERMINADA.')
    assert 'Motivo: tests verdes' in r and '- abc feat: x' in r and '  $ ok' in r
    assert 'Archivos que cambió' in D.resultado_texto('B', 'codex', 1, 'W', 'hecha', archivos=['a.py'])
    assert 'BLOQUEADA' in D.resultado_texto('B', 'codex', 1, 'W', 'bloqueada')


def test_permisos_y_pasos():
    assert F.categoria('mcp__jarvis__terminal_tarea') == 'comandos'        # pregunta por defecto
    assert F.decidir(None, 'comandos') == 'preguntar'
    assert F.categoria('mcp__jarvis__proyectos_ver') == 'lectura'
    assert F.categoria('mcp__jarvis__terminal_estado') == 'lectura'
    p = F.paso_de('mcp__jarvis__terminal_tarea', {'cli': 'codex', 'proyecto': 'Web', 'tarea': 'Arreglá el login'})
    assert p == {'tipo': 'terminal', 'titulo': 'Le pasó una tarea a una terminal', 'detalle': 'codex · Web: Arreglá el login'}


# ─── El camino completo (con el orquestador real y tmux falso) ────────────────

@pytest.fixture()
def entorno(tmp_path, monkeypatch):
    import plotspace.routers.terminals as term
    from plotspace.core import agent_live
    from plotspace.core.events import broadcaster
    monkeypatch.setattr(A, 'CARPETA_BASE', str(tmp_path / 'agentes'))
    monkeypatch.setattr(A, 'motor', A.Motor())
    monkeypatch.setattr(D, '_pendientes', {})
    eventos, ws, enviados, sesiones = [], [], [], []

    async def emitir(d):
        eventos.append(d)
    A.motor.emitir = emitir

    async def falso_send(tid, msg, crudo=False):
        enviados.append((tid, msg))
        return True

    async def listo(tid, timeout=30.0):
        return True

    async def nada(*a, **k):
        return None

    async def crear_sesion(tid, cwd, comando_cli=None, es_reanudacion=False):
        sesiones.append((tid, cwd, comando_cli))

    async def bc(pid, data):           # un WS de proyecto: se anota y llega a los listeners
        ws.append((pid, data))
        await broadcaster._notificar(data)

    monkeypatch.setattr(orch, 'send_to_agent', falso_send)
    monkeypatch.setattr(orch, '_esperar_agente_listo', listo)
    monkeypatch.setattr(term, '_crear_sesion_tmux', crear_sesion)
    monkeypatch.setattr(term, '_preparar_proyecto', nada)
    monkeypatch.setattr(agent_live, 'publicar_roster', nada)
    monkeypatch.setattr(broadcaster, 'broadcast', bc)
    monkeypatch.setattr(broadcaster, '_listeners', [D.on_evento])
    monkeypatch.setattr(C, 'disponible', lambda p: True)
    monkeypatch.setattr(D, 'clis_instalados', lambda which=None: list(D.CLIS))

    repo = tmp_path / 'web'
    repo.mkdir()
    subprocess.run(['git', 'init', '-q'], cwd=repo, check=True)
    conn = get_db()
    conn.execute("INSERT INTO projects (id,nombre,ruta,fecha_creacion,ultimo_acceso) VALUES (1,'Web',?,'x','x')",
                 (str(repo),))
    conn.commit()
    conn.close()
    return {'eventos': eventos, 'ws': ws, 'enviados': enviados, 'sesiones': sesiones, 'repo': repo}


def _fila(tid):
    conn = get_db()
    try:
        return dict(conn.execute('SELECT * FROM terminals WHERE id=?', (tid,)).fetchone())
    finally:
        conn.close()


def test_delegar_y_esperar_el_cierre(entorno):
    ev, ws = entorno['eventos'], entorno['ws']
    a = A.crear({'nombre': 'Ana', 'project_id': 1})
    assert 'terminal_tarea' in {t['name'] for t in H.catalogo(a)}

    async def correr():
        t = asyncio.create_task(H.llamar(A.motor, a, 'terminal_tarea', {
            'cli': 'codex', 'tarea': 'OBJETIVO: arreglar el login. CRITERIO: tests verdes.',
            'nombre': 'Login', 'archivos': ['src/login.py']}))
        for _ in range(100):
            if D._pendientes:
                break
            await asyncio.sleep(0.02)
        await asyncio.gather(*list(orch._tareas_fondo))          # la entrega de la tarea (fake)
        (tid,) = list(D._pendientes)
        assert not t.done()                                     # esperando el cierre

        # La terminal nació por el camino del orquestador: origen + tarea + CLI + territorio.
        fila = _fila(tid)
        assert fila['origen'] == 'jarvis' and fila['tipo_ia'] == 'codex' and fila['nombre'] == 'Login'
        assert fila['tarea'].startswith('OBJETIVO: arreglar el login') and fila['orquestacion'].startswith('Ana: ')
        assert entorno['sesiones'][0][0] == tid and entorno['sesiones'][0][2].split('; ')[-1].startswith('codex')
        ((tid_env, texto),) = entorno['enviados']
        assert tid_env == tid and 'src/login.py' in texto and '.jarvis/jv done' in texto
        assert any(d['type'] == 'terminal_creada' and d['terminal']['id'] == tid for _, d in ws)
        assert any(d['type'] == 'agentes_update' for _, d in ws)

        # El marcador del chat, con lo necesario para saltar a la terminal.
        (marca,) = [m for m in A.mensajes(a['id']) if (m['meta'] or {}).get('tipo') == 'delegacion']
        assert marca['rol'] == 'aviso'
        assert marca['texto'] in ('Le pasó la tarea a Login', 'Handed the task to Login')   # según el idioma de la UI
        assert marca['meta']['terminal_id'] == tid and marca['meta']['project_id'] == 1
        assert marca['meta']['estado'] == 'trabajando' and marca['meta']['cli_nombre'] == 'Codex'
        assert any(e['type'] == 'agente_delegacion' and e['estado'] == 'trabajando' for e in ev)

        # Un commit mientras trabaja y el cierre del sentinel → el resultado vuelve al agente.
        repo = entorno['repo']
        (repo / 'login.py').write_text('ok')
        subprocess.run(['git', 'add', 'login.py'], cwd=repo, check=True)
        subprocess.run(['git', '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm',
                        'fix(login): arregla el login'], cwd=repo, check=True)
        await orch.procesar_task_event_interno(tid, 'TASK_DONE', 1, motivo='tests verdes')
        r = await asyncio.wait_for(t, 5)
        texto = r['content'][0]['text']
        assert 'cerró la tarea: TERMINADA' in texto and 'Motivo: tests verdes' in texto
        assert 'fix(login): arregla el login' in texto
        marca = next(m for m in A.mensajes(a['id']) if m['id'] == marca['id'])
        assert marca['meta']['estado'] == 'hecha' and marca['meta']['motivo'] == 'tests verdes'
        assert marca['meta']['commits'] and 'agente_mensaje_actualizado' in [e['type'] for e in ev]
        assert D.delegaciones(a['id'])[0]['estado'] == 'hecha'
        assert D._pendientes == {}
    asyncio.run(correr())


def test_delegar_sin_esperar_y_consultar(entorno):
    a = A.crear({'nombre': 'Ana', 'toca': 'maquina'})

    async def correr():
        r = await H.llamar(A.motor, a, 'terminal_tarea', {'proyecto': 'web', 'tarea': 'hacé X', 'esperar': False})
        texto = r['content'][0]['text']
        assert 'Le pasé la tarea a «Claude Code · Ana»' in texto and 'terminal_estado' in texto
        await asyncio.gather(*list(orch._tareas_fondo))
        (tid,) = list(D._pendientes)
        r = await H.llamar(A.motor, a, 'terminal_estado', {'terminal_id': tid})
        assert f'Terminal #{tid} «Claude Code · Ana» (claude) en «Web»' in r['content'][0]['text']
        assert 'Todavía no cerró' in r['content'][0]['text']
        r = await H.llamar(A.motor, a, 'proyectos_ver', {})
        assert '#1 «Web»' in r['content'][0]['text'] and f'terminal #{tid}' in r['content'][0]['text']

        # Tras un reinicio (nada en memoria) el cierre igual encuentra su marcador.
        D._pendientes.clear()
        await orch.procesar_task_event_interno(tid, 'TASK_BLOCKED', 1, motivo='falta una clave')
        d = D.delegaciones(a['id'])[0]
        assert d['estado'] == 'bloqueada' and d['motivo'] == 'falta una clave'
        r = await H.llamar(A.motor, a, 'terminal_estado', {'terminal_id': tid})
        assert 'Último cierre: bloqueada' in r['content'][0]['text']
        r = await H.llamar(A.motor, a, 'terminal_estado', {'terminal_id': 999})
        assert 'No hay una terminal #999' in r['content'][0]['text']
    asyncio.run(correr())


def test_errores_de_delegacion(entorno, monkeypatch):
    a = A.crear({'nombre': 'Ana', 'toca': 'maquina'})

    async def correr():
        r = await H.llamar(A.motor, a, 'terminal_tarea', {'proyecto': 'web', 'tarea': ''})
        assert r['isError'] and 'Falta la tarea' in r['content'][0]['text']
        r = await H.llamar(A.motor, a, 'terminal_tarea', {'proyecto': 'web', 'tarea': 'x', 'cli': 'vim'})
        assert r['isError'] and 'CLI no soportado' in r['content'][0]['text']
        r = await H.llamar(A.motor, a, 'terminal_tarea', {'proyecto': 'otro', 'tarea': 'x'})
        assert r['isError'] and 'No encuentro el proyecto' in r['content'][0]['text']
        monkeypatch.setattr(D, 'clis_instalados', lambda which=None: ['claude'])
        r = await H.llamar(A.motor, a, 'terminal_tarea', {'proyecto': 1, 'tarea': 'x', 'cli': 'codex'})
        assert r['isError'] and 'Codex no está instalado' in r['content'][0]['text'] and 'claude' in r['content'][0]['text']
        monkeypatch.setattr('plotspace.routers.terminals.MAX_TERMINALES', 0)
        r = await H.llamar(A.motor, a, 'terminal_tarea', {'proyecto': 1, 'tarea': 'x'})
        assert r['isError'] and 'tope' in r['content'][0]['text']
        C.guardar_partes({'terminales': False})
        r = await H.llamar(A.motor, a, 'terminal_tarea', {'proyecto': 1, 'tarea': 'x'})
        assert r['isError'] and 'apagó eso' in r['content'][0]['text']
    monkeypatch.setattr(C, 'ruta_data', lambda *p: str(entorno['repo'].parent.joinpath('d', *p)))
    monkeypatch.setattr(C, '_cache', None)
    asyncio.run(correr())


def test_pide_permiso_como_un_comando(entorno):
    a = A.crear({'nombre': 'Ana'})
    m = A.motor

    async def correr():
        m._tarea_ok[a['id']] = set()
        t = asyncio.create_task(m.permiso(a['id'], {'tool_name': 'mcp__jarvis__terminal_tarea',
                                                    'input': {'tarea': 'borrar todo', 'proyecto': 'Web'}}))
        for _ in range(100):
            if m.pendientes(a['id']):
                break
            await asyncio.sleep(0.02)
        (p,) = m.pendientes(a['id'])
        assert p['categoria'] == 'comandos' and p['tipo'] == 'terminal' and 'borrar todo' in p['detalle']
        m.responder(a['id'], p['id'], 'denegar')
        assert (await t)['behavior'] == 'deny'
    asyncio.run(correr())


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
