"""Saran jawaban dari Ollama (streaming), konteks dari file pengguna."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator
from pathlib import Path

log = logging.getLogger("tp_engine.suggest")

CONTEXT_PATH = Path.home() / "teleprompter-context.md"


def load_context(limit: int = 4000) -> str:
    try:
        return CONTEXT_PATH.read_text(encoding="utf-8")[:limit]
    except OSError:
        return ""


class Suggester:
    def __init__(
        self,
        ollama_url: str = "http://127.0.0.1:11434",
        model: str = "qwen2.5-coder:3b",
    ):
        self.base = ollama_url.rstrip("/")
        self.model = model
        self._current: asyncio.Task | None = None

    def cancel(self) -> None:
        if self._current and not self._current.done():
            self._current.cancel()
        self._current = None

    async def stream(self, question: str, context: str = "") -> AsyncGenerator[str, None]:
        import aiohttp

        system = (
            "Kamu asisten presentasi. Berikan 2-3 poin singkat sebagai pengingat, "
            "bukan teks yang dibacakan. Bahasa mengikuti pertanyaan."
        )
        if context:
            system += "\nKonteks pembicara:\n" + context
        payload = {
            "model": self.model,
            "stream": True,
            "options": {"num_predict": 160, "temperature": 0.3},
            "keep_alive": "10m",
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": question},
            ],
        }
        async with aiohttp.ClientSession() as sess:
            async with sess.post(f"{self.base}/api/chat", json=payload) as resp:
                if resp.status != 200:
                    log.warning("Ollama chat HTTP %s", resp.status)
                    return
                async for raw in resp.content:
                    line = raw.decode("utf-8", "ignore").strip()
                    if not line:
                        continue
                    try:
                        import json

                        data = json.loads(line)
                    except Exception:
                        continue
                    piece = data.get("message", {}).get("content", "")
                    if piece:
                        yield piece
