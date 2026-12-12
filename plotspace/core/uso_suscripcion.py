"""Uso de la SUSCRIPCIÓN de cada cuenta de CLI (cuánto te queda).

Contrato (lo lee `frontend/sections/settings/uso-cuentas.js`):

- Resultado por cuenta: `{estado, ventanas, plan, fuente, visto}`; `estado` ∈
  ok · sin_datos · sin_credencial · token_vencido · error · no_soportado.
- Ventana: `{clave, modelo, usado, reinicia}` — `clave` ∈ '5h' · 'dia' ·
  'semana' · 'mes' (o una genérica: '8h', '3d', 'periodo'); `modelo` = a qué
  modelo/pool aplica (None = la general); `usado` 0-100; `reinicia` ISO o None.

Qué se puede medir y de dónde sale (endpoints internos/no documentados de cada
proveedor, los mismos que usan sus CLIs y apps de la comunidad — CodexBar,
headroom…; si cambian, la cuenta cae a `error`/`sin_datos`, nunca rompe):

- **Claude Code** (Pro/Max): `GET https://api.anthropic.com/api/oauth/usage`
  con el access token OAuth. `five_hour` / `seven_day` y una ventana POR MODELO
  `seven_day_<modelo>` / `five_hour_<modelo>` (opus, sonnet o el que venga),
  cada una con `utilization` (0-100) y `resets_at` (ISO). Es lo que muestra `/usage`.
- **Codex** (ChatGPT Plus/Pro): `GET https://chatgpt.com/backend-api/wham/usage`
  con el access token de `auth.json` + `ChatGPT-Account-Id`
  (`rate_limit.primary_window`/`secondary_window`: `used_percent`,
  `limit_window_seconds`, `reset_at` epoch). Si falla, el ÚLTIMO snapshot que
  el propio CLI escribió en sus sesiones (`<CODEX_HOME>/sessions/**/rollout-*.jsonl`).
- **Grok Build**: `GET https://cli-chat-proxy.grok.com/v1/billing?format=credits`
  con el bearer `key` de `~/.grok/auth.json` + `x-xai-token-auth: xai-grok-cli`
  (`config.creditUsagePercent`, `config.currentPeriod{type,start,end}`,
  `subscriptionTier`).
- **Antigravity** (`agy`): `POST https://daily-cloudcode-pa.googleapis.com/
  v1internal:retrieveUserQuotaSummary` (grupos → buckets con `remainingFraction`
  y `resetTime`) con el access token de `antigravity-oauth-token`; si no trae
  nada, `cloudcode-pa…:retrieveUserQuota` (buckets por modelo). El plan, de
  `loadCodeAssist`. El token de Google dura ~1 h y NO se refresca acá: con el
  CLI parado lo normal es `token_vencido`.
- **Cursor Agent**: `GET https://cursor.com/api/usage-summary` con la cookie de
  sesión `WorkosCursorSessionToken=<userId>%3A%3A<accessToken>` armada con el
  `accessToken` (JWT) de `~/.config/cursor/auth.json` (userId = `sub` del JWT).
  Cupo MENSUAL (`individualUsage.plan.totalPercentUsed`, `billingCycleEnd`).
  Una API key (`apiKey`) no puede leer el uso → `sin_datos`.
- El resto de los CLIs no exponen su cupo: `no_soportado`.

Reglas:
- NUNCA se refresca un token acá. Refrescar rota el refresh token y dejaría
  inválida la copia que tiene el CLI (o el snapshot de la cuenta): con token
  vencido se informa `token_vencido` y el CLI lo renueva solo al usarse.
  Nada de este módulo escribe archivos.
- El token no sale nunca de este módulo (ni al log, ni a la respuesta).
- Caché de 60 s por cuenta: la sección se abre y se cierra seguido y los
  endpoints de uso tienen su propio rate-limit.
"""
import asyncio
import base64
import glob
import json
import os
import platform
import re
import time
from datetime import datetime, timezone
from typing import Optional

from plotspace.core import cli_accounts as ca

URL_CLAUDE = "https://api.anthropic.com/api/oauth/usage"
URL_CODEX = "https://chatgpt.com/backend-api/wham/usage"
URL_GROK = "https://cli-chat-proxy.grok.com/v1/billing?format=credits"
URL_CURSOR = "https://cursor.com/api/usage-summary"
URL_AGY_RESUMEN = "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary"
URL_AGY_CUOTA = "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota"
URL_AGY_PLAN = "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist"
TIPOS_SOPORTADOS = ("claude", "codex", "grok", "antigravity", "cursor")
# Usage is read from the vendors' own (undocumented) endpoints: ask rarely.
# 5 min cache (the sidebar polls every 5 min too); a forced refresh
# (`?refrescar=1`, the ⟳ in Settings) is honored at most every FORZAR_MIN_S
# per account, so nothing — not even a page looping the GET — can hammer
# them and get the accounts rate-limited.
TTL_CACHE = 300.0
FORZAR_MIN_S = 30.0
_TIMEOUT = 8.0
_UA = "jarvis-workspace"

_cache: dict = {}   # account_id → (monotonic, resultado)


# ── normalización (PURA) ────────────────────────────────────────────────────

def _num(v) -> Optional[float]:
    if isinstance(v, bool):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _pct(v) -> Optional[float]:
    f = _num(v)
    return None if f is None else max(0.0, min(100.0, f))


def _iso_desde_epoch(v) -> Optional[str]:
    f = _num(v)
    if f is None or f <= 0:
        return None
    if f > 1e12:          # milisegundos
        f /= 1000.0
    try:
        return datetime.fromtimestamp(f, tz=timezone.utc).isoformat()
    except (OverflowError, OSError, ValueError):
        return None


_FRACCION_RE = re.compile(r"(\.\d{6})\d+")


def _dt_iso(s: str) -> Optional[datetime]:
    """ISO-8601 → datetime (acepta 'Z' y fracciones de más de 6 dígitos, que
    escriben Go/protobuf). Sin zona = UTC."""
    try:
        dt = datetime.fromisoformat(_FRACCION_RE.sub(r"\1", s.strip()).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _epoch(v) -> Optional[float]:
    """Instante en epoch (s) desde epoch s/ms (número o texto) o ISO. None si no se entiende."""
    if isinstance(v, str) and not re.fullmatch(r"\s*\d+(\.\d+)?\s*", v):
        dt = _dt_iso(v)
        if dt is None:
            return None
        try:
            return dt.timestamp()
        except (OverflowError, OSError, ValueError):
            return None
    f = _num(v)
    if f is None:
        return None
    return f / 1000.0 if f > 1e12 else f


def _a_iso(v) -> Optional[str]:
    """Fecha de reinicio → ISO. Un ISO válido se devuelve TAL CUAL; un epoch se convierte."""
    if isinstance(v, str) and not re.fullmatch(r"\s*\d+(\.\d+)?\s*", v):
        return v.strip() if _dt_iso(v) else None
    return _iso_desde_epoch(v)


def _ventana(clave: str, usado: float, reinicia=None, modelo=None) -> dict:
    return {"clave": clave, "modelo": modelo or None,
            "usado": round(float(usado), 1), "reinicia": reinicia or None}


def _clave_ventana(minutos: Optional[float]) -> str:
    """Duración de la ventana (min) → clave: '5h' · 'dia' · 'semana' · 'mes', o
    una genérica ('8h', '3d') si no es ninguna de esas. Sin duración = '5h' (la
    ventana corta de codex, que en versiones viejas no la informaba)."""
    if minutos is None or minutos <= 0:
        return "5h"
    horas = minutos / 60.0
    if 4 <= horas <= 6:
        return "5h"
    if 20 <= horas <= 28:
        return "dia"
    if horas < 48:
        return f"{round(horas)}h"
    dias = horas / 24.0
    if 6 <= dias <= 8:
        return "semana"
    if 27 <= dias <= 32:
        return "mes"
    return f"{round(dias)}d"


_ORDEN_CLAVE = {"5h": 0, "dia": 1, "semana": 2, "mes": 3}

# ── claude

_CLAUDE_CAMPO_RE = re.compile(r"^(five_hour|seven_day)(?:_([a-z0-9][a-z0-9_]*))?$")
_CLAUDE_BASE = {"five_hour": "5h", "seven_day": "semana"}
# Sufijos que NO son un modelo sino otra categoría del mismo cupo.
_CLAUDE_NO_MODELO = {"oauth_apps": "OAuth apps"}


def _nombre_modelo(sufijo: str) -> str:
    """'opus' → 'Opus', 'claude_haiku' → 'Claude Haiku', 'opus_4' → 'Opus 4'."""
    if sufijo in _CLAUDE_NO_MODELO:
        return _CLAUDE_NO_MODELO[sufijo]
    return " ".join(p[:1].upper() + p[1:] for p in sufijo.split("_") if p)


def normalizar_claude(data: dict) -> list:
    """Respuesta de /api/oauth/usage → ventanas: 5 h y semana generales (modelo
    None) y una por cada `five_hour_<modelo>` / `seven_day_<modelo>` que traiga
    utilization — genérico: un modelo nuevo aparece sin tocar código."""
    if not isinstance(data, dict):
        return []
    filas = []
    for i, (campo, w) in enumerate(data.items()):
        m = _CLAUDE_CAMPO_RE.match(str(campo))
        if not m or not isinstance(w, dict):
            continue
        usado = _pct(w.get("utilization"))
        if usado is None:
            continue
        base, sufijo = m.group(1), m.group(2)
        orden = (0 if base == "five_hour" else 1, 1 if sufijo else 0, i)
        filas.append((orden, _ventana(_CLAUDE_BASE[base], usado, w.get("resets_at") or None,
                                      _nombre_modelo(sufijo) if sufijo else None)))
    filas.sort(key=lambda f: f[0])
    return [v for _, v in filas]


# ── codex

def _ventana_codex(w, minutos_campo, reset_campos) -> Optional[dict]:
    if not isinstance(w, dict):
        return None
    usado = _pct(w.get("used_percent"))
    if usado is None:
        return None
    minutos = _num(w.get(minutos_campo))
    if minutos is not None and minutos_campo == "limit_window_seconds":
        minutos /= 60.0
    reinicia = None
    for campo in reset_campos:
        if w.get(campo) is not None:
            reinicia = _iso_desde_epoch(w[campo])
            if reinicia:
                break
    return _ventana(_clave_ventana(minutos), usado, reinicia)


def normalizar_codex_wham(data: dict) -> list:
    """Respuesta de /backend-api/wham/usage → lista de ventanas."""
    rl = (data or {}).get("rate_limit") if isinstance(data, dict) else None
    if not isinstance(rl, dict):
        return []
    out = []
    for campo in ("primary_window", "secondary_window"):
        v = _ventana_codex(rl.get(campo), "limit_window_seconds", ("reset_at",))
        if v:
            out.append(v)
    return out


def normalizar_codex_rollout(rate_limits: dict, visto_ts: Optional[float] = None) -> list:
    """`rate_limits` del evento token_count de una sesión de codex → ventanas.

    Formato: {primary: {used_percent, window_minutes, resets_at | resets_in_seconds}, secondary: …}.
    `resets_in_seconds` (versiones viejas) es relativo al momento del evento."""
    if not isinstance(rate_limits, dict):
        return []
    out = []
    for campo in ("primary", "secondary"):
        w = rate_limits.get(campo)
        if not isinstance(w, dict):
            continue
        w = dict(w)
        if w.get("resets_at") is None and w.get("resets_in_seconds") is not None and visto_ts:
            try:
                w["resets_at"] = float(visto_ts) + float(w["resets_in_seconds"])
            except (TypeError, ValueError):
                pass
        v = _ventana_codex(w, "window_minutes", ("resets_at",))
        if v:
            out.append(v)
    return out


# ── grok

def _monto(v) -> Optional[float]:
    """El proxy de grok manda los montos como `{"val": n}` (o un número suelto)."""
    return _num(v.get("val")) if isinstance(v, dict) else _num(v)


def normalizar_grok(data: dict) -> list:
    """Respuesta de /v1/billing?format=credits → [ventana del período de créditos].

    `config.creditUsagePercent` (0-100) o, si falta, onDemandUsed/onDemandCap.
    La clave sale de `currentPeriod.type` (USAGE_PERIOD_TYPE_WEEKLY/MONTHLY) o
    de la duración start→end."""
    if not isinstance(data, dict):
        return []
    cfg = data.get("config")
    if not isinstance(cfg, dict):
        cfg = data if "creditUsagePercent" in data else None
    if not isinstance(cfg, dict):
        return []
    usado = _pct(cfg.get("creditUsagePercent"))
    if usado is None:
        tope, gastado = _monto(cfg.get("onDemandCap")), _monto(cfg.get("onDemandUsed"))
        if tope and tope > 0 and gastado is not None:
            usado = _pct(gastado / tope * 100.0)
    if usado is None:
        return []
    per = cfg.get("currentPeriod") if isinstance(cfg.get("currentPeriod"), dict) else {}
    inicio = per.get("start") or cfg.get("billingPeriodStart")
    fin = per.get("end") or cfg.get("billingPeriodEnd")
    tipo = str(per.get("type") or "").upper()
    if "WEEK" in tipo:
        clave = "semana"
    elif "MONTH" in tipo:
        clave = "mes"
    elif "DAI" in tipo or tipo.endswith("_DAY"):
        clave = "dia"
    else:
        a, b = _epoch(inicio), _epoch(fin)
        clave = _clave_ventana((b - a) / 60.0) if a and b and b > a else "periodo"
    return [_ventana(clave, usado, _a_iso(fin))]


def plan_grok(data: dict) -> Optional[str]:
    if not isinstance(data, dict):
        return None
    cfg = data.get("config") if isinstance(data.get("config"), dict) else {}
    return (data.get("subscriptionTier") or data.get("subscription_tier")
            or cfg.get("subscriptionTier") or None)


# ── antigravity

# Pistas del tipo de ventana en el id/nombre del bucket. Los números van con
# lookbehind para no confundir versiones de modelo ("claude-4.5-haiku" ≠ 5 h).
_HINT_SEMANA = re.compile(r"week|seven|(?<![\d.])7[ _-]?d(?:ays?)?\b")
_HINT_MES = re.compile(r"month|(?<![\d.])30[ _-]?d(?:ays?)?\b")
_HINT_DIA = re.compile(r"daily|one[ _-]?day|\bday\b|(?<![\d.])24[ _-]?h(?:ours?)?\b")
_HINT_5H = re.compile(r"five|hour|session|(?<![\d.])5[ _-]?h\b")


def _clave_bucket(b: dict, reset_ts: Optional[float], ahora: float) -> str:
    hint = " ".join(str(b.get(k) or "") for k in
                    ("window", "windowType", "bucketId", "displayName")).lower()
    minutos = _num(b.get("windowMinutes"))
    if minutos:
        return _clave_ventana(minutos)
    if _HINT_SEMANA.search(hint):
        return "semana"
    if _HINT_MES.search(hint):
        return "mes"
    if _HINT_DIA.search(hint):
        return "dia"
    if _HINT_5H.search(hint):
        return "5h"
    # Sin pista: una ventana que reinicia en > 24 h no es la de 5 h ni la diaria.
    if reset_ts is not None and reset_ts - ahora > 24 * 3600:
        return "semana"
    return "periodo"


def _usado_bucket(b: dict) -> Optional[float]:
    rem = b.get("remainingFraction")
    if rem is None and isinstance(b.get("remaining"), dict):
        rem = b["remaining"].get("remainingFraction")
    f = _num(rem)
    if f is not None:
        return _pct((1.0 - f) * 100.0)
    p = _num(b.get("remainingPercent", b.get("remaining_percent")))
    if p is not None:
        return _pct(100.0 - p)
    usado, limite = _num(b.get("used")), _num(b.get("limit"))
    if usado is not None and limite:
        return _pct(usado / limite * 100.0)
    # proto3 omite los ceros: un bucket con reinicio y SIN fracción = 0 restante.
    if b.get("resetTime") or b.get("reset_time"):
        return 100.0
    return None


def normalizar_antigravity(data: dict, ahora: Optional[float] = None) -> list:
    """retrieveUserQuotaSummary (`groups[].buckets[]`) o retrieveUserQuota
    (`buckets[]` por modelo) → ventanas, una por (pool/modelo, clave): la del
    bucket que más aprieta, con el reinicio más cercano entre los empatados."""
    if not isinstance(data, dict):
        return []
    ahora = time.time() if ahora is None else ahora
    raiz = data.get("response") if isinstance(data.get("response"), dict) else data
    if isinstance(raiz.get("quotaSummary"), dict):
        raiz = raiz["quotaSummary"]
    pares = []   # (etiqueta del pool/modelo, bucket)
    if isinstance(raiz.get("groups"), list):
        for g in raiz["groups"]:
            if not isinstance(g, dict):
                continue
            etiqueta = g.get("displayName") or g.get("name") or None
            for b in g.get("buckets") or []:
                if isinstance(b, dict):
                    pares.append((etiqueta, b))
    elif isinstance(raiz.get("buckets"), list):
        for b in raiz["buckets"]:
            if isinstance(b, dict):
                pares.append((b.get("modelId") or b.get("displayName") or None, b))
    agregadas: dict = {}
    orden_pool: dict = {}
    for etiqueta, b in pares:
        if b.get("disabled") is True:
            continue
        usado = _usado_bucket(b)
        if usado is None:
            continue
        reset_raw = next((b[k] for k in ("resetTime", "reset_time", "resetsAt", "resets_at")
                          if b.get(k) is not None), None)
        reset_ts = _epoch(reset_raw)
        clave = _clave_bucket(b, reset_ts, ahora)
        llave = (etiqueta, clave)
        orden_pool.setdefault(etiqueta, len(orden_pool))
        actual = agregadas.get(llave)
        if actual is None or usado > actual[0] + 0.5:
            agregadas[llave] = (usado, reset_ts, reset_raw)
        elif abs(usado - actual[0]) <= 0.5:
            mejor_reset = actual[1] is None or (reset_ts is not None and reset_ts < actual[1])
            agregadas[llave] = (max(usado, actual[0]),
                                reset_ts if mejor_reset else actual[1],
                                reset_raw if mejor_reset else actual[2])
    filas = sorted(agregadas.items(), key=lambda kv: (
        orden_pool[kv[0][0]], _ORDEN_CLAVE.get(kv[0][1], 9), kv[0][1]))
    return [_ventana(clave, usado, _a_iso(raw), etiqueta)
            for (etiqueta, clave), (usado, _ts, raw) in filas]


_AGY_PLANES = {"g1-pro-tier": "Google AI Pro", "g1-ultra-tier": "Google AI Ultra",
               "g1-ultra-lite-tier": "Google AI Ultra Lite"}


def plan_antigravity(data: dict) -> Optional[str]:
    """loadCodeAssist → plan (`paidTier` gana sobre `currentTier`)."""
    if not isinstance(data, dict):
        return None
    for campo in ("paidTier", "currentTier"):
        t = data.get(campo)
        if isinstance(t, dict) and (t.get("id") or t.get("name")):
            return _AGY_PLANES.get(t.get("id")) or t.get("name") or t.get("id")
    info = data.get("planInfo")
    return (info.get("planType") or None) if isinstance(info, dict) else None


def _proyecto_antigravity(data: dict) -> Optional[str]:
    p = data.get("cloudaicompanionProject") if isinstance(data, dict) else None
    if isinstance(p, dict):
        p = p.get("id") or p.get("projectId")
    return p if isinstance(p, str) and p else None


# ── cursor

def normalizar_cursor(data: dict) -> list:
    """/api/usage-summary → cupo MENSUAL del plan (clave 'mes', reinicia en
    `billingCycleEnd`). Con el desglose Auto/API del plan nuevo, además una
    ventana por cada pool (modelo 'Auto' / 'API')."""
    if not isinstance(data, dict):
        return []
    ind = data.get("individualUsage")
    plan = ind.get("plan") if isinstance(ind, dict) else None
    if not isinstance(plan, dict):
        return []
    fin = _a_iso(data.get("billingCycleEnd"))
    total = _pct(plan.get("totalPercentUsed"))
    auto, api = _pct(plan.get("autoPercentUsed")), _pct(plan.get("apiPercentUsed"))
    if total is None:
        partes = [p for p in (auto, api) if p is not None]
        if partes:
            total = sum(partes) / len(partes)
        else:
            usado, limite = _num(plan.get("used")), _num(plan.get("limit"))
            if usado is not None and limite and limite > 0:
                total = _pct(usado / limite * 100.0)
    if total is None:
        return []
    out = [_ventana("mes", total, fin)]
    if auto is not None and api is not None:
        out.append(_ventana("mes", auto, fin, "Auto"))
        out.append(_ventana("mes", api, fin, "API"))
    return out


def _vencido(epoch_o_ms, ahora=None) -> bool:
    f = _epoch(epoch_o_ms)
    if f is None or f <= 0:
        return False
    return f <= (ahora if ahora is not None else time.time())


# ── credenciales (solo lectura) ─────────────────────────────────────────────

def _de_cuenta(perfil: dict, ruta_home: Optional[str], nombre: str, extraer):
    """Credencial de la cuenta: la del HOME si es la activa (la más fresca, el
    CLI la mantiene), la del snapshot si no (o si el HOME no la tiene).
    `extraer(ruta)` → credencial o None. Solo lee."""
    rutas = []
    if perfil.get("activa") and ruta_home:
        rutas.append(ruta_home)
    rutas.append(os.path.join(ca._account_dir(perfil["id"]), nombre))
    for ruta in rutas:
        cred = extraer(ruta)
        if cred:
            return cred
    return None


def _cred_claude(perfil: dict) -> Optional[dict]:
    if perfil.get("activa"):
        cred = ca._read_json(ca._specs()["claude"]["cred_file"]) or {}
        oauth = cred.get("claudeAiOauth")
        if isinstance(oauth, dict) and oauth.get("accessToken"):
            return oauth
    snap = ca._read_json(os.path.join(ca._account_dir(perfil["id"]), "claude-account.json")) or {}
    oauth = snap.get("claudeAiOauth")
    return oauth if isinstance(oauth, dict) and oauth.get("accessToken") else None


def _home_codex(perfil: dict) -> str:
    # El dir de la cuenta ES su CODEX_HOME vivo (cli_accounts.codex_home).
    return ca._account_dir(perfil["id"])


def _cred_codex(perfil: dict) -> Optional[dict]:
    auth = ca._read_json(os.path.join(_home_codex(perfil), "auth.json")) or {}
    tokens = auth.get("tokens")
    if isinstance(tokens, dict) and tokens.get("access_token"):
        return tokens
    return None


_GROK_ISSUERS = ("https://auth.x.ai::", "https://accounts.x.ai/sign-in")


def _entrada_grok(auth) -> Optional[dict]:
    """~/.grok/auth.json = mapa `<issuer>::<client>` → perfil con el bearer en `key`."""
    if not isinstance(auth, dict):
        return None
    entradas = [(str(k), v) for k, v in auth.items()
                if isinstance(v, dict) and isinstance(v.get("key"), str) and v["key"]]
    for pref in _GROK_ISSUERS:
        for k, v in entradas:
            if k.startswith(pref):
                return v
    return entradas[0][1] if entradas else None


def _cred_grok(perfil: dict) -> Optional[dict]:
    home = ca._home_path_para(ca._specs()["grok"], "auth.json")
    return _de_cuenta(perfil, home, "auth.json", lambda r: _entrada_grok(ca._read_json(r)))


_GO_KEYRING = "go-keyring-base64:"


def token_antigravity(texto: str) -> Optional[dict]:
    """Contenido de `antigravity-oauth-token` → {access, expira (epoch|None)}.
    Es JSON (oauth2.Token de Go: access_token/expiry), suelto o bajo `token`, o
    el mismo JSON en base64 con el prefijo `go-keyring-base64:`."""
    if not isinstance(texto, str):
        return None
    texto = texto.strip()
    if texto.startswith(_GO_KEYRING):
        try:
            texto = base64.b64decode(texto[len(_GO_KEYRING):]).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return None
    try:
        data = json.loads(texto)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    tok = data.get("token") if isinstance(data.get("token"), dict) else data
    acceso = tok.get("access_token") or tok.get("accessToken")
    if not isinstance(acceso, str) or not acceso:
        return None
    exp = next((tok[k] for k in ("expiry", "expires_at", "expiresAt") if tok.get(k)), None)
    expira = _epoch(exp)
    return {"access": acceso, "expira": expira if expira and expira > 0 else None}


def _leer_texto(ruta: str) -> Optional[str]:
    try:
        with open(ruta, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return None


def _cred_antigravity(perfil: dict) -> Optional[dict]:
    return _de_cuenta(perfil, ca.antigravity_token_file(), "antigravity-oauth-token",
                      lambda r: token_antigravity(_leer_texto(r)))


def _antigravity_solo_legacy(perfil: dict) -> bool:
    """¿La cuenta tiene solo el `credentials.enc` cifrado de agy 1.0.x? (ilegible acá)."""
    rutas = [os.path.join(ca._account_dir(perfil["id"]), "credentials.enc")]
    if perfil.get("activa"):
        rutas.append(os.path.join(os.path.dirname(ca.antigravity_token_file()), "credentials.enc"))
    return any(os.path.isfile(r) for r in rutas)


def _cred_cursor(perfil: dict) -> Optional[dict]:
    def extraer(ruta):
        d = ca._read_json(ruta)
        return d if isinstance(d, dict) and (d.get("accessToken") or d.get("apiKey")) else None
    return _de_cuenta(perfil, ca._cursor_cred_file(), "auth.json", extraer)


def _jwt_claims(token: str) -> dict:
    """Payload de un JWT SIN verificar firma (solo para leer exp/sub). {} si no es uno."""
    try:
        seg = token.split(".")[1]
        seg += "=" * (-len(seg) % 4)
        data = json.loads(base64.urlsafe_b64decode(seg))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


_CURSOR_UID_RE = re.compile(r"^[A-Za-z0-9._-]+$")


def _cursor_user_id(sub) -> Optional[str]:
    """`sub` del JWT de Cursor ('auth0|user_XXXX') → 'user_XXXX'."""
    if not isinstance(sub, str):
        return None
    uid = sub.split("|")[-1].strip()
    return uid if uid and _CURSOR_UID_RE.match(uid) else None


def ultimo_rollout_codex(home: str, max_archivos: int = 40) -> Optional[dict]:
    """Último `rate_limits` que el CLI escribió en sus sesiones → {ventanas, visto}."""
    patrones = [os.path.join(home, "sessions", "**", "*.jsonl"),
                os.path.join(home, "archived_sessions", "*.jsonl")]
    archivos = []
    for p in patrones:
        archivos.extend(glob.glob(p, recursive=True))
    archivos.sort(key=lambda f: os.path.getmtime(f) if os.path.exists(f) else 0, reverse=True)
    for ruta in archivos[:max_archivos]:
        try:
            with open(ruta, encoding="utf-8", errors="replace") as f:
                lineas = f.readlines()
        except OSError:
            continue
        for linea in reversed(lineas):
            if '"rate_limits"' not in linea:
                continue
            try:
                ev = json.loads(linea)
            except ValueError:
                continue
            payload = ev.get("payload") if isinstance(ev, dict) else None
            rl = payload.get("rate_limits") if isinstance(payload, dict) else None
            if not isinstance(rl, dict):
                continue
            visto = None
            ts = ev.get("timestamp")
            if isinstance(ts, str):
                try:
                    visto = datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
                except ValueError:
                    visto = None
            if visto is None:
                visto = os.path.getmtime(ruta)
            ventanas = normalizar_codex_rollout(rl, visto)
            if ventanas:
                return {"ventanas": ventanas,
                        "visto": datetime.fromtimestamp(visto, tz=timezone.utc).isoformat()}
    return None


# ── consulta ────────────────────────────────────────────────────────────────

def _resultado(estado, ventanas=None, plan=None, fuente=None, visto=None):
    return {"estado": estado, "ventanas": ventanas or [], "plan": plan,
            "fuente": fuente, "visto": visto or datetime.now(timezone.utc).isoformat()}


async def _get_json(url: str, headers: dict):
    import httpx
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        r = await client.get(url, headers=headers)
    return r.status_code, (r.json() if r.status_code == 200 else None)


async def _post_json(url: str, headers: dict, body: dict):
    """POST de solo LECTURA (las RPC de consulta de cuota de Google son POST)."""
    import httpx
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        r = await client.post(url, headers=headers, json=body)
    return r.status_code, (r.json() if r.status_code == 200 else None)


async def _uso_claude(perfil: dict) -> dict:
    oauth = _cred_claude(perfil)
    if not oauth:
        return _resultado("sin_credencial")
    plan = oauth.get("subscriptionType") or None
    if _vencido(oauth.get("expiresAt")):
        return _resultado("token_vencido", plan=plan)
    try:
        status, data = await _get_json(URL_CLAUDE, {
            "Authorization": f"Bearer {oauth['accessToken']}",
            "anthropic-beta": "oauth-2025-04-20",
            "User-Agent": _UA,
        })
    except Exception:
        return _resultado("error", plan=plan)
    if status == 401:
        return _resultado("token_vencido", plan=plan)
    if status != 200:
        return _resultado("error", plan=plan)
    ventanas = normalizar_claude(data)
    return _resultado("ok" if ventanas else "sin_datos", ventanas, plan, "api")


async def _uso_codex(perfil: dict) -> dict:
    tokens = _cred_codex(perfil)
    home = _home_codex(perfil)
    plan = None
    if tokens:
        headers = {"Authorization": f"Bearer {tokens['access_token']}",
                   "User-Agent": "codex-cli"}
        if tokens.get("account_id"):
            headers["ChatGPT-Account-Id"] = str(tokens["account_id"])
        try:
            status, data = await _get_json(URL_CODEX, headers)
        except Exception:
            status, data = None, None
        if status == 200 and isinstance(data, dict):
            plan = data.get("plan_type") or None
            ventanas = normalizar_codex_wham(data)
            if ventanas:
                return _resultado("ok", ventanas, plan, "api")
    # Plan B: lo último que vio el propio CLI en su sesión.
    snap = ultimo_rollout_codex(home)
    if snap:
        return _resultado("ok", snap["ventanas"], plan, "sesion", snap["visto"])
    return _resultado("sin_credencial" if not tokens else "sin_datos", plan=plan)


async def _uso_grok(perfil: dict) -> dict:
    entrada = _cred_grok(perfil)
    if not entrada:
        return _resultado("sin_credencial")
    if _vencido(entrada.get("expires_at")):
        return _resultado("token_vencido")
    try:
        status, data = await _get_json(URL_GROK, {
            "Authorization": f"Bearer {entrada['key']}",
            "x-xai-token-auth": "xai-grok-cli",
            "Accept": "application/json",
            "User-Agent": _UA,
        })
    except Exception:
        return _resultado("error")
    if status == 401:
        return _resultado("token_vencido")
    if status != 200:
        return _resultado("error")
    plan = plan_grok(data)
    ventanas = normalizar_grok(data)
    return _resultado("ok" if ventanas else "sin_datos", ventanas, plan, "api")


def _ua_antigravity() -> str:
    so = "darwin" if platform.system() == "Darwin" else "linux"
    arq = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "amd64"
    return f"antigravity/hub/2.9.1 {so}/{arq}"


async def _intentar(coro):
    """(status, data) de una llamada; (None, None) si explotó (red, timeout, JSON roto)."""
    try:
        return await coro
    except Exception:
        return None, None


async def _uso_antigravity(perfil: dict) -> dict:
    tok = _cred_antigravity(perfil)
    if not tok:
        return _resultado("sin_datos" if _antigravity_solo_legacy(perfil) else "sin_credencial")
    if _vencido(tok["expira"]):
        return _resultado("token_vencido")
    headers = {"Authorization": f"Bearer {tok['access']}",
               "Content-Type": "application/json", "User-Agent": _ua_antigravity()}
    (st_plan, d_plan), (st_res, d_res) = await asyncio.gather(
        _intentar(_post_json(URL_AGY_PLAN, headers, {"metadata": {
            "ideType": "ANTIGRAVITY", "platform": "PLATFORM_UNSPECIFIED", "pluginType": "GEMINI"}})),
        _intentar(_post_json(URL_AGY_RESUMEN, headers, {})),
    )
    if 401 in (st_plan, st_res):
        return _resultado("token_vencido")
    plan = plan_antigravity(d_plan) if st_plan == 200 else None
    ventanas = normalizar_antigravity(d_res) if st_res == 200 else []
    st_cuota = None
    if not ventanas:
        proyecto = _proyecto_antigravity(d_plan) if st_plan == 200 else None
        st_cuota, d_cuota = await _intentar(
            _post_json(URL_AGY_CUOTA, headers, {"project": proyecto} if proyecto else {}))
        if st_cuota == 401:
            return _resultado("token_vencido", plan=plan)
        if st_cuota == 200:
            ventanas = normalizar_antigravity(d_cuota)
    if ventanas:
        return _resultado("ok", ventanas, plan, "api")
    alguna_ok = 200 in (st_plan, st_res, st_cuota)
    return _resultado("sin_datos" if alguna_ok else "error", plan=plan)


async def _uso_cursor(perfil: dict) -> dict:
    auth = _cred_cursor(perfil)
    if not auth:
        return _resultado("sin_credencial")
    token = auth.get("accessToken")
    if not isinstance(token, str) or not token:
        # Solo API key (CURSOR_API_KEY): no tiene acceso al uso de la cuenta.
        return _resultado("sin_datos")
    claims = _jwt_claims(token)
    if _vencido(claims.get("exp")):
        return _resultado("token_vencido")
    uid = _cursor_user_id(claims.get("sub"))
    if not uid:
        return _resultado("sin_datos")
    try:
        status, data = await _get_json(URL_CURSOR, {
            "Cookie": f"WorkosCursorSessionToken={uid}%3A%3A{token}",
            "Accept": "application/json",
            "User-Agent": _UA,
        })
    except Exception:
        return _resultado("error")
    if status == 401:
        return _resultado("token_vencido")
    if status != 200:
        return _resultado("error")
    plan = (data.get("membershipType") or None) if isinstance(data, dict) else None
    ventanas = normalizar_cursor(data)
    return _resultado("ok" if ventanas else "sin_datos", ventanas, plan, "api")


_CONSULTAS = {
    "claude": _uso_claude,
    "codex": _uso_codex,
    "grok": _uso_grok,
    "antigravity": _uso_antigravity,
    "cursor": _uso_cursor,
}


async def uso_de(perfil: dict, forzar: bool = False) -> dict:
    tipo = perfil.get("tipo")
    if tipo not in TIPOS_SOPORTADOS:
        return _resultado("no_soportado")
    ahora = time.monotonic()
    hit = _cache.get(perfil["id"])
    if hit:
        edad = ahora - hit[0]
        if edad < (FORZAR_MIN_S if forzar else TTL_CACHE):
            return hit[1]
    try:
        res = await _CONSULTAS[tipo](perfil)
    except Exception:
        res = _resultado("error")
    _cache[perfil["id"]] = (ahora, res)
    return res


async def uso_todas(forzar: bool = False) -> dict:
    """{account_id: resultado} de todas las cuentas guardadas de CLIs soportados."""
    perfiles = [p for p in ca.listar() if p["tipo"] in TIPOS_SOPORTADOS]
    resultados = await asyncio.gather(*(uso_de(p, forzar) for p in perfiles),
                                      return_exceptions=True)
    salida = {}
    for p, r in zip(perfiles, resultados):
        salida[str(p["id"])] = r if isinstance(r, dict) else _resultado("error")
    return salida


def limpiar_cache():
    _cache.clear()
