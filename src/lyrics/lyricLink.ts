/**
 * Copyright 2026 Atemukesu
 * SPDX-License-Identifier: GPL-3.0-only
 */

//! Derive the WebDAV sidecar location and the platform page for a lyric.
//!
//! The lyric sidecar lives next to the audio file as a same-named `.lrc`
//! (see the Rust `lyric_path` mirror in `src-tauri/src/commands/media.rs`).
//! Provenance tags written by [`tagLyric`](../lib/lyricTag) let us turn an
//! already-saved lyric back into the song's public page.

/** Replace the audio extension with `.lrc`, mirroring the Rust `lyric_path`. */
export function lyricSidecarPath(trackPath: string | null | undefined): string | null {
  if (!trackPath) return null;
  const slash = trackPath.lastIndexOf("/");
  const dir = slash < 0 ? "" : trackPath.slice(0, slash + 1);
  const fileName = slash < 0 ? trackPath : trackPath.slice(slash + 1);
  const dot = fileName.lastIndexOf(".");
  if (dot < 0) return null;
  return `${dir}${fileName.slice(0, dot)}.lrc`;
}

/** Build the public song page for a QQ / NetEase lyric, if one can be derived. */
export function lyricPlatformLink(source: string | null | undefined, sourceId: string | null | undefined): string | null {
  const id = sourceId?.trim();
  if (!id) return null;
  const kind = source?.trim().toLowerCase() ?? "";

  if (kind === "netease" || kind === "ncm") {
    const songId = id.replace(/^(?:ncm|netease)\//i, "");
    return /^\d+$/.test(songId) ? `https://music.163.com/song?id=${songId}` : null;
  }

  if (kind === "qq") {
    // QQ song pages are keyed by the MID (alphanumeric), but some entries only
    // carry the numeric id — both work with the `songDetail` route.
    const mid = id.replace(/^qq\//i, "");
    return mid ? `https://y.qq.com/n/ryqq/songDetail/${encodeURIComponent(mid)}` : null;
  }

  return null;
}
