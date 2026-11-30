# BikeNav EXT — Redesain Map Picker

Spec untuk AI agent. Target: `docs/map-picker/index.html` (satu file, tanpa build step).
Baca `FLOW-picker-settings.md` dulu: kontrak payload clipboard dan parameter URL ada di sana.

Tetap dipakai (jangan diganti): Leaflet 1.9.4 dari unpkg, endpoint OSRM `routing.openstreetmap.de/routed-bike`, Nominatim,
interaksi **pin tetap di tengah peta**, parameter URL lama (`start`, `dest`, `q`, `title`) dan `syncUrl()`.

## 0. Ringkasan perubahan

1. Isi clipboard membawa **nama tempat** dan memakai format kontrak (`awal | tujuan | nama`), hanya jika URL berisi `v>=5`.
2. Setelah menyalin, sheet berubah jadi **panduan 3 langkah** (bukan hint 10px yang tersembunyi).
3. Tujuan tampil sebagai **nama/alamat** (hasil cari atau reverse geocode), koordinat jadi teks kecil.
4. Kolom cari punya **tombol ×** (gaya yang sama dengan Settings) dan bisa menerima koordinat yang ditempel.
5. Titik awal dari GPS HP dijelaskan jujur (**hanya untuk perkiraan jarak**) dan bisa dimatikan.
6. Semua teks minimum 12px, tombol 48px, kredit OSM selalu terlihat.

## 1. Masalah saat ini → perbaikan

| Masalah di kode sekarang | Perbaikan |
|---|---|
| `copyPrimary` hanya menyalin `fmt(start) + ' | ' + fmt(dest)`. Nama tempat (`destName`) tidak ikut | Payload 3-bagian via `buildPayload()` |
| Hint "buka Zepp → tempel…" ada di `#sheetDetails` (tertutup default), teks 10px | Panel "Tersalin" 3 langkah muncul setelah menyalin |
| Tujuan hanya tampil sebagai koordinat; `#placeName` hanya terisi dari hasil cari | Reverse geocode (debounce) untuk titik yang digeser/diketuk |
| Input cari tidak punya ×; koordinat yang ditempel dikirim ke Nominatim (hasil kosong) | × + deteksi koordinat lewat `parseCoord()` |
| Pill "Awal: GPS jam" ambigu (jam memakai GPS-nya sendiri, bukan karena HP tidak punya lokasi) | Chip `Awal: lokasi HP` / `Awal: tidak ada lokasi HP` + penjelasan di detail |
| Awal dari HP selalu ikut tersalin diam-diam bila ≥ 30 m | Toggle `Sertakan lokasi HP sebagai titik awal` (default aktif) |
| Teks 9–11px (`.eyebrow`, `#startPill`, `.hint`, `#routeInfo`, `.attrib`) | Minimum 12px (kredit 11px) |
| `attributionControl: false`; kredit hanya di detail sheet yang tertutup. Kebijakan tile OSM meminta kredit yang terlihat | Kredit satu baris selalu tampil di footer sheet |
| URL tile `{s}.tile.openstreetmap.org` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` (tanpa subdomain) |
| `fitRouteBounds()` memusatkan peta ke `dest` (`map.setView(dest, z-1)`), rute sering terpotong | Mode "Lihat rute" yang benar (bagian 5.7, opsional) |
| Label tombol berubah-ubah (`Salin awal & tujuan`, `Salin tujuan`, `Salin tujuan saja`) | Satu tombol `Salin rute`, perbedaan ditunjukkan chip |
| `max-height: 150px` memaksa sheet padat | Tinggi mengikuti isi, `--sheet-h` dari `ResizeObserver` (sudah ada) |

## 2. Tokens

Pakai CSS variable yang sudah ada (`--ink`, `--panel`, `--line`, `--text`, `--muted`, `--gold`, `--gold-ink`, `--blue`, `--green`, `--red`).
Tambahan:

| Variable | Nilai | Dipakai untuk |
|---|---|---|
| `--clear-bg` | `#64748b` | lingkaran tombol × |
| `--chip-bg` | `#1e293b` | latar chip di sheet gelap |
| `--chip-line` | `#334155` | border chip |

Skala: radius sheet 18, tombol 12, chip 999; font: nama tujuan 16/800, koordinat 12/500, chip 12/700, tombol 15/800, teks bantu 12; area sentuh ≥ 44px.
Warna aksi utama di picker tetap **emas** (`--gold`) karena sheet gelap; link `--blue`.

## 3. State dan wireframe

`#sheet` punya atribut `data-mode`: `pick` (default) atau `copied`.

### S0: belum memilih tujuan
```
┌──────────────────────────────────────┐
│ ┌────────────────────────────┐       │
│ │ Cari tempat atau alamat (×)│ [Cari]│
│ └────────────────────────────┘       │
│            (peta + pin tengah)       │
│                                 (＋) │
│                                 (－) │
│                                 (◎)  │
┌──────────────────────────────────────┐
│               ▬▬                     │
│ TUJUAN                               │
│ Geser peta atau cari tempat          │
│ [ Pilih tujuan dulu ]  (nonaktif)    │
│ © OpenStreetMap · OSRM               │
└──────────────────────────────────────┘
```

### S1: tujuan dipilih (GPS HP tersedia)
```
┌──────────────────────────────────────┐
│               ▬▬                     │
│ TUJUAN                               │
│ Gelora Bandung Lautan Api            │  nama (cari / reverse geocode)
│ -6.954959, 107.700438                │  koordinat kecil
│ [179 m] [1 mnt] [Awal: lokasi HP]    │  chip
│ [      Salin rute      ] [  ⤢  ]     │  primary + lihat rute
│ © OpenStreetMap · OSRM               │
└──────────────────────────────────────┘
```
Saat sheet dibuka (`expanded`) tambahan: toggle titik awal, `Buka Gmaps`, status izin lokasi.

### S2: tujuan dipilih, tanpa lokasi HP
Sama dengan S1, tapi chip `Awal: tidak ada lokasi HP`, info rute: `Aktifkan lokasi HP untuk perkiraan jarak. Jam tetap memakai GPS-nya sendiri.`,
tombol `Salin tujuan`.

### S3: tersalin (`data-mode="copied"`)
```
┌──────────────────────────────────────┐
│               ▬▬                     │
│ ✓ Tersalin                           │
│ 1  Buka Zepp › BikeNav EXT           │
│ 2  Ketuk kolom Tujuan, tempel, OK    │
│ 3  Tekan Simpan rute                 │
│ [   Salin lagi   ] [ Ubah tujuan ]   │
│ © OpenStreetMap · OSRM               │
└──────────────────────────────────────┘
```
Kembali ke `pick` jika: pengguna menggeser peta (`dragstart`), mengetuk peta, memilih hasil cari, atau menekan `Ubah tujuan`.
Gerakan peta yang dipicu program (`setView`, `panTo`) TIDAK mengembalikan mode.

### S4: error
- Pencarian gagal / kosong: pesan di `#results` (sudah ada).
- OSRM gagal: `Rute tidak ditemukan. Titik tetap bisa disalin.` (sudah ada, tombol salin tetap aktif).
- Izin lokasi ditolak: chip `Awal: tidak ada lokasi HP` + di detail `Izin lokasi ditolak. Rute tetap bisa disimpan.`

## 4. Komponen

### 4.1 Kolom cari
Input tinggi 48, font 16. Tombol × (area 44×44, lingkaran 22px `--clear-bg`, `×` putih) di dalam input sisi kanan, muncul jika ada isi.
Ketuk × → kosongkan input, sembunyikan `#results`, fokuskan input. Tombol `Cari` emas tetap ada.
Jangan menambah autocomplete otomatis (kebijakan Nominatim melarang autocomplete); pencarian hanya saat submit.

Deteksi koordinat (di handler `submit`, sebelum `runSearch`):

```js
function trySearchCoords(q) {
  var p = parseCoord(q)
  if (!p) return false
  userMoved = false; destChosen = true; destName = ''; nameFromSearch = false
  dest = p
  map.setView(p, 17)
  resultsEl.classList.add('hidden')
  updateAll(); setCollapsed(true)
  return true
}
// submit: if (!trySearchCoords(searchInput.value)) runSearch(searchInput.value, false)
```

### 4.2 Pin, tombol zoom, tombol lokasi
Pin tidak berubah (label `Tujuan`). Tombol zoom 44px, lokasi 48px. Posisi tetap mengikuti `--sheet-h`.
Tombol lokasi mengatur titik awal (`setStart`) sekaligus memindahkan peta bila belum memilih tujuan (perilaku sekarang dipertahankan).

### 4.3 Sheet
Hapus `max-height: 150px` untuk keadaan tertutup (tinggi mengikuti isi). Keadaan `expanded` tetap `max-height: 46vh` dengan scroll.
Isi keadaan `pick`:

1. `eyebrow` `TUJUAN` (12px, `--muted`)
2. nama tujuan (`#placeName`, 16/800, putih, satu baris ellipsis). Jika belum ada nama: `Titik di peta`
3. koordinat (`#destCoords`, 12, `--muted`)
4. baris chip: jarak, waktu, awal (bagian 4.4)
5. aksi: tombol utama `Salin rute` (tinggi 48, flex 1) + tombol ikon `⤢` 48×48 (`Lihat rute`, `aria-label`)
6. footer kredit: `© OpenStreetMap · OSRM` (11px, `#64748b`), selalu tampil, di luar `#sheetDetails`

Isi detail (`#sheetDetails`): toggle titik awal (4.5), `Buka Gmaps` (link `--blue`), teks status izin lokasi.
Hapus `.hint` panjang yang lama. Isinya pindah ke panel `copied`.

### 4.4 Chip
`#routeInfo` yang berupa satu kalimat panjang diganti baris chip:

| Chip | Isi | Gaya |
|---|---|---|
| Jarak | `179 m` (dari `km(route.distance)`) | `--chip-bg`, putih |
| Waktu | `1 mnt` (dari `minutes(route.duration)`) | sama |
| Awal | `Awal: lokasi HP` (hijau, kelas `ok`) / `Awal: tidak ada lokasi HP` (abu) / `Awal: dimatikan` (abu) | seperti `#startPill` |

Saat menghitung rute: chip jarak `…`. Saat rute gagal: chip jarak/waktu disembunyikan dan teks 12px `Rute tidak ditemukan. Titik tetap bisa disalin.`

### 4.5 Toggle titik awal (di detail sheet)
Checkbox besar (44px area) berlabel `Sertakan lokasi HP sebagai titik awal`, default aktif. Variabel `includeStart = true`.
Nonaktif dan tak bisa dicentang jika `!start` atau jarak ke tujuan < 30 m.
Teks bantu 12px: `Hanya untuk perkiraan jarak di Settings. Jam memakai GPS-nya sendiri saat bersepeda.`

### 4.6 Panel `copied`
Judul `✓ Tersalin` (hijau). Tiga langkah bernomor (lingkaran 22px berisi angka, teks 14). Tombol `Salin lagi` (menyalin ulang payload, kedip `Tersalin ✓` 1.8 dtk seperti sekarang) dan `Ubah tujuan` (kembali ke `pick`).
Hapus toast `Koordinat tersalin. Tempel di Settings.` (digantikan panel).

## 5. Perubahan logika

### 5.1 `buildPayload()` (sesuai kontrak FLOW bagian 3)

```js
var PAYLOAD_V = Number(params.get('v')) || 4
var includeStart = true

function cleanName(s) {
  return String(s || '').replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}

function buildPayload() {
  var c = map.getCenter()
  dest = L.latLng(c.lat, c.lng)
  var withStart = !!(start && includeStart && dest.distanceTo(start) >= 30)
  var name = cleanName(destName)
  if (PAYLOAD_V >= 5 && (withStart || name)) {
    return (withStart ? fmt(start) : '') + ' | ' + fmt(dest) + (name ? ' | ' + name : '')
  }
  if (withStart) return fmt(start) + ' | ' + fmt(dest)
  return fmt(dest)
}
```

Ganti isi handler `copyPrimary` (dan `copyDestOnly`, yang boleh dihapus karena digantikan toggle) dengan `copyText(buildPayload(), copyPrimary)`.
Di `done()` dalam `copyText`: panggil `setMode('copied')`.
Selama mode "Lihat rute" (5.7) pakai `dest` yang tersimpan, bukan `map.getCenter()`.

### 5.2 Nama tujuan dan reverse geocode
Variabel baru: `nameFromSearch` (true jika nama berasal dari hasil cari atau parameter `name`).
- Pilih hasil cari / `runSearch(…, true)` → `destName = …; nameFromSearch = true`.
- `dragstart`, `map.on('click')`, `trySearchCoords` → `destName = ''; nameFromSearch = false`.
- Parameter URL `name` bersama `dest` → `destName = cleanName(params.get('name')); nameFromSearch = true`.

Reverse geocode untuk titik yang dipilih manual (Nominatim `reverse`, maksimum 1 permintaan/detik, hasil di-cache, batalkan permintaan basi):

```js
var NOMINATIM_REVERSE = 'https://nominatim.openstreetmap.org/reverse'
var revCache = {}, revTimer = null, revAbort = null, lastRevAt = 0

function scheduleReverse() {
  if (revTimer) clearTimeout(revTimer)
  if (revAbort) { revAbort.abort(); revAbort = null }
  if (!destChosen || nameFromSearch) return
  var wait = Math.max(900, 1200 - (Date.now() - lastRevAt))
  revTimer = setTimeout(doReverse, wait)
}

function doReverse() {
  revTimer = null
  var c = map.getCenter()
  var key = c.lat.toFixed(4) + ',' + c.lng.toFixed(4)
  if (revCache[key] !== undefined) { applyRevName(revCache[key], key); return }
  lastRevAt = Date.now()
  revAbort = new AbortController()
  fetch(NOMINATIM_REVERSE + '?format=jsonv2&zoom=18&accept-language=id&lat=' + c.lat.toFixed(6) + '&lon=' + c.lng.toFixed(6),
        { signal: revAbort.signal })
    .then(function (r) { return r.json() })
    .then(function (d) {
      var a = (d && d.address) || {}
      var place = (d && d.name) || [a.road, a.suburb || a.village || a.city_district].filter(Boolean).join(', ')
      revCache[key] = cleanName(place)
      applyRevName(revCache[key], key)
    })
    .catch(function () { /* tampilkan koordinat saja */ })
}

function applyRevName(name, key) {
  var c = map.getCenter()
  if (key !== c.lat.toFixed(4) + ',' + c.lng.toFixed(4)) return // peta sudah bergeser
  destName = name
  updatePlaceName()
}
```

Panggil `scheduleReverse()` di akhir `updateAll()`. Kalau Nominatim membatasi (respons non-JSON/429), diamkan dan tampilkan `Titik di peta`.
`updatePlaceName()` menampilkan `destName` jika ada, selain itu `Titik di peta` (bukan menyembunyikan elemen).

### 5.3 Titik awal
- `setStart` / `tryLocate` tetap. Perbaiki teks `routeInfo` saat `!start`: lihat bagian 4.4/S2.
- `updateStartPill()` → logika chip (4.4), termasuk keadaan `Awal: dimatikan` saat `includeStart` false.
- `updateButtons()`: satu label (`Pilih tujuan dulu` / `Salin rute` / `Salin tujuan` saat tidak ada awal yang akan disertakan).
  `Salin tujuan` hanya tampil jika awal tidak akan ikut (tidak ada lokasi HP, < 30 m, atau toggle mati).

### 5.4 Mode sheet
```js
function setMode(mode) { sheet.setAttribute('data-mode', mode); setTimeout(syncSheetHeight, 0) }
```
CSS: `#sheet[data-mode="copied"] .pick-only { display: none }` dan `#sheet[data-mode="pick"] .copied-only { display: none }`.
Pemicu kembali ke `pick`: `dragstart`, `map.on('click')`, klik hasil cari, tombol `Ubah tujuan`.

### 5.5 Parameter URL
`v` (dibaca sekali ke `PAYLOAD_V`), `name` (5.2). `syncUrl()` tidak menulis ulang `name` (tidak perlu dipertahankan di URL).

### 5.6 Tile dan kredit
```js
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map)
```
Biarkan `attributionControl: false`; kredit tampil lewat footer sheet (4.3). Pertahankan `© OpenStreetMap contributors · routing OSRM` di detail jika mau, tapi footer harus ada selalu.

### 5.7 Mode "Lihat rute" (opsional, kerjakan terakhir)
Masalah: pin ada di tengah peta sehingga `fitBounds` memindahkan pin dari tujuan. Solusi: mode sementara.
1. Klik `⤢`: simpan `savedView = {center: map.getCenter(), zoom: map.getZoom()}`, set `overview = true`, sembunyikan `#pin`, tambah `L.marker(dest)` berikon pin merah,
   lalu `map.fitBounds(routeBounds, { paddingTopLeft: [24, 84], paddingBottomRight: [24, sheet.offsetHeight + 24] })`.
2. Selama `overview`: `moveend` TIDAK boleh menimpa `dest` atau memanggil `updateAll()`; tombol salin memakai `dest` tersimpan.
3. Keluar (klik `⤢` lagi atau `dragstart`): hapus marker, tampilkan `#pin`, `map.setView(savedView.center, savedView.zoom)`, `overview = false`.
4. Ikon tombol berubah (`⤢` ↔ `⤡`) dan `aria-label` ikut berubah (`Lihat rute` / `Kembali ke pin`).

## 6. Teks UI

| Elemen | Teks |
|---|---|
| Placeholder cari | `Cari tempat atau alamat` |
| Eyebrow sheet | `Tujuan` |
| Nama kosong | `Titik di peta` |
| Info awal | `Geser peta atau cari tempat` |
| Tombol utama | `Pilih tujuan dulu` / `Salin rute` / `Salin tujuan` |
| Tombol lihat rute | aria-label `Lihat rute` |
| Chip awal | `Awal: lokasi HP` / `Awal: tidak ada lokasi HP` / `Awal: dimatikan` |
| Toggle | `Sertakan lokasi HP sebagai titik awal` |
| Teks bantu toggle | `Hanya untuk perkiraan jarak di Settings. Jam memakai GPS-nya sendiri saat bersepeda.` |
| Tanpa lokasi | `Aktifkan lokasi HP untuk perkiraan jarak. Jam tetap memakai GPS-nya sendiri.` |
| Panel tersalin | `Tersalin` · `Buka Zepp › BikeNav EXT` · `Ketuk kolom Tujuan, tempel, OK` · `Tekan Simpan rute` |
| Tombol panel | `Salin lagi` · `Ubah tujuan` |
| Kredit | `© OpenStreetMap · OSRM` |

## 7. Acceptance criteria

- [ ] Dibuka dengan `?v=5`: memilih tempat lewat cari lalu `Salin rute` menyalin `awal | tujuan | nama` (atau ` | tujuan | nama` bila tanpa awal).
- [ ] Dibuka dengan `?v=4` atau tanpa `v`: menyalin format lama persis seperti sekarang (`tujuan` atau `awal | tujuan`).
- [ ] Nama tidak pernah memuat `|` atau newline, panjang ≤ 80.
- [ ] Setelah menyalin, panel `copied` tampil. Menggeser peta atau mengetuk peta mengembalikannya ke `pick`; `setView` otomatis tidak.
- [ ] Menempel `-6.954959,107.700438` di kolom cari memindahkan pin tanpa request Nominatim.
- [ ] Tombol × mengosongkan kolom cari dan menutup daftar hasil.
- [ ] Menggeser pin lalu diam ≥ 1 detik menampilkan nama/alamat (reverse geocode), tidak lebih dari 1 permintaan/detik, hasil lama tidak menimpa posisi baru.
- [ ] Toggle titik awal mematikan awal di payload, chip, dan `Buka Gmaps`.
- [ ] GPS HP ditolak: chip `Awal: tidak ada lokasi HP`, tombol `Salin tujuan` tetap berfungsi.
- [ ] Semua teks ≥ 12px (kredit 11px), tombol ≥ 44px. Kredit OSM terlihat tanpa membuka detail.
- [ ] URL lama (`start`, `dest`, `q`, `title`) masih memuat state yang sama seperti sebelumnya.
- [ ] Hanya `docs/map-picker/index.html` yang berubah.

## 8. Urutan kerja yang disarankan

1. `buildPayload()` + `PAYLOAD_V` + `cleanName()` (nilai terbesar, risiko kecil).
2. Panel `copied` dan `data-mode`.
3. Sheet baru (nama, chip, tombol, footer kredit) dan font ≥ 12px.
4. Kolom cari: ×, deteksi koordinat.
5. Reverse geocode + parameter `name`.
6. Toggle titik awal.
7. Tile URL tanpa `{s}`.
8. Mode "Lihat rute" (opsional).
