/** Model penerjemah. Dipasang oleh scripts/setup-translate.ts, keterangan lisensi di docs/THIRD-PARTY-LICENSES.md. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { installHint } from './errors.ts';
import { TOOLS } from './paths.ts';

export const TRANSLATE_DIR = join(TOOLS, 'assets', 'models', 'translate');
export const TRANSLATE_MODEL = {
  name: 'Hy-MT3-1.8B-Q4_K_M.gguf', url: 'https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/02969629feae5b30a9c084179517a5de188f8862/Hy-MT3-1.8B-Q4_K_M.gguf',
  size: 1348432160, sha256: 'bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942', license: 'Apache-2.0 (Tencent Hy-MT3)',
} as const;
/** llama.cpp versi Vulkan: jalan di GPU merek apa pun, dan di prosesor bila tidak ada GPU. */
export const TRANSLATE_ENGINE = {
  name: 'llama-b13718-bin-win-vulkan-x64.zip', url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13718/llama-b13718-bin-win-vulkan-x64.zip',
  size: 31191918, sha256: '5d23e70dfc05201518b05ec7d5b3f475c8a068febf9faf86e79d6d717597f5af', license: 'MIT (llama.cpp)', build: 'b13718',
} as const;
export const TRANSLATE_PROGRAM = join(TRANSLATE_DIR, 'llama', 'llama-server.exe');
export const translateReady = () => process.platform === 'win32' && existsSync(TRANSLATE_PROGRAM) && existsSync(join(TRANSLATE_DIR, TRANSLATE_MODEL.name));
export const TRANSLATE_HINT = process.platform === 'win32'
  ? installHint('Penerjemah teks')
  : 'Penerjemah bawaan baru tersedia untuk Windows.';
