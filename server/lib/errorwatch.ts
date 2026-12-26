/** Diimpor paling awal oleh server/index.ts, supaya galat saat membaca proyek dan media ikut tercatat untuk laporan masalah. */
import { watchErrors } from './errorlog.ts';

watchErrors();
