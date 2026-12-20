"""Terjemahan EN->ID: Argos bila ada, cadangan Ollama, selain itu nonaktif."""

from __future__ import annotations

import asyncio
import logging

log = logging.getLogger("tp_engine.translate")


class Translator:
    def __init__(self, ollama_url: str = "http://127.0.0.1:11434", model: str = ""):
        self.ollama_url = ollama_url.rstrip("/")
        self.model = model

    async def translate_en_id(self, text: str) -> str:
        if not text.strip():
            return ""
        try:
            import argostranslate.translate  # type: ignore

            return await asyncio.to_thread(
                argostranslate.translate.translate, text, "en", "id")
        except Exception:
            pass
        if self.model:
            return await self._via_ollama(text)
        return ""

    async def _via_ollama(self, text: str) -> str:
        try:
            async with asyncio.timeout(15):
                import aiohttp

                prompt = (
                    "Terjemahkan teks Inggris berikut ke Bahasa Indonesia. "
                    "Balas hanya terjemahannya, tanpa penjelasan.\n\n" + text
                )
                async with aiohttp.ClientSession() as sess:
                    async with sess.post(
                        f"{self.ollama_url}/api/generate",
                        json={
                            "model": self.model,
                            "prompt": prompt,
                            "stream": False,
                            "options": {"temperature": 0.2, "num_predict": 200},
                        },
                    ) as resp:
                        if resp.status != 200:
                            return ""
                        data = await resp.json()
                        return str(data.get("response", "")).strip()
        except Exception as e:
            log.debug("terjemah via Ollama gagal: %s", e)
            return ""
