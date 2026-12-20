"""Titik masuk engine: muat config, jalankan server sampai berhenti."""

from __future__ import annotations

import asyncio
import logging

from aiohttp import web

from .audio import stream_utterances
from .config import load_config
from .follow import ScriptMatcher
from .server import broadcast, create_app
from .stt import Transcriber
from .suggest import Suggester
from .transcript import TranscriptSink
from .translate import Translator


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
    matcher = ScriptMatcher()
    suggester = Suggester(cfg.ollama_url, cfg.ollama_model) if cfg.suggest_enabled else None
    translator = Translator(cfg.ollama_url, cfg.ollama_model if cfg.translate_enabled else "")
    transcriber = Transcriber(cfg.stt_model) if cfg.audio_enabled else None
    sink = TranscriptSink()

    async def _pipeline(kind: str) -> None:
        import time as _time

        caption_id = 0
        partial_state = {"active": False, "id": 0}
        times: dict[str, float] = {}

        async def _on_partial(pcm: bytes) -> None:
            if not cfg.stt_partial:
                return
            if not partial_state["active"]:
                partial_state["id"] += 1
                partial_state["active"] = True
            text = await transcriber.transcribe(pcm, partial=True)  # type: ignore[union-attr]
            if text:
                cid = f"c{partial_state['id']}"
                t0 = _time.time()
                await broadcast(app, {"type": "caption", "id": cid,
                                      "src": kind, "lang": "en", "text": text,
                                      "final": False, "t0": t0, "t1": t0})
                times[cid] = t0
                sink.save(kind, t0, text)

        try:
            async for pcm in stream_utterances(kind, on_partial=_on_partial if cfg.stt_partial else None):
                text = await transcriber.transcribe(pcm)  # type: ignore[union-attr]
                if partial_state["active"]:
                    caption_id = partial_state["id"]
                    partial_state["active"] = False
                else:
                    caption_id += 1
                if not text:
                    continue
                cid = f"c{caption_id}"
                t0 = _time.time()
                await broadcast(app, {"type": "caption", "id": cid, "src": kind,
                                      "lang": "en", "text": text, "final": True,
                                      "t0": t0, "t1": t0})
                times[cid] = t0
                sink.save(kind, t0, text)
                if cfg.translate_enabled:
                    indo = await translator.translate_en_id(text)
                    if indo:
                        await broadcast(app, {"type": "translation", "ref": cid,
                                              "text": indo})
                        src_t0 = times.get(cid)
                        if src_t0 is not None:
                            sink.save(kind, src_t0, indo)
                if kind == "me":
                    hit = matcher.match(text)
                    if hit:
                        idx, conf = hit
                        await broadcast(app, {"type": "follow", "idx": idx, "confidence": conf})
        except asyncio.CancelledError:
            raise
        except Exception as e:
            print(f"audio pipeline {kind} stopped: {e}", flush=True)

    app = create_app(
        cfg.token,
        matcher=matcher,
        suggester=suggester,
        web_dir=web_dir if web_dir.exists() else None,
        public_host=public_host,
        idle_timeout_sec=cfg.idle_stop_minutes * 60,
        on_idle=_on_idle if cfg.idle_stop_minutes > 0 else None,
    )
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, cfg.host, cfg.port)
    await site.start()
    print(f"tp-engine running at http://{cfg.host}:{cfg.port} (token in config.toml)", flush=True)
    audio_tasks = []
    if cfg.audio_enabled and transcriber is not None:
        for kind in ("them", "me"):
            audio_tasks.append(asyncio.create_task(_pipeline(kind)))
    try:
        await stop.wait()
    except asyncio.CancelledError:
        pass
    finally:
        for t in audio_tasks:
            t.cancel()
        await runner.cleanup()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    asyncio.run(amain())


if __name__ == "__main__":
    main()
