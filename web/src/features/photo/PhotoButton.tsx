import { Camera, MapPinned, Snowflake } from 'lucide-react';
import { useCurrentClip } from '../../lib/actions.ts';
import { setUi } from '../../state/ui.ts';
import { IconButton } from '../../ui/kit.tsx';
import { openMenu } from '../../ui/Menu.tsx';
import { freezeFrame } from './photo.ts';

export function PhotoButton() {
  const c = useCurrentClip(), video = !!c?.media && c.media.kind !== 'image';
  return <IconButton icon={Camera} tip="Foto dan bekukan gambar" disabled={!c?.media} onClick={(e) => openMenu(e, [
    { label: 'Simpan sebagai foto', icon: Camera, run: () => setUi({ dialog: 'photo' }) },
    { label: 'Bekukan gambar 2 detik', icon: Snowflake, disabled: !video, run: () => void freezeFrame() },
    ...(c?.is360 ? [{ label: 'Siapkan untuk Google Street View', icon: MapPinned, run: () => setUi({ dialog: 'streetview' }) }] : []),
  ])} />;
}
