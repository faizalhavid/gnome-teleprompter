"""Voice-follow: cocokkan ujaran terakhir dengan naskah di sekitar posisi."""

from __future__ import annotations

import re


def _words(s: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", s.lower())


class ScriptMatcher:
    def __init__(self, items: list[dict] | None = None):
        self.items: list[str] = []
        self.last_idx = -1
        if items:
            self.set_script(items)

    def set_script(self, items: list[dict]) -> None:
        self.items = [
            str(it.get("text", ""))
            for it in items
            if it.get("kind", it.get("type")) in ("text", "heading")
        ]

    def match(self, utterance: str, window: int = 5) -> tuple[int, float] | None:
        """Kembalikan (idx_global, confidence) atau None."""
        if not self.items or not utterance.strip():
            return None
        try:
            from rapidfuzz import fuzz
        except Exception:
            from difflib import SequenceMatcher

            def ratio(a: str, b: str) -> float:
                return SequenceMatcher(None, a, b).ratio()

            class _Fuzz:  # noqa: N801 - tiru rapidfuzz.fuzz seperlunya
                @staticmethod
                def ratio(a, b):
                    return ratio(a, b) * 100

            fuzz = _Fuzz()  # type: ignore
        words = _words(utterance)
        if not words:
            return None
        tail = " ".join(words[-8:])
        lo = max(0, self.last_idx - window)
        hi = min(len(self.items) - 1, self.last_idx + window) if self.last_idx >= 0 else len(self.items) - 1
        best_idx, best_score = -1, 0.0
        for idx in range(lo, hi + 1):
            cand = " ".join(_words(self.items[idx])[-12:])
            score = fuzz.ratio(tail, cand) / 100.0
            # bonus bila kata terakhir ujaran muncul di kandidat
            if words[-1] in _words(self.items[idx]):
                score = min(1.0, score + 0.15)
            if score > best_score:
                best_idx, best_score = idx, score
        if best_idx < 0:
            return None
        self.last_idx = best_idx
        return best_idx, round(float(best_score), 3)
