#!/usr/bin/env bash
# Loop dev tanpa logout: jalankan shell bersarang yang memuat ekstensi
# dari repo (lewat symlink di ~/.local/share/gnome-shell/extensions/).
# Shell 50: --nested sudah dihapus, pakai --devkit (terverifikasi di
# mesin ini: dbus-run-session -- gnome-shell --devkit --wayland).
# Keluar: tutup jendela nested atau Ctrl+C.
set -euo pipefail
exec dbus-run-session -- gnome-shell --devkit --wayland "$@"
