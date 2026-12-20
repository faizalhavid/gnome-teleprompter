# Panel Teleprompter (v3 dalam pengembangan)

Ekstensi GNOME Shell 50: teleprompter di jendela menggantung bawah panel.
Naskah dibaca dari `~/teleprompter.txt` (pantau perubahan otomatis).

## Pasang (dev)

```bash
mkdir -p ~/.local/share/gnome-shell/extensions
ln -s ~/panel-teleprompter/extension/panel-teleprompter@local \
      ~/.local/share/gnome-shell/extensions/panel-teleprompter@local
glib-compile-schemas extension/panel-teleprompter@local/schemas/
```

Pengembangan tanpa logout: `scripts/dev-nested.sh` (shell `--devkit`).

## Hotkey (semua Super+Alt+…)

| Tombol | Fungsi |
|---|---|
| `t` | tampil/sembunyi jendela |
| `Spasi` | mulai/jeda (dengan hitung mundur dari awal) |
| `↑` / `↓` | kecepatan +/− |
| `←` / `→` | kalimat sebelumnya/berikutnya |
| `r` | ulang dari awal |
| `l` | muat ulang naskah |
| `h` | **panic hide**: sembunyi seketika, tekan lagi untuk tampil |
| `i` | interupsi: jeda + redup, tekan lagi lanjut |
| `c` | mode tembus klik (klik menembus jendela), tekan lagi keluar |
| `o` / `Shift+o` | opasitas naik/turun (70–100%) |
| `Page_Up` / `Page_Down` | loncat antar heading |
| `0` | kembalikan jendela ke tengah (posisi juga bisa di-drag) |
| `e` | quick edit kalimat aktif (Enter simpan, Esc batal) |

## Sintaks naskah

- `# Judul` — heading
- `*kata*` — tebal kuning
- `[pause N]` — jeda gulir N detik (default 3)
- `---` — pemisah
- `// komentar` — tidak ditampilkan
