# Arsitektur

## Kenapa tanpa Docker
Render memakai OpenCL dan NVENC di GPU. Di Docker pada Windows (WSL2), OpenCL NVIDIA tidak tersedia, sehingga semuanya jatuh ke CPU dan jauh lebih lambat. Mesin virtual Docker juga mengambil sampai 8 GB dari 16 GB RAM. Menjalankan langsung di Windows lebih ringan dan lebih cepat.

## Alur gambar
1. `server/lib/insv.ts` membaca trailer `.insv`: kalibrasi pabrik tiap lensa (model omnidirectional Mei), gyro dan accelerometer 1000 Hz, waktu frame pertama.
2. `server/lib/stabilize.ts` menggabungkan gyro dan gravitasi menjadi orientasi kamera per frame.
3. `server/lib/calibrate.ts` mencocokkan ribuan potongan kecil di area tumpang tindih kedua lensa, lalu menyetel sambungan dan paralaks menurut arah dan waktu.
4. `server/kernel/reframe.cl` menghitung tiap piksel hasil langsung dari gambar fisheye asli (satu kali resampling). Parameter kamera per frame dikirim sebagai input video kecil (`gbrpf32le`, 256 kolom, satu baris per lapisan) lewat stdin, jadi kernel tidak perlu dikompilasi ulang.
5. `server/kernel/compose.cl` menempelkan teks, gambar, video kecil, dan caption di GPU dengan posisi pecahan piksel, jadi tulisan yang mengikuti objek tidak bergetar. Pada hasil 360 lapisan itu bidang datar yang melayang di depan penonton. `shared/layers.ts` menghitung letaknya untuk preview dan ekspor sekaligus.
6. Preview di browser memakai proxy equirect tanpa stabilisasi dan matematika yang sama dari `shared/camera.ts`.

## Ekspor
Timeline dipotong menjadi badan klip dan transisi. Klip panjang dibagi lagi per 20 detik. Tiap potongan dirender terpisah, di-cache menurut isinya, lalu disambung tanpa encode ulang. RAM tetap datar berapa pun panjang videonya, dan mengganti satu teks hanya merender ulang potongan yang terkena.

## Fakta terukur (Insta360 X5, mode 8K30)
- Sumbu y gambar kalibrasi terbalik terhadap gambar tersimpan; roll dihitung dari 90 derajat; panjang fokus dikali (5376/5312)^2.
- Sumbu IMU ke badan kamera: x = imuZ, y = imuX, z = imuY. Diuji terhadap 48 kemungkinan pada dua klip.
- Selisih waktu gyro dan video 0-7 ms, jadi tidak dikoreksi.
- Kamera Insta360 lain memakai format yang sama tetapi belum diuji.
