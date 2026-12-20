# Panel Teleprompter (v3)

GNOME Shell 50 extension: a teleprompter in a window hanging below the panel,
with an optional Python engine (WebSocket relay, web remote for phone/tablet,
transcription/translation, voice-follow, and Ollama answer suggestions).

## Install

```bash
# 1) Extension (symlink to repo so changes take effect immediately)
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s ~/panel-teleprompter/extension/panel-teleprompter@local \
      ~/.local/share/gnome-shell/extensions/panel-teleprompter@local
glib-compile-schemas extension/panel-teleprompter@local/schemas/

# 2) Engine (optional, but recommended)
cd engine && uv sync && cd ..
cp systemd/tp-engine.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now tp-engine
```

The engine token is generated automatically in `~/.config/panel-teleprompter/config.toml`
on first run. To pair from a phone, set `host = "0.0.0.0"` in that
file (or under the `[engine]` section), restart the service, then open
`http://127.0.0.1:8765/pair` on your laptop and scan the QR code with your phone camera.
Use on a trusted network only: there is no TLS.

Development without logging out: `scripts/dev-nested.sh` (shell `--devkit`).

## Scripts

`~/teleprompter.txt` (main), or `~/teleprompter/*.txt` — press
`Super+Alt+n` to switch (last selection is saved). Syntax:

- `# Heading` — heading (can jump between headings)
- `*word*` — yellow bold
- `[pause N]` — pause scrolling for N seconds (default 3)
- `---` — divider, `// comment` — hidden

## Hotkeys (all Super+Alt+…)

| Key | Function |
|---|---|
| `t` | show/hide window |
| `Space` | start/pause (3-2-1 countdown from the beginning) |
| `↑` / `↓` | speed +/− |
| `←` / `→` | previous/next sentence |
| `Page_Up` / `Page_Down` | jump between headings |
| `r` | restart from beginning |
| `l` | reload script |
| `h` | panic hide: hide immediately, press again to show |
| `i` | interrupt: pause + dim, press again to resume |
| `c` | click-through mode, press again to exit |
| `o` / `Shift+o` | opacity up/down (70–100%) |
| `0` | center window (position can also be dragged) |
| `e` | quick edit active sentence (Enter to save, Esc to cancel) |
| `F9` | switch theme (auto/dark/light/contrast) |
| `n` | next script in `~/teleprompter/` |
| `s` | request Ollama answer suggestion (requires engine + suggest_enabled) |
| `f` | toggle voice-follow (requires `me` captions from engine) |
| `m` | simple mode: active sentence + progress bar only |

Target presentation duration: set `target-minutes` in GSettings
(`gsettings set org.gnome.shell.extensions.panel-teleprompter target-minutes 10`);
the time label shows the delta against the target with a 🎯 button to
adjust speed automatically.

## Engine (optional)

Without the engine, the local teleprompter still works in full. With the engine:

- Web remote at `http://<host>:8765/?token=<token>` (from QR pairing).
- Audio: set `audio_enabled = true` (requires `parec` from pulseaudio-utils
  or `pw-cat`, and an STT model — see `docs/benchmarks.md`).
- EN→ID translation: `translate_enabled = true` (Argos if installed,
  Ollama fallback).
- Suggestions: `suggest_enabled = true`, model in `ollama_model`
  (`zed-fast:latest` is fastest on the reference machine; see benchmarks).

Protocol: `docs/protocol.md`. Task status: `task.md`.
