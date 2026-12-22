# plotspace/tests/test_agentes_escritorio.py
"""La computadora de cada Agente: el escritorio (core/agentes_escritorio), su cliente
X11 (agentes_x11), la vista en vivo (agentes_vista) y las páginas propias
(agentes_paginas). Lo puro sin X; lo real, sólo si están Xvfb y openbox."""
import asyncio
import io
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest

from plotspace.core import agentes_escritorio as E
from plotspace.core import agentes_paginas as P
from plotspace.core import agentes_vista as VI
from plotspace.core import agentes_x11 as X


# ─── Teclado ──────────────────────────────────────────────────────────────────

def test_keysyms_y_combinaciones():
    assert X.keysym('ñ') == 0xf1 and X.keysym('Enter') == 0xff0d and X.keysym('F5') == 0xffc2
    assert X.keysym('ArrowLeft') == 0xff51 and X.keysym('😀') == 0x0101f600
    assert X.keysym('Dead') is None and X.keysym('') is None
    assert X.combo('ctrl+shift+T') == (['ctrl', 'shift'], 't')
    assert X.combo('ctrl++') == (['ctrl'], '+') and X.combo('enter') == ([], 'enter')
    for malo in ('', 'hiper+a', 'ctrl+cualquiera'):
        with pytest.raises(ValueError):
            X.combo(malo)


# ─── Vista: rectángulos y contrapresión ───────────────────────────────────────

def test_espectador_lento_recibe_menos_no_mas_tarde():
    e = VI.Espectador()
    assert e.listo
    e.cuadro(b'1')
    e.cuadro(b'2')
    assert not e.listo                       # dos sin confirmar: el próximo espera…
    e.recibido()
    assert e.listo                           # …hasta que confirma uno
    assert VI.unir((0, 0, 16, 16), (32, 8, 48, 24)) == (0, 0, 48, 24) and VI.unir(None, None) is None


def test_un_solo_control_para_toda_la_computadora():
    from plotspace.core import agentes_pc as PC
    nav, esc = PC.NavegadorAgente(901), E.EscritorioAgente(901)
    nav.tomar()
    assert esc.ctl.quien == 'persona' and nav.ctl is esc.ctl and nav.vista is esc.vista
    assert VI.de(902)[1].quien == 'agente'   # el de al lado no se entera
    VI.olvidar(901)
    VI.olvidar(902)


# ─── Qué falta y qué se limpia ────────────────────────────────────────────────

def test_faltantes():
    hay = lambda *bs: lambda b: b if b in bs else None
    assert E.faltantes(hay('Xvfb', 'openbox'), lambda: True, 'linux') == []
    assert E.faltantes(hay('openbox'), lambda: False, 'linux') == ['Xvfb', 'Pillow']
    assert E.faltantes(hay(), lambda: True, 'darwin') == ['linux']


def test_solo_se_reconocen_los_procesos_propios():
    marca = '/dev/shm/jarvis-1000-abc-'
    ps = [(1, ['Xvfb', ':100', '-fbdir', marca + '3/fb']), (2, ['Xvfb', ':101', '-fbdir', '/dev/shm/otra/fb']),
          (3, ['chromium', '--user-data-dir=/x'])]
    assert E.procesos_con(marca, ps) == [1]


# ─── Páginas propias ──────────────────────────────────────────────────────────

def test_pagina_de_inicio_y_busqueda():
    h = P.html_inicio('Ana <b>', [{'url': 'https://a.com/x?y=1&z=2', 'titulo': 'Uno'}])
    assert 'Ana &lt;b&gt;' in h and 'href="https://a.com/x?y=1&amp;z=2"' in h and 'Uno' in h
    r = P.respuesta('https://inicio.jarvis/ir?q=precio+bici', 'Ana', [], [])
    assert r['status'] == 302 and r['headers']['location'].endswith('search?q=precio%20bici')
    assert P.destino_busqueda('github.com/x') == 'https://github.com/x'
    assert P.destino_busqueda('localhost:5173') == 'http://localhost:5173'


def test_archivos_no_sale_de_sus_carpetas(tmp_path):
    casa, afuera = tmp_path / 'casa', tmp_path / 'afuera'
    casa.mkdir()
    afuera.mkdir()
    (casa / 'nota ñ.txt').write_text('<b>hola</b>')
    (casa / 'informe.html').write_text('<script>1</script>')
    (afuera / 'clave.txt').write_text('secreto')
    (casa / 'atajo').symlink_to(afuera)
    pedir = lambda ruta: P.respuesta('https://archivos.jarvis' + ruta, 'Ana', [], [str(casa)])
    assert 'nota ñ.txt' in pedir('/')['body'] and '← Volver' not in pedir('/')['body']
    assert '&lt;b&gt;hola' in pedir(f'{casa}/nota%20%C3%B1.txt')['body']
    for ruta in (f'{afuera}/clave.txt', f'{casa}/../afuera/clave.txt', f'{casa}/atajo/clave.txt', '/etc/passwd'):
        r = pedir(ruta)
        assert r['status'] == 404 and 'secreto' not in r['body']
    assert 'sandbox' in pedir(f'{casa}/informe.html')['headers']['content-security-policy']
    # Una página de internet no puede pedir tus archivos; nuestras páginas y la navegación, sí.
    assert not P.pedido_valido('https://archivos.jarvis/x', 'image', 'https://malo.com/')
    assert P.pedido_valido('https://archivos.jarvis/x', 'document', '') and P.pedido_valido('https://archivos.jarvis/x', 'image', P.ARCHIVOS)


# ─── De verdad ────────────────────────────────────────────────────────────────

@pytest.mark.skipif(bool(E.faltantes()), reason='sin Xvfb/openbox')
def test_escritorio_real(tmp_path, monkeypatch):
    """Prende, se escribe con tildes adonde está el foco, se pega, se ve sólo lo que
    cambió y al apagar no queda nada: ni procesos, ni carpeta, ni candado."""
    monkeypatch.setattr(E, '_raiz_run', lambda: str(tmp_path / 'run'))
    monkeypatch.setattr(E, 'ruta_data', lambda *p: str(tmp_path.joinpath('data', *p)))
    monkeypatch.setattr('plotspace.core.agentes.obtener', lambda aid: {'id': aid, 'nombre': 'Ana', 'toca': 'maquina',
                                                                      'carpeta_propia': str(tmp_path / 'casa')})
    (tmp_path / 'data' / 'agentes' / '77').mkdir(parents=True)

    async def correr():
        from PIL import Image
        e = E.EscritorioAgente(77)
        await e.asegurar()
        try:
            candado = f'/tmp/.X{e.n}-lock'
            assert e.n >= 100 and os.path.exists(candado)
            env = e.env()
            assert env['HOME'] == str(tmp_path / 'casa') and not any('TOKEN' in k or 'KEY' in k for k in env)
            with pytest.raises(X.ErrorX):
                X.X11(e.n)                    # sin la cookie nadie entra a esta pantalla
            v = VI.Espectador()
            e.vista.espectadores.add(v)
            await e._repartir(None, True)
            entero = v.cola.get_nowait()
            assert Image.open(io.BytesIO(entero[16:])).size == (1280, 800)
            v.recibido()
            await asyncio.to_thread(e.x.fondo, 0xff0000)
            await asyncio.sleep(0.2)
            assert e.pantalla.cambio() == (0, 0, 1280, 800) and e.pantalla.cambio() is None
            assert Image.open(io.BytesIO(e.pantalla.jpeg())).getpixel((900, 700))[0] > 240
            with pytest.raises(RuntimeError):
                await e.abrir_comando('no-existe-este-programa')
            if E.shutil.which('xterm'):
                await e.abrir_comando(f'xterm -u8 -e "bash -c \'head -n 2 > {tmp_path}/salida.txt\'"')
                assert [E.app_de_clase(w['clase']) for w in e.ventanas()] == ['terminal'] and not e.en_navegador()
                e.ctl.tomar()
                for c in 'ñandú é ¿? @':
                    await e.input_persona({'t': 'texto', 'x': c})
                await e.input_persona({'t': 'key', 'key': 'Enter'})
                await e.input_persona({'t': 'pegar', 'x': 'pegado: «ñoño»'})
                await e.input_persona({'t': 'key', 'key': 'Enter'})
                for _ in range(50):
                    await asyncio.sleep(0.1)
                    if (tmp_path / 'salida.txt').exists() and (tmp_path / 'salida.txt').read_text().count('\n') == 2:
                        break
                assert (tmp_path / 'salida.txt').read_text() == 'ñandú é ¿? @\npegado: «ñoño»\n'
            pid = e.xvfb.pid
        finally:
            await e.detener()
        assert not os.path.exists(candado) and not os.path.isdir(e.dir) and not E._vivo(pid)
    asyncio.run(correr())


@pytest.mark.skipif(bool(E.faltantes()), reason='sin Xvfb/openbox')
def test_lo_que_dejo_un_jarvis_muerto_se_limpia(tmp_path, monkeypatch):
    monkeypatch.setattr(E, '_raiz_run', lambda: str(tmp_path / 'run'))
    monkeypatch.setattr(E, 'ruta_data', lambda *p: str(tmp_path.joinpath('data', *p)))
    d = tmp_path / 'run-5'
    (d / 'fb').mkdir(parents=True)
    (d / 'xauth').write_bytes(b'')
    n = X.display_libre(300)
    p = subprocess.Popen(E.argv_xvfb(n, str(d)), stderr=subprocess.DEVNULL)
    try:
        assert E.limpiar_restos() == 1
        assert p.wait(5) is not None and not d.exists() and not os.path.exists(f'/tmp/.X{n}-lock')
    finally:
        if p.poll() is None:
            p.kill()


if __name__ == '__main__':
    sys.exit(pytest.main([__file__, '-q']))
