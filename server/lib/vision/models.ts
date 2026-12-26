/** Daftar model penglihatan. Dipasang oleh scripts/setup-vision.ts, keterangan lisensi di assets/models/LISENSI.md. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { installHint, UserError } from '../errors.ts';
import { TOOLS } from '../paths.ts';

export const MODELS_DIR = join(TOOLS, 'assets', 'models');
export const PYTHON = join(TOOLS, '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
/** Juga dipakai pencari waktu kata (scripts/align_worker.py). */
export const NUMPY = 'numpy==2.5.5';
export const PACKAGES = [NUMPY, 'onnxruntime==1.32.0', 'opencv-python-headless==5.1.0.95'];
const HF = 'https://huggingface.co/opencv';
export const MODELS = [
  { name: 'object_tracking_vittrack_2023sep.onnx', label: 'VitTrack (pelacak objek)', license: 'Apache 2.0', size: 714_726, sha256: '2990f0b7cd44d92afa48cd97db6de7be113fc1d9594fddb74e2725c10478e91d', url: `${HF}/object_tracking_vittrack/resolve/868e4c941984c6363594ec34ee1c3ba0b75378a3/` },
  { name: 'face_detection_yunet_2023mar.onnx', label: 'YuNet (wajah)', license: 'MIT', size: 232_589, sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4', url: `${HF}/face_detection_yunet/resolve/3cc26e7f1014a5ee5d74a42acee58bafc9d0a310/` },
  { name: 'object_detection_yolox_2022nov.onnx', label: 'YOLOX-S (orang, kendaraan, hewan)', license: 'Apache 2.0', size: 35_858_002, sha256: 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063', url: `${HF}/object_detection_yolox/resolve/78c368f74ce73ee28fc7a1be418a598c71b58b52/` },
  { name: 'person_reid_youtu_2021nov.onnx', label: 'YouTu ReID (membedakan orang)', license: 'Apache 2.0', size: 106_878_407, sha256: '0579683334d4b9440221606dcb461656dd0dc64143b18f48faedaced9b4f580d', url: `${HF}/person_reid_youtureid/resolve/b7bb1eda63dd4035eb7fa48d13d31b818877fc1a/` },
];
export const HINT = installHint('Fitur penglihatan (lacak objek, deteksi wajah)');

export const visionReady = () => existsSync(PYTHON) && existsSync(join(TOOLS, '.venv', process.platform === 'win32' ? 'Lib/site-packages/cv2' : 'lib')) && MODELS.every((m) => existsSync(join(MODELS_DIR, m.name)));
export function requireVision(): void { if (!visionReady()) throw new UserError(HINT, 503, 'vision'); }
