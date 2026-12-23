// Copyright 2026 Atemukesu
// SPDX-License-Identifier: GPL-3.0-only

//! Commands this fork's frontend still calls after the upstream backend merge.
//!
//! `playback_set_repeat` is upstream's `playback_cycle_repeat` made explicit:
//! this fork's play-mode picker selects a mode directly instead of cycling.

use tauri::State;

use crate::core::error::AppError;
use crate::playback::context::{PlaybackContext, RepeatMode};

/// Set the repeat mode explicitly (`off` / `all` / `one`).
///
/// Mirrors [`PlaybackContext::cycle_repeat`]'s normalisation: picking `one`
/// turns shuffle off, because "repeat one" and "shuffle" cannot both apply.
#[tauri::command]
pub fn playback_set_repeat(context: State<PlaybackContext>, mode: RepeatMode) -> Result<(), AppError> {
    context.set_repeat(mode);
    Ok(())
}
