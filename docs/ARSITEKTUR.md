# Arsitektur

## Kenapa tanpa Docker
Render memakai OpenCL dan NVENC di GPU. Di Docker pada Windows (WSL2), OpenCL NVIDIA tidak tersedia, sehingga semuanya jatuh ke CPU dan jauh lebih lambat. Mesin virtual Docker juga mengambil sampai 8 GB dari 16 GB RAM. Menjalankan langsung di Windows lebih ringan dan lebih cepat.

## Alur gambar
1. `server/lib/insv.ts` membaca trailer `.insv`: kalibrasi pabrik tiap lensa (model omnidirectional Mei), gyro dan accelerometer 1000 Hz, waktu dan lama pencahayaan tiap frame, lama sensor membaca satu gambar.
2. `server/lib/stabilize.ts` mengubah data sensor menjadi gerakan kamera per frame (lihat Stabilisasi).
3. `server/lib/calibrate.ts` mencocokkan ribuan potongan kecil di area tumpang tindih kedua lensa, lalu menyetel sambungan dan paralaks menurut arah dan waktu.
4. `server/kernel/reframe.cl` menghitung tiap piksel hasil langsung dari gambar fisheye asli (satu kali resampling). Parameter kamera per frame dikirim sebagai input video kecil (`gbrpf32le`, 256 kolom, satu baris per lapisan) lewat stdin, jadi kernel tidak perlu dikompilasi ulang.
5. `server/kernel/compose.cl` menempelkan teks, gambar, video kecil, dan caption di GPU dengan posisi pecahan piksel, jadi tulisan yang mengikuti objek tidak bergetar. Pada hasil 360 lapisan itu bidang datar yang melayang di depan penonton. `shared/layers.ts` menghitung letaknya untuk preview dan ekspor sekaligus.
6. Preview di browser memakai proxy equirect tanpa stabilisasi dan matematika yang sama dari `shared/camera.ts`.

## Stabilisasi
Semuanya dihitung dari sensor kamera, jadi tidak ada analisis gambar dan rekaman 19 menit selesai di bawah satu detik. Hasilnya `motion2.bin`, 14 angka per frame (susunannya di `shared/camera.ts`).
- **Orientasi**: gyro murni. Arah gravitasi hanya dipakai sebagai koreksi yang dihaluskan 1,5 detik, karena hentakan langkah terbaca sebagai kemiringan.
- **Rolling shutter**: kamera terus berputar selama gambar dibaca, jadi tiap baris punya orientasi sendiri. Letak baris hampir sebanding dengan sudut dari poros lensa, sehingga koreksinya bisa dihitung di panorama preview maupun di fisheye asli.
- **Ayunan langkah**: accelerometer dijumlah dua kali dan disisakan bagian yang cepat, lalu arah pandang digeser sebesar ayunan x 1/jarak. Jarak sebenarnya tidak diketahui; dipakai 3,3 m setinggi mata dan lebih dekat ke arah tanah, nilai terbaik untuk jalan setapak. Untuk kendaraan atau pemandangan jauh, `stepDamping` klip dikecilkan.

Terukur pada rekaman jalan kaki di Jasan: goyangan putaran turun dari 0,3-0,7 derajat menjadi 0,15-0,26 derajat, dan lompatan naik-turun yang terlihat turun sekitar 40%. Yang tersisa adalah paralaks benda dekat, yang tidak bisa dihilangkan dari satu titik rekam.

Rekaman lama dihitung ulang otomatis saat editor dinyalakan. Bila file aslinya tidak ada, `motion.bin` versi pertama tetap dipakai.

## Ekspor
Timeline dipotong menjadi badan klip dan transisi. Klip panjang dibagi lagi per 20 detik. Tiap potongan dirender terpisah, di-cache menurut isinya, lalu disambung tanpa encode ulang. RAM tetap datar berapa pun panjang videonya, dan mengganti satu teks hanya merender ulang potongan yang terkena.

## Rekaman
1. Browser memberi gambar dan suara mentah. `web/src/features/rekam/worker.ts` menyandikannya dengan WebCodecs (kartu grafis lebih dulu) dan menulis satu berkas Matroska per trek. Semuanya berjalan di worker, karena halaman yang tertutup jendela lain diperlambat browser.
2. Tiap trek dipasang menurut saat terekamnya, bukan saat sampainya. Gambar memakai jam sejak komputer menyala dan suara memakai jam halaman; `clock.ts` menyamakannya, menjaga laju frame tetap, dan membayar selisih jam mikrofon satu sampel demi satu sampel.
3. Kira-kira tiap detik satu gugus dikirim dan langsung ditulis ke `recordings/<id>/` di tempat penyimpanan. Tiap gugus lengkap sendiri, jadi rekaman yang terputus tetap terbaca sampai gugus terakhir. Server yang dimulai ulang di tengah jalan cukup melanjutkan dari letak byte terakhir.
4. Setelah selesai, gambarnya disalin ke MP4 tanpa disandikan ulang dan suaranya menjadi AAC. Potongan mentah baru dibuang setelah hasilnya terbukti lengkap. Mikrofon menjadi suara video utamanya supaya teks otomatis dan potong jeda langsung bisa dipakai; suara komputer menjadi berkas sendiri.

**Pencatatan klik mouse untuk zoom otomatis** mati sejak awal dan hanya menyala bila pemakai menyalakannya. Browser tidak bisa membaca klik di jendela lain, jadi `server/lib/cursor.ts` menjalankan skrip PowerShell kecil selama merekam. Yang dibaca hanya letak kursor, tombol kiri mouse, dan bingkai jendela yang direkam; keyboard tidak pernah dibaca. Skripnya dikirim apa adanya lewat stdin, tanpa disandikan dan tanpa melonggarkan aturan PowerShell. Catatannya dipakai sekali untuk mencari letak klik lalu dihapus, dan tidak keluar dari komputer. Bila antivirus memblokirnya, rekaman tetap jalan dan zoom bisa dipasang dengan tangan.

Terukur dengan tab uji serta kamera dan mikrofon palsu Chrome: selisih layar dan kamera -6 sampai 4 ms (median), layar dan mikrofon sekitar -11 ms, tanpa frame hilang pada 1440p60 dan 4K60 (RTX 5060 Ti).

## Komputer tanpa NVIDIA
- **Encoder**: `server/lib/gpu.ts` mencoba NVENC, AMF, lalu QSV dengan ukuran dan pilihan yang persis akan dipakai. Yang gagal dilewati, dan x264/x265 di prosesor selalu menjadi cadangan terakhir.
- **Kartu ganda**: perangkat OpenCL disebut nomornya, karena FFmpeg menolak komputer yang punya lebih dari satu. Kartu grafis terpisah didahulukan.
- **Tanpa OpenCL**: kernel yang sama dijalankan prosesor lewat Intel CPU Runtime (fitur pilihan `opencl-cpu`, juga jalan di prosesor AMD). Di Ryzen 5 7500F, 10 detik Full HD butuh 56 detik; RTX 5060 Ti butuh 4 detik. Pengolahan berkelompok (vectorizer) runtime itu dimatikan karena versi 2026.3 salah menghitung area warna.

## Paket siap pakai
`npm run build` lalu `npm run package` membuat `dist/Wastra-Video-<versi>-windows-x64.zip`; `scripts/installer/wastra-video.iss` membungkus isi yang sama menjadi pemasang.

```
Wastra Video/
  Wastra Video.bat      membuka aplikasi
  app/<versi>/          kode, tampilan, paket npm, dan Node.js; diganti utuh saat memperbarui
  tools/                FFmpeg, Python, dan model yang diunduh dari dalam aplikasi; tidak ikut diganti
```

Proyek ada di `Videos/Wastra Video` dan pengaturan di `%LOCALAPPDATA%\Wastra Video`, jadi menghapus atau mengganti folder aplikasi tidak menyentuh keduanya. FFmpeg tidak ikut di paket karena lisensinya GPL; versinya dikunci di `server/lib/ffmpeg-check.ts` beserta sidik jarinya. FFmpeg 8 dan 9 yang sudah ada di komputer tetap bisa dipakai.

`scripts/check-package.ts` mencoba paket itu dari folder kosong tanpa Node.js dan FFmpeg di PATH. Saat pemilik repo mengirim tag `v*`, `.github/workflows/release.yml` menjalankan semua tes, membuat paket dan pemasang, mencobanya, lalu menyiapkan rilis **draf**.

## Fakta terukur (Insta360 X5, mode 8K30)
- Sumbu y gambar kalibrasi terbalik terhadap gambar tersimpan; roll dihitung dari 90 derajat; panjang fokus dikali (5376/5312)^2.
- Sumbu IMU ke badan kamera: x = imuZ, y = imuX, z = imuY. Diuji terhadap 48 kemungkinan pada dua klip.
- Catatan waktu frame menunjuk akhir pencahayaan, 1,5 ms lebih awal dari jam gyro. Laju frame sebenarnya 29,9688, bukan 29,97: tanpa catatan itu gyro terlambat sampai 45 ms di ujung rekaman 19 menit.
- Sensor membaca satu gambar dari atas ke bawah selama 21,24 ms, searah untuk kedua lensa (dicocokkan dengan gerakan gambar: 21,4-21,9 ms).
- Kamera Insta360 lain memakai format yang sama tetapi belum diuji.
