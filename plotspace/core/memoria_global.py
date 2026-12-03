"""
memoria_global — semilla de lecciones de entorno para proyectos nuevos.

Cada proyecto nuevo del workspace arranca con `.jarvis/memory/` vacía: el
enjambre re-tropieza con lo mismo (WSL no reenvía puertos, el 3000 es de
Jarvis, el índice git es compartido) hasta que lo aprende de nuevo. Este
módulo siembra esas lecciones de ENTORNO —las que valen para cualquier repo
corrido en este workspace— al crear el proyecto.

Dos fuentes: `SEMILLA` (curada, versionada con el código) + el store del data
dir (`memoria-global/`) con las lecciones que se promovieron antes de 2026-12
(promover y sus sugerencias se eliminaron; lo ya promovido se sigue sembrando).
El sembrado es idempotente y NUNCA pisa una memoria existente del proyecto.
"""
import os
from datetime import date

from plotspace.core.datadir import ruta_data

# Lecciones de entorno universales (mismas slugs que las canónicas de Jarvis,
# así en el propio repo NO se duplican — sembrar salta lo que ya existe).
SEMILLA = [
    {
        'slug': 'regla-de-puertos',
        'titulo': 'Regla de puertos: el 3000 es de Jarvis — chequeá antes de servir',
        'categoria': 'entorno',
        'tags': ['puertos', 'dev-server', 'entorno'],
        'cuerpo': (
            "El puerto **3000 está PROHIBIDO**: ahí corre Jarvis Workspace. Antes de "
            "levantar CUALQUIER server (dev, api, http.server): listá los puertos "
            "ocupados (`ss -tlnp` o `lsof -iTCP -sTCP:LISTEN -P -n`), elegí uno LIBRE "
            "(rango 5000-5999 u 8081-8999) y pasalo EXPLÍCITO (`--port`/`-p`/`PORT=`) "
            "— no confíes en el default de la herramienta. NUNCA mates un proceso de un "
            "puerto que no levantaste vos.\n\n"
            "**WSL no reenvía puertos nuevos:** en WSL2 un server en un puerto recién "
            "abierto escucha DENTRO de WSL (`curl` 200) pero el `localhostForwarding` a "
            "menudo NO lo reenvía al browser de Windows. Para mostrarle algo al usuario, "
            "servilo por un puerto que ya estaba vivo al boot o usá la IP de WSL "
            "(`hostname -I` → `http://<ip>:PUERTO`)."),
    },
    {
        'slug': 'indice-git-compartido-swarm',
        'titulo': 'Índice de git COMPARTIDO: nunca git add -A / commit -am',
        'categoria': 'entorno',
        'tags': ['git', 'commit', 'swarm', 'entorno'],
        'cuerpo': (
            "Todos los agentes comparten el MISMO árbol de trabajo. Un `git add -A` o "
            "`git commit -am` se lleva puesto el trabajo sin commitear de OTROS agentes "
            "dentro de tu commit. Commiteá SIEMPRE con rutas EXPLÍCITAS: "
            "`git add <ruta1> <ruta2> && git commit -m \"...\"`. Si al stagear ves "
            "archivos que no son tuyos, dejalos afuera. Mensaje en Conventional Commits."),
    },
    {
        'slug': 'gotcha-wsl-mata-procesos-detached',
        'titulo': 'WSL apaga el distro al cerrar la última consola — los detached NO sobreviven',
        'categoria': 'entorno',
        'tags': ['wsl', 'entorno', 'gotcha'],
        'cuerpo': (
            "Cerrar la última consola de WSL apaga el distro entero a los pocos "
            "segundos, matando cualquier proceso 'detached' (`&`, `nohup`, `setsid`) y "
            "el tmux server con él. Para procesos que deben sobrevivir, corrélos dentro "
            "de una sesión tmux persistente, no como huérfanos de la shell."),
    },
]

_STORE_DIRNAME = 'memoria-global'


def _store_dir(store_dir=None) -> str:
    return store_dir or ruta_data(_STORE_DIRNAME)


def _render(m: dict, hoy: str = None) -> str:
    """Memoria de la semilla → markdown con frontmatter (marca de procedencia).
    Fecha del DÍA DE SIEMBRA (antes era un literal congelado: una semilla sin
    uso envejecía hacia la cuarentena contra una fecha que no avanzaba)."""
    hoy = hoy or date.today().isoformat()
    tags = ', '.join(m.get('tags') or [])
    return (f"---\ntitulo: {m['titulo']}\ntags: [{tags}]\n"
            f"categoria: {m['categoria']}\ncreado: {hoy}\nactualizado: {hoy}\n"
            f"autor: semilla-global\nestado: vigente\norigen: semilla-global\n---\n\n"
            f"{m['cuerpo'].strip()}\n")


def _mem_dir(project_path: str) -> str:
    return os.path.join(project_path, '.jarvis', 'memory')


def sembrar(project_path: str, store_dir=None) -> int:
    """Escribe las memorias de la semilla + del store global en el proyecto,
    SIN pisar ninguna existente. Devuelve cuántas creó (0 si ya estaban todas).
    Idempotente — apto para llamarse en cada apertura de proyecto."""
    mdir = _mem_dir(project_path)
    if not os.path.isdir(mdir):
        return 0
    creadas = 0
    # 1) semilla curada (bundleada con el código)
    for m in SEMILLA:
        dest = os.path.join(mdir, m['slug'] + '.md')
        if os.path.exists(dest):
            continue
        try:
            with open(dest, 'w', encoding='utf-8') as f:
                f.write(_render(m))
            creadas += 1
        except OSError:
            pass
    # 2) store global (lecciones promovidas antes) — copia byte a byte, sin pisar
    sd = _store_dir(store_dir)
    if os.path.isdir(sd):
        for nombre in sorted(os.listdir(sd)):
            if not nombre.endswith('.md'):
                continue
            dest = os.path.join(mdir, nombre)
            if os.path.exists(dest):
                continue
            try:
                with open(os.path.join(sd, nombre), encoding='utf-8') as f:
                    contenido = f.read()
                with open(dest, 'w', encoding='utf-8') as f:
                    f.write(contenido)
                creadas += 1
            except OSError:
                pass
    return creadas
