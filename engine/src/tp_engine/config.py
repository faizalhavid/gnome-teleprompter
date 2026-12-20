"""Konfigurasi engine dari ~/.config/panel-teleprompter/config.toml.

Token dibuat acak (>=128 bit) pada pemakaian pertama dan disimpan kembali
ke file yang sama agar pairing stabil antar-restart.
"""

from __future__ import annotations

import secrets
from dataclasses import dataclass
from pathlib import Path

try:
    import tomllib
except ModuleNotFoundError:  # pragma: no cover - Python <3.11
    tomllib = None  # type: ignore[assignment]

CONFIG_DIR = Path.home() / ".config" / "panel-teleprompter"
CONFIG_PATH = CONFIG_DIR / "config.toml"


@dataclass
class Config:
    host: str = "127.0.0.1"
    port: int = 8765
    token: str = ""
    idle_stop_minutes: int = 0  # 0 = nonaktif
    audio_enabled: bool = False
    stt_model: str = "base.en"
    stt_partial: bool = False
    translate_enabled: bool = False
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen2.5-coder:3b"
    suggest_enabled: bool = False


def load_config(path: Path = CONFIG_PATH) -> Config:
    cfg = Config()
    if tomllib is not None and path.exists():
        data = tomllib.loads(path.read_text(encoding="utf-8"))
        section = data.get("engine", data)
        cfg.host = str(section.get("host", cfg.host))
        cfg.port = int(section.get("port", cfg.port))
        cfg.token = str(section.get("token", ""))
        cfg.idle_stop_minutes = int(section.get("idle_stop_minutes", 0))
        cfg.audio_enabled = bool(section.get("audio_enabled", False))
        cfg.stt_model = str(section.get("stt_model", cfg.stt_model))
        cfg.stt_partial = bool(section.get("stt_partial", False))
        cfg.translate_enabled = bool(section.get("translate_enabled", False))
        cfg.ollama_url = str(section.get("ollama_url", cfg.ollama_url))
        cfg.ollama_model = str(section.get("ollama_model", cfg.ollama_model))
        cfg.suggest_enabled = bool(section.get("suggest_enabled", False))
    if not cfg.token:
        cfg.token = secrets.token_urlsafe(32)
        _save_token(cfg, path)
    return cfg


def _save_token(cfg: Config, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    existing: dict = {}
    if path.exists() and tomllib is not None:
        try:
            existing = tomllib.loads(path.read_text(encoding="utf-8")).get("engine", {})
        except Exception:
            existing = {}
    existing["host"] = cfg.host
    existing["port"] = cfg.port
    existing["token"] = cfg.token
    existing["idle_stop_minutes"] = cfg.idle_stop_minutes
    lines = ["[engine]"] + [f'{k} = {_toml_value(v)}' for k, v in existing.items()]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _toml_value(v: object) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    return '"' + str(v).replace("\\", "\\\\").replace('"', '\\"') + '"'
