"""El host en el que escucha el server lo decide uvicorn, no Jarvis: el candado
de acceso (token para quien entra desde otra máquina) tiene que leerlo IGUAL
que uvicorn o falla abierto.

Reproducido en un sandbox: `uvicorn … --host 127.0.0.1 … --host 0.0.0.0`
escuchaba en 0.0.0.0 (uvicorn toma el ÚLTIMO) pero escucha.py tomaba el
PRIMERO → token_requerido() False → GET /api/projects desde 192.0.2.2 = 200
sin token (y con eso, los WS de las terminales). Igual con UVICORN_HOST=0.0.0.0
sin --host: uvicorn la lee, escucha.py no."""
from plotspace.core import auth, escucha

UV = '/venv/lib/python3.11/site-packages/uvicorn/__main__.py'


def test_gana_el_ultimo_host_como_en_uvicorn():
    argv = [UV, 'plotspace.main:app', '--host', '127.0.0.1', '--port', '5831', '--host', '0.0.0.0']
    assert escucha.host_puerto_actuales(argv, {}) == ('0.0.0.0', '5831')
    argv = [UV, 'plotspace.main:app', '--host=127.0.0.1', '--host=0.0.0.0', '--port', '1', '--port=2']
    assert escucha.host_puerto_actuales(argv, {}) == ('0.0.0.0', '2')


def test_uvicorn_host_de_entorno_cuenta_en_el_cli_de_uvicorn():
    assert escucha.host_puerto_actuales([UV, 'plotspace.main:app'],
                                        {'UVICORN_HOST': '0.0.0.0', 'UVICORN_PORT': '4100'}) == ('0.0.0.0', '4100')
    assert escucha.host_puerto_actuales(['/venv/bin/uvicorn', 'plotspace.main:app'],
                                        {'UVICORN_HOST': '0.0.0.0'}) == ('0.0.0.0', '3000')
    # El flag le gana a la variable (precedencia de click).
    assert escucha.host_puerto_actuales([UV, 'x', '--host', '127.0.0.1'],
                                        {'UVICORN_HOST': '0.0.0.0'})[0] == '127.0.0.1'
    # `python -m plotspace` llama a uvicorn.run(): UVICORN_HOST no aplica, JARVIS_HOST sí.
    assert escucha.host_puerto_actuales(['/repo/plotspace/__main__.py'],
                                        {'UVICORN_HOST': '0.0.0.0', 'JARVIS_HOST': '127.0.0.1'})[0] == '127.0.0.1'


def test_el_argv_de_uvicorn_le_gana_a_jarvis_host():
    # JARVIS_HOST también lo leen los hooks de los agentes (a dónde CONECTARSE):
    # con uvicorn lanzado a mano, el bind real es el --host.
    argv = [UV, 'plotspace.main:app', '--host', '0.0.0.0', '--port', '4100']
    assert escucha.host_puerto_actuales(argv, {'JARVIS_HOST': '127.0.0.1', 'JARVIS_PORT': '3000'}) == ('0.0.0.0', '4100')


def test_el_cli_jarvis_sigue_mandando():
    env = {'JARVIS_BIND_HOST': '0.0.0.0', 'JARVIS_PORT': '5055'}
    assert escucha.host_puerto_actuales(['jarvis', '--puerto', '5055'], env) == ('0.0.0.0', '5055')


def test_hosts_posibles_junta_todo():
    argv = [UV, 'x', '--host', '127.0.0.1', '--host', '::1']
    assert escucha.hosts_posibles(argv, {'UVICORN_HOST': '0.0.0.0'}) == {'127.0.0.1', '::1', '0.0.0.0'}


def test_token_requerido_falla_cerrado_ante_config_ambigua(monkeypatch):
    monkeypatch.delenv('JARVIS_TOKEN', raising=False)
    monkeypatch.setattr(auth, 'host_de_escucha', lambda: '127.0.0.1')
    monkeypatch.setattr(escucha, 'hosts_posibles', lambda: {'127.0.0.1'})
    assert auth.token_requerido() is False
    monkeypatch.setattr(escucha, 'hosts_posibles', lambda: {'127.0.0.1', '0.0.0.0'})
    assert auth.token_requerido() is True
    # …y a quien entra por loopback igual no se le pide nada.
    assert auth.acceso_por_token('127.0.0.1', {}, {}, {}) == (True, False)
    assert auth.acceso_por_token('192.0.2.2', {}, {}, {})[0] is False


if __name__ == '__main__':
    import pytest
    raise SystemExit(pytest.main([__file__, '-q']))
