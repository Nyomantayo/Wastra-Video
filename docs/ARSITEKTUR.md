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

## Fakta terukur (Insta360 X5, mode 8K30)
- Sumbu y gambar kalibrasi terbalik terhadap gambar tersimpan; roll dihitung dari 90 derajat; panjang fokus dikali (5376/5312)^2.
- Sumbu IMU ke badan kamera: x = imuZ, y = imuX, z = imuY. Diuji terhadap 48 kemungkinan pada dua klip.
- Catatan waktu frame menunjuk akhir pencahayaan, 1,5 ms lebih awal dari jam gyro. Laju frame sebenarnya 29,9688, bukan 29,97: tanpa catatan itu gyro terlambat sampai 45 ms di ujung rekaman 19 menit.
- Sensor membaca satu gambar dari atas ke bawah selama 21,24 ms, searah untuk kedua lensa (dicocokkan dengan gerakan gambar: 21,4-21,9 ms).
- Kamera Insta360 lain memakai format yang sama tetapi belum diuji.
