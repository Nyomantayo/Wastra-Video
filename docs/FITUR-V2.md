# Fitur v2: kontrak dan pembagian kerja

Kontrak data: `shared/project.ts` (skema), `shared/ops.ts` (operasi), `shared/layers.ts` (letak lapisan), `shared/timeline.ts` (kurva kecepatan, `pointAt`), `shared/text.ts` (`drawText`, `drawCaption`). Folder `shared/` hanya diubah oleh agent utama; bila butuh perubahan, minta lewat pesan.

Tujuan proyek: `project.output` (`'flat'` atau `'360'`, diubah lewat `project.update`). Menentukan mode bawaan ekspor dan paket YouTube.

Aturan umum
- Waktu keyframe kamera, `speedCurve`, `censors[].keys`, `anchor.keys` = waktu media sumber. Waktu overlay, audio, caption, marker = waktu timeline.
- Semua perubahan proyek lewat `applyOps` / `editProject(id, ops, origin)` supaya undo dan sinkronisasi jalan.
- Rute baru: buat file di `server/features/<nama>.ts`, impor `on, body, oneOf, num, json, jpeg` dari `../http.ts`. File di folder itu otomatis dimuat server.
- Pekerjaan lama (> 2 dtk) lewat `enqueue('analyze', judul, { projectId | mediaId }, ...)`; hasilnya di `job.result`. Kemajuan dikirim lewat SSE `job`.
- Pesan galat untuk pengguna: `UserError`, bahasa Indonesia, menyebut apa yang harus dilakukan.
- Jangan mengunduh ke luar folder proyek. Model AI ditaruh di `assets/models/` beserta lisensinya.

## Endpoint

### Penglihatan (`server/features/vision.ts`)
| Rute | Isi | Hasil |
|---|---|---|
| `POST /api/media/:id/track` | `{ t, yaw, pitch, size, from?, to?, stabilization? }` `size` = lebar objek (derajat pada 360, persen lebar pada video biasa). `yaw/pitch` pada video biasa = persen dari tengah, + = kanan/atas | job; `result: { keys: [{ t, yaw, pitch, size, score }], lost: [dari, sampai] atau null }` |
| `POST /api/media/:id/detect` | `{ t, kinds?: ['face','person'], stabilization? }` | `{ items: [{ kind, yaw, pitch, size, score }] }` |
| `POST /api/media/:id/auto-censor` | `{ from?, to?, stabilization? }` | job; `result: { censors: Censor[] }` siap dipasang lewat `clip.update` |
| `POST /api/media/:id/auto-grade` | `{ t?, yaw?, pitch?, fov? }` | `{ grade }` |
| `POST /api/projects/:id/auto-edit` | `{ mediaIds, duration, musicId?, style?: 'santai'|'energik'|'sinematik', origin? }` | job; menyusun timeline lewat ops, `result: { summary, scenes: [{ clipId, reason }] }` |

### Suara dan teks (`server/features/sound.ts`)
| Rute | Isi | Hasil |
|---|---|---|
| `POST /api/projects/:id/captions/auto` | `{ language?: 'id'|'en'|'auto', source?: 'all'|'voice'|'clips', origin? }` | job; mengisi `captions` lewat ops, `result: { count, language }` |
| `POST /api/projects/:id/captions/import` | `{ srt, origin? }` | tampilan proyek |
| `GET /api/projects/:id/captions.srt` | | file SRT (UTF-8) |
| `GET` / `POST /api/projects/:id/speech` (`server/features/speech.ts`) | `language?: 'id'|'en'|'auto'` (GET: di alamat, POST: di isi) | GET langsung: `{ media: { [mediaId]: { words: [{ text, start, end }], sounds, exact } }, missing, exact }`, waktu media sumber, disimpan di folder medianya. `missing` = detik yang belum pernah didengarkan; POST = job untuk mendengarkannya. Potongannya dihitung `planCuts` di `shared/speech.ts` dan `cutOps` di `shared/cut.ts`, lalu dikirim sebagai ops biasa |
| `POST /api/media/:id/beats` | | `{ bpm, beats: number[], strong: number[] }` (detik media, disimpan) |
| `GET /api/sfx` | | `[{ id, name, category, duration, url }]` |
| `POST /api/sfx/:id/use` | | Media (audio) siap dipakai `audio.add` |

### YouTube (`server/features/youtube.ts`)
| Rute | Isi | Hasil |
|---|---|---|
| `POST /api/projects/:id/thumbnail` | `{ design }` (`ThumbDesign` di `shared/thumb.ts`) atau bentuk singkat `{ t, title?, style?, yaw?, pitch?, fov?, lens? }` | `{ file, path, url, size, notes }` JPG 1280x720 di bawah 2 MB; `notes` = hal yang membuat sampulnya sulit dibaca di HP |
| `POST /api/projects/:id/thumbnail/base` | `{ design }` | `{ frame, subject, behind, box }`: bahan gambar untuk pratinjau (bendanya sudah dihapus, orangnya sudah dipisahkan); dibaca dari `GET /api/thumb/:file` |
| `GET /api/projects/:id/thumbnail/picks` | | `{ picks: [{ t, score, file }] }`: sampai 6 gambar yang tajam, terang, berwarna, dan saling berbeda |
| `POST /api/projects/:id/youtube` | `{ title?, about?, language?, is360? }` | `{ title, description, tags, chapters: [{ t, name }], checks: [{ ok, text }], srt: { file, url } atau null }` |

### Google Street View (`server/features/streetview.ts`, `shared/streetview.ts`)
| Rute | Isi | Hasil |
|---|---|---|
| `POST /api/projects/:id/streetview/check` | `{ mediaId, t?, from?, to?, width?, source? }` | `{ sources, untimed, source, width, place, course, video: { seconds, fps, track, checks } }` |
| `POST /api/projects/:id/streetview/photo` | `{ mediaId, t, yaw?, stab?, place?: "lat, lon" atau tautan, heading?, source? }` | JPG 360 dengan tanda GPano dan EXIF GPS, `checks` |
| `POST /api/projects/:id/streetview/video` | `{ mediaId, from?, to?, width?, fps?: 'own', stab?, source? }` | pekerjaan; hasilnya MP4 360 tanpa suara dan GPX dengan nama yang sama |

- Tidak ada yang diunggah. `yaw` menjadi tengah foto, dan `heading` adalah arah kompas tengah foto itu; bila tidak diketahui dikosongkan, tidak ditebak.
- `source` = `gps` (GPS di dalam rekaman) atau id rute proyek yang punya jam. Jam media + `route.offset` = jam GPS. Awal video digeser ke detik bulat karena jam di MP4 tidak menyimpan pecahan detik.
- Titik rute yang sudah dijarangkan diisi lagi tiap detik; sela yang lebih panjang dari hasil penjarangan dibiarkan, karena itu berarti GPS-nya terputus.
- Syarat Google (dibaca Desember 2026): [foto](https://support.google.com/maps/answer/7012050) minimal 3840x1920, 2:1, maksimal 75 MB; [video](https://support.google.com/maps/answer/7662671) 2-60 menit, 5 gambar per detik sampai 45 km/jam dan 7 sampai 70 km/jam, jeda GPS maksimal 5 detik; [mengunggah video dan GPX](https://support.google.com/maps/answer/7546470); [tanda foto 360](https://developers.google.com/streetview/spherical-metadata). Halaman bantuan tidak menjelaskan cara Google mencocokkan jam; di [API-nya](https://developers.google.com/streetview/publish/reference/rest/v1/photoSequence/create) jam jejak dan jam video harus bertemu (`NO_OVERLAP_GPS`).

### Tur virtual (`server/features/tour.ts`, `server/lib/tours.ts`, `shared/tour.ts`, `web/src/tur/`)
| Rute | Isi | Hasil |
|---|---|---|
| `GET /api/tours` | | `[{ id, name, places, updatedAt, cover }]` |
| `POST /api/tours` | `{ name }` | `Tour` |
| `GET`, `PUT`, `DELETE /api/tours/:id` | `Tour` lengkap, dengan `rev` yang sedang dilihat | `Tour`; 409 bila `rev` sudah lama. Yang dihapus dipindah ke `trash` |
| `GET /api/tours/:id/photo/:place` | `?w=kecil` | WebP equirectangular 1024 atau 4096 |
| `GET /api/tours/:id/lihat/...` | | berkas halaman yang sama dengan isi paket, untuk pratinjau |
| `POST /api/tours/:id/export` | | pekerjaan; `output` = ZIP, `result.folder` = folder dengan isi yang sama |

- Tur tersimpan di `tours/<id>.json` di tempat penyimpanan, terpisah dari proyek video. Media yang dipakai tur tidak bisa dihapus (`mediaUsers` di `server/lib/store.ts`).
- Halaman hasil harus jalan lewat `file://`. Di sana browser menolak `type="module"` dan `fetch`, dan WebGL menolak tekstur dari file gambar. Karena itu penampilnya satu skrip biasa (`web/dist/tur.js`, dibuat `web/tur.build.ts` saat `npm run build`), dan tiap foto adalah skrip `foto/<nomor>-<lebar>.js` yang memanggil `TUR_FOTO(nama, dataURL)`.
- Foto kecil tampil dulu, lalu yang 4096. Yang 7680 hanya ada bila "Sertakan foto 8K" menyala, dan tidak dimuat di HP.
- `shared/tour-page.ts` berisi semua yang boleh keluar dari komputer pemakai. Id, nama rekaman, jalur file, EXIF, dan GPS tidak ikut; `tests/tour.test.ts` memeriksanya.

### Render (`server/render.ts`, agent utama)
| Rute | Isi | Hasil |
|---|---|---|
| `POST /api/projects/:id/export` | tambah `width?: 3840 | 5760 | 7680` untuk mode 360 | job |
| `POST /api/media/:id/photo` | `{ t, yaw, pitch, roll, fov, lens, stab, w, h, projection? }` | `{ file, path, url, size }` JPG kualitas penuh di folder hasil |
| `POST /api/media/:id/freeze` | `{ t, stabilization? }` | Media gambar (360 tetap 360) untuk bekukan frame |
| `GET /api/projects/:id/frame` | tambah `t`, `w` seperti biasa; memuat semua fitur v2 | JPG |

## Warna lanjutan, efek, zoom, dan titik gerak
- Warna sebagian (`shared/mask.ts`), grup, dan warna seluruh video (`toningOf()` di `shared/color.ts`) dihitung sesudah `clip.color`. Ekspor mengerjakan semuanya dalam satu langkah kernel dengan angka pecahan dan dither halus (`server/lib/grading.ts`); preview memakai shader kembarannya (`TONE_FS`). Rekaman log diubah lebih dulu memakai rumus resmi kameranya (`shared/log.ts`).
- `clip.color` (`shared/color.ts`): LUT, satu warna, roda, kurva, dengan urutan itu, dijadikan satu tabel 33x33x33 oleh `bakeColor()`. Preview memakainya sebagai tekstur 3D, ekspor di dalam kernel yang sama dengan warna dasar. Jangan menghitung warna ini di tempat lain.
- `clip.fx` dan transisi baru: `server/kernel/effects.cl` dan `FX_FS`/`MIX_FS` di `web/src/engine/shaders.ts` harus memakai rumus, jumlah sampel, dan benih acak yang sama. Di mode 360 semuanya dihitung di permukaan bola.
- Urutan per klip: `grade` -> `fx` -> `color` -> denoise -> pertajam.
- Video dan foto biasa memakai `clip.camera`: `yaw`/`pitch` = persen dari tengah gambar, `fov` = persen gambar yang terlihat, `roll` = kemiringan. `flatView()` menjaga tepi kosong tidak pernah terlihat.
- `overlay.keys` menggantikan `x`, `y`, `rotation`, `opacity`; `scale` mengalikan ukuran; `t` = detik sejak overlay mulai. Di UI ubah lewat `web/src/lib/overlay-keys.ts`.
- Arah depan klip 360 di hasil 360 = `fronts()` di `shared/timeline.ts`: arah pembuka kameranya. Klip yang kameranya bergerak lalu dibelah atau dipotong mendapat `clip.take` yang sama, dan semua potongannya memakai depan potongan pertama. Mengarahkan ulang pembuka sebuah potongan mengosongkan `take`-nya. Bila `clip.turnFront` menyala, arah depan mengikuti yaw kamera sepanjang klip (`frontAt()`); miring, zoom, dan lensanya tetap tidak dipakai. Dipakai untuk rekaman berjalan yang berbelok, supaya penonton selalu melihat ke arah jalan.
- Media biasa di hasil 360 menjadi layar datar yang melayang di depan (`Graph.screen`).
- JPEG selalu dibuat lewat `Graph.jpeg()`; tanpa itu warnanya bergeser karena JPEG memakai matriks BT.601.

## Rumus tampilan (preview harus sama dengan `server/kernel/`)
- Lihat `server/kernel/reframe.cl` (`grade`, sensor) dan `server/kernel/compose.cl` (lapisan).
- Overlay berjangkar: `anchorPoint()`; bila `visible` false overlay tidak tampil; selain itu digeser `(x - W/2, y - H/2)` dari posisi biasanya.
- Caption: `captionAt()` lalu `drawCaption()`, selalu di atas semua overlay.
- `motionBlur` dan `denoise` tidak perlu tampil di preview; beri keterangan.
