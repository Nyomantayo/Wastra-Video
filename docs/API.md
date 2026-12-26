# Kontrak API (server <-> UI <-> MCP)

Server: `http://127.0.0.1:3600` (env `PORT`), hanya bisa diakses dari komputer ini. Semua JSON. Galat: status 4xx/5xx dengan `{ "error": "pesan yang bisa ditindaklanjuti, bahasa Indonesia" }`. Bila penyebabnya fitur pilihan yang belum dipasang, ada juga `extra` = id fiturnya (lihat [Komputer dan fitur pilihan](#komputer-dan-fitur-pilihan)).
Tipe: `shared/project.ts` (Project, Clip, Media, Job, ...). Operasi edit: `shared/ops.ts`.

## Umum
| Metode & path | Isi |
|---|---|
| `GET /api/health` | `{ ok, version, ffmpeg, gpu: { opencl, onCpu, deviceName, encoder, name, ... }, disk: { freeBytes }, cacheBytes, mcpUrl }`. `encoder`: `nvenc`, `amf`, `qsv`, atau `cpu`. |
| `GET /api/hello` | `{ app: "wastra-video", version, pid }`. Dijawab seketika; dipakai peluncur untuk mengenali aplikasi yang sudah berjalan. |
| `GET /api/events` | SSE. Event: `media` (Media), `media-removed` ({id}), `job` (Job), `project` ({project, origin, canUndo, canRedo}), `projects` (ringkasan[]), `storage` ({path, missing, moving, error}), `health` (kemampuan komputer dibaca ulang), `update` (ada versi baru) |

## Media
| | |
|---|---|
| `GET /api/library` | File di `sc_video/` dan folder `inbox` : `[{ path, name, size, kind, mediaId \| null }]` |
| `GET /api/media` | `Media[]` |
| `POST /api/media/import` `{path}` | Pakai file di tempatnya (tanpa menyalin). Balas `Media` status `processing`; kemajuan lewat SSE `media`. |
| `POST /api/media/pick` | Membuka jendela "Buka file" Windows dan mengimpor pilihannya di tempat. Baru membalas setelah jendela ditutup: `{ media: Media[], failed: [{path, error}] }`. |
| `POST /api/media/folder` `{path?}` | Isi satu folder (tanpa `path` membuka jendela pilih folder), belum mengimpor apa pun: `{ path, name, files, sequences }`. `sequences` = deretan foto bernomor yang bisa menjadi timelapse. |
| `POST /api/media/import-many` `{paths, folder?}` | Impor banyak file sekaligus ke folder panel media. Balas `{ media, failed }`. |
| `POST /api/media/timelapse` `{paths? \| dir, rate, even, name?, folder?}` | Deretan foto menjadi satu video, `rate` foto per detik; `even` meratakan kedip terang-gelap. |
| `POST /api/media/organize` `{ids, folder?, favorite?, mark?}` | Folder, bintang, dan titik masuk/keluar rekaman di panel media. Tidak menyentuh proyek maupun filenya. |
| `GET /api/media/:id/details` | Letak file, codec, bitrate, tanggal, dan proyek yang memakainya. `missing: true` bila filenya tidak ada. |
| `POST /api/media/locate` `{id?, path?, pick?: 'file' \| 'folder'}` | Mencari file yang pindah atau berganti nama di sebuah file atau folder; belum mengubah apa pun. `pick` membuka jendela Windows. |
| `POST /api/media/relink` `{items: [{id, path}]}` | Menyambungkan media ke tempat barunya. Rekaman yang jelas berbeda ditolak (409); yang setara tetapi tidak sama persis disiapkan ulang. Balas `{ media, failed }`. `Media.missing` menandai file yang tidak ditemukan. |
| `POST /api/media/:id/photo` `{t, yaw, pitch, roll, fov, lens, stab, w, h, projection?}` | Simpan foto kualitas penuh ke folder hasil. Balas `{file, path, url, size}`. |
| `POST /api/media/:id/freeze` `{t, stabilization?, steady?, optics?}` | Satu frame menjadi media gambar (dengan penghalus goyangan dan koreksi lensa klipnya, supaya menyambung); rekaman 360 menjadi panorama 7680x3840 yang tetap bisa dilihat ke segala arah. Balas `Media`. |
| `POST /api/media/:id/steady` | Baca goyangan video biasa (job `analyze`, sekali per rekaman; 10 menit Full HD kira-kira setengah menit). Berjalan sendiri begitu `steady` sebuah klip dinyalakan. |
| `GET /api/media/:id/steady` | Data goyangannya: Float32 LE, dipakai preview. 404 bila `hasShake` false. |
| `POST /api/media/:id/derive` `{kind: 'reverse' \| 'smooth', start, end, factor?, sound?, method?: 'auto' \| 'basic'}` | Buat media turunan dari sebagian rekaman (job `convert`, `result: {mediaId}`): diputar mundur, atau `factor` (2..8) gambar untuk tiap gambar asli. `sound` = suara ikut dibalik. `basic` = tanpa model RIFE. Permintaan yang sudah tercakup turunan lama dijawab dengan yang lama. Pindahkan klipnya dengan operasi `clip.source`. |
| `POST /api/media/:id/matte` `{model?: 'orang' \| 'teliti', start, end}` | Pisahkan orang dari latarnya pada bagian rekaman ini (job `analyze`, hanya video biasa). `result.matte` = `{file, model, from, to}`, siap ditaruh di `clip.matte` atau `overlay.matte`. Bagian yang pernah diproses langsung dipakai lagi. |
| `POST /api/projects/:id/captions/translate` `{to?: 'id' \| 'en', all?: false}` | Terjemahkan teks otomatis di komputer ini (job `analyze`). Hasilnya masuk ke `captions.items[].translation` dan `captions.second`; tulisan asli dan waktunya tidak berubah. Yang sudah diterjemahkan dilewati kecuali `all`. `GET /api/translate` = `{ready, hint}`. |
| `GET /api/projects/:id/captions.srt?text=main\|second\|both` | File subtitle: tulisan asli (bawaan), terjemahannya, atau dua bahasa sekaligus. `captions.vtt` sama, dalam format WebVTT. |
| `GET /api/media/:id/matte/:file` | Video preview: gambar kecil di atas, topengnya di bawah, dalam satu frame. |
| `GET /api/matte` | `{ ready, gpu, hint }`: apakah penghapus latar (fitur pilihan `matte`) dan pemercepat GPU-nya sudah dipasang. |
| `GET /api/slowmo` | `{ ai }`: apakah RIFE sudah dipasang (fitur pilihan `slowmo`). |
| `POST /api/media/:id/rebuild` | Siapkan ulang proxy & kalibrasi. |
| `POST /api/cache/clear` | Hapus potongan render sementara buatan aplikasi, termasuk gambar pembantu, bahan sampul, dan foto tur di `render-cache/img` (hanya atas permintaan pengguna; semuanya dibuat ulang saat dibutuhkan). Balas `{freed}`. |
| `PUT /api/media/upload?name=liburan.insv` body = byte mentah | Simpan ke folder `uploads`, lalu impor. Query opsional `transcript`. Balas `Media`. |
| `PATCH /api/media/:id` `{name?, log?}` | `log` = jenis rekaman log (`slog3`, `clog3`, `vlog`, `applelog`, `dlog`) atau `null` untuk video biasa. Berlaku untuk semua klip dari media itu, juga versi mundur dan gerak lambat halusnya. Biasanya sudah ditebak dari catatan kamera saat impor. |
| `DELETE /api/media/:id` | Hanya melepas dari daftar. File tidak pernah dihapus. 409 bila masih dipakai proyek. |
| `GET /api/media/:id/proxy` | Untuk preview, mendukung Range. 360: MP4 equirect 2880x1440 TANPA stabilisasi, GOP pendek, dengan audio. Video: MP4 maks 1280 px. Gambar: JPG/PNG. Audio: M4A. |
| `GET /api/media/:id/anim/:n` | Lembar ke-n gambar bergerak (GIF, WebP bergerak, APNG; juga `.png` dan `.webp` yang isinya bergerak). Susunan kotak dan lama tiap gambar ada di `Media.anim` (rumusnya `shared/anim.ts`). Pada overlay gambar: `speed` dan `repeat`. Sebagai klip atau latar, gambarnya diam. |
| `GET /api/media/:id/motion` | Float32 LE mentah, 14 angka per frame sumber (susunannya di `MOTION_STRIDE`, `shared/camera.ts`). 404 bila `hasMotion` false. |
| `GET /api/media/:id/thumbs` | JPG sprite, kotak 192x108 berurutan, 10 kolom. Jumlah kotak & selang: header JSON di `GET /api/media/:id/thumbs.json` -> `{count, cols, tileW, tileH, interval}` |
| `GET /api/media/:id/peaks` | `{ rate, peaks: number[], rms?: number[] }` puncak dan rata-rata audio 0..1, `rate` nilai per detik. Media lama belum punya `rms`. 404 bila tanpa audio. `/peaks/:track` = jalur suara lain (0 = pertama). |
| `POST /api/media/:id/tracks` | Jalur suara di dalam rekaman (mis. OBS: mikrofon dan suara game terpisah). Media lama diperiksa saat itu juga. Balas `{ tracks }`. |
| `GET /api/media/:id/pcm?track=&from=&count=` | Float32 LE stereo 48 kHz, tepat `count` sampel mulai sampel `from`; di luar rekaman = sunyi. Dipakai preview supaya suaranya sama dengan ekspor. |
| `GET /api/media/:id/voice?track=&from=&to=` | Letak ucapan (detik): `{ part, spans }`. |
| `POST /api/media/:id/sync` `{with}` | Mencari letak rekaman `with` (mis. mikrofon terpisah) dari bunyinya. Balas `{ offset, rate, confidence, spread }`, 422 bila tidak cocok. `offset` dan `rate` langsung bisa dipakai di `clip.audioFrom`. |
| `GET /api/media/:id/frame?t=&yaw=&pitch=&roll=&fov=&lens=&stab=lock\|follow\|off&w=&h=` | JPG dirender dari file asli. `projection=equirect` memberi panorama penuh. |

## Proyek
| | |
|---|---|
| `GET /api/projects` | `[{ id, name, updatedAt, duration, clips, width, height, coverMediaId }]` |
| `POST /api/projects` `{name, preset?}` | `preset` = kunci CANVAS_PRESETS. Balas `{project, canUndo, canRedo}` |
| `GET /api/projects/:id` | `{ project, canUndo, canRedo }` |
| `POST /api/projects/:id/ops` `{ops: Op[], origin?}` | Atomik: semua berhasil atau tidak sama sekali. Satu panggilan = satu langkah undo. Balas `{project, canUndo, canRedo}` dan siarkan SSE `project` dengan `origin` yang sama. |
| `POST /api/projects/:id/undo` / `redo` `{origin?}` | |
| `POST /api/projects/:id/duplicate` | |
| `GET /api/examples` | "Mulai dari contoh". `{builtin: [{id, name, about, goal, fields: [{id, label, sample}], duration, sections: [{name, hint, seconds}]}], mine: [{id, name, createdAt, sections, duration, width, height, output}]}` |
| `POST /api/examples/:id/start` `{name?, goal?, values?}` | Proyek baru dari contoh. `goal` = kunci CANVAS_PRESETS atau `360`; `values` = isian per `fields.id`. Balas seperti `POST /api/projects`. |
| `POST /api/examples` `{projectId, name}` | Simpan proyek sebagai contoh sendiri: rekamannya dikosongkan, judul, logo, musik, transisi, dan warnanya tetap (folder `project-examples`). |
| `DELETE /api/examples/:id` | Dipindah ke folder `trash`. |
| `POST /api/projects/:id/loudness` `{ids?, target?, apply?, origin?}` | Mengukur suara klip, voice over, dan video kecil sesudah alat suaranya, lalu menghitung volume supaya sama keras. Musik dan efek suara hanya diukur bila disebut di `ids`. Balas `{ target, quiet, short, items: [{id, lufs, volume}], ops }`: `quiet` = terlalu sunyi untuk diukur, `short` = tetap lebih pelan walau sudah dikeraskan semampunya. `apply: true` langsung memasang `ops`. |
| `DELETE /api/projects/:id` | Dipindah ke folder `trash`, tidak dihapus. |
| `GET /api/projects/:id/frame?t=&w=&mode=flat\|360` | JPG satu frame hasil akhir (termasuk teks & background) pada waktu timeline t. `mode=360` = panorama penuh seperti yang diunggah ke YouTube 360. |
| `GET /api/projects/:id/versions` | Riwayat proyek, terbaru di depan: `[{ id, at, kind: 'auto' \| 'named' \| 'before', name?, duration, clips, shots }]`. Tersimpan sendiri paling sering tiap 5 menit pengeditan, lalu dijarangkan; yang bernama tidak pernah dibuang otomatis. |
| `POST /api/projects/:id/versions` `{name}` | Simpan versi bernama. `PATCH` dan `DELETE /versions/:version` mengganti nama dan menghapusnya. |
| `POST /api/projects/:id/versions/:version/restore` `{as: 'copy' \| 'replace', origin?}` | `copy` = menjadi proyek baru. `replace` = isi sekarang disimpan dulu sebagai versi, lalu diganti (tetap bisa di-undo). |
| `GET /api/projects/:id/package` | Perkiraan paket pindahan: `{ whole, used }` (seluruh rekaman, atau hanya bagian yang dipakai). |
| `POST /api/projects/:id/package` `{onlyUsed, folder?, pick?}` | Proyek, rekaman, huruf, dan LUT menjadi satu `.zip` (job `analyze`). `onlyUsed` memotong rekaman tanpa mengompres ulang; rekaman 360 selalu utuh. |
| `POST /api/projects/:id/timeline` `{format: 'fcpxml' \| 'edl'}` | Timeline untuk DaVinci Resolve, Final Cut, atau Premiere: `{ output, left, spherical }`; `left` = hal yang tidak ikut terbawa. |
| `POST /api/packages/open` `{path?, pick?, folder?, fps?}` | Buka paket `.zip` (job dengan `projectId`), atau timeline FCPXML/EDL (`{ project, clips, skipped, squeezed }`). `folder` = tempat mencari rekamannya, `fps` hanya untuk EDL. |

### Operasi untuk mengedit timeline
Isi `ops` selengkapnya ada di `shared/ops.ts` (dan `editor360://guide` untuk AI agent). Yang berhubungan dengan susunan timeline:

| Operasi | Keterangan |
|---|---|
| `clip.add` `clip.update` `clip.remove` `clip.move` `clip.split` `clip.duplicate` + `ripple: true` | Teks, gambar, video kecil, suara, teks otomatis, bab, dan titik masuk/keluar ikut bergeser supaya tetap di atas gambar yang sama (`shared/ripple.ts`). Dihitung sekali dari hasil akhir seluruh panggilan. Yang menempel pada klip yang dihapus ikut terhapus, kecuali `clip.remove` diberi `keepAttached: true`. Musik yang membentang sampai akhir video tetap sampai akhir. Tanpa `ripple` waktunya tidak disentuh. |
| `clip.move {id, index, also?: id[]}` | `also` = klip lain yang ikut pindah sebagai satu rombongan; `index` dihitung di antara klip yang tidak ikut. |
| `clip.source {id, mediaId}` | Pindahkan klip ke media turunannya, atau kembali ke asalnya. Potongan, kamera, sensor, kurva kecepatan, titik volume, dan tempelan ikut dipetakan (rekaman mikrofon di `audioFrom` dilepas saat diputar mundur), jadi lamanya di timeline tetap. |
| `media.replace {from, to, ripple}` | Sama, untuk semua tempat pemakaian media itu di proyek. |
| `clip.update {patch: {matte}}` | Hanya video biasa. `matte` = hasil `POST /api/media/:id/matte` ditambah `background` (latar baru, bentuknya sama dengan `canvas.background`; `null` = latar asli tetap tampil) dan `edge` -1..1 (+ = tepi digeser ke dalam). `null` = latar tidak dihapus. Video kecil: `overlay.update {patch: {matte}}` tanpa `background`, dan mengalahkan `chroma`. |
| `clip.replace {id, mediaId, in?, seconds?, ripple}` | Ganti rekaman satu klip, atau isi bagian kosong dari contoh. Panjang, transisi, warna, dan judul di atasnya tetap; rekaman yang terlalu pendek memendekkan klipnya. Tanpa `in`, detik yang sama yang dipakai, beserta sensor dan gerakan kameranya; bagian kosong melewati detik pertama yang biasanya masih goyang. Dengan `in` atau `seconds`, sensor dan arah kamera 360 dilepas. |
| `clip.update {patch: {steady, optics}}` | Hanya video dan foto biasa, juga di `overlay.update` untuk video kecil. `steady`: `mode` `off`, `smooth` (seperti gimbal), `still` (seperti tripod), `amount` 0..1, `crop` 0..0.4 atau `null` = secukupnya. `optics`: `barrel`, `tiltX`, `tiltY`, -1..1. Rumusnya di `shared/steady.ts` dan `shared/warp.ts`. |
| `items.move {ids, by}` | Geser teks, gambar, video kecil, suara, teks otomatis, atau penanda sekaligus, `by` detik. |
| `overlay.order {id, to?: 'front'\|'back'\|'up'\|'down', lane?}` | Urutan tumpukan: yang lebih atas menutupi yang di bawahnya. `lane` = lajur tujuan, 0 paling bawah, -1 lajur baru di bawah semuanya. |
| `overlay.add {overlay: {type: 'shape', shape, ...}}` | Bentuk (`SHAPES` di `shared/project.ts`): kotak, panah, sorotan, coretan, balon, bintang, bingkai, bilah kemajuan, ikon. `width`, `height`, `strokeWidth` = pecahan sisi terpendek layar. `fill`, `fillTo` (gradasi), `motif` (pola Nusantara), `stroke`, `dash`, `bend` (garis lengkung), `animIn: 'draw'` (digambar saat muncul). |
| `overlay.update {id, patch}` untuk teks | Tambahan gaya: `gradient`, `outlineWidth`, `shadowStyle`, `glow`, `spacing`, `lineHeight`, `uppercase`, `underline`, `boxRadius`, `boxPadX`, `boxPadY`, `curve`, `accent` (untuk kata yang ditulis `*begini*`), `letters` `{in, out, loop, by, inTime, outTime}` (animasi per huruf, kata, atau baris), `count` `{from, to, time, decimals, clock}` (angka berjalan di tempat `{n}`), `origin` (tepi yang tetap saat isinya berubah). |
| `overlay.update {id, patch}` untuk semua jenis | `blend` (`normal`, `multiply`, `screen`, `overlay`, `add`, `soft`), `loop`, `loopTime`, `animInTime`, `animOutTime`. Gambar dan video kecil: `mask` (potongan bentuk), `flipX`, `flipY`. |
| `overlays.group {ids, group, name?}` | Satukan overlay menjadi satu grup; `group: null` melepasnya. Satu grup = satu lajur di timeline. (Berbeda dari `group.*` yang mewarnai beberapa klip.) |
| `overlays.move {group, dx?, dy?, scale?, x?, y?}` `overlays.time {group, start, duration}` | Geser (pecahan layar), perbesar terhadap titik `x, y`, dan atur waktu seluruh grup. Urutan masuk tiap bagiannya tetap. |
| `overlays.color {group, from, to}` `overlays.remove {group}` | Ganti satu warna di semua bagian, atau hapus grupnya. |
| `clip.detachAudio {id, newId?}` / `clip.attachAudio {id}` | Suara klip menjadi item audio sendiri (`kind: 'clip'`, `clipId`) yang bisa digeser dan dipotong terpisah, lalu disatukan lagi. Selama terpisah, ia tetap ikut bila klipnya dipindah, dipotong, atau diubah kecepatannya. |
| `track.update {track, patch}` | `track`: `overlay`, `caption`, `video`, `clip` (suara yang dipisahkan dari klipnya), `voice`, `sfx`, `music`. `patch`: `muted`, `solo`, `hidden`, `locked`. Berlaku sama di preview dan ekspor; isi trek terkunci menolak diubah. |
| `project.update {master: {name?, amount?, grade?, color?, small?}}` | Warna seluruh video, dipasang sesudah warna tiap klip. `amount` = kekuatan 0..1, `small` = ikut mewarnai video kecil. |
| `route.add {route}` `route.update {id, patch: {name?, offset?, zone?, places?}}` `route.remove {id}` | Jejak perjalanan yang diikuti peta dan angka. `offset` = detik yang ditambahkan ke jam kamera supaya cocok dengan jam GPS. Menghapus rute ikut menghapus peta dan teks yang memakainya |
| `group.add {group: {name, ...}, clipIds?}` `group.update {id, patch}` `group.remove {id}` | Grup warna: beberapa klip mendapat satu lapisan warna yang sama (isinya seperti `master`). Klip menunjuk grupnya lewat `clip.update {patch: {group}}`. |
| `clip.update {patch: {masks}}` | Warna sebagian, paling banyak 6 area per klip (`shared/mask.ts`). Letak dan satuannya sama dengan sensor; pada klip 360 menempel pada arah dunia. |
| `project.update {range: {from, to} \| null}` | Titik masuk dan keluar di penggaris (detik timeline). |

**Bagian kosong.** Klip dari contoh punya `slot: {hint, seconds}` dan memakai media pengganti `med_kosong` (`hidden: true`) sampai diisi. Ekspor dan paket YouTube melewatinya bersama judul yang menempel di atasnya; `result.skipped` pada job ekspor berisi nama bagian yang dilewati. Ringkasan proyek memberi jumlahnya di `empty`.

**Rute perjalanan.** `PUT /api/projects/:id/route?name=jejak.gpx` (isi kiriman = file GPX atau KML), `POST /api/projects/:id/route {path}` (file di komputer ini), atau `POST /api/projects/:id/route/from/:mediaId` (GPS di dalam `.insv`) menambah satu rute dan membalas `{id, name, km, seconds, climb, start, places, covered, offset}`; `covered` = bagian rekaman yang jamnya masuk ke jejak. `GET /api/projects/:id/gps` menyebut rekaman yang menyimpan GPS. Overlay mengikutinya lewat `route: {id, by}`: `clock` = letak saat adegan itu direkam (`Media.recordedAt` + detik sumber + `offset`), `even` = seluruh rute selama overlay tampil. Bentuk `route` = peta, `profile` = naik turun jalur (`fill` kartu, `motifColor` jalur yang belum, `stroke` jalur yang sudah dilewati). Di dalam teks: `{kecepatan} {tinggi} {jarak} {sisa} {naik} {jam} {tempat}`. Titik disimpan paling banyak sekitar 1.000 per rute; jarak dan tanjakan dihitung dari semua titik sebelum dijarangkan. Peta digambar dari titiknya sendiri, tanpa ubin peta internet. Batasnya: KMZ dan FIT belum dibaca, begitu juga GPS di file GoPro dan DJI.

**Kode QR.** Bentuk `qr`: `code` = isinya, `fill` = warna kode, `motifColor` = warna dasar; pinggiran kosong 4 modul sudah termasuk ukurannya. Pembuat dan pembacanya di `shared/qr.ts`. `GET /api/projects/:id/qr` membaca kembali tiap kode dari gambar hasil ekspor di tengah waktu tampilnya: `{codes: [{id, ok, problem, damage, warnings}]}`. Batas ukuran `QR_MIN` (6 piksel per modul pada 1080p) diukur dengan OpenCV pada video yang diperkecil ke 480p dan dimampatkan sampai CRF 36: mulai ukuran itu semua gambar terbaca, sedangkan 3 sampai 5 piksel sering gagal.

### Suara
Rumusnya satu untuk preview dan ekspor (`shared/sound.ts`, `mix.ts`, `dsp.ts`). Semua isian di bawah punya nilai bawaan, jadi proyek lama terdengar sama.

| Isian | Ada di | Keterangan |
|---|---|---|
| `volumeKeys: [{t, v}]` | klip, video kecil, audio | Titik volume. `t` = detik di rekaman SUMBER, `v` = pengali 0..4 di atas `volume`. |
| `audioFx` | klip, video kecil, audio | `lowCut` `highCut` (Hz, 0 = mati), `bass` `mid` `treble` (dB), `gate` `compress` `deess` `drive` `echo` `room` `roomSize` (0..1), `pan` (-1..1), `pitch` (semiton). Gaya siap pakai: `SOUND_PRESETS`. |
| `audioMix: number[]` | klip, video kecil, audio | Volume tiap jalur suara di dalam rekaman; kosong = hanya jalur pertama. |
| `audioCut` | klip | Letak pergantian suara terhadap pergantian gambar (detik): minus = suara klip ini terdengar lebih dulu (J-cut), plus = suara klip sebelumnya diteruskan (L-cut). |
| `audioFrom {mediaId, offset, rate, keep}` | klip | Suara diambil dari rekaman lain, mis. mikrofon terpisah. `keep` = volume suara kamera yang tetap terdengar. |
| `crossfade` | musik | Bersilang halus dengan musik sebelumnya selama keduanya bertumpuk. |
| `ducking {enabled, amount, mode, clips, attack, release}` | proyek | `mode: 'speech'` = musik mengecil hanya saat ada ucapan, `'block'` = sepanjang balok voice over (proyek lama). `clips` = ucapan di dalam klip ikut dihitung. |

## Huruf dan LUT
| Rute | Keterangan |
|---|---|
| `GET /api/fonts` | Semua keluarga huruf: bawaan, milik pengguna (folder `fonts`), dan yang terpasang di komputer. |
| `PUT /api/fonts?name=` (isi file) | Tambah huruf TTF/OTF. |
| `GET /api/luts` | `{ luts: string[] }`, nama file di folder `luts` tanpa `.cube`. |
| `GET /api/luts/:name` | Isi file `.cube`. |
| `PUT /api/luts?name=` (isi file) | Tambah LUT; ditolak bila bukan `.cube` yang benar. |

## Template judul

| Rute | Isi |
|---|---|
| `GET /api/templates?builtin=1` | `{mine, builtin?}`. `mine` = buatan pemakai (folder `templates` di workspace, bisa dipakai di semua proyek), `builtin` = 74 bawaan dari `shared/templates.ts`. |
| `POST /api/templates` `{name, category, duration, canvas, anchor, width, items}` | Simpan template; `id` boleh kosong. Bentuknya `Template` di `shared/templates.ts`. |
| `DELETE /api/templates/:id` | Dipindah ke folder `trash`. |

Memasang template: `placeTemplate(template, canvas, start, detik)` menghasilkan daftar overlay satu grup untuk `overlay.add`; letak dan ukurannya menyesuaikan bentuk video.

## Warna
Urutan perhitungannya, sekali jalan dengan ketelitian pecahan: rekaman log → `grade` → `color` (pipet putih, LUT, per warna, roda, kurva) → `masks` → grup → seluruh video.

| Rute | Keterangan |
|---|---|
| `GET /api/projects/:id/clips/:clip/frame?at=0.5&w=320&bare=1` | JPG satu klip dengan warnanya sekarang, tanpa teks. `at` = bagian klip 0..1; `bare=1` = tanpa koreksi klip itu sendiri. |
| `POST /api/projects/:id/match-color` `{clipIds, clipId \| mediaId, strength?}` | Hitung pengaturan supaya klip-klip mirip acuan (klip atau gambar). Balas `{clips: [{id, grade, color}]}`. Proyek belum diubah: pasang dengan `clip.update`. |
| `POST /api/media/:id/auto-grade` | `{grade, color: {white}}`: terang, kontras, dan putih yang dibetulkan. |
| `GET /api/styles` | `{styles: [{name, grade, color}]}`, gaya simpanan pemakai (folder `styles`). |
| `PUT /api/styles?replace=1` `{name, grade, color}` | Simpan gaya. Nama yang sudah ada diberi nomor, kecuali `replace=1`. |
| `DELETE /api/styles/:name` | Dipindah ke folder `trash`. |
| `POST /api/styles/cube` `{grade, color}` | `{cube}`: isi file `.cube` untuk aplikasi lain. |

## Render
| | |
|---|---|
| `POST /api/projects/:id/export` `{ quality: 'high'\|'medium'\|'small', mode: 'flat'\|'360', scale?: 0.5\|1\|2, width?: 3840\|5760\|7680, range?: {from, to} \| 'marked', depth?: 10, format?, size?, fps?, targetBytes?, split?, t? }` | `depth: 10` = HEVC 10-bit. Balas `Job`, dengan `result.loudness` setelah selesai. `range` = hanya bagian timeline itu (detik), gambar dan suaranya; `'marked'` = titik masuk dan keluar proyek. Potongan yang sudah pernah dirender dipakai ulang. `360` = equirect selebar `width` (bawaan 3840) + metadata spherical. Arah pembuka kamera tiap klip menjadi arah depan (dengan `clip.turnFront`, arah depan ikut menoleh bersama kameranya); gerakan kamera lainnya, bingkai, dan latar diabaikan; teks, gambar, video kecil, dan caption melayang di layar 100 derajat di depan penonton, atau di titik jangkarnya. Pilihan lain (`ExportOptions` di `shared/deliver.ts`): `format` = `mp4` (bawaan), `hevc`, `av1`, `master`, `prores`, `gif`, `webp` (paling lama 30 detik), `mp3`, `m4a`, `wav`, `png`, `jpg` (satu frame pada detik `t`). `size` = sisi terpendek dalam piksel. `targetBytes` = ukuran file paling besar, hanya `mp4`. `split` = `chapters`, `markers`, atau `clips`: satu file tiap bagian, semuanya di `Job.outputs`. `result.checks` = hasil pemeriksaan file jadi: `[{ ok, text }]`. |
| `POST /api/projects/:id/export/estimate` (isi sama) | `{ width, height, fps, duration, files, deep, estimate }`. `estimate` = `{ bytes, seconds }` dari contoh yang benar-benar dirender, `null` bila belum bisa diukur. |
| `GET /api/export/formats` | Format dan tujuan siap pakai. `ready: false` = FFmpeg di komputer ini tidak bisa membuatnya. |
| `POST /api/convert` `{ mediaId, format, stabilization }` | format: `mp4-360-4k` (H.264 3840x1920), `mp4-360-8k` (H.265 7680x3840), `mov-prores-360` (ProRes 422 3840x1920), `mp4-flat-1080` (H.264 1920x1080 pandangan lurus). Balas `Job`. |
| `GET /api/jobs` , `POST /api/jobs/:id/cancel` | |
| `GET /api/queue`, `POST /api/queue` `{paused?, order?}` | Antrean ekspor: `{ paused, order }`. Ekspor yang dijeda melanjutkan dari potongan yang sudah jadi. Setelah aplikasi dibuka ulang, ekspor yang belum selesai menunggu dalam antrean yang dijeda. SSE `queue`. |
| `POST /api/jobs/forget` `{ids?}` | Buang pekerjaan yang sudah selesai dari daftar (filenya tetap ada). SSE `jobs-removed`. |
| `GET /api/exports` | `[{ file, path, url, size, createdAt }]`; unduh lewat `GET /api/exports/:file` (Range; `?download=1` memaksa unduh) |
| `POST /api/open-folder` `{which: 'exports'\|'inbox'\|'storage'}` | Membuka folder di Explorer. |

## Tempat penyimpanan
Bawaannya folder `workspace/` di dalam folder aplikasi. Lokasi lain dicatat di `storage.json`, atau dipaksa lewat variabel `EDITOR_WORKSPACE`. Selama pemindahan, permintaan selain GET dijawab 409. Bila foldernya tidak ditemukan (mis. drive dicabut), alamat selain `/api/storage`, `/api/health`, dan `/api/events` dijawab 503.

| | |
|---|---|
| `GET /api/storage` | `{ path, missing, moving: { to, stage, done, total } \| null, error, defaultPath, locked, usedBytes, freeBytes, drives: [{ root, freeBytes, totalBytes, suggest }], old: [{ path, bytes, exists }] }` |
| `POST /api/storage/check` `{path}` | Memeriksa folder tanpa menulis apa pun: `{ path, state: 'empty'\|'existing'\|'same', freeBytes, needBytes, projects }`. `path` balasan bisa berbeda, mis. `D:\` menjadi `D:\Wastra Video`. |
| `POST /api/storage/move` `{path}` | Menyalin semua data ke folder kosong, mencocokkan isinya, lalu memakainya. Kemajuan lewat event `storage`. Data lama tidak dihapus. |
| `POST /api/storage/use` `{path}` | Memakai folder yang sudah berisi data Wastra Video, tanpa menyalin. |
| `POST /api/storage/cancel` | Membatalkan pemindahan. Yang sudah tersalin dibersihkan. |
| `POST /api/storage/remove-old` `{path}` | Menghapus salinan lama setelah pindah, hanya file yang tidak berubah sejak disalin. Balas `{ freed, kept }`. |
| `POST /api/storage/pick` | Jendela pilih folder Windows. Balas `{ path }`, null bila dibatalkan. |

## Suara (TTS lokal)
| | |
|---|---|
| `GET /api/tts/voices` | `{ ready, hint, voices: [{ id, label, lang, license, paid }] }`; `paid`: boleh di video yang menghasilkan uang (`null` = tidak diketahui); `ready:false` + `hint` bila belum dipasang |
| `GET /api/tts/voices/:id/sample` | Contoh pendek suara itu (WAV) |
| `POST /api/tts` `{ text, voice?, speed?, lang? }` | speed 0.5..2. `lang` `id`/`en` hanya untuk suara dwibahasa; tanpa itu ditebak dari teksnya. Balas `Media` audio berstatus `ready` dengan `transcript`. |

## Rekaman dari aplikasi
Rekaman hanya bisa dimulai dari browser (izin layar, kamera, dan mikrofon diminta di sana). Bentuk datanya `Recording` di `shared/rekam.ts`; cara kerjanya di [ARSITEKTUR.md](ARSITEKTUR.md#rekaman).

| | |
|---|---|
| `GET /api/rekam` | `{ recordings, freeBytes, reserve }`, terbaru dulu. `status`: `merekam`, `terputus` (menunggu dipulihkan), `menyiapkan`, `siap`, `gagal`. SSE `rekaman` dan `rekaman-removed`. |
| `POST /api/rekam` `{parts: [{track, width?, height?, fps?}], projectId?, look?, cursor?}` | Memulai sesi. `track`: `layar`, `kamera`, `mik`, `sistem`. 507 bila sisa disk kurang dari 6 GB. |
| `PUT /api/rekam/:id/:track?at=` | Potongan Matroska berikutnya, paling besar 64 MB. `at` = letak byte-nya. Potongan yang terkirim dua kali dilewati. Balas `{ size, gap, low }`: `gap` = ada yang hilang, kirim lagi dari `size`; `low` = disk hampir habis. |
| `PATCH /api/rekam/:id` `{seconds?, segments?, marks?, ignore?, name?, look?}` | Kabar berkala. Tanpa kabar 20 detik, rekaman dianggap terputus. |
| `POST /api/rekam/:id/selesai` | Menyusun berkas akhir lalu memasukkannya ke media. Dipakai juga untuk memulihkan rekaman yang terputus dan mengulang yang gagal. |
| `POST /api/rekam/:id/pasang` `{projectId?}` | Menaruhnya di akhir timeline sebagai satu langkah undo; tanpa `projectId` dibuatkan proyek baru. Balas `{ projectId, clipId, start }`. |
| `DELETE /api/rekam/:id` | Dipindah ke `trash`. Media yang sudah jadi tidak ikut. |
| `GET/POST /api/naskah`, `PUT/DELETE /api/naskah/:id` `{name?, text?}` | Naskah teleprompter. Yang dihapus dipindah ke `trash`. |

`sync` pada video kecil dan suara berisi id media klip utama yang direkam bersamaan. Selama terisi, keduanya ikut terpotong dan bergeser bersama klip itu. `shadow` (0..1) pada klip = bayangan di belakang bingkai yang diperkecil.

## Komputer dan fitur pilihan
| | |
|---|---|
| `GET /api/pc` | `PcInfo` (`shared/pc.ts`): FFmpeg, kartu grafis, prosesor, memori, disk. `checkPc()` di file yang sama mengubahnya menjadi kalimat untuk pemakai. |
| `POST /api/pc/check` | Memeriksa ulang, misalnya setelah memasang FFmpeg atau driver. |
| `GET /api/extras` | Fitur yang bisa dipasang dari dalam aplikasi: `[{ id, name, text, license, source, bytes, disk, ready, offered, ... }]` |
| `POST /api/extras/:id/install` | Job `install` dengan `result: { extra }`. Dibatalkan lewat `/api/jobs/:id/cancel`; unduhan yang terputus diteruskan saat dicoba lagi. |
| `GET /api/report` | `{ text, issueUrl }`: laporan masalah untuk dibaca lalu disalin pemakai sendiri. Tanpa nama akun, email, proyek, maupun file; folder pemakai ditulis `~`. |
| `GET /api/update`, `POST /api/update` `{enabled?, check?}` | Versi terbaru menurut GitHub Releases. Paling sering sekali sehari, bisa dimatikan, dan diam bila tanpa internet. Permintaannya tidak memuat data pemakai. |

**Menambah fitur pilihan:** buat `scripts/setup-<nama>.ts` memakai `scripts/setup-lib.ts` (unduhan dengan sidik jari, kemajuan, dan Python milik aplikasi), lalu tambahkan satu baris ke `EXTRAS` di `server/lib/extras.ts`. Kartu, tombol pasang, dan pembatalannya muncul sendiri. Filter FFmpeg baru dicatat di `NEEDS` di `server/lib/ffmpeg-check.ts`; tesnya gagal bila lupa.

**Variabel untuk mencoba keadaan komputer lain:** `WASTRA_ENCODER=nvenc|amf|qsv|cpu`, `WASTRA_OPENCL=cpu` (atau nomor perangkat, misalnya `0.0`), `WASTRA_PYTHON=sendiri` (anggap Python tidak ada), `FFMPEG_PATH` dan `FFPROBE_PATH`, `WASTRA_TOOLS` (folder alat dan model), `WASTRA_UPDATE_URL` (alamat pengganti pemeriksa versi), `WASTRA_NO_BROWSER=1`.

## Fitur pintar, suara, dan YouTube
Lihat [FITUR-V2.md](FITUR-V2.md): pelacakan objek, deteksi dan sensor wajah, warna otomatis, edit otomatis, teks otomatis, SRT, ketukan, efek suara, thumbnail, dan paket YouTube.

## MCP
`POST/GET/DELETE /mcp` = Streamable HTTP untuk AI agent.
