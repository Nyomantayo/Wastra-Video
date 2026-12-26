/** Bagian Chrome/Edge yang belum ada di daftar tipe TypeScript. */
declare class MediaStreamTrackProcessor<T extends VideoFrame | AudioData = VideoFrame | AudioData> {
  constructor(init: { track: MediaStreamTrack; maxBufferSize?: number });
  readonly readable: ReadableStream<T>;
}
declare class CaptureController extends EventTarget { setFocusBehavior(b: 'focus-captured-surface' | 'no-focus-change'): void }
interface Window { documentPictureInPicture?: { requestWindow(o?: { width?: number; height?: number; disallowReturnToOpener?: boolean }): Promise<Window>; readonly window: Window | null } }
