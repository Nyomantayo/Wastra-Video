import type { OpInput } from '../../../../shared/ops.ts';

export type OverlayPatch = Extract<OpInput, { op: 'overlay.update' }>['patch'];
/** final = pointer dilepas; sebelum itu hanya dicoba di layar. */
export type SetOverlay = (patch: OverlayPatch, final?: boolean) => void;
