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
| [FFmpeg](https://ffmpeg.org/legal.html) 8.1.2, [*full shared* build by Gyan Doshi](https://github.com/GyanD/codexffmpeg/releases/tag/8.1.2) | Reading, processing, and exporting video | GPL 3.0. Downloaded by the user from inside the app and run as a separate program. Another FFmpeg 8 or 9 already on the PC works too |
| [Intel CPU Runtime for OpenCL](https://pypi.org/project/intel-opencl-rt/) and [oneTBB](https://github.com/uxlfoundation/oneTBB) | Exporting without a graphics card. Optional | Intel End User License Agreement for Developer Tools (proprietary, free of charge, commercial use allowed) and Apache 2.0. The license texts are saved next to the files |
| [Python](https://www.python.org/) 3.13, [official NuGet package](https://www.nuget.org/packages/python) | Running the voice and vision features when the PC has no suitable Python | PSF License 2.0 |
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
| [RIFE](https://github.com/hzwer/Practical-RIFE) v4.6, in the ncnn format of [rife-ncnn-vulkan](https://github.com/nihui/rife-ncnn-vulkan) | In-between pictures for smooth slow motion. Optional | MIT, © Zhewei Huang (hzwer) |
| [YuNet](https://huggingface.co/opencv/face_detection_yunet) | Face detection | MIT, © Shiqi Yu |

## Camera log profiles

The conversions for Sony S-Log3, Canon Log 3, Panasonic V-Log, Apple Log, and DJI D-Log in `shared/log.ts` are our own code, written from the formulas that the manufacturers publish in their technical papers. No LUT file from any manufacturer is included. Insta360 I-Log has no published formula, so users add Insta360's own LUT themselves.

## In the ready-to-run package

The ZIP file and the installer contain more than this repository:

| Component | License |
|---|---|
| [Node.js](https://github.com/nodejs/node/blob/main/LICENSE) for Windows, unmodified | MIT, plus the licenses of the libraries inside it |
| The npm packages the app needs while running | MIT, ISC, BSD, Apache 2.0, or MPL 2.0 |
| [Inno Setup](https://jrsoftware.org/files/is/license.txt), installer only | Inno Setup License, commercial use allowed |
| [Indonesian translation for Inno Setup](https://github.com/jrsoftware/issrc/tree/main/Files/Languages/Unofficial) by MozaikTM and Edward Tie, in `scripts/installer/Indonesian.isl` | Part of Inno Setup |

`scripts/make-package.ts` collects every license text into `LISENSI-PIHAK-KETIGA.txt` inside the package, and stops when an npm package has a license nobody has approved yet.

FFmpeg, Piper, the Intel runtime, and the models are **not** in the package. Users download them from the original source, from inside the app. If you add any of them to a package yourself:

- **FFmpeg and Piper (GPL):** include the GPL text and a way to get the source code.
- **Intel CPU Runtime for OpenCL:** follow the redistribution terms in its license.
- **Indonesian voice (CC BY-NC-SA):** leave it out of anything you sell, and credit the source.
- **Everything else:** include the license texts and copyright notices.
