"""Titik masuk engine: muat config, jalankan server sampai berhenti."""

from __future__ import annotations

import asyncio
import logging

from aiohttp import web

from .config import load_config
from .server import create_app


async def amain() -> None:
    cfg = load_config()
    stop = asyncio.Event()

    async def _on_idle() -> None:
        stop.set()

    public_host = cfg.host
    if cfg.host in ("0.0.0.0", "::"):
        import socket

        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.connect(("8.8.8.8", 80))
                public_host = f"{sock.getsockname()[0]}:{cfg.port}"
        except OSError:
            public_host = f"127.0.0.1:{cfg.port}"
    elif ":" not in cfg.host:
        public_host = f"{cfg.host}:{cfg.port}"
    from pathlib import Path

    web_dir = Path(__file__).resolve().parents[3] / "web"
    app = create_app(
        cfg.token,
        web_dir=web_dir if web_dir.exists() else None,
        public_host=public_host,
        idle_timeout_sec=cfg.idle_stop_minutes * 60,
        on_idle=_on_idle if cfg.idle_stop_minutes > 0 else None,
    )
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, cfg.host, cfg.port)
    await site.start()
    print(f"tp-engine berjalan di http://{cfg.host}:{cfg.port} (token di config.toml)", flush=True)
    try:
        await stop.wait()
    except asyncio.CancelledError:
        pass
    finally:
        await runner.cleanup()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    asyncio.run(amain())


if __name__ == "__main__":
    main()
