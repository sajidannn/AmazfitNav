# BikeNav EXT — Redesain halaman Settings (v2)

Spec untuk AI agent. Target: `bip6-workout-ext/setting/index.js` (hanya file ini).
Baca `FLOW-picker-settings.md` dulu: kontrak payload dan alur ada di sana.
Spec ini menggantikan versi sebelumnya. Perbedaan utama: **Tujuan jadi kolom utama, Titik awal turun jadi baris sekunder, tombol Tukar dihapus**
(alasannya ada di FLOW bagian 1: jam selalu memakai GPS-nya sendiri, titik awal hanya untuk pratinjau).

## 0. Ringkasan perubahan

1. **Tombol × di dalam kolom input** (gaya Google Maps) menggantikan tombol "Hapus" di header card. × hanya mengosongkan kolom itu.
2. **Tujuan** jadi kolom utama. **Nama rute** dan **Titik awal** ada di bawahnya sebagai kolom sekunder.
3. **Tempel sekali, semua terisi**: menempel `awal | tujuan | nama` (hasil picker) otomatis memecah ke tiga kolom. Format lama tetap diterima.
4. Nama tempat dari picker muncul sebagai teks di bawah kolom Tujuan dan mengisi Nama rute (kalau masih kosong).
5. Header navy besar dihapus. Status jadi banner di paling atas.
6. Urutan layar: **isi tujuan → lihat hasil → simpan**.
7. Kolom diberi tampilan input (border + ikon). Saat ini `TextInput` Zepp tampil sebagai teks polos sehingga tidak terlihat bisa diketuk.
8. Teks minimum 12px, area sentuh minimum 44px, satu warna aksi.

## 1. Masalah saat ini → perbaikan

| Masalah di versi sekarang | Perbaikan |
|---|---|
| "Hapus" di header card terbaca sebagai hapus card/rute | × di dalam input, hanya muncul kalau input berisi |
| Input tampil sebagai teks polos | Wrapper dengan border, radius, ikon, placeholder |
| Format `awal \| tujuan` harus dihafal dan dikelola dalam satu kolom | Tempel sekali memecah otomatis ke kolom masing-masing |
| Titik awal tampil setara Tujuan, padahal hanya dipakai untuk pratinjau | Baris sekunder + keterangan jelas |
| Koordinat mentah tampil sebagai tujuan, nama tempat dari picker hilang | Nama tempat ikut dari picker, tampil di hint dan jadi Nama rute |
| Pratinjau di atas input yang mengubahnya | Input dulu, pratinjau di bawahnya |
| Judul rute (opsional) di paling atas | Pindah ke bawah Tujuan |
| Status di paling bawah setelah tombol Simpan | Banner di paling atas, label tombol Simpan ikut berubah |
| Header navy ±170px mengulang nama app | Dihapus |
| Teks bantu 9–10px | Minimum 12px |
| Dua warna aksi (`#1f6feb` dan indigo tombol Simpan) | Satu warna `PRIMARY` |

## 2. Batasan runtime Zepp Settings

Halaman dirender oleh Zepp app di HP lewat `AppSettingsPage`. Komponen yang terbukti dipakai di file ini:
`View`, `Text`, `Button`, `TextInput`, `Image`, `Link`. Styling pakai object inline gaya React Native (camelCase, nilai string `'12px'`).

Yang HARUS dipertahankan:

- `TextInput` membuka **dialog Android native** (OK/CANCEL) saat diketuk. Isi dialog tidak bisa didesain.
- Hack `value: x || '\u00A0'` dan pembersihan `replace(/^[\s\u00A0]+/, '')` di `onChange` tetap ada.
- Pola `storageHas(store, key)` tetap dipakai untuk semua key draft. Ini membedakan "draft sengaja dikosongkan" (`''`) dari "belum pernah diisi, pakai nilai tersimpan". Tanpa ini, × akan langsung ter-reset ke nilai lama.
- Halaman dibangun ulang (`build`) setiap `settingsStorage` berubah. Semua state UI diturunkan dari storage, bukan variabel lokal.
- Tidak ada akses clipboard. Penempelan terjadi lewat dialog `TextInput`.

**VERIFIKASI saat implementasi** (belum diuji, saya hanya membaca kode). Jalankan `zeus preview -t "Amazfit Bip 6"` di `bip6-workout-ext`, buka Settings di Zepp app, cek satu per satu:

| Fitur | Fallback kalau tidak jalan |
|---|---|
| `TextInput({ multiline: false })` | `multiline: true, rows: 1` |
| `flex: 1` pada View anak dalam row | `width: '100%'` + tombol × lebar tetap 44px |
| `border: '1.5px solid …'` | `'1px solid …'` |
| `opacity` pada Image (pratinjau basi) | Lewati redup, cukup chip "Perlu disimpan" |
| Gaya `Button` (warna, lebar penuh) | `View` + `onClick` + `Text` buatan sendiri |

Jangan pakai `position: 'absolute'` (belum tentu didukung). Semua tata letak memakai flex biasa.

## 3. Design tokens

| Token | Nilai | Dipakai untuk |
|---|---|---|
| `INK` | `#0f172a` | teks utama |
| `SUB` | `#64748b` | label, teks sekunder |
| `FAINT` | `#94a3b8` | placeholder, hint |
| `LINE` | `#e2e8f0` | border card, divider |
| `LINE_STRONG` (baru) | `#cbd5e1` | border input |
| `CARD` | `#ffffff` | latar card dan input |
| `SOFT` | `#f8fafc` | latar chip |
| `GOLD` | `#f5b942` | hanya aksen dekoratif (rail label seksi) |
| `PRIMARY` (baru) | `#3f51b5` | satu-satunya warna aksi (Simpan, Pilih di peta, link). Diambil dari warna tombol Simpan sekarang |
| `DANGER` (baru) | `#b91c1c` | error, Kosongkan rute |
| `DANGER_BG` (baru) | `#fef2f2` | latar error |
| `CLEAR_BG` (baru) | `#64748b` | lingkaran tombol × |

Hapus penggunaan `BLUE` (`#1f6feb`), ganti `PRIMARY`. `statusTheme()` dipakai apa adanya.

Skala: spasi 4/8/12/16/24; radius card 16, input 12, tombol 14, chip 999; tipografi judul pratinjau 17/800,
label seksi 13/800, label input 12/700, isi input 15/500, teks bantu 12/400, chip 12/700; area sentuh ≥ 44px (tinggi input 52).

## 4. Layout dan wireframe

Urutan: 1) StatusBanner → 2) Card **Rute** → 3) Card **Pratinjau** → 4) tombol **Simpan** → 5) **Kosongkan rute** → 6) footer.
Lebar maksimum konten 520px, `margin: 0 auto`.

### State A: tersimpan, rute siap

```
┌────────────────────────────────────────┐
│ ● Rute siap · 179 m · 1 mnt            │  banner (ok)
└────────────────────────────────────────┘
▌RUTE
┌────────────────────────────────────────┐
│ Tujuan                                 │
│ ┌────────────────────────────────────┐ │
│ │ ●  -6.954959,107.700438        (×) │ │
│ └────────────────────────────────────┘ │
│ Gelora Bandung Lautan Api              │  hint = nama dari picker
│ ┌────────────────────────────────────┐ │
│ │            Pilih di peta           │ │  outline PRIMARY
│ └────────────────────────────────────┘ │
│ ────────────────────────────────────── │
│ Nama rute (opsional)                   │
│ ┌────────────────────────────────────┐ │
│ │ Gelora Bandung Lautan Api      (×) │ │
│ └────────────────────────────────────┘ │
│ ────────────────────────────────────── │
│ Titik awal (untuk pratinjau)           │
│ ┌────────────────────────────────────┐ │
│ │ -6.954760,107.700486           (×) │ │
│ └────────────────────────────────────┘ │
│ Saat bersepeda, jam memakai posisi GPS-│
│ nya sendiri. Titik ini hanya untuk     │
│ perkiraan jarak di pratinjau.          │
└────────────────────────────────────────┘
▌PRATINJAU                    [ Tersimpan ]
┌────────────────────────────────────────┐
│ [        gambar peta 168px          ]  │
│ Gelora Bandung Lautan Api              │
│ ┌──────┐ ┌──────┐ ┌─────────────────┐  │
│ │179 m │ │1 mnt │ │ Awal: titik peta│  │
│ └──────┘ └──────┘ └─────────────────┘  │
│ Diperbarui 14:02    Buka di Google Maps →
└────────────────────────────────────────┘
┌────────────────────────────────────────┐
│             Perbarui rute              │
└────────────────────────────────────────┘
              Kosongkan rute
   © OpenFreeMap · © OpenMapTiles · …
```

### State B: ada perubahan belum disimpan
Banner `warn` `Perubahan belum disimpan`. Chip pratinjau `Perlu disimpan` (kuning), peta diredupkan jika `opacity` didukung. Label tombol `Simpan rute`.

### State C: kosong
- Banner `idle`: `Isi tujuan lalu simpan rute.`
- Tujuan: placeholder `Nama tempat atau koordinat`. Di bawah tombol Pilih di peta, teks 12px FAINT: `Sudah menyalin dari peta? Tempel di kolom Tujuan.`
- Titik awal: placeholder `Otomatis`.
- Pratinjau: blok abu 140px `Pratinjau muncul setelah rute disimpan`.

### State D: error
Banner `error` berisi pesan `routeStatus`. Tujuan kosong saat Simpan → border Tujuan `DANGER`, hint merah `Tujuan wajib diisi`.
Teks mirip koordinat tapi di luar rentang → hint merah `Koordinat tidak valid`.

### State E: menyimpan (`routeStatusKind === 'busy'`)
Banner `busy`. Tombol berlabel `Menyimpan…` dan diabaikan jika diketuk (guard di `onClick`).

## 5. Spesifikasi komponen

### 5.1 `StatusBanner`
Pakai ulang View status yang sekarang (titik 8px + teks 13/700), pindah ke atas. Sumber teks/warna: logika `statusText`/`statusKind`/`statusTheme` yang ada.
Pesan dirty menjadi `Perubahan belum disimpan`.

### 5.2 `clearableField` (komponen baru, inti redesain)

Props: `leading`, `label`, `value`, `placeholder`, `maxLength`, `error`, `hint`, `onChange`, `onClear`.

```
Column (gap 4)
├─ Text label (12/700, SUB)
├─ Row (minHeight 52, radius 12, border LINE_STRONG atau DANGER, bg CARD,
│       paddingLeft 12, paddingRight 4, alignItems center, gap 8)
│   ├─ leading (opsional)
│   ├─ View flex:1 → TextInput (multiline false, nbsp hack)
│   └─ Tombol × (hanya jika ada isi)
└─ Text hint (12, FAINT atau DANGER jika error)
```

Tombol ×: View 44×44 (area sentuh) berisi lingkaran 22px `CLEAR_BG`, teks `×` putih 14/800, di tengah. `onClick` → `onClear`. Render hanya jika `value.trim()` tidak kosong.

```js
function clearableField({ leading, label, value, placeholder, maxLength, error, hint, onChange, onClear }) {
  const has = !!(value && value.trim())
  return View({ style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, [
    Text({ style: { fontSize: '12px', fontWeight: '700', color: SUB } }, label),
    View(
      {
        style: {
          display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px',
          minHeight: '52px', paddingLeft: '12px', paddingRight: '4px',
          borderRadius: '12px', border: '1.5px solid ' + (error ? DANGER : LINE_STRONG),
          backgroundColor: CARD
        }
      },
      [
        leading,
        View({ style: { flex: 1 } }, [
          TextInput({
            multiline: false,
            value: value || '\u00A0',
            placeholder,
            maxLength,
            onChange: (v) => onChange((v || '').replace(/^[\s\u00A0]+/, ''))
          })
        ]),
        has
          ? View(
              { style: { width: '44px', height: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }, onClick: onClear },
              [
                View({ style: { width: '22px', height: '22px', borderRadius: '11px', backgroundColor: CLEAR_BG, display: 'flex', alignItems: 'center', justifyContent: 'center' } }, [
                  Text({ style: { fontSize: '14px', fontWeight: '800', color: '#ffffff', lineHeight: '14px' } }, '×')
                ])
              ]
            )
          : null
      ].filter(Boolean)
    ),
    hint ? Text({ style: { fontSize: '12px', color: error ? DANGER : FAINT } }, hint) : null
  ].filter(Boolean))
}
```

### 5.3 Kolom Tujuan (utama)
- `leading`: lingkaran 14px solid `#ef4444`.
- `placeholder`: `Nama tempat atau koordinat`. `maxLength: 500`.
- `hint` (dihitung dari isi, urutan prioritas):
  1. `destLabel.for === destText.trim()` → nama tempat dari picker (teks `INK`, 13/700, bukan `FAINT`)
  2. `parseCoords(destText)` cocok → `Titik koordinat`
  3. tidak kosong → `Nama tempat · dicari lewat OpenStreetMap`
- `onChange`: jalankan `applyPaste` (bagian 6). `onClear`: set `destText = ''` dan hapus `destLabel`.

### 5.4 Tombol Pilih di peta
Tetap `Link({ source: picker })`. Lebar penuh, tinggi 48, border 1.5px `PRIMARY`, latar `CARD`, teks `PRIMARY` 14/700, radius 14.
`picker` dibuat dari `pickerUrl(...)` yang diperbarui: tambah `v=5` dan `name` (lihat FLOW bagian 4).

### 5.5 Nama rute (opsional)
`clearableField` tanpa leading, `maxLength: 80`, placeholder `Contoh: Rumah ke kantor`. Draft: `titleText`.
Di bawah divider `LINE`, di dalam card Rute.

### 5.6 Titik awal (untuk pratinjau)
`clearableField` tanpa leading, label `Titik awal (untuk pratinjau)`, placeholder `Otomatis`. Draft: `originText`.
Keterangan permanen di bawahnya (12px, FAINT): `Saat bersepeda, jam memakai posisi GPS-nya sendiri. Titik ini hanya untuk perkiraan jarak di pratinjau.`
Hint kolom: kosong. Jangan beri ikon atau warna aksen supaya tidak terlihat setara Tujuan.

### 5.7 Card Pratinjau
- Header: label seksi `Pratinjau` di kiri, chip status di kanan (`Tersimpan` hijau, `Perlu disimpan` kuning, `Belum ada rute` abu).
- Gambar: `mapUrl` yang sudah ada, tinggi 168. Kalau kosong, blok abu 140 dengan teks placeholder state C.
- Judul 17/800: `titleText` kalau ada, kalau tidak `previewTitle` (maks 72 karakter).
- Tiga chip (latar `SOFT`, border `LINE`, radius 999, padding 6×12, teks 12/700):
  1. Jarak: `179 m` (dari `km(preview.dist)`)
  2. Waktu: `1 mnt` (dari `minutes(preview.dur)`)
  3. `Awal: titik peta` jika `preview.origin`, selain itu `Tanpa titik awal`
  Kalau `hasRoute` false: chip 1 jadi `Lurus 1.2 km` (jika ada), chip 2 disembunyikan, dan teks 12px FAINT di bawah chip:
  `Perkiraan jarak muncul jika titik awal terisi (otomatis saat memilih lewat peta).`
- Baris bawah: `Diperbarui 14:02` (12, FAINT) kiri, `Buka di Google Maps →` (`Link`, `PRIMARY`, 13/700) kanan.
- Hapus badge `PETA RUTE` dan `previewMeta` (digantikan chip).

### 5.8 Tombol Simpan
Lebar penuh, tinggi 52, teks 16/800, gaya `Button color: 'primary'`. Label:

| Kondisi | Label |
|---|---|
| `busy` | `Menyimpan…` (abaikan ketukan) |
| `dirty` atau belum pernah disimpan | `Simpan rute` |
| Bersih dan sudah tersimpan | `Perbarui rute` |

### 5.9 Kosongkan rute
Tombol teks tanpa latar, `DANGER`, 13/700, tengah, area sentuh 44px. Mengosongkan semua draft **dan** nilai tersimpan (sama dengan cabang `!raw` di handler Simpan sekarang). Konfirmasi dua ketukan:
ketukan pertama → label `Ketuk lagi untuk menghapus` + simpan `resetArmedAt = Date.now()`; ketukan kedua dalam 4 detik → reset; lewat 4 detik → label kembali normal (cek `Date.now() - resetArmedAt > 4000` saat render).

## 6. State, storage, perilaku

### Key yang sudah ada (JANGAN diubah namanya, dibaca app-side)
`destQuery`, `originQuery`, `routeTitle`, `saveNonce`, `preview`, `routeStatus`, `routeStatusKind`.

### Key draft
| Key | Status | Isi |
|---|---|---|
| `destText` | **baru** | draft Tujuan |
| `titleText` | ada | draft Nama rute |
| `originText` | **baru** | draft Titik awal |
| `destLabel` | **baru** | JSON `{"for":"<destText saat tempel>","name":"<nama>"}`, hanya untuk hint |
| `resetArmedAt` | **baru** | timestamp konfirmasi reset |
| `coordText` | lama | tidak dipakai untuk tampilan. Tetap ditulis saat Simpan sebagai `origin | dest` (kompatibilitas) |

### Inisialisasi dan migrasi (awal `build`)
Untuk `destText` dan `originText`, pakai pola `storageHas`:
1. key ada → pakai nilainya (boleh `''`);
2. belum ada dan `coordText` ada → `parsePayload(coordText)`;
3. belum ada dan tidak ada `coordText` → `destQuery` / `originQuery` tersimpan.

### Tempel hasil picker (`applyPaste`)
Dipanggil dari `onChange` kolom Tujuan **dan** Titik awal. `parsePayload` ada di FLOW bagian 3.

```js
function applyPaste(store, field, val, currentTitle) {
  const p = parsePayload(val)
  if (!p.combined) { store.setItem(field, val); return }
  store.setItem('originText', p.origin)
  store.setItem('destText', p.dest)
  if (p.name) {
    store.setItem('destLabel', JSON.stringify({ for: p.dest, name: p.name }))
    if (!(currentTitle || '').trim()) store.setItem('titleText', p.name)
  }
}
```

Catatan: kalau `p.origin` kosong, `originText` ikut dikosongkan (disengaja: payload dari picker tanpa GPS HP berarti tidak ada titik awal).

### Aturan lain
- **× pada kolom** hanya menulis `''` ke draft kolom itu. Tidak menyentuh `originQuery`/`destQuery`. Efeknya `dirty` jadi true.
- **`dirty`**: `(originText.trim() !== originQuery) || (destText.trim() !== destQuery) || (titleText.trim() !== routeTitle)`.
- **Simpan**:
  1. `destText` kosong → `routeStatus = 'Tujuan wajib diisi'`, `routeStatusKind = 'error'`, border Tujuan merah. Berhenti.
  2. Teks mirip koordinat tapi `parseCoords` gagal → error `Koordinat tidak valid`. Berhenti.
  3. Tulis `titleText`, `routeTitle`, `originQuery`, `destQuery`, dan `coordText = origin ? origin + ' | ' + dest : dest`.
  4. `routeStatus = 'Menyiapkan rute...'`, `routeStatusKind = 'busy'`, lalu `saveNonce = nonce` (format nonce yang sekarang).
- **`pickerUrl(origin, dest, title, destName)`**: tambahkan `v=5`; tambahkan `name=<destLabel.name>` hanya jika `destLabel.for === destText.trim()`.
- **`parseCoords`** hanya untuk validasi/hint. Tidak mengubah isi kolom.

## 7. Teks UI (Bahasa Indonesia)

| Elemen | Teks |
|---|---|
| Label tujuan | `Tujuan` |
| Placeholder tujuan | `Nama tempat atau koordinat` |
| Petunjuk tempel (state C) | `Sudah menyalin dari peta? Tempel di kolom Tujuan.` |
| Aksi peta | `Pilih di peta` |
| Label judul | `Nama rute (opsional)` |
| Placeholder judul | `Contoh: Rumah ke kantor` |
| Label awal | `Titik awal (untuk pratinjau)` |
| Placeholder awal | `Otomatis` |
| Keterangan awal | `Saat bersepeda, jam memakai posisi GPS-nya sendiri. Titik ini hanya untuk perkiraan jarak di pratinjau.` |
| Hint tujuan | `Titik koordinat` / `Nama tempat · dicari lewat OpenStreetMap` / nama dari picker |
| Seksi | `Rute`, `Pratinjau` |
| Chip pratinjau | `Tersimpan`, `Perlu disimpan`, `Belum ada rute` |
| Tombol utama | `Simpan rute`, `Perbarui rute`, `Menyimpan…` |
| Reset | `Kosongkan rute`, `Ketuk lagi untuk menghapus` |
| Error | `Tujuan wajib diisi`, `Koordinat tidak valid` |
| Dirty | `Perubahan belum disimpan` |
| Footer | `© OpenFreeMap · © OpenMapTiles · Data © OpenStreetMap contributors` (11px, `#9ca3af`) |

## 8. Rencana implementasi dan acceptance criteria

Commit per langkah, uji di Zepp app setelah tiap langkah:

1. Token baru + `clearableField`. Ganti kolom **Nama rute** dulu (paling sederhana), uji × dan hack nbsp.
2. Pecah `coordText` jadi `destText` + `originText`, migrasi, `parsePayload` + `applyPaste`.
3. Susun ulang layout (banner, card Rute, Pratinjau, Simpan). Hapus header navy dan tombol "Hapus" lama.
4. Card Pratinjau baru (chip, status, link Google Maps).
5. Tombol Simpan dinamis, Kosongkan rute dua ketukan, `pickerUrl` `v=5` + `name`.
6. Rapikan tipografi dan jalankan daftar VERIFIKASI bagian 2.

**Acceptance criteria**

- [ ] × pada satu kolom hanya mengosongkan kolom itu. Kolom lain, rute tersimpan, dan pratinjau tidak berubah sampai Simpan.
- [ ] × tidak tampil saat kolom kosong. Setelah × lalu tutup-buka halaman, kolom tetap kosong sampai disimpan.
- [ ] Tempel `A | B | Nama` ke kolom Tujuan atau Titik awal mengisi Titik awal, Tujuan, dan Nama rute (jika Nama rute kosong). Hint Tujuan menampilkan `Nama`.
- [ ] Tempel `A | B` (format lama) mengisi Titik awal dan Tujuan. Tempel `B` saja hanya mengisi Tujuan.
- [ ] Tempel ` | B | Nama` (awal kosong) mengosongkan Titik awal dan mengisi Tujuan serta Nama.
- [ ] Mengubah Tujuan secara manual menghilangkan nama tempat di hint.
- [ ] Simpan dengan Tujuan kosong menampilkan error merah dan tidak memicu `saveNonce`.
- [ ] Simpan valid menjalankan alur lama: banner `busy` → `ok`, pratinjau terbarui, jam menerima `CONFIG_CHANGED`.
- [ ] Rute yang tersimpan sebelum update ini tetap tampil benar (migrasi dari `coordText`/`originQuery`/`destQuery`).
- [ ] URL picker memuat `v=5` dan, bila ada, `name`.
- [ ] Tidak ada teks di bawah 11px. Semua area sentuh ≥ 44px.
- [ ] Hanya `setting/index.js` yang berubah.
