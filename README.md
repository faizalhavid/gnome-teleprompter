# Panel Teleprompter (v3)

Ekstensi GNOME Shell 50: teleprompter di jendela menggantung bawah panel,
dengan engine Python opsional (relay WebSocket, web remote untuk HP/tablet,
transkrip/terjemahan, voice-follow, dan saran jawaban Ollama).

## Pasang

```bash
# 1) Ekstensi (symlink ke repo agar perubahan langsung terpakai)
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s ~/panel-teleprompter/extension/panel-teleprompter@local \
      ~/.local/share/gnome-shell/extensions/panel-teleprompter@local
glib-compile-schemas extension/panel-teleprompter@local/schemas/

# 2) Engine (opsional tapi direkomendasikan)
cd engine && uv sync && cd ..
cp systemd/tp-engine.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now tp-engine
```

Token engine dibuat otomatis di `~/.config/panel-teleprompter/config.toml`
saat pertama jalan. Untuk pairing dari HP, set `host = "0.0.0.0"` di file
itu (atau di section `[engine]`), restart service, lalu buka
`http://127.0.0.1:8765/pair` di laptop dan pindai QR-nya dengan kamera HP.
Jaringan harus tepercaya: tidak ada TLS.

Pengembangan tanpa logout: `scripts/dev-nested.sh` (shell `--devkit`).

## Naskah

`~/teleprompter.txt` (utama), atau `~/teleprompter/*.txt` — tekan
`Super+Alt+n` untuk berganti (pilihan terakhir disimpan). Sintaks:

- `# Judul` — heading (bisa dilompati antar-heading)
- `*kata*` — tebal kuning
- `[pause N]` — jeda gulir N detik (default 3)
- `---` — pemisah, `// komentar` — tidak ditampilkan

## Hotkey (semua Super+Alt+…)

| Tombol | Fungsi |
|---|---|
| `t` | tampil/sembunyi jendela |
| `Spasi` | mulai/jeda (hitung mundur 3-2-1 dari awal) |
| `↑` / `↓` | kecepatan +/− |
| `←` / `→` | kalimat sebelumnya/berikutnya |
| `Page_Up` / `Page_Down` | loncat antar heading |
| `r` | ulang dari awal |
| `l` | muat ulang naskah |
| `h` | panic hide: sembunyi seketika, tekan lagi untuk tampil |
| `i` | interupsi: jeda + redup, tekan lagi lanjut |
| `c` | mode tembus klik, tekan lagi keluar |
| `o` / `Shift+o` | opasitas naik/turun (70–100%) |
| `0` | kembalikan jendela ke tengah (posisi juga bisa di-drag) |
| `e` | quick edit kalimat aktif (Enter simpan, Esc batal) |
| `F9` | ganti tema (auto/gelap/terang/kontras) |
| `n` | naskah berikutnya di `~/teleprompter/` |
| `s` | minta saran jawaban Ollama (butuh engine + suggest_enabled) |
| `f` | alih voice-follow (butuh caption `me` dari engine) |
| `m` | mode simple: hanya kalimat aktif + progress bar |

Target durasi presentasi: set `target-minutes` di GSettings
(`gsettings set org.gnome.shell.extensions.panel-teleprompter target-minutes 10`);
label waktu menampilkan selisih terhadap target dengan tombol 🎯 untuk
menyesuaikan kecepatan otomatis.

## Engine (opsional)

Tanpa engine, teleprompter lokal tetap berfungsi penuh. Dengan engine:

- Web remote di `http://<host>:8765/?token=<token>` (dari QR pairing).
- Audio: set `audio_enabled = true` (butuh `parec` dari pulseaudio-utils
  atau `pw-cat`, dan model STT — lihat `docs/benchmarks.md`).
- Terjemahan EN→ID: `translate_enabled = true` (Argos bila terpasang,
  cadangan Ollama).
- Saran: `suggest_enabled = true`, model di `ollama_model`
  (di mesin referensi `zed-fast:latest` tercepat; lihat benchmarks).

Protokol: `docs/protocol.md`. Status task: `task.md`.
