# Protokol Panel Teleprompter v1

Satu protokol JSON untuk ekstensi GNOME ↔ engine Python ↔ web remote.
Semua pesan adalah objek JSON dengan field `type` (string) dan `v: 1`.

## Arah: ekstensi → engine

```json
{"type":"hello","v":1,"role":"ext","version":"3.0"}
{"type":"script","v":1,"rev":7,"items":[{"idx":0,"kind":"heading","text":"Pembukaan","srcLine":0,"srcStart":2,"srcEnd":11}]}
{"type":"state","v":1,"running":true,"idx":3,"frac":0.42,"speed":40,"elapsed":12.5,"mirror":false,"fontSize":28}
```

`state` dikirim maksimal 10–20 Hz. Klien yang tersambung ulang mengirim
`hello`, lalu `script` dan `state` terbaru.

## Arah: web → engine → ekstensi

```json
{"type":"cmd","v":1,"action":"toggle"}
{"type":"cmd","v":1,"action":"speed","delta":-5}
{"type":"cmd","v":1,"action":"jump","dir":1}
{"type":"cmd","v":1,"action":"restart"}
{"type":"cmd","v":1,"action":"panic"}
```

## Arah: engine → semua

```json
{"type":"state","v":1,"running":true,"idx":3,"frac":0.42,"speed":40,"elapsed":12.5,"mirror":false,"fontSize":28}
{"type":"caption","v":1,"id":"c17","src":"them","lang":"en","text":"Thank you.","final":true,"t0":120.4,"t1":122.1}
{"type":"translation","v":1,"ref":"c17","text":"Terima kasih."}
{"type":"suggestion","v":1,"id":"s3","text":"• Poin satu\n• Poin dua","done":false}
{"type":"follow","v":1,"idx":5,"confidence":0.87}
{"type":"ping","v":1}
```

Balasan `ping` adalah `{"type":"pong","v":1}`. Heartbeat tiap 5 detik.

## Aturan sambung ulang

Putus → coba lagi dengan backoff 1s, 2s, 4s, … maks 10s.
Engine tidak menyimpan state; ekstensi adalah sumber kebenaran
naskah dan status pemutaran. Bila engine mati, ekstensi tetap berfungsi
penuh secara lokal.

## Hasil spike ketersediaan (Shell 50, 20 Des 2026)

- **S2 WebSocket di ekstensi**: `Soup-3.0.typelib` tersedia dan
  `soup_session_websocket_connect_async` ada di `libsoup-3.0`
  → API GI: `Soup.Session.websocket_connect_async(uri, origin, headers,
  cancellable, callback)`. Spike runtime di dalam ekstensi masih perlu
  dibuktikan (T-12 belum dicentang).
- **Click-through**: `LayoutManager.addChrome(actor, params)` menerima
  `affectsInputRegion`; implementasi T-08 memakai remove/add ulang chrome.
