/** “Komputer & fitur”: memeriksa komputer dan memasang fitur pilihan dari dalam aplikasi. */
import { on } from '../http.ts';
import { installExtra, listExtras } from '../lib/extras.ts';
import { forgetFfmpeg } from '../lib/ffmpeg-check.ts';
import { relocateFfmpeg } from '../lib/ffmpeg.ts';
import { recheckGpu } from '../lib/gpu.ts';
import { pcInfo } from '../lib/pc.ts';

on('GET', '/api/pc', () => pcInfo());
/** Setelah pemakai memperbarui driver atau memasang FFmpeg sendiri. */
on('POST', '/api/pc/check', async () => { relocateFfmpeg(); forgetFfmpeg(); await recheckGpu(); return pcInfo(true); });
on('GET', '/api/extras', () => listExtras());
/** Membalas pekerjaan `install`; batalkan lewat /api/jobs/:id/cancel. Dipanggil lagi = melanjutkan unduhan yang terputus. */
on('POST', '/api/extras/:id/install', ({ p }) => installExtra(p[0]!));
