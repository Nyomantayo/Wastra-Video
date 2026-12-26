# Model penglihatan

Dipasang oleh `npm run setup-vision` dan berjalan di komputer ini saja; gambar tidak pernah dikirim ke luar.
Alamat unduhan, ukuran, dan sha256 tiap berkas ada di `server/lib/vision/models.ts`. File `.onnx` tidak ikut disimpan di git.

| File | Dipakai untuk | Ukuran | Lisensi | Sumber |
|---|---|---|---|---|
| `object_tracking_vittrack_2023sep.onnx` | mengikuti objek dari frame ke frame (VitTrack) | 0,7 MB | Apache 2.0 | https://huggingface.co/opencv/object_tracking_vittrack |
| `person_reid_youtu_2021nov.onnx` | memastikan orang yang diikuti tetap orang yang sama (YouTu ReID) | 106,9 MB | Apache 2.0 | https://huggingface.co/opencv/person_reid_youtureid |
| `object_detection_yolox_2022nov.onnx` | menemukan orang, kendaraan, dan hewan (YOLOX-S) | 35,9 MB | Apache 2.0 | https://huggingface.co/opencv/object_detection_yolox |
| `face_detection_yunet_2023mar.onnx` | menemukan wajah (YuNet) | 0,2 MB | MIT, © Shiqi Yu | https://huggingface.co/opencv/face_detection_yunet |

Pustaka yang ikut dipasang ke `.venv`: OpenCV `opencv-python-headless` (Apache 2.0, 47,8 MB).

Keduanya lisensi bebas: boleh dipakai untuk video pribadi maupun komersial. Bila aplikasi ini dibagikan bersama modelnya, sertakan catatan ini.
Folder `whisper/` (bila ada) milik fitur teks otomatis dan punya catatannya sendiri.
Folder `translate/` (bila ada) berisi penerjemah teks: model Hy-MT3 1.8B (Apache 2.0, © Tencent) dan llama.cpp (MIT). Folder `matte/` berisi penghapus latar: Longpipe dan BiRefNet (keduanya MIT).
