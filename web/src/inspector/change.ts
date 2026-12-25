import type { OpInput } from '../../../shared/ops.ts';
import { commit, setDraft } from '../state/editor.ts';

export type ClipPatch = Extract<OpInput, { op: 'clip.update' }>['patch'];
/** Pengubah satu klip; final = false hanya pratinjau selama pengatur digeser. */
export const changeClip = (id: string) => (patch: ClipPatch, final = true) => {
  const ops: OpInput[] = [{ op: 'clip.update', id, patch }];
  if (final) commit(ops); else setDraft(ops);
};
