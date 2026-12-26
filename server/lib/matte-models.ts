/** Model penghapus latar. Dipasang oleh scripts/setup-matte.ts, keterangan lisensi di docs/THIRD-PARTY-LICENSES.md. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { installHint } from './errors.ts';
import { TOOLS } from './paths.ts';
import { PACKAGES, PYTHON } from './vision/models.ts';

const HF = 'https://huggingface.co/', LONGPIPE = `${HF}Longpipe/longpipe/resolve/521aefefe13e238aeb8bab0916e6dfe2456bbdd1/onnx/xl/`;
export const MATTE_DIR = join(TOOLS, 'assets', 'models', 'matte');
export const MATTE_FILES = [
  { name: 'longpipe_xl_landscape.onnx', url: `${LONGPIPE}matting_landscape.onnx`, size: 29198204, sha256: '9ee02f5a73df90d5b62af667eaf57ca85a4065e7fe676e845d4a28d410f56daa', license: 'MIT (Longpipe)' },
  { name: 'longpipe_xl_portrait.onnx', url: `${LONGPIPE}matting_portrait.onnx`, size: 29198204, sha256: '4dd089eb2d4257f055fb782eda71cf7339a996c517cc73fb48a996bdc7261771', license: 'MIT (Longpipe)' },
  { name: 'birefnet_lite_fp16.onnx', url: `${HF}onnx-community/BiRefNet_lite-ONNX/resolve/de15b22ba131738a16dff04aab8bdf8dc32e3ac1/onnx/model_fp16.onnx`, size: 114538221, sha256: 'd39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402', license: 'MIT (BiRefNet)' },
] as const;
export const MATTE_PACKAGES = PACKAGES;
/**
 * ONNX Runtime untuk GPU merek apa pun lewat DirectML. Dipasang di folder tersendiri: nama paket Pythonnya sama dengan
 * versi CPU yang dipakai suara AI dan pelacak objek, jadi bila dicampur salah satunya rusak.
 */
export const GPU_RUNTIME = join(TOOLS, '.venv', 'ort-directml'), GPU_PACKAGE = 'onnxruntime-directml==1.24.4';
export const matteReady = () => existsSync(PYTHON) && MATTE_FILES.every((f) => existsSync(join(MATTE_DIR, f.name)));
export const matteGpu = () => existsSync(join(GPU_RUNTIME, 'onnxruntime', 'capi', 'DirectML.dll'));
export const MATTE_HINT = installHint('Penghapus latar');
