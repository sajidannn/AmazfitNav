# BikeNav EXT — Changelog Rilis (untuk kolom "What's new" / release notes)

## 1.17.0 (code 29) — CURRENT
- Nama jalan tampil di peta (maks 24 label, prioritas jalan besar)
- Fallback pratinjau Settings: polyline otomatis diringkas kalau URL terlalu
  panjang, atau jatuh ke peta marker agar tidak rusak
- Upgrade peta lama ke format v4 secara diam-diam

## Riwayat (ringkas, untuk arsip internal — jangan tempel semua ke store)
- 1.16.2 (28): cache peta per area rider; payload peta dipangkas (±19 KB →
  ±15 KB); pratinjau dibatasi 90 titik (fix error Yandex "Too many polyline
  coords" di rute 10 km); frame pertama hanya jalan besar
- 1.16.1 (27): jalan lokal (minor/service) tampil di sekitar rider termasuk
  saat off-route; recenter senyap tiap 500 m; zoom-out dibatasi 900 m
- 1.16.0 (26): speed live + ETA dari kecepatan aktual; persist rute+peta di
  /data; favorit 4 slot; reroute pintar (2 fix + deteksi rejoin)
- 1.15.0 (25): navigasi ikut pause workout (badge JEDA, grace 9 dtk)
- 1.12–1.14: mode rute Sepeda/Motor; belokan maneuver-aware; bundaran 2 fase
- ≤1.11.4: baseline stabil (peta vektor, map-matching, getar belokan, HDG/TRK/N)
