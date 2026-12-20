"""Menyimpan hasil transkripsi (caption/translation) ke file .txt per sumber.

File: ~/teleprompter/transcript-<src>.txt (mis. transcript-them.txt).
Setiap caption (partial atau final) dan setiap terjemahan ditulis sebagai
satu baris: "HH:MM:SS text".
"""

from __future__ import annotations

import time
from pathlib import Path

TRANSCRIPT_DIR = Path.home() / "teleprompter"


def format_ts(ts: float) -> str:
    """Format epoch -> HH:MM:SS (zona lokal)."""
    t = time.localtime(ts)
    return f"{t.tm_hour:02d}:{t.tm_min:02d}:{t.tm_sec:02d}"


class TranscriptSink:
    """Menulis baris transkripsi ke file per sumber (them/me)."""

    def __init__(self, directory: Path | None = None):
        self.dir = directory if directory is not None else TRANSCRIPT_DIR

    def save(self, src: str, ts: float, text: str) -> None:
        """Tambah satu baris ke file transcript-<src>.txt."""
        if not text:
            return
        path = self.dir / f"transcript-{src}.txt"
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as f:
            f.write(f"{format_ts(ts)} {text}\n")
