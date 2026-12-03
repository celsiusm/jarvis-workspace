"""JARVIS — puente MCP de los Agentes (stdio ⇄ HTTP del server).

Cada agente persistente corre su CLI en modo headless (`claude -p`, …) con
este archivo como servidor MCP. No sabe hacer nada por sí mismo: le pregunta al
server de Jarvis qué herramientas tiene ESTE agente (`GET …/mcp/herramientas`)
y le reenvía cada llamada (`POST …/mcp/llamar`). Así el navegador propio del
agente, la pantalla y las tarjetas de permiso viven en el server, donde la UI
las ve y las puede tomar el usuario; este proceso es un cable.

Se ejecuta por RUTA (no `-m plotspace…`): sólo stdlib, arranca en ~50 ms y no
importa nada del paquete. Configuración por entorno, la pone el runtime:
  JARVIS_URL            http://127.0.0.1:3000
  JARVIS_AGENTE_ID      id del agente
  JARVIS_AGENTE_TOKEN   token de un solo agente (header X-Jarvis-Agente)

Protocolo: JSON-RPC 2.0 por líneas (MCP stdio). Capa pura: `Puente.procesar`.
"""
import json
import os
import sys
import threading
import urllib.error
import urllib.request

VERSION_PROTOCOLO = '2025-06-18'
# Una llamada puede quedar esperando que la persona apriete «Permitir» en la
# tarjeta del chat: el cable no corta antes que el server.
TIMEOUT_LLAMADA_S = 60 * 60


class Puente:
    """Traduce mensajes MCP a llamadas al backend. `backend` tiene
    `herramientas() -> list` y `llamar(nombre, args) -> dict` (resultado MCP)."""

    def __init__(self, backend):
        self.backend = backend

    def procesar(self, msg):
        """Respuesta JSON-RPC para `msg`, o None si es una notificación."""
        if not isinstance(msg, dict):
            return None
        mid = msg.get('id')
        metodo = msg.get('method')
        if mid is None:          # notificaciones (initialized, cancelled…)
            return None
        params = msg.get('params') or {}
        try:
            if metodo == 'initialize':
                res = {
                    'protocolVersion': params.get('protocolVersion') or VERSION_PROTOCOLO,
                    'capabilities': {'tools': {}},
                    'serverInfo': {'name': 'jarvis', 'version': '1'},
                }
            elif metodo == 'tools/list':
                res = {'tools': self.backend.herramientas()}
            elif metodo == 'tools/call':
                res = self.backend.llamar(params.get('name') or '',
                                          params.get('arguments') or {})
            elif metodo == 'ping':
                res = {}
            else:
                return {'jsonrpc': '2.0', 'id': mid,
                        'error': {'code': -32601, 'message': f'método desconocido: {metodo}'}}
        except Exception as e:  # el cable nunca muere por una llamada
            if metodo == 'tools/call':
                res = {'content': [{'type': 'text', 'text': f'Jarvis no respondió: {e}'}],
                       'isError': True}
            else:
                return {'jsonrpc': '2.0', 'id': mid,
                        'error': {'code': -32603, 'message': str(e)[:300]}}
        return {'jsonrpc': '2.0', 'id': mid, 'result': res}


class BackendHttp:
    """El server de Jarvis, por HTTP local."""

    def __init__(self, url: str, agente_id: str, token: str):
        self.base = f'{url.rstrip("/")}/api/bots/{agente_id}/mcp'
        self.token = token

    def _pedir(self, ruta: str, cuerpo=None, timeout: float = 30):
        datos = None if cuerpo is None else json.dumps(cuerpo).encode('utf-8')
        req = urllib.request.Request(self.base + ruta, data=datos,
                                     method='GET' if datos is None else 'POST')
        req.add_header('X-Jarvis-Agente', self.token)
        if datos is not None:
            req.add_header('Content-Type', 'application/json')
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode('utf-8') or '{}')

    def herramientas(self):
        return (self._pedir('/herramientas') or {}).get('tools') or []

    def llamar(self, nombre, args):
        try:
            return self._pedir('/llamar', {'nombre': nombre, 'args': args},
                               timeout=TIMEOUT_LLAMADA_S)
        except urllib.error.HTTPError as e:
            texto = e.read().decode('utf-8', 'replace')[:300]
            return {'content': [{'type': 'text', 'text': f'Jarvis rechazó la llamada ({e.code}): {texto}'}],
                    'isError': True}


def main():
    backend = BackendHttp(os.environ.get('JARVIS_URL', 'http://127.0.0.1:3000'),
                          os.environ.get('JARVIS_AGENTE_ID', '0'),
                          os.environ.get('JARVIS_AGENTE_TOKEN', ''))
    puente = Puente(backend)
    lock = threading.Lock()

    def responder(msg):
        resp = puente.procesar(msg)
        if resp is not None:
            with lock:
                sys.stdout.write(json.dumps(resp, ensure_ascii=False) + '\n')
                sys.stdout.flush()

    for linea in sys.stdin:
        linea = linea.strip()
        if not linea:
            continue
        try:
            msg = json.loads(linea)
        except ValueError:
            continue
        # Una llamada puede quedar minutos esperando una aprobación: va en su
        # hilo para que `ping` y las demás llamadas no queden detrás.
        if isinstance(msg, dict) and msg.get('method') == 'tools/call':
            threading.Thread(target=responder, args=(msg,), daemon=True).start()
        else:
            responder(msg)


if __name__ == '__main__':
    main()
