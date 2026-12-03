"""
Endpoints para plugins de Claude Code y skills .md del proyecto.

Plugins (formato Claude Code):
  - Instalados: ~/.claude/plugins/installed_plugins.json
  - Marketplace: ~/.claude/plugins/marketplaces/claude-plugins-official/{plugins,external_plugins}/*

Skills del proyecto (formato .md):
  - {project_path}/.claude/skills/{nombre}.md   (flat)
  - {project_path}/.claude/skills/{nombre}/SKILL.md  (convención Claude Code)

Todo es de LECTURA salvo las skills .md del proyecto (archivos que Claude
Code descubre solo). (El "toggle" de plugins por proyecto —que solo anotaba
texto en el CLAUDE.md y no prendía nada en Claude Code— y la tabla
project_skills se eliminaron en 2026-12.)
"""
import json
import os
import re

from fastapi import APIRouter, HTTPException

from plotspace.core.database import get_db

router = APIRouter(tags=["plugins"])

# Paths
PLUGINS_DIR    = os.path.expanduser('~/.claude/plugins')
INSTALLED_JSON = os.path.join(PLUGINS_DIR, 'installed_plugins.json')
MARKETPLACES   = os.path.join(PLUGINS_DIR, 'marketplaces')


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _humanize(plugin_id: str) -> str:
    """superpowers → Superpowers, frontend-design → Frontend Design"""
    base = plugin_id.split('@')[0]
    return ' '.join(p.capitalize() for p in re.split(r'[-_]', base) if p)


def _leer_installed_plugins() -> dict:
    """Devuelve el JSON crudo de installed_plugins.json o estructura vacía."""
    try:
        if not os.path.isfile(INSTALLED_JSON):
            return {'plugins': {}}
        with open(INSTALLED_JSON, 'r', encoding='utf-8') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {'plugins': {}}
    except Exception as e:
        print(f'[plugins] Error leyendo installed_plugins.json: {e}')
        return {'plugins': {}}


def _leer_manifest_plugin(plugin_dir: str) -> dict:
    """Lee plugin.json o .claude-plugin/plugin.json. Devuelve {name, description, author} o {}."""
    candidatos = [
        os.path.join(plugin_dir, '.claude-plugin', 'plugin.json'),
        os.path.join(plugin_dir, 'plugin.json'),
    ]
    for ruta in candidatos:
        if os.path.isfile(ruta):
            try:
                with open(ruta, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                return data if isinstance(data, dict) else {}
            except Exception:
                continue
    return {}





# ═══ ENDPOINTS: PLUGINS ══════════════════════════════════════════════════════

@router.get("/api/plugins/instalados")
async def listar_plugins_instalados():
    """Lista plugins instalados desde installed_plugins.json."""
    data = _leer_installed_plugins()
    resultado = []
    for full_id, instancias in (data.get('plugins') or {}).items():
        # full_id es "{plugin_id}@{marketplace}"
        if '@' in full_id:
            plugin_id, marketplace = full_id.split('@', 1)
        else:
            plugin_id, marketplace = full_id, ''
        # Cada plugin puede tener varias instancias; tomamos la primera (user scope)
        instancia = instancias[0] if isinstance(instancias, list) and instancias else {}

        # Buscar descripción en el manifest del marketplace
        manifest_dir = os.path.join(MARKETPLACES, marketplace, 'plugins', plugin_id)
        manifest = _leer_manifest_plugin(manifest_dir) if os.path.isdir(manifest_dir) else {}

        resultado.append({
            'full_id':      full_id,
            'plugin_id':    plugin_id,
            'marketplace':  marketplace,
            'nombre':       _humanize(plugin_id),
            'descripcion':  manifest.get('description', ''),
            'version':      instancia.get('version', 'unknown'),
            'install_path': instancia.get('installPath', ''),
            'installed_at': instancia.get('installedAt', ''),
        })
    resultado.sort(key=lambda x: x['nombre'].lower())
    return resultado


def _project_path(project_id: int) -> str:
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute('SELECT ruta FROM projects WHERE id = ?', (project_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")
        ruta = row['ruta']
    finally:
        conn.close()
    if not os.path.isdir(ruta):
        raise HTTPException(status_code=404, detail="La ruta del proyecto no existe en disco")
    return ruta


# ═══ ENDPOINTS: DETECCIÓN MULTI-IA (core/skills_ia.py) ════════════════════════

@router.get("/api/projects/{project_id}/skills/detectadas")
async def listar_skills_detectadas(project_id: int, usuario: bool = True):
    """Lo que CADA IA de código va a leer en este proyecto: skills, comandos,
    agentes, reglas e instrucciones de Claude Code, Codex, Gemini CLI,
    Antigravity, Cursor, Qwen, OpenCode, Copilot, Windsurf, Cline y Roo.

    `usuario=true` suma el alcance del home (~/.claude/skills, ~/.codex/prompts…)
    en SOLO lectura. Nunca devuelve cuerpos: sólo descripción corta."""
    import asyncio
    from plotspace.core import skills_ia
    ruta = _project_path(project_id)
    home = os.path.expanduser('~') if usuario else None
    items = await asyncio.to_thread(skills_ia.detectar, ruta, home)
    return {
        'herramientas': skills_ia.resumen(items),
        'catalogo':     skills_ia.HERRAMIENTAS,
        'items':        items,
    }


@router.get("/api/projects/{project_id}/skills/detectadas/contenido")
async def leer_skill_detectada(project_id: int, path: str):
    """Contenido (truncado a 64 KB) de un archivo DETECTADO del proyecto.
    Rechaza cualquier ruta que el detector no liste (y todo el alcance ~/)."""
    import asyncio
    from plotspace.core import skills_ia
    ruta = _project_path(project_id)
    contenido = await asyncio.to_thread(skills_ia.leer_contenido, ruta, path)
    if contenido is None:
        raise HTTPException(status_code=404, detail="Archivo no detectado")
    return {
        'path':     path,
        'content':  contenido,
        'truncado': len(contenido) >= skills_ia.MAX_CONTENIDO,
    }
