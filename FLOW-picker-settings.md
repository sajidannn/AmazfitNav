# BikeNav EXT — Alur Settings ↔ Map Picker

BACA INI DULU. File ini adalah sumber kebenaran untuk alur dan kontrak data.
Dua file lain mengikutinya:

- `DESIGN-settings.md` → mengubah `bip6-workout-ext/setting/index.js`
- `DESIGN-map-picker.md` → mengubah `docs/map-picker/index.html`

`app-side/` dan `data-widget/` TIDAK diubah di Fase 1.

## 1. Temuan dari kode (ini yang mengubah desain)

1. **Titik awal hanya dipakai untuk pratinjau.** Jam selalu memulai rute dari GPS-nya sendiri:
   - `data-widget/common/index.js`: `requestRoute(userLat, userLon, …)` dipanggil di `onGeoChange`, saat reroute, dan saat resume. Mode preview (`requestRoute(null, null, …, true)`) hanya dipakai kalau GPS jam belum punya posisi.
   - `app-side/index.js` `handleRouteRequest`: kalau `lat/lon` dari jam ada, itu yang dipakai. `originQuery` baru dibaca kalau `lat/lon` tidak ada (`preview = true`), dan di `refreshPreview` untuk pratinjau Settings.
   - Akibatnya: UI Settings tidak boleh menampilkan "Titik awal" setara dengan "Tujuan". Titik awal itu opsional dan hanya untuk estimasi jarak.
2. **Nama tempat hilang di tengah jalan.** Picker tahu nama tempat (hasil pencarian) tapi hanya menyalin koordinat. Padahal jam menampilkan `routeTitle || destQuery` sebagai "Tujuan: …" (`requestDest` di widget). Kalau nama ikut terkirim dan mengisi `routeTitle`, jam menampilkan nama tempat, bukan koordinat mentah. Tanpa perubahan di app-side atau widget.
3. **Alur clipboard butuh banyak langkah manual**: pilih di peta → salin → pindah ke Zepp → ketuk kolom → tempel → OK → Simpan. Hint-nya (teks 10px) tersembunyi di detail sheet yang tertutup secara default.

## 2. Alur target (Fase 1)

```
Settings ──[Pilih di peta]──▶ Picker (browser)
   ▲                             │ cari / geser pin, lihat estimasi jarak
   │                             ▼
   │                        [Salin rute] ─▶ clipboard   ("awal | tujuan | nama")
   │                             │ sheet berubah jadi panduan 3 langkah
   └── buka Zepp ▶ ketuk Tujuan ▶ Tempel ▶ OK (otomatis terpisah jadi
       Tujuan / Nama rute / Titik awal) ▶ Simpan rute
```

Yang berubah dibanding sekarang:

- Isi clipboard membawa **nama tempat** → Nama rute terisi otomatis, jam menampilkan nama.
- Satu kali tempel mengisi semua kolom terkait (tidak perlu format `awal | tujuan` dihafal).
- Panduan langkah muncul **tepat setelah menyalin**, bukan tersembunyi.
- Settings menjelaskan bahwa jam memakai GPS-nya sendiri, jadi pengguna tidak bingung soal "titik awal".

## 3. Kontrak payload clipboard

Format: `AWAL | TUJUAN | NAMA`

| Bagian | Isi | Aturan |
|---|---|---|
| `AWAL` | `lat,lon` atau kosong | 6 desimal. Kosong jika GPS HP tidak ada, izin ditolak, atau jarak ke tujuan < 30 m |
| `TUJUAN` | `lat,lon` | 6 desimal, wajib |
| `NAMA` | teks bebas | opsional, maksimum 80 karakter, ganti `|` dan newline dengan spasi atau `/` |

Contoh:

```
-6.954760,107.700486 | -6.954959,107.700438 | Gelora Bandung Lautan Api
 | -6.954959,107.700438 | Gelora Bandung Lautan Api      ← tanpa awal (awal kosong, spasi di depan boleh)
-6.954760,107.700486 | -6.954959,107.700438               ← format lama, tetap valid
-6.954959,107.700438                                      ← format lama, tetap valid
```

Kompatibilitas: Settings baru mengirim `v=5` di URL picker. Picker hanya mengirim format 3-bagian kalau `v >= 5`;
tanpa itu (atau `v=4`) picker memakai format lama. Jadi urutan deploy tidak penting.

Parser (dipakai di Settings, juga bisa disalin ke picker untuk uji):

```js
function parsePayload(text) {
  const raw = (text || '').trim()
  if (!raw) return { origin: '', dest: '', name: '', combined: false }
  const parts = raw.split('|').map((s) => s.trim())
  if (parts.length === 3) return { origin: parts[0], dest: parts[1], name: parts[2].slice(0, 80), combined: true }
  if (parts.length === 2) return { origin: parts[0], dest: parts[1], name: '', combined: true }
  return { origin: '', dest: raw, name: '', combined: false }
}
```

Settings tetap menulis `originQuery`, `destQuery`, `routeTitle` seperti sekarang. App-side tidak perlu tahu soal payload.

## 4. Parameter URL Settings → Picker

| Param | Isi | Catatan |
|---|---|---|
| `v` | `5` | baru, tanda versi |
| `start` | `lat,lon` | yang sudah ada |
| `dest` | `lat,lon` | yang sudah ada |
| `q` | teks pencarian | yang sudah ada, dipakai jika `dest` bukan koordinat |
| `title` | nama rute | yang sudah ada |
| `name` | nama tujuan | **baru**, ditampilkan di sheet saat `dest` sudah terisi |

## 5. Fase

**Fase 1 (kerjakan sekarang):** `DESIGN-settings.md` + `DESIGN-map-picker.md`. Semuanya kompatibel mundur.

**Fase 2 (spike, opsional): hilangkan clipboard dengan komponen `Auth`.**
Dokumentasi Zepp menyebut `Auth` punya `authorizeUrl` dan `onReturn` ("menerima oauthCode"). Idenya: tombol di Settings membuka picker lewat `authorizeUrl`;
setelah memilih, picker mengarahkan browser kembali ke `redirect_uri` dengan `?code=<payload>`; `onReturn(code)` mengisi kolom otomatis.
**Belum terverifikasi.** Yang belum diketahui:
(1) parameter apa saja yang Zepp tambahkan ke `authorizeUrl` (dugaan: `redirect_uri`, `state`, `client_id`, `response_type`),
(2) apakah `onReturn` dipanggil dengan `code` bebas (bukan token sungguhan),
(3) apakah perilakunya sama di Android dan iOS.
Rencana uji (±30 menit): tambah `Auth` sementara di Settings, di picker tampilkan `location.search` di layar, jalankan alur, catat hasilnya.
Kalau `onReturn` tidak terpanggil atau `code` rusak → batalkan, tetap pakai clipboard. Jangan menghapus alur clipboard sampai spike terbukti.

**Fase 3 (opsional):** daftar "Rute terakhir" di Settings; nama tempat untuk koordinat yang diketik manual (reverse geocode di app-side).
