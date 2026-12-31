export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

const LIMIT = 500;
const sizes = new Map<string, ImageSize>();

/** The size an image had last time, so a row that mounts again starts at its final size. */
export function readImageSize(key: string): ImageSize | null {
  return sizes.get(key) ?? null;
}

/**
 * Keeps and returns the size to draw. A later load of the same picture reports the bitmap
 * downsampled for its frame (969 for 970 wide), so only a changed shape replaces the kept size:
 * following those would resize the frame, which loads again, and so on.
 */
export function rememberImageSize(key: string, size: ImageSize): ImageSize {
  const { width, height } = size;
  const kept = sizes.get(key);
  if (!(width > 0) || !(height > 0)) return kept ?? size;
  const next =
    kept && Math.abs((kept.width * height) / (kept.height * width) - 1) < 0.01
      ? kept
      : { width, height };
  // Re-inserted, so the oldest unused entry is the one that goes.
  sizes.delete(key);
  sizes.set(key, next);
  if (sizes.size > LIMIT) sizes.delete(sizes.keys().next().value!);
  return next;
}
