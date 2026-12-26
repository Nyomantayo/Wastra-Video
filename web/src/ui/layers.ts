/** Jendela dan menu yang sedang terbuka, yang paling atas terakhir. Escape hanya menutup yang teratas, dan pintasan editor diam selama ada isinya. */
const open: object[] = [];
export function openLayer(): { top: () => boolean; close: () => void } {
  const me = {};
  open.push(me);
  return { top: () => open.at(-1) === me, close: () => { const i = open.indexOf(me); if (i >= 0) open.splice(i, 1); } };
}
export const layerOpen = () => open.length > 0;
