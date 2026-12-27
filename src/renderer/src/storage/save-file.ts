// Saving a copy of a file from the browser / phone app. Phones get the system
// share sheet ("Save to Files", Drive, mail…), which works in an installed iOS
// app where plain downloads often do not; computers get a normal download.
// No file-system API is used: the user always chooses where the copy goes.

export type SaveResult = 'shared' | 'downloaded' | 'canceled';

const prefersShare = () =>
  typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
  && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export async function saveFile(name: string, blob: Blob): Promise<SaveResult> {
  if (prefersShare()) {
    try {
      const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        return 'shared';
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return 'canceled';
      // NotAllowedError etc.: fall back to a download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return 'downloaded';
}
