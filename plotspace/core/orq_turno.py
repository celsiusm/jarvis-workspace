"""A question to the Jarvis chat, from start to end, apart from the page that asked it.

The answer takes a while and may open terminals: closing the tab, reloading it or changing
project must neither cut it nor lose it. The turn runs here and keeps everything it said;
a page follows it from the beginning (`seguir`) as many times as it needs. One at a time
per project; the last one stays until the next question, or for `QUEDA_S`.
"""
import asyncio
import time
from typing import AsyncIterator, Callable, Optional

QUEDA_S = 6 * 3600

_turnos: dict = {}          # project_id → Turno


class Turno:
    def __init__(self, project_id: int, id: str):
        self.project_id, self.id = project_id, id
        self.eventos: list = []
        self.terminado = False
        self.fin = 0.0
        self._cambio = asyncio.Event()
        self._tarea: Optional[asyncio.Task] = None

    def _decir(self, ev: dict) -> None:
        self.eventos.append(ev)
        self._cambio.set()
        self._cambio = asyncio.Event()

    async def _correr(self, generar: Callable[[], AsyncIterator[dict]]) -> None:
        try:
            async for ev in generar():
                self._decir(ev)
        except asyncio.CancelledError:
            self._decir({'type': 'cancelado'})
        except Exception as e:
            print(f'[orquestador] the turn broke: {e!r}')
            self._decir({'type': 'error', 'detail': '', 'codigo': 'otro'})
        finally:
            self.terminado, self.fin = True, time.monotonic()
            self._decir({'type': 'fin'})

    async def seguir(self) -> AsyncIterator[dict]:
        """Everything said so far and then what comes, until it ends."""
        i = 0
        while True:
            cambio = self._cambio
            while i < len(self.eventos):
                yield self.eventos[i]
                i += 1
            if self.terminado and i >= len(self.eventos):
                return
            await cambio.wait()

    def cancelar(self) -> bool:
        if self.terminado or not self._tarea:
            return False
        self._tarea.cancel()
        return True


def _limpiar() -> None:
    ahora = time.monotonic()
    for pid in [p for p, t in _turnos.items() if t.terminado and ahora - t.fin > QUEDA_S]:
        del _turnos[pid]


def en_curso(project_id: int) -> Optional[Turno]:
    t = _turnos.get(project_id)
    return t if t and not t.terminado else None


def buscar(project_id: int, id: str) -> Optional[Turno]:
    t = _turnos.get(project_id)
    return t if t and t.id == id else None


def lanzar(project_id: int, id: str, generar: Callable[[], AsyncIterator[dict]]) -> Turno:
    """Starts a turn; the caller already checked that none is running."""
    _limpiar()
    t = _turnos[project_id] = Turno(project_id, id)
    t._tarea = asyncio.create_task(t._correr(generar))
    return t
