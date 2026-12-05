# BikeNav EXT — Catatan Reviewer & QA Checklist (v1.17.0 / code 29)

Tempel ringkasannya ke kolom "Review notes / Test instructions" di console.
Reviewer Zepp menguji di device fisik, jadi beri rute uji yang konkret.

## Cara menguji (untuk reviewer)

1. Install BikeNav EXT dari store ke Amazfit Bip 6 (atau device 390×450).
2. Di jam: Workout → Outdoor Cycling → Settings → More → Data Page →
   Add Page → pilih **BikeNav EXT**.
3. Di aplikasi Zepp (HP): buka Settings BikeNav EXT.
4. Isi Tujuan dengan koordinat uji: `-6.9175, 107.6191`
   (atau ketik nama tempat, mis. "Gedung Sate Bandung").
5. Mode: Sepeda. Tekan **Simpan rute**. Pratinjau peta + jarak + estimasi
   waktu harus muncul.
6. Di jam, mulai workout **Outdoor Cycling** (di area terbuka agar GPS fix),
   swipe ke halaman BikeNav EXT.
7. Verifikasi: peta + garis rute tampil, sisa jarak + ETA tampil, panah
   belokan + nama jalan tampil, jam bergetar ±100 m sebelum belokan.

Tidak butuh akun, login, atau hardware tambahan. Internet HP dibutuhkan
untuk menghitung rute (OSRM) dan mengunduh tile peta (OpenFreeMap).

## QA checklist (uji sendiri sebelum submit)

### Instalasi & permission
- [ ] Install bersih dari ZAB produksi (bukan QR preview) berhasil
- [ ] Extension muncul di daftar Add Page → Data Page untuk Outdoor Cycling
- [ ] Permission workout/geolocation/compass/local_storage diminta dan dijelaskan
- [ ] Tanpa tujuan tersimpan: jam menampilkan "tujuan belum diset di HP" (tidak crash)

### Settings (HP)
- [ ] Tempel `koordinat` langsung di kolom Tujuan → tersimpan
- [ ] Tempel link Google Maps share-loc → koordinat terurai
- [ ] Map Picker: pilih titik → salin → tempel di Settings → pratinjau muncul
- [ ] Pratinjau gambar rute muncul untuk rute pendek (3 km) dan panjang (10 km)
- [ ] Mode Sepeda vs Motor menghasilkan rute berbeda
- [ ] Favorit: simpan 4 slot, muat ulang, hapus per baris
- [ ] Kosongkan rute (2 ketukan) menghapus pratinjau

### Navigasi (jam, butuh GPS fix di luar ruangan)
- [ ] Rute + peta tampil < 30 dtk setelah GPS fix
- [ ] Panah belokan + nama jalan benar di tiap maneuver
- [ ] Getar ±100 m sebelum belokan (kecuali lurus/tiba)
- [ ] ETA berubah mengikuti kecepatan aktual
- [ ] Off-route: status "Off route" → reroute otomatis ≤ ~20 dtk
- [ ] "Kembali ke rute..." muncul saat mengarah balik ke jalur
- [ ] Pause workout: navigasi berhenti + badge JEDA; resume: lanjut + grace 9 dtk
- [ ] Tiba (< 20 m): layar "Sampai tujuan" + getar
- [ ] Mode HDG/TRK/N bisa diganti lewat ikon kompas
- [ ] Zoom +/- manual bekerja; kembali otomatis setelah 30 dtk
- [ ] Tutup extension → buka lagi: rute + peta langsung tampil (restore /data)

### Baterai & stabilitas
- [ ] 30 menit navigasi tanpa crash / freeze permanen
- [ ] Layar mati → nyala lagi: extension tetap jalan (jalur workout)
- [ ] Tidak ada log error berulang di `zeus bridge` / log device

## Perangkat yang didukung (klaim listing)
- Primary: Amazfit Bip 6 (390×450, Zepp OS 5 / API_LEVEL 4.2) — SUDAH DIUJI
- ZAB produksi juga memuat target 390×450 generik (deviceSource 9765120,
  9765121, 10158337). JANGAN klaim device lain sebelum diuji fisik.

## Risiko / keterbatasan yang diketahui (jujur ke reviewer)
- Routing memakai OSRM demo server publik + Nominatim + OpenFreeMap; butuh
  internet HP. Sudah ada cache tile/peta/rute + fallback pratinjau.
- Geocoding nama tempat Indonesia mengikuti database OpenStreetMap (tidak
  selengkap Google Maps). Koordinat dan link Google Maps didukung sebagai
  alternatif.
- UI utama Bahasa Indonesia.
