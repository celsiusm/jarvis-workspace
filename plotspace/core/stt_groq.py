"""
STT remoto vía Groq: whisper-large-v3-turbo corriendo en los LPUs de Groq
(~216x tiempo real). Con STT_MOTOR=groq la transcripción sale de la CPU local
por completo — cero carga de modelo, cero RAM — y el motor local (parakeet)
queda como fallback si la llamada falla (sin red, 5xx, timeout, rate limit).

API compatible con la de OpenAI: multipart a /openai/v1/audio/transcriptions
con el WAV ya recortado/normalizado por ffmpeg (el mismo que consume el motor
local). El free tier alcanza de sobra para dictado (7.200 s de audio/hora);
la key vive en plotspace/.env (GROQ_API_KEY, jamás en el repo).
"""
import os
import re
import stat

from plotspace.core import idioma_ui

GROQ_STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"

_CLAVE_RE = re.compile(r"^gsk_[A-Za-z0-9]{20,}$")

_MODELO_DEFAULT = "whisper-large-v3-turbo"

# El dictado es corto (~12s) y Groq responde en <1s: el timeout acota el peor
# caso (red muerta a mitad de upload) para que el fallback local no espere de
# más. connect corto: sin internet falla al instante y el fallback arranca ya.
_TIMEOUT_TOTAL_S = 12.0
_TIMEOUT_CONNECT_S = 4.0


def modelo() -> str:
    """Modelo STT de Groq (GROQ_STT_MODEL para override, p.ej. whisper-large-v3)."""
    return (os.getenv("GROQ_STT_MODEL") or "").strip() or _MODELO_DEFAULT


def api_key() -> str | None:
    k = (os.getenv("GROQ_API_KEY") or "").strip()
    return k or None


def clave_parece_groq(s: str) -> bool:
    return bool(_CLAVE_RE.match((s or "").strip()))


def ruta_env_local() -> str:
    """plotspace/.env junto al paquete (gitignored)."""
    return os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".env"))


def upsert_env(path: str, clave: str, valor: str) -> None:
    """Escribe o reemplaza CLAVE=valor en un .env. 0600. No toca otras líneas."""
    linea = f"{clave}={valor}"
    d = os.path.dirname(path)
    if d:
        os.makedirs(d, exist_ok=True)
    lineas = []
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            lineas = f.read().splitlines()
    out, visto = [], False
    pref = clave + "="
    for L in lineas:
        s = L.strip()
        if s.startswith(pref) or s.startswith(clave + " ="):
            if not visto:
                out.append(linea)
                visto = True
            continue
        out.append(L)
    if not visto:
        out.append(linea)
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(out) + "\n")
    os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)


def armar_form(modelo_nombre: str, prompt: str | None, idioma: str = 'es') -> dict:
    """The fields of the transcription request. PURE. temperature=0 = same audio, same text.
    With the interface in Spanish the language is fixed (short clips are often misheard as
    another one); otherwise the model finds it out."""
    form = {"model": modelo_nombre, "temperature": "0", "response_format": "json"}
    if idioma == 'es':
        form["language"] = "es"
    if prompt:
        form["prompt"] = prompt
    return form


def parsear_respuesta(data) -> str:
    """Texto del JSON de Groq ({"text": ...}). PURA y tolerante a basura."""
    try:
        return (data.get("text") or "").strip()
    except AttributeError:
        return ""


async def transcribir(wav_path: str, prompt: str | None = None) -> str:
    """Sube el WAV a Groq y devuelve la transcripción. Levanta excepción ante
    cualquier fallo (key ausente, red, HTTP != 2xx) — el caller decide el
    fallback; acá no se degrada en silencio."""
    import httpx

    key = api_key()
    if not key:
        raise RuntimeError("GROQ_API_KEY ausente")

    with open(wav_path, "rb") as f:
        contenido = f.read()

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(_TIMEOUT_TOTAL_S, connect=_TIMEOUT_CONNECT_S)
    ) as client:
        r = await client.post(
            GROQ_STT_URL,
            headers={"Authorization": f"Bearer {key}"},
            data=armar_form(modelo(), prompt, idioma_ui.actual()),
            files={"file": ("dictado.wav", contenido, "audio/wav")},
        )
        r.raise_for_status()
        return parsear_respuesta(r.json())
