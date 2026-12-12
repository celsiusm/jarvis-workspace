"""The spoken welcome: POST (it has side effects) and synthesized ONCE.

Before: every page load did GET /api/voice/welcome → edge-tts → Microsoft's
speech service, for the same fixed phrase. Now the audio is cached on disk
(data dir) keyed by text + voice, and the endpoint is POST so a cross-site
page can't fire it blindly. The frontend only calls it when the person turned
the «Saludo hablado al abrir» switch on (off by default).
"""
import base64

from plotspace.routers import voice


def _client():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    app = FastAPI()
    app.include_router(voice.router)
    return TestClient(app)


def _fake_edge(llamadas, falla_voces=()):
    async def _sintetizar(texto, voz, ruta):
        llamadas.append((texto, voz))
        if voz in falla_voces:
            raise RuntimeError('voz caída')
        with open(ruta, 'wb') as f:
            f.write(b'MP3:' + texto.encode() + b':' + voz.encode())
    return _sintetizar


def test_welcome_es_post_no_get(monkeypatch, tmp_path):
    monkeypatch.setattr(voice, '_dir_cache_tts', lambda: str(tmp_path / 'tts'))
    monkeypatch.setattr(voice, '_sintetizar_edge', _fake_edge([]))
    c = _client()
    assert c.get('/api/voice/welcome').status_code == 405
    r = c.post('/api/voice/welcome', json={'lang': 'en'})
    assert r.status_code == 200
    assert r.json()['ok'] is True
    assert base64.b64decode(r.json()['audio_base64']).startswith(b'MP3:What should we do, sir?')


def test_welcome_sintetiza_una_sola_vez_por_texto_y_voz(monkeypatch, tmp_path):
    llamadas = []
    monkeypatch.setattr(voice, '_dir_cache_tts', lambda: str(tmp_path / 'tts'))
    monkeypatch.setattr(voice, '_sintetizar_edge', _fake_edge(llamadas))
    c = _client()
    a = c.post('/api/voice/welcome', json={'lang': 'es'}).json()['audio_base64']
    b = c.post('/api/voice/welcome', json={'lang': 'es'}).json()['audio_base64']
    assert a == b
    assert len(llamadas) == 1, 'la 2ª carga sale del disco, sin tocar edge-tts'
    # Otro idioma = otro texto y otra voz = su propia entrada.
    c.post('/api/voice/welcome', json={'lang': 'en'})
    assert len(llamadas) == 2
    assert len(list((tmp_path / 'tts').iterdir())) == 2


def test_welcome_usa_la_voz_de_respaldo_y_la_cachea(monkeypatch, tmp_path):
    llamadas = []
    monkeypatch.setattr(voice, '_dir_cache_tts', lambda: str(tmp_path / 'tts'))
    monkeypatch.setattr(voice, '_sintetizar_edge',
                        _fake_edge(llamadas, falla_voces=(voice.VOZ_PRINCIPAL,)))
    c = _client()
    r = c.post('/api/voice/welcome', json={'lang': 'es'}).json()
    assert r['audio_base64']
    assert [v for _, v in llamadas] == [voice.VOZ_PRINCIPAL, voice.VOZ_FALLBACK]
    llamadas.clear()
    c.post('/api/voice/welcome', json={'lang': 'es'})
    # Second time: whatever voice got cached answers — no network at all.
    assert llamadas == []


def test_welcome_sin_red_no_rompe(monkeypatch, tmp_path):
    monkeypatch.setattr(voice, '_dir_cache_tts', lambda: str(tmp_path / 'tts'))
    monkeypatch.setattr(voice, '_sintetizar_edge',
                        _fake_edge([], falla_voces=(voice.VOZ_EN, voice.VOZ_EN_FALLBACK)))
    r = _client().post('/api/voice/welcome', json={'lang': 'en'})
    assert r.status_code == 200
    assert r.json() == {'ok': True, 'audio_base64': None}
    assert list((tmp_path / 'tts').iterdir()) == [], 'un fallo no deja basura en la cache'


def test_clave_cache_estable_y_distinta():
    k = voice._clave_tts
    assert k('hola', 'v1') == k('hola', 'v1')
    assert k('hola', 'v1') != k('hola', 'v2')
    assert k('hola', 'v1') != k('chau', 'v1')
