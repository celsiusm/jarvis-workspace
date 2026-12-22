"""Services API — run the project and see what is running (core/servicios.py).

GET    /api/projects/{id}/servicios            {servicios, comandos}: what runs (with ports)
                                               and what «Ejecutar» offers. Agents can read it too.
POST   /api/projects/{id}/servicios            {comando, carpeta?, nombre?} → starts it in the background
DELETE /api/projects/{id}/servicios/comandos   {comando, carpeta?} → forget a hand-written command
POST   /api/projects/{id}/servicios/cerrar-puerto  {puerto} → stop a server Jarvis didn't start
POST   /api/servicios/{terminal_id}/reiniciar · /detener
GET    /api/servicios/{terminal_id}/registro   {texto}: the tail of its log (ANSI colors)
"""
import asyncio
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from plotspace.core import servicios as sv

router = APIRouter(prefix='/api', tags=['servicios'])


class Ejecutar(BaseModel):
    comando: str
    carpeta: Optional[str] = ''
    nombre: Optional[str] = ''


class Puerto(BaseModel):
    puerto: int


async def _hacer(coro):
    try:
        return await coro
    except sv.ErrorServicio as e:
        raise HTTPException(status_code=e.codigo, detail=str(e))


@router.get('/projects/{project_id}/servicios')
async def ver(project_id: int):
    def leer():
        activos = sv.listar(project_id)
        return {'servicios': activos, 'comandos': sv.comandos(project_id, activos)}
    return await _hacer(asyncio.to_thread(leer))


@router.post('/projects/{project_id}/servicios', status_code=201)
async def ejecutar(project_id: int, body: Ejecutar):
    return await _hacer(sv.ejecutar(project_id, body.comando, body.carpeta, body.nombre))


@router.delete('/projects/{project_id}/servicios/comandos', status_code=204)
async def olvidar(project_id: int, body: Ejecutar):
    await asyncio.to_thread(sv.olvidar_comando, project_id, body.comando, body.carpeta or '')


@router.post('/projects/{project_id}/servicios/cerrar-puerto')
async def cerrar_puerto(project_id: int, body: Puerto):
    await _hacer(sv.cerrar_puerto(project_id, body.puerto))
    return {'ok': True}


@router.post('/servicios/{terminal_id}/reiniciar')
async def reiniciar(terminal_id: int):
    await _hacer(sv.reiniciar(terminal_id))
    return {'ok': True}


@router.post('/servicios/{terminal_id}/detener')
async def detener(terminal_id: int):
    await _hacer(sv.detener(terminal_id))
    return {'ok': True}


@router.get('/servicios/{terminal_id}/registro')
async def registro(terminal_id: int, lineas: int = sv.LINEAS_REGISTRO):
    return {'texto': await _hacer(asyncio.to_thread(sv.registro, terminal_id, lineas))}
