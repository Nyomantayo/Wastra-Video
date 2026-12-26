/** Mengisi bagian yang dihapus di benang sendiri, supaya server tetap menjawab selama beberapa detik perhitungannya. */
import { parentPort, workerData } from 'node:worker_threads';
import { patchFill } from './patch-fill.ts';

const { px, w, h, mask } = workerData as { px: Uint8Array; w: number; h: number; mask: Uint8Array };
patchFill(px, w, h, mask);
parentPort!.postMessage(px);
