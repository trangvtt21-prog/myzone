const MAX_CHARS = 400_000;

/** Shrinks a chosen picture to a small JPEG that can be stored with the item. Returns null when it is not a readable picture. */
export async function smallPicture(file: File, width = 960): Promise<string | null> {
  let image: ImageBitmap;
  try { image = await createImageBitmap(file); } catch { return null; }
  for (let w = Math.min(width, image.width), quality = 0.82; w > 80; w = Math.round(w * 0.8), quality = 0.72) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = Math.max(1, Math.round((image.height * w) / image.width));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.length <= MAX_CHARS) return url;
  }
  return null;
}
