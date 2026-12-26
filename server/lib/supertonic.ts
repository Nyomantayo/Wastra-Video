/** Suara AI Supertonic 3. Dipasang oleh scripts/setup-voices.ts, keterangan lisensi di docs/THIRD-PARTY-LICENSES.md. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLS } from './paths.ts';

export const SUPERTONIC_DIR = join(TOOLS, 'assets', 'voices', 'supertonic-3');
export const SUPERTONIC_LICENSE = 'OpenRAIL-M, boleh untuk video berbayar';
export const SUPERTONIC_PACKAGES = ['onnxruntime==1.32.0', 'numpy==2.5.5'] as const;
/** Versi model dikunci; file yang berubah di sana tidak ikut terpasang diam-diam. */
export const SUPERTONIC_URL = 'https://huggingface.co/Supertone/supertonic-3/resolve/3cadd1ee6394adea1bd021217a0e650ede09a323/';

/** Nada dasar diukur dari contoh suaranya (Hz), supaya nama di daftar bukan tebakan. */
const TONES: [style: string, label: string][] = [
  ['F1', 'Wanita 1, nada sedang'], ['F2', 'Wanita 2, nada tinggi'], ['F3', 'Wanita 3, nada rendah'], ['F4', 'Wanita 4, cerah'], ['F5', 'Wanita 5, paling rendah'],
  ['M1', 'Pria 1, nada tinggi'], ['M2', 'Pria 2, dalam'], ['M3', 'Pria 3, dalam dan cepat'], ['M4', 'Pria 4, nada sedang'], ['M5', 'Pria 5, paling dalam'],
];
export const SUPERTONIC_VOICES = TONES.map(([style, label]) => ({ id: `supertonic-${style.toLowerCase()}`, label, lang: 'id-ID, en-US', license: SUPERTONIC_LICENSE, style }));
export const stylePath = (style: string) => join(SUPERTONIC_DIR, 'voice_styles', `${style}.json`);

export const SUPERTONIC_FILES: { name: string; size: number; sha256: string }[] = [
  { name: 'onnx/duration_predictor.onnx', size: 3700147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
  { name: 'onnx/text_encoder.onnx', size: 36416150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
  { name: 'onnx/tts.json', size: 8253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
  { name: 'onnx/unicode_indexer.json', size: 277676, sha256: '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f' },
  { name: 'onnx/vector_estimator.onnx', size: 256534781, sha256: '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c' },
  { name: 'onnx/vocoder.onnx', size: 101424195, sha256: '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba' },
  { name: 'voice_styles/F1.json', size: 292046, sha256: 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2' },
  { name: 'voice_styles/F2.json', size: 292423, sha256: '7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6' },
  { name: 'voice_styles/F3.json', size: 290794, sha256: '12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab' },
  { name: 'voice_styles/F4.json', size: 291808, sha256: 'c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b' },
  { name: 'voice_styles/F5.json', size: 291479, sha256: '45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d' },
  { name: 'voice_styles/M1.json', size: 291748, sha256: 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b' },
  { name: 'voice_styles/M2.json', size: 292055, sha256: 'b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50' },
  { name: 'voice_styles/M3.json', size: 290198, sha256: 'ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b' },
  { name: 'voice_styles/M4.json', size: 291522, sha256: 'ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303' },
  { name: 'voice_styles/M5.json', size: 291469, sha256: 'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2' },
];
/**
 * Kecepatan yang diminta ke modelnya. Di luar rentang ini kata-katanya rusak (kecepatan 2: 4 dari 5 kata salah), jadi sisanya
 * dikerjakan dengan memampatkan suaranya tanpa mengubah nada.
 */
export const ownSpeed = (speed: number) => Math.max(0.8, Math.min(1.2, speed));
export const supertonicReady = () => SUPERTONIC_FILES.every((f) => f.name.startsWith('voice_styles/') || existsSync(join(SUPERTONIC_DIR, f.name)));
