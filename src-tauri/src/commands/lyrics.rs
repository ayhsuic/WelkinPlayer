// Copyright 2026 Atemukesu
// SPDX-License-Identifier: GPL-3.0-only

//! Lyric persistence.
//!
//! Provider search, matching, QRC decoding and TTML serialization all live in
//! the frontend (`src/lyrics`); the webview only needs the cross-origin HTTP
//! proxy in [`crate::core::compat`]. This module keeps the two things the
//! webview cannot do itself: deriving the `.lrc` sidecar path and writing the
//! lyric back to the source.

use tauri::AppHandle;

use super::media::{asset_hash, lyric_path, resolve_cache_dir, write_lyric};
use crate::core::error::AppError;
use crate::data::backend::backend_for;

/// The same-named `.lrc` sidecar path for an audio path, mirroring the Rust
/// reader/writer so the editor never re-derives the rule itself.
#[tauri::command]
pub fn lyric_sidecar_path(path: String) -> Option<String> {
    lyric_path(&path).ok()
}

/// Outcome of [`save_track_lyrics`]: the local cache always succeeds, while the
/// WebDAV sidecar upload is best-effort and reported so the UI can warn.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricSaveResult {
    /// Whether the `.lrc` sidecar was uploaded to WebDAV.
    pub uploaded: bool,
    /// Upload error message when WebDAV is configured but the write failed.
    pub upload_error: Option<String>,
}

/// Persist a fetched lyric: local cache first, then the WebDAV sidecar.
///
/// The WebDAV upload is best-effort — a missing server or a failed write must
/// never break playback, because the local cache already holds the lyrics. The
/// result reports that failure so the caller can warn instead of pretending the
/// write went through.
#[tauri::command]
pub async fn save_track_lyrics(
    app: AppHandle,
    source_id: String,
    path: String,
    content: String,
) -> Result<LyricSaveResult, AppError> {
    let dir = resolve_cache_dir(&app);
    write_lyric(&dir, &asset_hash(&source_id, &path), &content)?;
    log::info!(
        "lyrics cached for {path} ({} chars)",
        content.chars().count()
    );

    // A writable source mirrors the lyric as a same-named `.lrc` sidecar.
    let backend = match backend_for(&app, &source_id) {
        Ok(backend) => backend,
        Err(error) => {
            log::info!("source unavailable; lyrics cached locally only for {path}: {error}");
            return Ok(LyricSaveResult {
                uploaded: false,
                upload_error: None,
            });
        }
    };

    let remote = match lyric_path(&path) {
        Ok(remote) => remote,
        Err(error) => {
            return Ok(LyricSaveResult {
                uploaded: false,
                upload_error: Some(error.to_string()),
            })
        }
    };

    match backend
        .put(
            &remote,
            "text/plain; charset=utf-8",
            content.as_bytes().to_vec(),
        )
        .await
    {
        Ok(()) => {
            log::info!("lyrics sidecar written for {path}");
            Ok(LyricSaveResult {
                uploaded: true,
                upload_error: None,
            })
        }
        Err(error) => {
            log::warn!("failed to write lyrics sidecar for {path}: {error}");
            Ok(LyricSaveResult {
                uploaded: false,
                upload_error: Some(error.to_string()),
            })
        }
    }
}