/** Kalibrasi berat di CPU, jadi dijalankan di thread terpisah agar UI tetap responsif. */
import { parentPort, workerData } from 'node:worker_threads';
import { calibrateSeam } from './calibrate.ts';
import { readInsv } from './insv.ts';

const { file, duration, clock } = workerData as { file: string; duration: number; clock: string };
const info = await readInsv(file);
parentPort!.postMessage(await calibrateSeam(file, info!, duration, clock));
