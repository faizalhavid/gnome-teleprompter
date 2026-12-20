"""STT faster-whisper (opsional). Tanpa paket/model: transcriber nonaktif."""

from __future__ import annotations

import asyncio
import logging

log = logging.getLogger("tp_engine.stt")


class Transcriber:
    def __init__(self, model: str = "base.en", compute: str = "int8"):
        self.model_name = model
        self.compute = compute
        self._model = None
        self._failed = False

    @property
    def available(self) -> bool:
        return not self._failed

    def _load(self):
        if self._model is not None or self._failed:
            return self._model
        try:
            from faster_whisper import WhisperModel

            self._model = WhisperModel(self.model_name, compute_type=self.compute)
        except Exception as e:  # ImportError / model gagal unduh, dll.
            log.warning("STT nonaktif (%s): %s", self.model_name, e)
            self._failed = True
        return self._model

    def _transcribe_sync(self, pcm16: bytes, partial: bool = False) -> str:
        model = self._load()
        if model is None:
            return ""
        import numpy as np

        audio = np.frombuffer(pcm16, dtype=np.int16).astype(np.float32) / 32768.0
        segments, _info = model.transcribe(audio, vad_filter=not partial, beam_size=1)
        return " ".join(seg.text.strip() for seg in segments).strip()

    async def transcribe(self, pcm16: bytes, partial: bool = False) -> str:
        return await asyncio.to_thread(self._transcribe_sync, pcm16, partial)
