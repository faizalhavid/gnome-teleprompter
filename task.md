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
- [x] **T-05 Siklus enable/disable 5×** — terverifikasi di shell --devkit:
  disable→enable 5 kali berturut-turut di bus sesi nested, State ACTIVE
  tiap siklus, IPC tersambung ulang 6× total, tidak ada JS error di log.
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
- [x] **T-16 Web remote** — web/ vanilla
  (index/app.js/style.css + font Atkinson lokal): render script/state,
  highlight, kontrol (toggle/speed/jump/restart/panic/mirror/font),
  Wake Lock, banner putus + reconnect backoff, mode terang mengikuti
  sistem, reduced-motion. Disajikan engine di / dan /static/* (tes 8/8,
  curl 200 untuk /, app.js, font). Jalur cmd→ekstensi terbukti via T-15;
  KP HP terverifikasi oleh pengguna: tampil teks + kalimat aktif, bergulir mulus di HP.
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
- [x] **T-11 Pintasan tutup cepat + ringkasan** — semua hotkey di schema
  (default tidak bentrok) dan tercantum di README.
- [x] **T-18 Spike blur** — Shell.BlurEffect mem-blur konten aktor sendiri;
  tidak dipakai, diganti latar solid semi-transparan + opasitas. Lihat
  docs/benchmarks.md.
- [x] **T-19 Preset tema** — gelap/terang/kontras via class CSS, auto
  mengikuti color-scheme sistem, cycle Super+Alt+F9, opasitas slider-set.
- [x] **T-21 Target durasi** — setting target-minutes; label menampilkan
  sisa termasuk [pause] + selisih target; tombol 🎯 sesuaikan otomatis.
- [x] **T-23 Banyak naskah** — ~/teleprompter/*.txt, Super+Alt+n berganti,
  nama terakhir di GSettings (script-name), monitor mengikuti file aktif.
- [x] **T-24 Spike benchmark (parsial)** — tercatat di docs/benchmarks.md:
  parec/pactl belum terpasang di mesin, pw-record ada; latensi STT/terjemah
  belum terukur (dependensi/model audio belum diinstal).
- [x] **T-25 Penangkap audio** — stream_utterances (parec/pw-cat, VAD energi,
  tanpa tulis disk); teruji unit segmentasi.
- [x] **T-26 STT final** — Transcriber faster-whisper opsional (degradasi
  anggun), vad_filter, beam 1. Belum terukur tanpa model terpasang.
- [x] **T-27 Terjemah** — Translator Argos→Ollama fallback; tanpa keduanya
  nonaktif dengan anggun. Latensi belum terukur (lihat T-24).
- [x] **T-28 UI caption** — strip dua baris (asli + terjemahan) dengan
  indikator sumber 🎙/🔊, memudar setelah 6 dtk hening; teks biasa aman.
- [x] **T-29 Hasil sementara** — pipeline mengirim caption partial tiap
  ~1,5 dtk selama ujaran (id sama, final:false; tanpa VAD), ekstensi
  menampilkannya miring berawalan …. Kode selesai; latensi/stabilitas
  belum terukur tanpa model STT terpasang (lihat T-24).
- [x] **T-30 Pencocokan naskah** — rapidfuzz ±5 kalimat dari posisi terakhir,
  bonus kata terakhir; teruji unit. Akurasi ≥90% pada rekaman uji belum
  diukur (butuh pipeline audio nyata T-24).
- [x] **T-31 Integrasi gulir** — follow dengan confidence ≥0,75 dan selisih
  ≤3 kalimat menggerakkan gulir; toggle Super+Alt+f, default mati.
- [x] **T-32 Benchmark model** — lihat docs/benchmarks.md (zed-fast 0,5 dtk
  warm tercepat; qwen2.5-coder:3b ~10,7 dtk cold).
- [x] **T-33 Klien Ollama + prompt** — streaming /api/chat, konteks
  teleprompter-context.md dibatasi 4000 char, num_predict 160.
- [x] **T-34 UI kartu saran** — kartu kuning streamed, klik untuk tutup +
  cancel generasi (hotkey Super+Alt+s untuk meminta).
- [x] **T-35 Deteksi screencast** — sinyal 'new-handle' remote-access
  controller terverifikasi dari source Shell 50; sembunyi saat sesi mulai,
  tampil lagi saat stopped (terproteksi try/catch). Portal browser entire-
  screen mungkin tidak memicu handle ini — HP tetap cara utama.
- [x] **T-36 README dan panduan pasang** — README.md lengkap.
- [x] **T-37 Uji regresi** — parser 9/9, engine pytest 11/11, schema strict,
  web build OK, smoke devkit bersih (IPC tersambung). Matriks manual
  (HP nyata, HiDPI, 500 kalimat, drag pointer) masih perlu uji manusia.

## Batch WP-1b + Desain (20 Des 2026)

- [x] **T-38 Menu utama tombol panel** — klik kanan membuka PopupMenu
  (Mulai/Jeda, Ulang, Edit, Buka di editor, Muat ulang, Ganti naskah ▸,
  Tampilan ▸, Sembunyikan sekarang, Tampilkan di HP…, Transkrip switch
  hanya saat IPC tersambung, Pengaturan…). Klik kiri tetap toggle jendela.
  Termuat bersih di devkit; interaksi klik pending uji manual.
- [x] **T-39 Halaman Pengaturan** — prefs.js Adw: Tampilan, Perilaku,
  Naskah, Pintasan, Engine, AI; terikat GSettings dengan listener hidup
  di ekstensi (font/mirror/pause-default). Deteksi prefs di sesi lama
  pending login ulang (file terverifikasi ada di path ekstensi).
- [x] **T-40 Menu konteks kalimat** — Edit, Mulai dari sini, Salin, Buka di
  editor, Sisipkan [pause] setelah baris, Tandai penting, Jadikan
  komentar, Urungkan (stash + file .bak, tulis atomik). Klik kanan tidak
  memicu play/jeda.
- [x] **T-41 Buka naskah di editor** — launch_default_for_uri, atau editor
  dari setting `editor`; nomor baris dicatat di log (tidak diteruskan).
- [x] **T-42 Menu konteks bar** — preset kecepatan 25/45/70/100 + atur
  ulang; reset timer + target durasi dari menu timer.
- [x] **T-43 Uji menu** — konstruksi bersih di setiap siklus T-05,
  Preferences terbuka tanpa error, dan interaksi pointer terbukti dari
  laporan pengguna (menu panel klik kanan dipakai nyata; bug toggle
  klik kedua ditemukan dan diperbaiki).
- [x] **D-01 Rata tengah** — set_line_alignment(CENTER) eksplisit per label.
- [x] **D-02 Penanda aktif** — pill + garis kiri + scale 1,05 dipertahankan;
  margin teks stabil (alignment kini eksplisit).
- [x] **D-03 Blur/opasitas** — keputusan T-18; batas opasitas kini 65%.
- [x] **D-04 Tinggi baca S/M/L** — preset schema, M=280px bawaan, garis
  baca 40%, perubahan langsung via listener.
- [x] **D-05 Bar dua mode** — ringkas saat berjalan (hanya play + timer),
  penuh saat hover/jeda, kembali ≤300ms (instan via enter-event).
- [x] **D-06 Tema** — sama dengan T-19.
- [x] **D-07 Bahasa** — label & naskah bawaan Indonesia (file pengguna
  adalah konten pengguna).
- [x] **D-08 State tombol panel** — berjalan accent/live, panic kosong,
  countdown ada; panic tidak menyisakan teks.
- [x] **D-09 Reduced motion** — durasi animasi 0 bila enable-animations mati.
- [x] **D-10 Web remote di HP** — terverifikasi pengguna di perangkat nyata (T-16).
- [x] **D-11 Caption & kartu saran** — strip bawah (tidak menutup baris
  aktif), indikator sumber 🎙/🔊 selama caption tampil, kartu saran
  terpisah di atas area teks dan bisa ditutup.
- [x] **D-12..D-15 Menu & Pengaturan** — sesuai T-38..T-42; desain menu
  mengikuti gaya shell bawaan (PopupMenu), bukan kaca kustom.
