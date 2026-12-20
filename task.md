# Panel Teleprompter v3 — Daftar Tugas

Status: kode T-00/T-01/T-04/T-06/T-07 selesai 20 Des 2026; verifikasi runtime
membutuhkan satu login ulang atau shell `--devkit` (modul ESM ter-cache).

- [x] **T-00 Repo dan struktur** — repo di `~/panel-teleprompter`, ekstensi di
  `extension/panel-teleprompter@local`, symlink dari
  `~/.local/share/gnome-shell/extensions/panel-teleprompter@local`.
  Backup v2: `panel-teleprompter@local.bak-v2`.
- [x] **T-01 Loop dev tanpa logout** — `scripts/dev-nested.sh` memakai
  `gnome-shell --devkit --wayland` (Shell 50 menghapus `--nested`;
  terverifikasi `--devkit` berjalan, `--display-server` gagal EBUSY).
- [x] **T-02/T-03 Render, gulir, highlight** — terverifikasi dari screenshot
  sesi: teks tampil dan bergulir, kalimat aktif berpindah, timer/progress
  jalan. Catatan: ScrollView diganti scrolling manual (`_vadj` kustom,
  `page_size = 230` secara konstruksi); KP lama soal `_scroll.get_size()`
  tidak lagi berlaku harfiah karena `_scroll` kini alias `_content`.
- [x] **T-04 Ekstrak `lib/parser.js` + unit test** — parser murni tanpa
  `gi://`, mencatat `srcLine/srcStart/srcEnd`; `bun test` 9/9 lulus
  (kalimat, desimal 3.5, *kata*, [pause], //, ---, #, gap ganda, CRLF,
  presisi posisi sumber). Di mesin ini `node` adalah shim Bun.
- [ ] **T-05 Siklus enable/disable 5×** — menunggu login ulang/devkit.
- [x] **T-06 Panic hide** — hotkey `Super+Alt+h`: hilang seketika tanpa
  animasi, gulir dijeda, label panel dikosongkan; tekan lagi memunculkan.
  Verifikasi runtime pending.
- [x] **T-07 Interupsi** — hotkey `Super+Alt+i`: jeda + redup ke opasitas
  110, tekan lagi lanjut dari kalimat sama tanpa reset elapsed.
  Verifikasi runtime pending.
- [x] **T-08 Click-through** — toggle `Super+Alt+c`: chrome di-remove lalu
  `addChrome(this._win, {affectsInputRegion:false})`, area teks
  non-reaktif; hotkey yang sama keluar dari mode. Verifikasi runtime pending.
- [x] **T-12 Spike S2** — runtime terbukti di shell --devkit: ekstensi
  tersambung via Soup, dan cmd dari klien web dijalankan lalu state-nya
  ter-relay kembali. Signature benar Soup3:
  websocket_connect_async(msg:Soup.Message, origin, protocols,
  io_priority, cancellable, callback).
- [x] **T-13 Dokumen protokol** — `docs/protocol.md` dengan contoh tiap
  pesan, aturan backoff, dan hasil spike.
- [x] **T-14 Kerangka engine** — aiohttp, config TOML + token acak
  (tersimpan di ~/.config/panel-teleprompter/config.toml), /health,
  relay WS /ws dengan auth token, unit systemd user terpasang.
  Bukti: pytest 5/5; systemctl active; kill -9 → Restart=on-failure
  (NRestarts=1, PID baru, /health OK); log di journalctl --user -u tp-engine.
- [x] **T-17 Pairing dan keamanan** — /pair SVG QR (hanya loopback),
  URL QR memakai IP LAN bila bind 0.0.0.0, /ws tanpa token 401,
  idle_stop_minutes di config (watcher teruji unit). Bukti: pytest 7/7;
  curl /pair 200 berisi <svg>; /ws tanpa token 401; service aktif.
  Catatan: bind default loopback; set host="0.0.0.0" untuk pairing HP.
  Scan QR dengan HP nyata menunggu T-16 web remote.
- [x] **T-15 Klien IPC ekstensi (`lib/ipc.js`)** — Soup WebSocket ke engine,
  kirim hello/script/state (throttle 100ms), terima cmd
  (toggle/panic/speed/jump/restart/mirror/font), reconnect backoff.
  Bukti runtime devkit: "IPC tersambung", /health clients=1, cmd toggle
  dari klien Python → relay state running:true kembali.
- [ ] **T-16 Web remote (UI selesai, KP HP pending)** — web/ vanilla
  (index/app.js/style.css + font Atkinson lokal): render script/state,
  highlight, kontrol (toggle/speed/jump/restart/panic/mirror/font),
  Wake Lock, banner putus + reconnect backoff, mode terang mengikuti
  sistem, reduced-motion. Disajikan engine di / dan /static/* (tes 8/8,
  curl 200 untuk /, app.js, font). Jalur cmd→ekstensi terbukti via T-15;
  KP tersisa: uji di HP nyata.
- [x] **T-09 Posisi dan opasitas** — drag area teks (klik tanpa gerak tetap
  toggle play), offset pos-dx/pos-dy di GSettings, tombol ⌂ +
  Super+Alt+0 ke tengah, opasitas 70–100% via Super+Alt+o /
  Super+Alt+Shift+o. Termuat bersih di devkit; interaksi pointer pending.
- [x] **T-20 Ramp mulai** — faktor kecepatan 0,25→1,0 selama 0,6 dtk pertama.
- [x] **T-22 Daftar bagian** — heading berikutnya/sebelumnya via
  Super+Alt+Page_Down/Page_Up, loncat ke titik tengah heading.
- [x] **T-10 Quick edit** — tombol ✎ / Super+Alt+e membuka St.Entry berisi
  kalimat aktif (playback dijeda); Enter (sinyal activate Clutter.Text)
  menyimpan memakai srcStart/srcEnd, atomik via file tmp + rename, dengan
  guard bila file berubah di disk; Esc membatalkan; double-save dicegah
  dengan menyembunyikan baris saat simpan dimulai; muat ulang
  mempertahankan posisi. Bukti: smoke devkit bersih; logika penggantian
  satu kalimat dalam satu baris divalidasi terhadap output parser.
  Interaksi ketik langsung pending uji manual.
- [ ] T-11 (parsial), T-16 (HP), T-18..T-37 — belum.
