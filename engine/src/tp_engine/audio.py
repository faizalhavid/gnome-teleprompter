"""Penangkapan audio subprocess + VAD energi sederhana.

Sumber: "them" dari monitor sistem, "me" dari mikrofon, 16 kHz s16le mono.
Pemakai parec bila ada (pulseaudio-utils), cadangan pw-cat (PipeWire).
Tidak ada audio yang ditulis ke disk; PCM diproses di memori.
"""

from __future__ import annotations

import asyncio
import shutil
import struct
import time
from collections.abc import AsyncGenerator

SAMPLE_RATE = 16000
FRAME_MS = 20
FRAME_BYTES = SAMPLE_RATE * 2 * FRAME_MS // 1000  # 640 byte
SILENCE_RMS = 300  # ambang energi sangat kasar (skala int16)
SILENCE_FRAMES_TO_END = 25  # 500 ms hening mengakhiri ujaran


def _command(kind: str) -> list[str] | None:
    source = "@DEFAULT_MONITOR@" if kind == "them" else "@DEFAULT_SOURCE@"
    if shutil.which("parec"):
        return [
            "parec", f"--device={source}", "--format=s16le",
            f"--rate={SAMPLE_RATE}", "--channels=1",
        ]
    if shutil.which("pw-cat"):
        return [
            "pw-cat", "--record", "--raw", "--quality=14",
            f"--rate={SAMPLE_RATE}", "--channels=1", "--format=s16",
            "-",  # stdout bila didukung build ini
        ]
    return None


def _frame_rms(frame: bytes) -> float:
    n = len(frame) // 2
    if n == 0:
        return 0.0
    samples = struct.unpack(f"<{n}h", frame[: n * 2])
    return (sum(s * s for s in samples) / n) ** 0.5


def segment_utterances(frames: list[bytes]) -> list[bytes]:
    """Uji murni: potong daftar frame menjadi ujaran-ujaran."""
    out: list[bytes] = []
    current: list[bytes] = []
    silent = 0
    for frame in frames:
        if _frame_rms(frame) >= SILENCE_RMS:
            current.append(frame)
            silent = 0
        elif current:
            current.append(frame)
            silent += 1
            if silent >= SILENCE_FRAMES_TO_END:
                out.append(b"".join(current))
                current, silent = [], 0
    if current:
        out.append(b"".join(current))
    return out


async def stream_utterances(kind: str, on_partial=None) -> AsyncGenerator[bytes, None]:
    cmd = _command(kind)
    if cmd is None:
        raise RuntimeError(f"tidak ada perekam audio (parec/pw-cat) untuk {kind}")
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    assert proc.stdout is not None
    buffer = bytearray()
    silent = 0
    speech = bytearray()
    last_partial = time.monotonic()
    try:
        while True:
            chunk = await proc.stdout.read(4096)
            if not chunk:
                break
            buffer += chunk
            while len(buffer) >= FRAME_BYTES:
                frame = bytes(buffer[:FRAME_BYTES])
                del buffer[:FRAME_BYTES]
                if _frame_rms(frame) >= SILENCE_RMS:
                    speech += frame
                    silent = 0
                    if on_partial is not None and len(speech) >= SAMPLE_RATE * 2:
                        now = time.monotonic()
                        if now - last_partial >= 1.5:
                            last_partial = now
                            await on_partial(bytes(speech))
                elif speech:
                    speech += frame
                    silent += 1
                    if silent >= SILENCE_FRAMES_TO_END:
                        yield bytes(speech)
                        speech = bytearray()
                        silent = 0
    finally:
        if proc.returncode is None:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=3)
            except asyncio.TimeoutError:
                proc.kill()
    if speech:
        yield bytes(speech)
