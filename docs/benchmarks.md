# Hasil spike & benchmark (20 Des 2026, mesin pengguna, Shell 50)

## T-24 (S3/S4/S5) — audio & STT & terjemah

| Item | Hasil di mesin ini |
|---|---|
| `parec` / `pactl` | **tidak terpasang** (pulseaudio-utils belum diinstal) |
| `pw-record` / `pw-cat` (PipeWire) | terpasang — engine memakai `parec` bila ada, cadangan `pw-cat` |
| faster-whisper | belum terpasang (opsional, diimpor malas oleh `stt.py`; degradasi anggun) |
| opus-mt-en-id (CTranslate2) | belum teruji — perlu unduh model + converter |
| Argos Translate | belum terpasang (opsional di `translate.py`) |

Kesimpulan: pipeline audio→STT→terjemah terimplementasi dengan degradasi
anggun, tetapi angka latensi belum terukur karena dependensi/model audio
belum dipasang. Langkah berikutnya bila ingin mengukur: pasang
`pulseaudio-utils`, `uv pip install faster-whisper`, unduh `base.en`,
lalu ukur akhir-ujaran→caption.

## T-32 (S4) — model Ollama untuk saran

Diukur dengan `/api/chat` non-streaming, 1 pertanyaan, `num_predict=60`:

| Model | Total | Catatan kualitas |
|---|---|---|
| `zed-fast:latest` (turunan qwen2.5-coder:1.5b) | ~0,5 dtk (warm) | poin ringkas, Indonesia baik |
| `qwen2.5-coder:1.5b` | ~4,6 dtk (load 2,5 dtk saat cold) | poin sangat singkat |
| `qwen2.5-coder:3b` | ~10,7 dtk | lebih panjang/bertele-tele untuk 60 token |

`qwen2.5:3b` dan `llama3.2:3b` belum terpasang (perlu `ollama pull`).
Rekomendasi: default engine tetap `qwen2.5-coder:3b` di config, tetapi
`zed-fast:latest` adalah pilihan tercepat/terbaik di mesin ini bila tersedia —
set `ollama_model` di `config.toml` untuk memakainya. Mode streaming +
`keep_alive 10m` membuat panggilan berikutnya jauh lebih cepat daripada
angka cold di atas.

## T-18 (S1) — blur

`Shell.BlurEffect` ada di Shell 50 (dipakai shell sendiri untuk latar
monitor dengan `{name: 'blur'}`), tetapi efeknya mem-blur konten aktor
itu sendiri — tidak cocok untuk jendela teks (teks ikut buram).
Keputusan: **tidak dipakai**; latar solid semi-transparan + slider opasitas
(70–100%) yang sudah ada adalah cadangannya. Dampak CPU/GPU blur per-frame
di chrome juga dihindari pada mesin pengguna.
