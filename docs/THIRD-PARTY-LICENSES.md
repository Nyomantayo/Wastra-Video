# Third-party licenses

The Wastra Video code is released under the [MIT License](../LICENSE). The components below belong to their respective authors and keep their own licenses.

## Included in this repository

| Component | Location | License |
|---|---|---|
| 52 font families from Google Fonts | `assets/fonts/` | 47 under the SIL Open Font License 1.1 and 5 under Apache 2.0. See the [list of owners](../assets/fonts/LISENSI.md). Full texts are in `assets/fonts/lisensi/` |
| 22 sound effects | `assets/sfx/` | CC0 1.0. Generated from formulas by `scripts/make-sfx.ts`, with no third-party recordings |

## Downloaded during installation

These components are **not** stored in this repository. Each one is downloaded to your PC from its original source.

### Programs and libraries

| Component | Used for | License |
|---|---|---|
| [FFmpeg](https://ffmpeg.org/legal.html), *full* build from gyan.dev | Reading, processing, and exporting video | GPL 3.0. Installed by the user and run as a separate program |
| [Piper](https://github.com/OHF-Voice/piper1-gpl) | AI voices | GPL 3.0 or later. Run as a separate process |
| [rife-ncnn-vulkan](https://github.com/nihui/rife-ncnn-vulkan) | Running RIFE on the graphics card. Optional, run as a separate process. Uses [ncnn](https://github.com/Tencent/ncnn) (BSD 3-Clause), and its Windows package contains the OpenMP runtime of Microsoft Visual C++, which is redistributable | MIT, © nihui |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | Running the voice and vision models | MIT |
| [OpenCV](https://github.com/opencv/opencv-python) | Object tracking and face detection | Apache 2.0 |
| [NumPy](https://github.com/numpy/numpy) | Numeric processing in Python | BSD 3-Clause |
| React, Zustand, Zod, Model Context Protocol SDK, `@napi-rs/canvas` | Interface and server | MIT |
| [Lucide](https://lucide.dev/license) | Icons | ISC |

Other npm packages use the MIT, ISC, BSD, Apache 2.0, or MPL 2.0 license. The exact list is in `package-lock.json`.

### Models

| Model | Used for | License |
|---|---|---|
| [Piper `id_ID-news_tts`](https://huggingface.co/rhasspy/piper-voices/tree/main/id/id_ID/news_tts/medium) | Indonesian AI voice | **CC BY-NC-SA 4.0, non-commercial use only.** Follows the license of its [training data](https://github.com/s-sakti/data_indsp_news_tts) |
| [Piper `en_US-kristin`](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/kristin/medium) | English AI voice | Public domain (LibriVox recordings) |
| [Whisper](https://huggingface.co/ggerganov/whisper.cpp) by OpenAI | Speech recognition | MIT |
| [Silero VAD](https://huggingface.co/ggml-org/whisper-vad) | Finding the parts that contain speech | MIT |
| [VitTrack](https://huggingface.co/opencv/object_tracking_vittrack) | Object tracking | Apache 2.0 |
| [YouTu ReID](https://huggingface.co/opencv/person_reid_youtureid) | Telling people apart | Apache 2.0 |
| [YOLOX](https://huggingface.co/opencv/object_detection_yolox) | Detecting people, vehicles, and animals | Apache 2.0 |
| [RIFE](https://github.com/hzwer/Practical-RIFE) v4.6, in the ncnn format of [rife-ncnn-vulkan](https://github.com/nihui/rife-ncnn-vulkan) | In-between pictures for smooth slow motion. Optional, `npm run setup-slowmo` | MIT, © Zhewei Huang (hzwer) |
| [YuNet](https://huggingface.co/opencv/face_detection_yunet) | Face detection | MIT, © Shiqi Yu |

## Camera log profiles

The conversions for Sony S-Log3, Canon Log 3, Panasonic V-Log, Apple Log, and DJI D-Log in `shared/log.ts` are our own code, written from the formulas that the manufacturers publish in their technical papers. No LUT file from any manufacturer is included. Insta360 I-Log has no published formula, so users add Insta360's own LUT themselves.

## If you share a ready-to-run package

This repository only contains code, fonts, and sound effects. You take on more obligations if you share a package that already includes `node_modules`, `.venv`, FFmpeg, or the models:

- **FFmpeg and Piper (GPL):** include the GPL text and a way to get the source code.
- **Indonesian voice (CC BY-NC-SA):** leave it out of anything you sell, and credit the source.
- **Everything else:** include the license texts and copyright notices.

The easiest option is to leave them out and let users download them with the `npm run setup-...` commands.
