"""Validasi pesan protokol v1 (lihat docs/protocol.md)."""

from __future__ import annotations

import json
from typing import Any

PROTOCOL_VERSION = 1
KNOWN_TYPES = {
    "hello", "script", "state", "cmd", "caption",
    "translation", "suggestion", "follow", "ping", "pong",
}


def parse_message(raw: str) -> dict[str, Any] | None:
    """Kembalikan dict pesan valid, atau None bila tidak valid."""
    try:
        msg = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(msg, dict):
        return None
    if msg.get("type") not in KNOWN_TYPES:
        return None
    if msg.get("v", PROTOCOL_VERSION) != PROTOCOL_VERSION:
        return None
    msg.setdefault("v", PROTOCOL_VERSION)
    return msg
