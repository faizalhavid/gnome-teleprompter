"""Server aiohttp: /health dan relay WebSocket /ws (token wajib).

Engine tidak menyimpan state; pesan dari satu klien diteruskan apa adanya
ke semua klien lain (ekstensi adalah sumber kebenaran).
"""

from __future__ import annotations

import asyncio
import io
import ipaddress
import json
import logging
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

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


def _qr_svg(url: str) -> str:
    import qrcode
    from qrcode.image.svg import SvgImage

    qr = qrcode.QRCode(box_size=6, border=2)
    qr.add_data(url)
    qr.make(fit=True)
    buf = io.BytesIO()
    qr.make_image(image_factory=SvgImage).save(buf)
    return buf.getvalue().decode("utf-8")


async def idle_watcher(
    app: web.Application,
    timeout_sec: float,
    on_idle: Callable[[], Awaitable[None]],
    interval: float = 5.0,
) -> None:
    """Panggil on_idle bila tak ada klien selama timeout_sec."""
    last_active = time.monotonic()
    while True:
        await asyncio.sleep(min(interval, max(timeout_sec, 0.1)))
        if app["clients"]:
            last_active = time.monotonic()
        elif time.monotonic() - last_active >= timeout_sec:
            log.info("idle %ss tanpa klien; berhenti", timeout_sec)
            await on_idle()
            return


def create_app(
    token: str,
    idle_timeout_sec: float = 0,
    on_idle: Callable[[], Awaitable[None]] | None = None,
    public_host: str = "",
    web_dir: Path | None = None,
    matcher=None,
    suggester=None,
) -> web.Application:
    app = web.Application()
    clients: set[web.WebSocketResponse] = set()
    app["clients"] = clients
    app["token"] = token
    app["matcher"] = matcher
    app["suggester"] = suggester
    app["last_them"] = ""
    app["suggest_task"] = None
    # Cache pesan terakhir per jenis: klien yang baru bergabung langsung
    # menerima naskah + state terkini tanpa menunggu ekstensi mengirim ulang.
    app["last_script"] = None
    app["last_state"] = None

    async def _run_suggest(question: str) -> None:
        from .suggest import load_context

        sid = "suggest-1"
        acc = ""
        try:
            async for piece in suggester.stream(question, load_context()):
                acc += piece
                await broadcast(app, {"type": "suggestion", "id": sid,
                                      "text": acc, "done": False})
        except asyncio.CancelledError:
            raise
        except Exception as e:  # Ollama mati dsb: degradasi anggun
            log.debug("suggest gagal: %s", e)
        finally:
            await broadcast(app, {"type": "suggestion", "id": sid,
                                  "text": acc, "done": True})

    async def health(request: web.Request) -> web.Response:
        return web.json_response({"ok": True, "clients": len(clients)})

    async def websocket(request: web.Request) -> web.WebSocketResponse:
        if not _authorized(request, token):
            return web.Response(status=401, text="unauthorized")
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        clients.add(ws)
        log.info("klien tersambung (%d total)", len(clients))
        for key in ("last_script", "last_state"):
            if app.get(key):
                await ws.send_str(json.dumps(app[key]))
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
                    if parsed["type"] == "script":
                        app["last_script"] = parsed
                    elif parsed["type"] == "state":
                        app["last_state"] = parsed
                    # --- kait relay khusus (T-30/T-34) ---
                    if parsed["type"] == "script" and matcher is not None:
                        matcher.set_script(parsed.get("items", []))
                    elif parsed["type"] == "caption" and parsed.get("final"):
                        if parsed.get("src") == "them":
                            app["last_them"] = str(parsed.get("text", ""))
                        elif parsed.get("src") == "me" and matcher is not None:
                            hit = matcher.match(str(parsed.get("text", "")))
                            if hit:
                                idx, conf = hit
                                await broadcast(app, {"type": "follow", "idx": idx,
                                                      "confidence": conf})
                    elif parsed["type"] == "cmd":
                        action = parsed.get("action")
                        if action == "suggest" and suggester is not None:
                            question = str(parsed.get("text") or app["last_them"])
                            if question:
                                suggester.cancel()
                                if app["suggest_task"]:
                                    app["suggest_task"].cancel()
                                app["suggest_task"] = asyncio.create_task(
                                    _run_suggest(question))
                        elif action == "suggest_cancel":
                            if suggester is not None:
                                suggester.cancel()
                            if app["suggest_task"]:
                                app["suggest_task"].cancel()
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

    async def pair(request: web.Request) -> web.Response:
        # Halaman pairing hanya untuk browser di mesin yang sama.
        remote = request.remote or ""
        try:
            if not ipaddress.ip_address(remote).is_loopback:
                return web.Response(status=403, text="pairing is localhost-only")
        except ValueError:
            return web.Response(status=403, text="pairing is localhost-only")
        hostport = public_host or request.host
        url = f"ws://{hostport}/ws?token={token}"
        page_url = f"http://{hostport}/?token={token}"
        html = (
            "<!doctype html><title>Panel Teleprompter Pairing</title>"
            "<body style='font-family:sans-serif;text-align:center'>"
            "<h1>Connect your phone/tablet</h1>"
            "<p>Scan this QR code with your camera:</p>"
            f"{_qr_svg(page_url)}"
            f"<p><a href='{page_url}'>or open this link</a></p>"
            f"<p>WebSocket: {url}</p>"
            "</body>"
        )
        return web.Response(text=html, content_type="text/html")

    async def index(request: web.Request) -> web.Response:
        if web_dir is None:
            return web.Response(status=404, text="web remote tidak terpasang")
        f = web_dir / "index.html"
        if not f.exists():
            return web.Response(status=404, text="web remote tidak terpasang")
        return web.FileResponse(f)

    async def static_file(request: web.Request) -> web.Response:
        if web_dir is None:
            return web.Response(status=404)
        target = (web_dir / request.match_info["path"]).resolve()
        if web_dir.resolve() not in target.parents and target != web_dir.resolve():
            return web.Response(status=404)
        if not target.is_file():
            return web.Response(status=404)
        return web.FileResponse(target)

    app.router.add_get("/health", health)
    app.router.add_get("/ws", websocket)
    app.router.add_get("/pair", pair)
    app.router.add_get("/", index)
    app.router.add_get("/static/{path:.*}", static_file)

    if idle_timeout_sec > 0 and on_idle is not None:
        async def _start_watcher(app_: web.Application) -> None:
            app_["idle_task"] = asyncio.create_task(
                idle_watcher(app_, idle_timeout_sec, on_idle))

        async def _stop_watcher(app_: web.Application) -> None:
            task = app_.get("idle_task")
            if task:
                task.cancel()

        app.on_startup.append(_start_watcher)
        app.on_cleanup.append(_stop_watcher)
    return app


async def broadcast(app: web.Application, msg: dict[str, Any]) -> None:
    """Kirim pesan ke semua klien (untuk dipakai modul lain menyusul)."""
    payload = json.dumps(msg)
    for ws in list(app["clients"]):
        if not ws.closed:
            await ws.send_str(payload)
