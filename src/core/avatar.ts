/**
 * Copyright 2026 Atemukesu
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { AVATAR_HISTORY_LIMIT } from "./profile";

/** Square edge of a stored avatar, in pixels. */
const AVATAR_EDGE = 192;
/** JPEG quality: 0.72 keeps a 192px portrait around 8–20 KB. */
const AVATAR_QUALITY = 0.72;

/**
 * Turn a picked image file into a square, centre-cropped, compressed data URL
 * small enough to live inside the profile document. Throws when the file is not
 * a decodable image.
 */
export async function fileToAvatar(file: File): Promise<string> {
  const bitmap = await loadBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;

  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_EDGE;
  canvas.height = AVATAR_EDGE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, AVATAR_EDGE, AVATAR_EDGE);
  if ("close" in bitmap && typeof bitmap.close === "function") bitmap.close();

  const url = canvas.toDataURL("image/jpeg", AVATAR_QUALITY);
  if (!url.startsWith("data:image/")) throw new Error("encode failed");
  return url;
}

/** Decode through `createImageBitmap` when present, else an `<img>` fallback. */
async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") return createImageBitmap(file);
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("decode failed"));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export { AVATAR_HISTORY_LIMIT };
