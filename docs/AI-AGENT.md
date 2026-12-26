# Mengedit video dengan AI agent

Editor ini bisa dikendalikan AI agent (misalnya Claude) lewat **MCP**, yaitu cara standar agar AI bisa memakai alat di komputermu. Agent bisa melihat rekaman 360-mu, menyusun scene, mengarahkan kamera, membuat voice over dan teks otomatis, lalu mengekspor. Kamu cukup menulis permintaan dengan bahasa biasa.

Agent mengedit proyek yang sama dengan yang kamu buka di browser, jadi hasilnya langsung terlihat di layar. Kalau tidak cocok, tekan **Undo**.

> **Soal privasi:** saat agent bekerja, potongan gambar dari rekamanmu (yang ia lihat lewat alat "Melihat"), nama file, dan tulisan di proyekmu dikirim ke penyedia AI-nya, misalnya Anthropic untuk Claude. File videonya sendiri tidak dikirim. Kalau ada rekaman yang tidak boleh keluar dari komputermu, jangan minta agent melihatnya; edit sendiri di browser. Fitur di dalam editor (teks otomatis, ikuti objek, sensor wajah, voice over) berjalan di komputermu sendiri.

## 1. Nyalakan editor dulu

Klik dua kali **`start.bat`** di folder project ini. Kalau lebih suka lewat terminal, jalankan `npm start` di folder yang sama.

Biarkan jendela hitamnya terbuka selama agent bekerja. Editor ada di http://127.0.0.1:3600 dan alamat MCP-nya http://127.0.0.1:3600/mcp. Keduanya hanya bisa diakses dari komputer ini.

Fitur ini butuh pemasangan sekali saja. Buka **Komputer & fitur** di halaman depan, lalu klik **Pasang**. Semuanya disimpan di dalam folder aplikasi:

| Fitur | Nama di aplikasi | Ukuran |
|---|---|---|
| Voice over, 10 suara, boleh untuk video berbayar | Suara AI | sekitar 430 MB |
| Voice over Piper, lebih cepat, suara Indonesianya hanya non-komersial | Suara AI Piper | sekitar 200 MB |
| Teks otomatis dari suara, edit lewat teks | Pengenal ucapan | sekitar 635 MB |

## 2. Sambungkan agent-nya

### Claude Code

**Cara termudah:** buka Claude Code di folder project ini. File `.mcp.json` sudah disiapkan. Saat pertama kali, Claude Code menanyakan apakah server `wastra-video` boleh dipakai; pilih setuju. Ketik `/mcp` untuk memastikan statusnya tersambung.

**Agar bisa dipakai dari folder mana pun:**

```
claude mcp add --transport http --scope user wastra-video http://127.0.0.1:3600/mcp
```

Ada juga perintah siap pakai: ketik `/` lalu cari `edit_skenario`, dan isi skenariomu.

### Claude Desktop

Cukup sekali, tanpa mengedit file pengaturan:

1. Di Claude Desktop, buka **Settings > Desktop app**, lalu klik **Manage** di sebelah **Extensions**. Di versi lama: **Settings > Extensions**.
2. Klik **Advanced settings**, lalu **Install extension**.
3. Pilih file **`Wastra-Video.mcpb`** di folder aplikasi ini, lalu klik **Install**. Kalau filenya tidak ada, [unduh dari GitHub](https://github.com/Nyomantayo/Wastra-Video/raw/main/Wastra-Video.mcpb).

Setelah itu, nyalakan editor dengan `start.bat`, buka obrolan baru di Claude Desktop, dan tulis permintaanmu. Claude meminta izin setiap kali memakai alat baru; setujui kalau sesuai dengan permintaanmu.

Untuk menyalakan atau mematikan Wastra Video, klik **+ > Plugins > Connectors**. Di menu yang sama, pilih **Tool access > Load tools when needed** supaya daftar alatnya tidak memakai kuota di obrolan lain.

Untuk pengembang: file itu dibuat dengan `npm run claude`.

**Cara manual**, kalau ekstensi tidak bisa dipasang: tutup Claude Desktop sepenuhnya, buka `%APPDATA%\Claude\claude_desktop_config.json` dengan Notepad, lalu tambahkan bagian `wastra-video` ini:

```json
{
  "mcpServers": {
    "wastra-video": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": ["C:/folder-kamu/wastra-video/server/mcp-stdio.ts"]
    }
  }
}
```

Kalau file itu sudah berisi server lain, tambahkan hanya bagian `"wastra-video": { ... }` di dalam `mcpServers`. Simpan, lalu buka lagi Claude Desktop. Ganti `C:/folder-kamu/wastra-video` dengan alamat folder aplikasi di komputermu. Kalau Node.js terpasang di tempat lain, ganti juga alamatnya (cek dengan `where node`; perlu versi 22.18 atau lebih baru). Editor tetap harus menyala (`start.bat`).

### Agent atau program lain

- Mendukung MCP lewat HTTP: pakai `http://127.0.0.1:3600/mcp`.
- Mendukung MCP lewat perintah (stdio): `node server/mcp-stdio.ts` dengan alamat lengkap seperti di atas.
- Tidak mendukung MCP: pakai REST biasa. Daftar lengkapnya di [API.md](API.md). Contoh di Command Prompt, mengganti nama proyek (ganti `prj_xxxx` dengan id proyekmu, lihat http://127.0.0.1:3600/api/projects):

```
curl -X POST http://127.0.0.1:3600/api/projects/prj_xxxx/ops -H "Content-Type: application/json" -d "{\"origin\":\"ai-agent\",\"ops\":[{\"op\":\"project.update\",\"name\":\"Liburan Bali\"}]}"
```

## 3. Contoh permintaan

Salin lalu sesuaikan:

1. *"Lihat semua rekaman yang ada di editor, lalu ceritakan isinya: ada apa saja, di arah mana, dan detik ke berapa."*
2. *"Buat video YouTube 40 detik dari rekaman parkiran. Buka dengan tiny planet lalu turun ke gerbang, lanjut memutar pelan ke deretan motor, dan tutup dengan wajahku. Tambahkan narasi bahasa Indonesia dan teks otomatis."*
3. *"Ini skenarioku: Scene 1, sapaan di depan gerbang. Scene 2, tunjukkan parkiran dan harga tiket Rp 25.000. Scene 3, ajakan berkunjung. Susun jadi video TikTok 9:16, dan tunjukkan rencananya dulu sebelum dibangun."*
4. *"Di proyek 'Liburan Bali', scene 2 terlalu lama. Potong jadi 4 detik dan buat kameranya mengikuti mobil hitam."*
5. *"Ganti narasi scene 3 menjadi: 'Tempatnya sejuk dan cocok untuk keluarga.' Lalu kecilkan musiknya saat narasi berbunyi."*
6. *"Tutupi wajah orang-orang yang lewat di scene 1 dan 2, tapi jangan wajahku."*
7. *"Pasang lagu ini, lalu paskan pergantian scene-nya dengan ketukan. Buat bagian lompatnya jadi gerak lambat."*
8. *"Aku mau video YouTube 360 yang bisa diputar penontonnya. Susun, ekspor, lalu buatkan judul, deskripsi, bab, dan sampulnya."*
9. *"Periksa hasil akhirnya: apakah ada teks yang terpotong atau orang yang keluar dari bingkai? Perbaiki, lalu ekspor kualitas tinggi."*

**Supaya hasilnya bagus**

- Sebutkan tujuan video, durasi, dan bentuk layarnya (YouTube 16:9, TikTok 9:16, dan seterusnya).
- Minta agent menunjukkan rencana scene dulu kalau videonya penting.
- AI melihat potongan gambar, bukan videonya secara utuh, dan tidak bisa mendengar. Tonton dan dengarkan sendiri hasilnya sebelum dibagikan.
- Teks otomatis bisa salah dengar, terutama nama orang, nama tempat, dan bahasa gaul. Baca ulang teksnya.
- Sensor wajah otomatis bisa melewatkan wajah yang kecil, miring, atau buram. Tonton scene-nya sampai habis sebelum mengunggah.

## 4. Yang bisa dilakukan agent

| Alat | Kegunaan |
|---|---|
| **Melihat** | |
| `get_overview` | Daftar proyek, media, file yang belum diimpor, suara, efek suara, dan pekerjaan berjalan |
| `look_at_media` | Beberapa momen rekaman dalam satu gambar; video 360 tampil sebagai panorama dengan garis derajat |
| `look_through_camera` | Mencoba beberapa arah kamera 360 sebelum dipakai |
| `find_people` | Mencari orang dan wajah beserta arahnya |
| `get_project` | Membaca isi proyek: scene, kamera, teks, bab, audio, dan peringatan otomatis |
| `check_frames` | Melihat potongan hasil akhir untuk memeriksa pekerjaannya sendiri |
| **Menyusun** | |
| `import_media` | Memasukkan file dari komputer (file aslinya tetap di tempat) |
| `recordings` | Melihat rekaman layar, webcam, dan suara yang kamu buat di aplikasi, menaruhnya di proyek, dan menyimpan naskah teleprompter. Merekamnya sendiri hanya bisa kamu yang memulai |
| `create_project` | Membuat proyek baru, salinan proyek, atau proyek dari contoh siap isi (desa wisata, homestay, UMKM, vlog, dan lainnya) |
| `build_scenario` | Menyusun seluruh skenario sekaligus: scene, kamera, narasi, teks, transisi, musik |
| `auto_edit` | Memilih momen bagus sendiri dan membuat draf pertama. Isi timeline lama diganti |
| `update_scene` | Mengubah satu scene: rekamannya (juga untuk mengisi bagian kosong dari contoh), potongan, kecepatan, gerak lambat, warna (filter, satu warna saja, kurva, LUT), efek, zoom foto dan video biasa, alat suara (gaya siap pakai, titik volume, suara mendahului gambar), transisi, penghalus goyangan, koreksi lensa, dan kurva kecepatan siap pakai |
| `retime_scene` | Memutar scene mundur, memuluskan gerak lambat dengan gambar antara, atau mengembalikannya ke rekaman asli |
| `arrange_scene` | Memotong, memindah, menggandakan, atau melepas scene; teks dan suaranya ikut bergeser |
| **Kamera & objek** | |
| `set_camera` | Mengarahkan kamera 360: diam, geser, putar, zoom, tiny planet, atau keyframe sendiri |
| `follow_object` | Mengikuti orang, kendaraan, atau benda: kameranya (video biasa: bagian yang terlihat, cocok untuk versi tegak), sensornya, atau teks yang menempel |
| `censor` | Mengaburkan wajah atau area tertentu |
| `remove_background` | Menghapus latar di belakang orang tanpa layar hijau, di scene atau video kecil |
| **Warna** | |
| `match_colors` | Menyamakan warna beberapa scene dengan satu scene atau foto acuan; warna kulit dijaga |
| `color_area` | Mengubah warna satu bagian saja: langit, wajah (bisa mengikuti), atau satu warna benda |
| `save_photo` | Mengambil foto dari video, gambar beku untuk dijadikan scene, atau foto 360 yang siap untuk Google Street View |
| **Teks, gambar, suara** | |
| `add_text`, `add_image` | Menambah judul, stiker, foto, logo, kode QR, peta rute dari GPX, atau gambar bergerak (GIF, WebP, APNG); bisa ditempel di satu titik di dunia 360 dan bisa bergerak. Dengan `design`, `add_text` memasang salah satu dari 74 template judul beranimasi (atau template buatanmu sendiri) |
| `add_small_video` | Video kecil di pojok, misalnya wajahmu dari rekaman 360 yang sama, atau animasi berlatar hijau |
| `set_captions` | Teks otomatis dari ucapan, impor SRT, memperbaiki kata, menerjemahkan Indonesia/Inggris, dan gaya teks |
| `add_voice_over` | Mengubah tulisan menjadi suara dan menaruhnya di scene |
| `add_audio` | Menambah musik, rekaman suaramu, atau efek suara bawaan |
| `fix_sound` | Merapikan suara: menyamakan kenyaringan, memasang rekaman mikrofon terpisah (disinkronkan sendiri), serta memisahkan suara dari gambarnya atau menyatukannya lagi |
| `match_beats` | Menandai ketukan musik dan memaskan pergantian scene |
| `update_item`, `remove_items` | Mengubah (termasuk mana yang menutupi mana) atau melepas teks, gambar, video kecil, dan audio |
| **Proyek** | |
| `update_project` | Bentuk layar, latar belakang, fps, video biasa atau 360, satu gaya warna untuk seluruh video, kenyaringan, titik masuk/keluar, serta membisukan, menyembunyikan, atau mengunci satu trek |
| `cut_speech` | Edit lewat teks: membaca ucapan kata demi kata, lalu memotong jeda, kata pengisi ("eee", "emm", "anu"), atau kata dan kalimat tertentu |
| `set_markers` | Bab YouTube dan catatan |
| `undo_redo` | Membatalkan atau mengulang langkah, menyimpan versi bernama, dan membuka kembali versi lama |
| `apply_operations` | Perubahan khusus untuk agent yang lebih mahir |
| **Hasil** | |
| `export_project` | Mengekspor video jadi (biasa atau 360), seluruhnya, sebagian, atau satu file per bab. Bisa MP4, H.265, AV1, ProRes, GIF, WebP, suara saja, atau satu gambar, dan bisa dibatasi ukurannya, misalnya 16 MB untuk WhatsApp |
| `make_thumbnail` | Memilihkan gambar terbaik, lalu membuat sampul YouTube 1280×720: delapan gaya tulisan, orang dipisahkan dari latar, panah dan tanda, hapus benda kecil |
| `youtube_package` | Menyiapkan judul, deskripsi, tag, bab, file subtitle, dan daftar periksa. Mengunggahnya tetap kamu sendiri |
| `convert_media` | Mengubah `.insv` ke format yang bisa dibuka aplikasi lain, atau menyiapkan video 360 dan GPX untuk Street View Studio |
| `check_jobs`, `cancel_job` | Memantau pekerjaan dan membaca hasil pemeriksaannya, membatalkan, serta menjeda, melanjutkan, atau mengurutkan antrean ekspor |

Tidak ada alat yang menghapus file video, foto, atau lagumu. "Melepas" hanya mengeluarkannya dari timeline.

## 5. Lisensi suara voice over (penting)

| Suara | Lisensi | Artinya |
|---|---|---|
| Supertonic 3 (`supertonic-f1` sampai `f5` dan `m1` sampai `m5`), Indonesia dan Inggris | [OpenRAIL-M](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE) | **Boleh untuk video berbayar.** Beri tahu penonton bahwa suaranya buatan AI, misalnya di deskripsi; paket YouTube menuliskannya otomatis |
| Piper Indonesia (`id_ID-news_tts-medium`) | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) (dari data latihnya) | **Hanya untuk karya non-komersial**, misalnya tugas sekolah atau video pribadi. Cantumkan sumbernya |
| Piper English, Kristin (`en_US-kristin-medium`) | Domain publik | Bebas dipakai |

Untuk iklan, video pesanan, atau konten yang dimonetisasi, jangan pakai suara Piper Indonesia. Pakai suara Supertonic, atau rekam suaramu sendiri di editor.

Contoh keterangan sumber: *"Voice over: Piper TTS, suara id_ID news_tts, data INDspeech_NEWS_TTS (CC BY-NC-SA 4.0)."*

Semua suara dibuat di komputermu tanpa internet. Mesin suara Piper adalah [Piper](https://github.com/OHF-Voice/piper1-gpl) (GPL-3.0). Suara Piper lain dari https://huggingface.co/rhasspy/piper-voices juga bisa dipakai: taruh file `.onnx` dan `.onnx.json`-nya di `assets/voices/<nama-suara>/` dengan nama file yang sama dengan nama foldernya.

## 6. Kalau ada masalah

| Gejala | Solusi |
|---|---|
| Agent berkata editor tidak berjalan | Klik dua kali `start.bat`, lalu ulangi permintaannya |
| `wastra-video` gagal tersambung di Claude Code | Nyalakan editor, ketik `/mcp`, lalu pilih sambungkan ulang |
| "Voice over offline belum dipasang" | Pasang **Suara AI** di **Komputer & fitur** (halaman depan) |
| Teks otomatis meminta pemasangan | Pasang **Pengenal ucapan** di **Komputer & fitur** (halaman depan) |
| Kamera melenceng di tengah scene | Rekaman sambil berjalan membuat arah objek bergeser. Minta: *"ikuti objeknya dengan follow_object"* |
| Kata asing salah dibaca | Tulis sesuai bunyinya di naskah, misalnya "wiken" untuk "weekend", lalu dengarkan lagi |
