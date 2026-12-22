"""Pages Jarvis draws inside an agent's browser (never an empty tab):

  https://inicio.jarvis    the start page: its name, a search box, recent sites
  https://archivos.jarvis  «Archivos»: its folder (and the projects it was given)

Nothing is served over HTTP: Playwright's request guard answers these two names from
memory (`responder`), so they only exist inside that browser and only for that agent.
The browser can't open `file://`: this is the only way it sees the disk, and only
inside `raices`. A web page can't read them either (no CORS; a request that doesn't
come from the page itself is refused), and the HTML files the agent wrote run in an
opaque origin (CSP sandbox).
"""
import html
import mimetypes
import os
import time
from urllib.parse import parse_qs, quote, unquote, urlsplit

INICIO = 'https://inicio.jarvis/'
ARCHIVOS = 'https://archivos.jarvis/'
HOSTS = ('inicio.jarvis', 'archivos.jarvis')
MAX_TEXTO = 400_000
MAX_ARCHIVO = 30 * 1024 * 1024
_TEXTO = {'.md', '.txt', '.log', '.py', '.js', '.ts', '.tsx', '.jsx', '.json', '.css', '.sh', '.yml', '.yaml', '.toml',
          '.ini', '.cfg', '.env', '.sql', '.csv', '.xml', '.rs', '.go', '.java', '.c', '.h', '.cpp', '.rb', '.php', '.diff'}


def L(es: str, en: str) -> str:
    from plotspace.core.idioma_ui import L as _l
    return _l(es, en)


def es_propia(url: str) -> bool:
    try:
        return (urlsplit(url).hostname or '') in HOSTS
    except ValueError:
        return False


# The pages are drawn outside the app (another browser): they carry their own colors.
_CSS = '''
:root { color-scheme: light dark; --f:#f6f7f8; --c:#fff; --t:#1c2127; --s:#5c6670; --l:#dde1e6; --a:#2563eb; --h:#eceff2; }
@media (prefers-color-scheme: dark) { :root { --f:#1f2328; --c:#282d33; --t:#eceff2; --s:#a3adb8; --l:#3a4149; --a:#7aa7ff; --h:#323940; } }
* { box-sizing: border-box; } body { margin:0; background:var(--f); color:var(--t); font:15px/1.5 system-ui, "Segoe UI", Ubuntu, "DejaVu Sans", sans-serif; }
a { color:inherit; text-decoration:none; } h1 { margin:0; font-weight:600; font-size:26px; letter-spacing:-.01em; } p { margin:4px 0 0; color:var(--s); }
main { max-width:660px; margin:0 auto; padding:9vh 24px 40px; }
form { display:flex; margin:26px 0 30px; border:1px solid var(--l); border-radius:12px; background:var(--c); overflow:hidden; }
form:focus-within { border-color:var(--a); } input { flex:1; min-width:0; padding:13px 16px; border:0; outline:0; background:none; color:inherit; font:inherit; }
button { padding:0 18px; border:0; border-left:1px solid var(--l); background:none; color:var(--t); font:600 14px system-ui, sans-serif; }
h2 { margin:0 0 8px; font-size:13px; font-weight:600; color:var(--s); } ul { list-style:none; margin:0; padding:0; border:1px solid var(--l); border-radius:12px; background:var(--c); overflow:hidden; }
li + li { border-top:1px solid var(--l); } li a { display:flex; align-items:center; gap:12px; padding:9px 14px; } li a:hover { background:var(--h); }
.n { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; } .m { flex:none; color:var(--s); font-size:13px; font-variant-numeric:tabular-nums; }
.i { flex:none; width:18px; height:18px; color:var(--s); } nav { margin-bottom:14px; color:var(--s); } nav a { color:var(--a); } pre { margin:0; padding:16px; border:1px solid var(--l); border-radius:12px;
background:var(--c); overflow:auto; font:13px/1.55 "DejaVu Sans Mono", monospace; white-space:pre-wrap; overflow-wrap:anywhere; } .v { padding:28px; text-align:center; color:var(--s); }
'''
_ICONO = {'carpeta': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
          'archivo': '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>',
          'sitio': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>'}


def _svg(n: str) -> str:
    return (f'<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" '
            f'stroke-linecap="round" stroke-linejoin="round">{_ICONO[n]}</svg>')


def _pagina(titulo: str, cuerpo: str) -> str:
    from plotspace.core.idioma_ui import actual
    return (f'<!doctype html><html lang="{actual()}"><meta charset="utf-8"><title>{html.escape(titulo)}</title>'
            f'<style>{_CSS}</style><main>{cuerpo}</main></html>')


def html_inicio(nombre: str, recientes: list) -> str:
    """`recientes` = [{url, titulo}], newest first."""
    titulo = L(f'La computadora de {nombre}', f"{nombre}'s computer")
    filas = ''.join(
        f'<li><a href="{html.escape(r["url"], quote=True)}">{_svg("sitio")}<span class="n">{html.escape(r.get("titulo") or r["url"])}</span>'
        f'<span class="m">{html.escape(urlsplit(r["url"]).hostname or "")}</span></a></li>' for r in (recientes or [])[:8])
    return _pagina(titulo, (
        f'<h1>{html.escape(titulo)}</h1>'
        f'<p>{html.escape(L("Su navegador es aparte del tuyo: guarda sus propias sesiones.", "Its browser is separate from yours: it keeps its own sign-ins."))}</p>'
        f'<form action="{INICIO}ir"><input name="q" autofocus autocomplete="off" placeholder="{html.escape(L("Buscar en Google o escribir una dirección", "Search Google or type an address"))}">'
        f'<button>{html.escape(L("Ir", "Go"))}</button></form>'
        + (f'<h2>{html.escape(L("Recientes", "Recent"))}</h2><ul>{filas}</ul>' if filas else '')))


def destino_busqueda(q: str) -> str:
    """'github.com' → that site; anything else → a Google search."""
    q = str(q or '').strip()
    if not q:
        return INICIO
    if '://' in q:
        return q
    cab = q.split('/')[0]
    if ' ' not in q and ('.' in cab or cab.split(':')[0] == 'localhost') and not cab.endswith('.'):
        return ('http://' if cab.split(':')[0] in ('localhost', '127.0.0.1') else 'https://') + q
    return 'https://www.google.com/search?q=' + quote(q)


def _tamano(n: int) -> str:
    for u in ('B', 'KB', 'MB', 'GB'):
        if n < 1024 or u == 'GB':
            return f'{n:.0f} {u}' if u == 'B' else f'{n:.1f} {u}'
        n /= 1024
    return ''


def _corta(ruta: str) -> str:
    casa = os.path.expanduser('~')
    return '~' + ruta[len(casa):] if ruta == casa or ruta.startswith(casa + '/') else ruta


def _enlace(ruta: str) -> str:
    return ARCHIVOS.rstrip('/') + quote(ruta)


def html_raices(raices: list) -> str:
    filas = ''.join(f'<li><a href="{_enlace(r)}/">{_svg("carpeta")}<span class="n">{html.escape(os.path.basename(r) or r)}</span>'
                    f'<span class="m">{html.escape(_corta(r))}</span></a></li>' for r in raices)
    t = L('Archivos', 'Files')
    return _pagina(t, f'<h1>{t}</h1><p>{html.escape(L("Las carpetas de este agente.", "The folders of this agent."))}</p><br><ul>{filas}</ul>')


def html_carpeta(ruta: str, raices: list) -> str:
    try:
        nombres = sorted(os.scandir(ruta), key=lambda e: (not e.is_dir(), e.name.lower()))
    except OSError:
        nombres = []
    filas = []
    for e in nombres[:500]:
        if e.name.startswith('.'):
            continue
        try:
            st, d = e.stat(), e.is_dir()
        except OSError:
            continue
        cuando = time.strftime('%d/%m %H:%M', time.localtime(st.st_mtime))
        filas.append(f'<li><a href="{_enlace(e.path)}{"/" if d else ""}">{_svg("carpeta" if d else "archivo")}<span class="n">{html.escape(e.name)}</span>'
                     f'<span class="m">{"" if d else _tamano(st.st_size) + " · "}{cuando}</span></a></li>')
    arriba = os.path.dirname(ruta.rstrip('/'))
    en_raiz = any(os.path.realpath(ruta) == os.path.realpath(r) for r in raices)
    atras = '' if en_raiz and len(raices) == 1 else ARCHIVOS if en_raiz else _enlace(arriba) + '/'
    volver = f'<nav><a href="{atras}">← {html.escape(L("Volver", "Back"))}</a></nav>' if atras else ''
    vacia = f'<ul><li class="v">{html.escape(L("Esta carpeta está vacía.", "This folder is empty."))}</li></ul>'
    nombre = os.path.basename(ruta.rstrip('/')) or ruta
    return _pagina(nombre, f'{volver}<h1>{html.escape(nombre)}</h1>'
                   f'<p>{html.escape(_corta(ruta))}</p><br>' + (f'<ul>{"".join(filas)}</ul>' if filas else vacia))


def respuesta(url: str, nombre: str, recientes: list, raices: list) -> dict:
    """What `route.fulfill` gets for one of our addresses. Pure but for reading the disk."""
    from plotspace.core.agentes_aislado import dentro
    u = urlsplit(url)
    pagina = {'status': 200, 'content_type': 'text/html; charset=utf-8',
              'headers': {'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}}
    if u.hostname == 'inicio.jarvis':
        if u.path == '/ir':
            return {'status': 302, 'headers': {'location': destino_busqueda((parse_qs(u.query).get('q') or [''])[0])}, 'body': ''}
        if u.path != '/':
            return {'status': 404, 'body': ''}
        return {**pagina, 'body': html_inicio(nombre, recientes)}
    ruta = unquote(u.path)
    if ruta in ('', '/'):
        return {**pagina, 'body': html_raices(raices) if len(raices) != 1 else html_carpeta(raices[0], raices)}
    ruta = os.path.realpath(ruta)
    if not dentro(ruta, raices) or not os.path.exists(ruta):
        return {**pagina, 'status': 404, 'body': _pagina('404', f'<h1>{html.escape(L("Eso no está en esta computadora.", "That is not on this computer."))}</h1>'
                                                         f'<p><a href="{ARCHIVOS}">{html.escape(L("Ver los archivos", "See the files"))}</a></p>')}
    if os.path.isdir(ruta):
        return {**pagina, 'body': html_carpeta(ruta, raices)}
    ext = os.path.splitext(ruta)[1].lower()
    tam = os.path.getsize(ruta)
    if tam > MAX_ARCHIVO:
        return {**pagina, 'status': 413, 'body': _pagina('', f'<p>{html.escape(L("El archivo es muy grande para verlo acá.", "The file is too big to view here."))}</p>')}
    with open(ruta, 'rb') as f:
        datos = f.read()
    tipo = mimetypes.guess_type(ruta)[0] or ''
    if ext in _TEXTO or (tipo.startswith('text/') and ext not in ('.html', '.htm')) or (not tipo and b'\0' not in datos[:4000]):
        texto = datos[:MAX_TEXTO].decode('utf-8', 'replace')
        return {**pagina, 'body': _pagina(os.path.basename(ruta), f'<nav><a href="{_enlace(os.path.dirname(ruta))}/">← {html.escape(L("Volver", "Back"))}</a></nav>'
                                          f'<h1>{html.escape(os.path.basename(ruta))}</h1><br><pre>{html.escape(texto)}</pre>')}
    cab = {'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox allow-scripts allow-forms'}
    if ext == '.pdf':
        cab.pop('content-security-policy')
    return {'status': 200, 'content_type': tipo or 'application/octet-stream', 'headers': cab, 'body': datos}


def pedido_valido(url_pedido: str, tipo_recurso: str, url_pagina: str) -> bool:
    """Navigations, and what one of our own pages loads. A web page can't."""
    return tipo_recurso == 'document' or es_propia(url_pagina)
