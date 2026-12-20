"""Server aiohttp: /health dan relay WebSocket /ws (token wajib).

Engine tidak menyimpan state; pesan dari satu klien diteruskan apa adanya
ke semua klien lain (ekstensi adalah sumber kebenaran).
"""

from __future__ import annotations

import json
import logging
from typing import Any

from aiohttp import WSMsgType, web

from .protocol import parse_message

log = logging.getLogger("tp_engine.server")


def _authorized(request: web.Request, token: str) -> bool:
    if not token:
        return False
    given = request.query.get("token", "")
    if not given:
        auth = request.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            given = auth[7:]
    if not given:
        given = request.headers.get("X-TP-Token", "")
    # bandingkan semua byte agar tidak ada kebocoran timing-token per awalan
    import hmac

    return hmac.compare_digest(given, token)


def create_app(token: str) -> web.Application:
    app = web.Application()
    clients: set[web.WebSocketResponse] = set()
    app["clients"] = clients
    app["token"] = token

    async def health(request: web.Request) -> web.Response:
        return web.json_response({"ok": True, "clients": len(clients)})

    async def websocket(request: web.Request) -> web.WebSocketResponse:
        if not _authorized(request, token):
            return web.Response(status=401, text="unauthorized")
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        clients.add(ws)
        log.info("klien tersambung (%d total)", len(clients))
        try:
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    parsed = parse_message(msg.data)
                    if parsed is None:
                        log.debug("pesan tidak valid diabaikan")
                        continue
                    if parsed["type"] == "ping":
                        await ws.send_json({"type": "pong", "v": 1})
                        continue
                    payload = json.dumps(parsed)
                    for other in list(clients):
                        if other is not ws and not other.closed:
                            await other.send_str(payload)
                elif msg.type in (WSMsgType.CLOSED, WSMsgType.ERROR):
                    break
        finally:
            clients.discard(ws)
            log.info("klien terputus (%d total)", len(clients))
        return ws

    app.router.add_get("/health", health)
    app.router.add_get("/ws", websocket)
    return app


async def broadcast(app: web.Application, msg: dict[str, Any]) -> None:
    """Kirim pesan ke semua klien (untuk dipakai modul lain menyusul)."""
    payload = json.dumps(msg)
    for ws in list(app["clients"]):
        if not ws.closed:
            await ws.send_str(payload)
