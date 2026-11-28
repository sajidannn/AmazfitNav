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

- Rute sepeda dari HP (Nominatim + OSRM) dikirim lewat BLE
- **Settings satu halaman**: judul opsional, pratinjau rute, tombol pilih titik,
  kolom koordinat dengan tombol hapus, dan tombol simpan
- **Map Picker**: panel bawah ringkas yang bisa dibuka/tutup, pin tujuan di tengah,
  cari tempat, lokasi saya, pratinjau rute sepeda, tombol "Lihat rute",
  lalu salin `awal | tujuan` ke Settings
- Map-matching per segmen, progress, sisa jarak
- Panah belokan, nama jalan, getar 100 m sebelum belokan
- Deteksi off-route + reroute otomatis
- Mode kompas **HDG / TRK / N** (heading-up, track-up, north-up)
- Peringatan **RUTE DI BELAKANG** + getar
- Zoom manual + skala
- Peta vektor OpenStreetMap (OpenFreeMap / OpenMapTiles) dengan air, taman, dan jalan
- Cache peta di sisi HP; data peta dikirim sekali per area rute

Permission yang dipakai: `data:user.hd.workout`, `device:os.geolocation`,
`device:os.compass`, `device:os.local_storage`.

Peta vektor: © OpenFreeMap · © OpenMapTiles · Data © OpenStreetMap contributors.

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
