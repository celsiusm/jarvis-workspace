"""Tests del uso de suscripción: ventana por modelo de Claude, claves de
ventana y los CLIs nuevos (grok · antigravity · cursor).

Sin red: `_get_json` / `_post_json` se monkeypatchean. HOME, XDG y snapshots en
tempdirs — jamás se toca el HOME real. Los tokens falsos se arman por
concatenación / en runtime para no disparar el scanner de secretos."""
import asyncio
import base64
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

import pytest

from plotspace.tests._harness import fresh_db
import plotspace.core.cli_accounts as ca
import plotspace.core.uso_suscripcion as us

CLAVES_VENTANA = {"clave", "modelo", "usado", "reinicia"}


def _escribir(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(obj if isinstance(obj, str) else json.dumps(obj))


def _iso(delta_s):
    return (datetime.now(timezone.utc) + timedelta(seconds=delta_s)).isoformat()


def _jwt(claims):
    """JWT de mentira (sin firma real) armado en runtime."""
    def b64(d):
        return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
    return ".".join([b64({"alg": "none", "typ": "JWT"}), b64(claims), "firma"])


def _correr(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


@pytest.fixture
def entorno(monkeypatch, tmp_path):
    fresh_db()
    home = str(tmp_path / "home")
    snaps = str(tmp_path / "snaps")
    os.makedirs(home)
    monkeypatch.setenv("HOME", home)
    monkeypatch.setattr(ca, "HOME_DIR", home)
    monkeypatch.setattr(ca, "SNAPSHOTS_DIR", snaps)
    for var in ("CODEX_HOME", "XDG_CONFIG_HOME", "CURSOR_CONFIG_DIR", "CLAUDE_CONFIG_DIR"):
        monkeypatch.delenv(var, raising=False)
    us.limpiar_cache()
    llamadas = []   # (metodo, url, headers, body)

    async def falso_get(url, headers):
        llamadas.append(("GET", url, headers, None))
        r = falso_get.respuestas.get(url, falso_get.respuesta)
        if isinstance(r, Exception):
            raise r
        return r
    falso_get.respuesta = (200, {})
    falso_get.respuestas = {}

    async def falso_post(url, headers, body):
        llamadas.append(("POST", url, headers, body))
        r = falso_post.respuestas.get(url, (404, None))
        if isinstance(r, Exception):
            raise r
        return r
    falso_post.respuestas = {}

    monkeypatch.setattr(us, "_get_json", falso_get)
    monkeypatch.setattr(us, "_post_json", falso_post)
    yield home, snaps, falso_get, falso_post, llamadas
    us.limpiar_cache()


# ── forma de las ventanas ──────────────────────────────────────────────────

@pytest.mark.parametrize("minutos,clave", [
    (300, "5h"), (None, "5h"), (1440, "dia"), (10080, "semana"),
    (43200, "mes"), (480, "8h"), (4320, "3d"),
])
def test_clave_por_duracion(minutos, clave):
    assert us._clave_ventana(minutos) == clave


# ── claude: semana POR MODELO, genérico ────────────────────────────────────

def test_claude_ventana_por_modelo_generica_incluye_modelo_futuro():
    data = {
        "five_hour": {"utilization": 10, "resets_at": "2026-12-02T20:00:00Z"},
        "seven_day": {"utilization": 40, "resets_at": "2026-12-05T00:00:00Z"},
        "seven_day_oauth_apps": None,
        "seven_day_opus": {"utilization": 70, "resets_at": "2026-12-05T00:00:00Z"},
        "seven_day_sonnet": {"utilization": 20, "resets_at": None},
        "seven_day_fable": {"utilization": 55.54, "resets_at": "2026-12-06T00:00:00Z"},
        "seven_day_claude_haiku": {"utilization": 1},
        "five_hour_opus": {"utilization": 90},
        "seven_day_mystery": {"is_enabled": True},          # sin utilization → fuera
        "extra_usage": {"utilization": 99, "is_enabled": True},
        "iguana_necktie": None,
    }
    v = us.normalizar_claude(data)
    assert [(x["clave"], x["modelo"]) for x in v] == [
        ("5h", None), ("5h", "Opus"),
        ("semana", None), ("semana", "Opus"), ("semana", "Sonnet"),
        ("semana", "Fable"), ("semana", "Claude Haiku"),
    ]
    fable = next(x for x in v if x["modelo"] == "Fable")
    assert fable["usado"] == 55.5
    assert fable["reinicia"] == "2026-12-06T00:00:00Z"
    assert all(set(x) == CLAVES_VENTANA for x in v)


# ── grok ───────────────────────────────────────────────────────────────────

def test_normalizar_grok_semana_por_tipo():
    data = {"subscriptionTier": "SuperGrok", "config": {
        "creditUsagePercent": 42.44,
        "currentPeriod": {"type": "USAGE_PERIOD_TYPE_WEEKLY",
                          "start": "2026-11-30T00:00:00Z", "end": "2026-12-07T00:00:00Z"},
        "productUsage": [{"product": "GrokBuild", "usagePercent": 1.0}]}}
    v = us.normalizar_grok(data)
    assert v == [{"clave": "semana", "modelo": None, "usado": 42.4,
                  "reinicia": "2026-12-07T00:00:00Z"}]
    assert us.plan_grok(data) == "SuperGrok"


def test_normalizar_grok_mes_por_duracion_y_on_demand():
    data = {"config": {"onDemandUsed": {"val": 2.5}, "onDemandCap": {"val": 10},
                       "billingPeriodStart": "2026-11-01T00:00:00Z",
                       "billingPeriodEnd": "2026-12-01T00:00:00Z"}}
    v = us.normalizar_grok(data)
    assert [(x["clave"], x["usado"]) for x in v] == [("mes", 25.0)]
    assert us.normalizar_grok({"config": {"currentPeriod": {"end": "2026-12-07T00:00:00Z"}}}) == []
    assert us.normalizar_grok(None) == []
    sin_fechas = us.normalizar_grok({"config": {"creditUsagePercent": 5}})
    assert sin_fechas[0]["clave"] == "periodo" and sin_fechas[0]["reinicia"] is None


def _grok_login(home, key, expira=None, issuer="https://auth.x.ai::cid-1"):
    entrada = {"key": key, "refresh_token": "r", "email": "g@example.com",
               "auth_mode": "oidc", "user_id": "u1"}
    if expira is not None:
        entrada["expires_at"] = expira
    _escribir(os.path.join(home, ".grok", "auth.json"), {
        "https://accounts.x.ai/sign-in": {"key": "otro" + "-tok", "email": "g@example.com"},
        issuer: entrada,
    })
    return ca.capturar_actual("grok", "xAI")


def test_grok_sin_credencial(entorno):
    r = _correr(us.uso_de({"id": 501, "tipo": "grok", "activa": True}))
    assert r["estado"] == "sin_credencial"


def test_grok_ok_headers_y_token_fuera_de_la_respuesta(entorno):
    home, _, falso_get, _, llamadas = entorno
    key = "xai-" + "k" * 12
    p = _grok_login(home, key, expira=_iso(3600))
    falso_get.respuestas[us.URL_GROK] = (200, {"subscriptionTier": "SuperGrok", "config": {
        "creditUsagePercent": 12, "currentPeriod": {"type": "USAGE_PERIOD_TYPE_MONTHLY",
                                                    "end": "2026-12-31T00:00:00Z"}}})
    r = _correr(us.uso_de(p))
    assert r["estado"] == "ok" and r["plan"] == "SuperGrok" and r["fuente"] == "api"
    assert r["ventanas"] == [{"clave": "mes", "modelo": None, "usado": 12.0,
                              "reinicia": "2026-12-31T00:00:00Z"}]
    metodo, url, headers, _ = llamadas[0]
    assert (metodo, url) == ("GET", us.URL_GROK)
    assert headers["Authorization"] == "Bearer " + key       # el issuer auth.x.ai gana
    assert headers["x-xai-token-auth"] == "xai-grok-cli"
    assert key not in json.dumps(r)


def test_grok_vencido_no_llama(entorno):
    home, _, _, _, llamadas = entorno
    p = _grok_login(home, "xai-" + "v" * 12, expira=_iso(-60))
    assert _correr(us.uso_de(p))["estado"] == "token_vencido"
    assert llamadas == []
    # expires_at como epoch (segundos) también se entiende
    us.limpiar_cache()
    p2 = _grok_login(home, "xai-" + "w" * 12, expira=int(time.time()) - 60)
    assert _correr(us.uso_de(p2))["estado"] == "token_vencido"


@pytest.mark.parametrize("respuesta,estado", [
    ((401, None), "token_vencido"), ((500, None), "error"),
    (RuntimeError("sin red"), "error"), ((200, {"config": {}}), "sin_datos"),
])
def test_grok_estados_http(entorno, respuesta, estado):
    home, _, falso_get, _, _ = entorno
    p = _grok_login(home, "xai-" + "e" * 12)
    falso_get.respuestas[us.URL_GROK] = respuesta
    assert _correr(us.uso_de(p))["estado"] == estado


def test_grok_cuenta_no_activa_lee_su_snapshot(entorno):
    home, _, falso_get, _, llamadas = entorno
    pa = _grok_login(home, "xai-" + "a" * 12)
    _grok_login(home, "xai-" + "b" * 12)                  # B queda activa en el HOME
    pa = ca.obtener_perfil(pa["id"])
    assert pa["activa"] is False
    falso_get.respuestas[us.URL_GROK] = (200, {"config": {"creditUsagePercent": 1}})
    _correr(us.uso_de(pa))
    assert llamadas[0][2]["Authorization"] == "Bearer xai-" + "a" * 12


# ── antigravity ────────────────────────────────────────────────────────────

def test_token_antigravity_formatos():
    plano = json.dumps({"access_token": "ya29." + "a" * 8, "token_type": "Bearer",
                        "refresh_token": "r", "expiry": "2026-12-02T10:00:00.123456789-03:00"})
    t = us.token_antigravity(plano)
    assert t["access"].startswith("ya29.")
    assert t["expira"] == datetime(2026, 12, 2, 13, 0, 0, 123456, tzinfo=timezone.utc).timestamp()
    anidado = json.dumps({"token": {"accessToken": "tok-n", "expiresAt": 1790000000000}})
    assert us.token_antigravity(anidado) == {"access": "tok-n", "expira": 1790000000.0}
    keyring = "go-keyring-base64:" + base64.b64encode(
        json.dumps({"access_token": "tok-k", "expiry": "0001-01-01T00:00:00Z"}).encode()).decode()
    assert us.token_antigravity(keyring) == {"access": "tok-k", "expira": None}
    assert us.token_antigravity('{"refresh_token": "r"}') is None
    assert us.token_antigravity("basura") is None
    assert us.token_antigravity(None) is None


def test_normalizar_antigravity_resumen_por_pool():
    ahora = 1_790_000_000.0
    data = {"groups": [
        {"displayName": "Gemini Models", "buckets": [
            {"bucketId": "gemini-weekly", "remainingFraction": 0.25,
             "resetTime": "2026-09-25T10:00:00Z"},
            {"bucketId": "gemini-5h", "remainingFraction": "0.9",
             "resetTime": "2026-09-21T16:00:00Z"},
            {"bucketId": "gemini-5h-b", "displayName": "5 hour", "remainingFraction": 0.95,
             "resetTime": "2026-09-21T15:00:00Z"},
        ]},
        {"displayName": "Claude and GPT models", "buckets": [
            {"bucketId": "third-party-weekly", "resetTime": "2026-09-26T00:00:00Z"},   # proto3: 0 restante
            {"bucketId": "third-party-5h", "remainingFraction": 0.0, "disabled": True},
        ]},
    ]}
    v = us.normalizar_antigravity({"response": data}, ahora=ahora)
    assert [(x["modelo"], x["clave"], x["usado"]) for x in v] == [
        ("Gemini Models", "5h", 10.0),
        ("Gemini Models", "semana", 75.0),
        ("Claude and GPT models", "semana", 100.0),
    ]
    assert v[0]["reinicia"] == "2026-09-21T16:00:00Z"
    assert all(set(x) == CLAVES_VENTANA for x in v)


def test_normalizar_antigravity_buckets_por_modelo():
    ahora = 1_790_000_000.0
    lejos = datetime.fromtimestamp(ahora + 3 * 86400, tz=timezone.utc).isoformat()
    cerca = datetime.fromtimestamp(ahora + 3600, tz=timezone.utc).isoformat()
    data = {"buckets": [
        {"modelId": "gemini-2.5-pro", "remainingFraction": 0.6, "resetTime": lejos},
        {"modelId": "claude-4.5-haiku", "remainingFraction": 0.5, "resetTime": cerca},
    ]}
    v = us.normalizar_antigravity(data, ahora=ahora)
    assert [(x["modelo"], x["clave"], x["usado"]) for x in v] == [
        ("gemini-2.5-pro", "semana", 40.0), ("claude-4.5-haiku", "periodo", 50.0)]
    assert us.normalizar_antigravity(None) == []
    assert us.normalizar_antigravity({"groups": []}) == []


def test_plan_antigravity():
    assert us.plan_antigravity({"paidTier": {"id": "g1-pro-tier", "name": "x"},
                                "currentTier": {"id": "free-tier"}}) == "Google AI Pro"
    assert us.plan_antigravity({"currentTier": {"id": "standard-tier", "name": "Standard"}}) == "Standard"
    assert us.plan_antigravity({"planInfo": {"planType": "PRO"}}) == "PRO"
    assert us.plan_antigravity(None) is None


def _agy_login(home, access="ya29." + "t" * 10, expira_s=3600):
    _escribir(ca.antigravity_token_file(), {
        "access_token": access, "token_type": "Bearer", "refresh_token": "r",
        "expiry": _iso(expira_s)})
    return ca.capturar_actual("antigravity", "Google")


def test_antigravity_sin_credencial_y_legacy(entorno):
    home, _, _, _, llamadas = entorno
    r = _correr(us.uso_de({"id": 601, "tipo": "antigravity", "activa": True}))
    assert r["estado"] == "sin_credencial"
    # Solo el credentials.enc cifrado de agy 1.0.x: hay sesión pero no se puede leer.
    d = os.path.dirname(ca.antigravity_token_file())
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, "credentials.enc"), "wb") as f:
        f.write(bytes([1, 2, 3]))
    p = ca.capturar_actual("antigravity", "Legacy")
    assert _correr(us.uso_de(p))["estado"] == "sin_datos"
    assert llamadas == []


def test_antigravity_vencido_no_llama(entorno):
    home, _, _, _, llamadas = entorno
    p = _agy_login(home, expira_s=-30)
    assert _correr(us.uso_de(p))["estado"] == "token_vencido"
    assert llamadas == []


def test_antigravity_ok_desde_el_resumen(entorno):
    home, _, _, falso_post, llamadas = entorno
    access = "ya29." + "o" * 10
    p = _agy_login(home, access)
    falso_post.respuestas[us.URL_AGY_PLAN] = (200, {"paidTier": {"id": "g1-ultra-tier"}})
    falso_post.respuestas[us.URL_AGY_RESUMEN] = (200, {"groups": [
        {"displayName": "Gemini Models", "buckets": [
            {"bucketId": "gemini-weekly", "remainingFraction": 0.5, "resetTime": _iso(86400 * 3)}]}]})
    r = _correr(us.uso_de(p))
    assert r["estado"] == "ok" and r["plan"] == "Google AI Ultra" and r["fuente"] == "api"
    assert r["ventanas"][0]["clave"] == "semana" and r["ventanas"][0]["usado"] == 50.0
    assert {u for m, u, _, _ in llamadas} == {us.URL_AGY_PLAN, us.URL_AGY_RESUMEN}
    assert all(m == "POST" and h["Authorization"] == "Bearer " + access
               for m, _, h, _ in llamadas)
    assert access not in json.dumps(r)


def test_antigravity_cae_a_retrieve_user_quota_con_proyecto(entorno):
    home, _, _, falso_post, llamadas = entorno
    p = _agy_login(home)
    falso_post.respuestas[us.URL_AGY_PLAN] = (200, {
        "currentTier": {"id": "free-tier", "name": "Free"},
        "cloudaicompanionProject": {"id": "proj-123"}})
    falso_post.respuestas[us.URL_AGY_RESUMEN] = (200, {})
    falso_post.respuestas[us.URL_AGY_CUOTA] = (200, {"buckets": [
        {"modelId": "gemini-2.5-pro", "remainingFraction": 0.8, "resetTime": _iso(7200)}]})
    r = _correr(us.uso_de(p))
    assert r["estado"] == "ok" and r["plan"] == "Free"
    assert r["ventanas"][0]["modelo"] == "gemini-2.5-pro" and r["ventanas"][0]["usado"] == 20.0
    cuota = [b for m, u, _, b in llamadas if u == us.URL_AGY_CUOTA]
    assert cuota == [{"project": "proj-123"}]


@pytest.mark.parametrize("plan,resumen,cuota,estado", [
    ((401, None), (200, {}), (200, {}), "token_vencido"),
    ((200, {}), (401, None), (200, {}), "token_vencido"),
    ((500, None), (500, None), (401, None), "token_vencido"),
    ((500, None), (503, None), (500, None), "error"),
    (RuntimeError("sin red"), RuntimeError("sin red"), RuntimeError("sin red"), "error"),
    ((200, {"currentTier": {"name": "Pro"}}), (200, {}), (200, {"buckets": []}), "sin_datos"),
])
def test_antigravity_estados_http(entorno, plan, resumen, cuota, estado):
    home, _, _, falso_post, _ = entorno
    p = _agy_login(home)
    falso_post.respuestas.update({us.URL_AGY_PLAN: plan, us.URL_AGY_RESUMEN: resumen,
                                  us.URL_AGY_CUOTA: cuota})
    r = _correr(us.uso_de(p))
    assert r["estado"] == estado
    if estado == "sin_datos":
        assert r["plan"] == "Pro"


# ── cursor ─────────────────────────────────────────────────────────────────

def test_normalizar_cursor_mes_con_desglose_auto_api():
    data = {"billingCycleStart": "2026-11-15T00:00:00.000Z",
            "billingCycleEnd": "2026-12-15T00:00:00.000Z", "membershipType": "pro",
            "individualUsage": {"plan": {"enabled": True, "used": 1200, "limit": 2000,
                                         "autoPercentUsed": 30, "apiPercentUsed": 70.04,
                                         "totalPercentUsed": 60},
                                "onDemand": {"enabled": False, "used": 0, "limit": None}}}
    v = us.normalizar_cursor(data)
    assert [(x["clave"], x["modelo"], x["usado"]) for x in v] == [
        ("mes", None, 60.0), ("mes", "Auto", 30.0), ("mes", "API", 70.0)]
    assert v[0]["reinicia"] == "2026-12-15T00:00:00.000Z"


def test_normalizar_cursor_fallbacks():
    solo_centavos = {"billingCycleEnd": 1790000000000,
                     "individualUsage": {"plan": {"used": 500, "limit": 2000}}}
    v = us.normalizar_cursor(solo_centavos)
    assert [(x["clave"], x["usado"]) for x in v] == [("mes", 25.0)]
    assert v[0]["reinicia"].startswith("2026-09-21")
    assert us.normalizar_cursor({"individualUsage": {"plan": {"used": 0, "limit": 0}}}) == []
    assert us.normalizar_cursor({"teamUsage": {}}) == []
    assert us.normalizar_cursor(None) == []


def _cursor_login(home, auth):
    _escribir(os.path.join(home, ".config", "cursor", "auth.json"), auth)
    return ca.capturar_actual("cursor", "Cursor")


def test_cursor_sin_credencial(entorno):
    r = _correr(us.uso_de({"id": 701, "tipo": "cursor", "activa": True}))
    assert r["estado"] == "sin_credencial"


def test_cursor_solo_api_key_es_sin_datos_sin_llamar(entorno):
    home, _, _, _, llamadas = entorno
    p = _cursor_login(home, {"apiKey": "key_" + "c" * 12})
    assert _correr(us.uso_de(p))["estado"] == "sin_datos"
    assert llamadas == []


def test_cursor_jwt_vencido_no_llama(entorno):
    home, _, _, _, llamadas = entorno
    tok = _jwt({"sub": "auth0|user_01ABC", "exp": int(time.time()) - 60})
    p = _cursor_login(home, {"accessToken": tok, "refreshToken": "r"})
    assert _correr(us.uso_de(p))["estado"] == "token_vencido"
    assert llamadas == []


def test_cursor_ok_cookie_de_sesion(entorno):
    home, _, falso_get, _, llamadas = entorno
    tok = _jwt({"sub": "auth0|user_01ABC", "exp": int(time.time()) + 3600})
    p = _cursor_login(home, {"accessToken": tok, "refreshToken": "r"})
    falso_get.respuestas[us.URL_CURSOR] = (200, {
        "membershipType": "pro", "billingCycleEnd": "2026-12-15T00:00:00.000Z",
        "individualUsage": {"plan": {"totalPercentUsed": 12.5}}})
    r = _correr(us.uso_de(p))
    assert r["estado"] == "ok" and r["plan"] == "pro"
    assert r["ventanas"] == [{"clave": "mes", "modelo": None, "usado": 12.5,
                              "reinicia": "2026-12-15T00:00:00.000Z"}]
    _, url, headers, _ = llamadas[0]
    assert url == us.URL_CURSOR
    assert headers["Cookie"] == "WorkosCursorSessionToken=user_01ABC%3A%3A" + tok
    assert tok not in json.dumps(r)


def test_cursor_jwt_sin_sub_es_sin_datos(entorno):
    home, _, _, _, llamadas = entorno
    p = _cursor_login(home, {"accessToken": _jwt({"exp": int(time.time()) + 3600})})
    assert _correr(us.uso_de(p))["estado"] == "sin_datos"
    assert llamadas == []


@pytest.mark.parametrize("respuesta,estado", [
    ((401, None), "token_vencido"), ((403, None), "error"), ((500, None), "error"),
    (RuntimeError("sin red"), "error"), ((200, {"membershipType": "free"}), "sin_datos"),
])
def test_cursor_estados_http(entorno, respuesta, estado):
    home, _, falso_get, _, _ = entorno
    tok = _jwt({"sub": "google-oauth2|user_9", "exp": int(time.time()) + 3600})
    p = _cursor_login(home, {"accessToken": tok})
    falso_get.respuestas[us.URL_CURSOR] = respuesta
    assert _correr(us.uso_de(p))["estado"] == estado


def test_cursor_respeta_xdg_config_home(entorno, monkeypatch):
    home, _, falso_get, _, llamadas = entorno
    xdg = os.path.join(home, "xdg")
    monkeypatch.setenv("XDG_CONFIG_HOME", xdg)
    tok = _jwt({"sub": "auth0|user_X", "exp": int(time.time()) + 3600})
    _escribir(os.path.join(xdg, "cursor", "auth.json"), {"accessToken": tok})
    p = ca.capturar_actual("cursor", "XDG")
    falso_get.respuestas[us.URL_CURSOR] = (200, {
        "individualUsage": {"plan": {"totalPercentUsed": 1}}})
    assert _correr(us.uso_de(p))["estado"] == "ok"


# ── uso_todas con los tipos nuevos ─────────────────────────────────────────

def test_uso_todas_incluye_grok_antigravity_cursor(entorno):
    home, _, falso_get, falso_post, _ = entorno
    pg = _grok_login(home, "xai-" + "t" * 12)
    pa = _agy_login(home)
    pc = _cursor_login(home, {"accessToken": _jwt({"sub": "auth0|user_T",
                                                   "exp": int(time.time()) + 3600})})
    _escribir(os.path.join(home, ".qwen", "oauth_creds.json"), {"access_token": "q"})
    pq = ca.capturar_actual("qwen", "Qwen")
    falso_get.respuestas[us.URL_GROK] = (200, {"config": {"creditUsagePercent": 3}})
    falso_get.respuestas[us.URL_CURSOR] = (200, {"individualUsage": {"plan": {"totalPercentUsed": 4}}})
    falso_post.respuestas[us.URL_AGY_RESUMEN] = (200, {"groups": [{"displayName": "Gemini Models",
        "buckets": [{"bucketId": "w", "windowMinutes": 10080, "remainingFraction": 0.95}]}]})
    todas = _correr(us.uso_todas())
    assert set(todas) == {str(pg["id"]), str(pa["id"]), str(pc["id"])}   # qwen no se mide
    assert str(pq["id"]) not in todas
    assert all(todas[k]["estado"] == "ok" for k in todas)
    assert todas[str(pa["id"])]["ventanas"][0]["clave"] == "semana"


def test_uso_todas_cache_y_forzar_con_tipos_nuevos(entorno):
    home, _, falso_get, _, llamadas = entorno
    _grok_login(home, "xai-" + "c" * 12)
    falso_get.respuestas[us.URL_GROK] = (200, {"config": {"creditUsagePercent": 3}})
    _correr(us.uso_todas())
    _correr(us.uso_todas())
    assert len(llamadas) == 1
    for k, (ts, res) in list(us._cache.items()):    # past the forced-refresh floor
        us._cache[k] = (ts - us.FORZAR_MIN_S - 1, res)
    _correr(us.uso_todas(forzar=True))
    assert len(llamadas) == 2


def test_uso_de_nunca_explota(entorno, monkeypatch):
    async def rompe(perfil):
        raise ValueError("bug")
    monkeypatch.setitem(us._CONSULTAS, "grok", rompe)
    r = _correr(us.uso_de({"id": 999, "tipo": "grok", "activa": True}))
    assert r["estado"] == "error"
