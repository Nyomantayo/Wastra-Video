/** Mode penonton: video 360 tetap berputar sambil pandangan digeser bebas, seperti di YouTube. Proyek tidak ikut berubah. */
import { clamp, wrapDeg } from '../../../shared/math.ts';
import { player } from '../engine/player.ts';
import { currentClip } from '../lib/actions.ts';
import { useEditor } from '../state/editor.ts';
import { setUi, useUi } from '../state/ui.ts';
import { FRONT, turn, zoom, type Look } from '../viewer/sphere.ts';
import { viewAt } from './look.ts';

/** Menyeret saat video 360 diputar berarti menoleh. Saat dijeda, menyeret tetap mengatur arah awal klip. */
export const looksAround = () => useUi.getState().looking || (player.playing && useEditor.getState().project?.output === '360' && !!currentClip()?.is360);

export function startLook(from: Look = FRONT) {
  player.setLook(from);
  if (!useUi.getState().looking) setUi({ looking: true });
}
export function stopLook() {
  player.setLook(null);
  if (useUi.getState().looking) setUi({ looking: false });
}
/** Pandangan sekarang; bila modenya belum menyala, diteruskan dari yang sedang tampil supaya gambarnya tidak melompat. */
export function lookNow(): Look {
  if (player.look) return player.look;
  const c = currentClip();
  if (!c?.is360) return FRONT;
  const cam = viewAt(c);
  return { yaw: wrapDeg(cam.yaw - player.frontOf(c.clip, c.source)), pitch: cam.pitch, fov: clamp(cam.fov, 35, 110) };
}
export const lookBy = (from: Look, dx: number, dy: number, longSide: number) => startLook(turn(from, dx, dy, longSide));
export const lookZoom = (delta: number) => startLook(zoom(lookNow(), delta));
