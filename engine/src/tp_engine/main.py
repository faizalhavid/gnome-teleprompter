"""Titik masuk engine: muat config, jalankan server sampai berhenti."""

from __future__ import annotations

import asyncio
import logging

from aiohttp import web

from .config import load_config
from .server import create_app


async def amain() -> None:
    cfg = load_config()
    app = create_app(cfg.token)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, cfg.host, cfg.port)
    await site.start()
    print(f"tp-engine berjalan di http://{cfg.host}:{cfg.port} (token di config.toml)", flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        await runner.cleanup()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    asyncio.run(amain())


if __name__ == "__main__":
    main()
