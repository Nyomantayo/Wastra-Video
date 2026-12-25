import type { DragEvent } from 'react';
import type { Media } from '../../../shared/project.ts';

/** Media yang sedang ditarik; dataTransfer tidak bisa dibaca selama dragover, jadi disimpan di sini. */
let dragging: Media | null = null;
export const draggedMedia = () => dragging;
export function startMediaDrag(e: DragEvent, m: Media) {
  dragging = m;
  e.dataTransfer.setData('application/x-editor360-media', m.id);
  e.dataTransfer.effectAllowed = 'copy';
  window.addEventListener('dragend', () => { dragging = null; }, { once: true });
}
