# Amazfit Bip 6 — Bike Navigation Experiments

Eksperimen navigasi sepeda untuk **Amazfit Bip 6** (Zepp OS 5 / API_LEVEL 4.2, 390×450),
dibangun dengan [Zeus CLI](https://docs.zepp.com/docs/guides/tools/cli/).

Tujuan: peta + panah belokan di pergelangan tangan, rute dikirim dari HP,
tetap jalan saat layar mati, tanpa menguras baterai HP.

## Isi repo

| Folder | Tipe | Status |
|---|---|---|
| `hello-bip6/` | Mini app biasa | Smoke test: render, CANVAS, GPS, vibrator, screen-on |
| `bip6-workout-ext/` | Workout Extension | Extension untuk Outdoor Cycling: panah, GPS, satelit, `getSportData()` |

## Temuan penting

1. **Mini app biasa tidak cocok untuk navigasi.** Zepp OS mematikan mini app
   ±10 detik setelah layar mati. `setPageBrightTime` + `pauseDropWristScreenOff`
   bisa menahan layar, tapi konsumsi baterai jadi tidak masuk akal
   (~12–20%/jam di Bip 6, 340 mAh).

2. **Workout Extension adalah jalur yang benar.** Extension berjalan di dalam
   app Workout native, sehingga:
   - GPS dan screen-off ditangani sistem
   - pause/resume workout tidak kehilangan progres
   - UI custom tetap bisa digambar penuh (CANVAS 390×450)
   - `getSportData()` memberi speed/distance/duration dari sistem

3. **Bip 6 mendukung Workout Extension**, meskipun daftar perangkat di
   dokumentasi resmi belum diperbarui. Manual Bip 6 menyebut
   *"Up to 4 pages of workout extensions can be added"*.

4. **Setup Wajib untuk Bip 6** (kalau tidak, app blank / tidak jalan):
   - `runtime.apiVersion` = `4.2.0`
   - `shared/device-polyfill.js` di-import di baris pertama `app.js`
   - permission `data:os.device.info` untuk `getDeviceInfo()`

## Development

```bash
# install zeus CLI
npm i -g @zeppos/zeus-cli

# mini app
cd hello-bip6
zeus build -t 390x450-amazfit-bip-6
zeus preview -t 390x450-amazfit-bip-6

# workout extension
cd ../bip6-workout-ext
zeus build -t "Amazfit Bip 6"
zeus preview -t "Amazfit Bip 6"
```

Scan QR yang muncul dengan **Zepp app → Developer Mode → Scan**.

### Memasang Workout Extension

Extension tidak muncul di daftar app. Setelah install:

1. Jam → **Workout** → **Outdoor Cycling**
2. **Settings → More → Data Page → Add Page**
3. Pilih **BikeNav EXT**
4. Mulai workout, lalu swipe ke halaman tersebut

## GPS

Bip 6 memakai GPS **single-band**. Untuk fix yang cepat:

- Sync AGPS lewat Zepp app (data kedaluwarsa setelah 7 hari)
- Tunggu status bar workout berubah **merah → hijau** sebelum mulai
- Lakukan di area terbuka, bukan di bawah overhang / gedung

## Fitur navigasi

- Rute dari HP (Nominatim + OSRM) dikirim lewat BLE
- Pilihan mode rute **Sepeda** (jalur sepeda) atau **Motor** (jalan raya)
- **Settings satu halaman**: banner status, kolom **Tujuan** sebagai isian utama,
  nama rute dan titik awal sebagai kolom sekunder, tombol × per kolom,
  tempel sekali (`awal | tujuan | nama`) langsung mengisi semua kolom,
  pratinjau dengan chip jarak/waktu, tombol Simpan/Perbarui, dan Kosongkan rute dua ketukan
- **Map Picker**: panel bawah dengan nama tempat + reverse geocode,
  chip jarak/waktu/titik awal, panel panduan 3 langkah setelah menyalin,
  toggle lokasi HP sebagai titik awal, serta mode "Lihat rute"
- Isi clipboard membawa nama tempat, jadi jam menampilkan nama tujuan (bukan koordinat mentah)
- Map-matching per segmen, progress, sisa jarak
- Navigasi ikut jeda saat workout di-pause (deteksi dari durasi sistem),
  badge **JEDA**, dan grace period 9 detik setelah resume
- Panah belokan, nama jalan, getar 100 m sebelum belokan
- Deteksi off-route + reroute otomatis
- Mode kompas **HDG / TRK / N** (heading-up, track-up, north-up)
- Peringatan **RUTE DI BELAKANG** + getar
- Zoom manual + skala
- Peta vektor OpenStreetMap (OpenFreeMap / OpenMapTiles) dengan air, taman,
  jalan besar, dan jalan lokal di sekitar rider — termasuk saat off-route
- Cache peta per area rider di HP; recenter otomatis tiap 500 m dan jalan
  lokal digambar hanya saat zoom dekat supaya peta tetap ringan

Permission yang dipakai: `data:user.hd.workout`, `device:os.geolocation`,
`device:os.compass`, `device:os.local_storage`.

Peta vektor: © OpenFreeMap · © OpenMapTiles · Data © OpenStreetMap contributors.

## Dokumen desain

- [`FLOW-picker-settings.md`](FLOW-picker-settings.md) — alur Settings ↔ Map Picker dan kontrak payload clipboard
- [`DESIGN-settings.md`](DESIGN-settings.md) — spesifikasi halaman Settings
- [`DESIGN-map-picker.md`](DESIGN-map-picker.md) — spesifikasi Map Picker

Kontrak payload: `awal | tujuan | nama` (nama opsional, maks. 80 karakter).
Settings mengirim `v=5` ke picker; tanpa `v` picker tetap memakai format lama.

## Roadmap

- [x] Mini app smoke test (render, CANVAS, GPS, vibrator)
- [x] Workout Extension berjalan di Bip 6
- [ ] Diagnostik GPS lengkap (AGPS age, CN0, mode)
- [x] Kirim rute dari HP (Gmaps share → OSRM bike route)
- [x] Settings satu halaman + Map Picker yang lebih jelas
- [x] Peta mini + map-matching + getar sebelum belokan
- [x] Dynamic reroute
- [x] Mode heading-up dengan kompas
- [x] Peta vektor OpenStreetMap
- [ ] Nama jalan pada peta vektor
- [ ] Mode peta HD (opsional)

## Lisensi

MIT
