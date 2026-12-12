// Copyright 2026 Atemukesu
// SPDX-License-Identifier: GPL-3.0-only

//! OS integration: Android native bridges and system media controls.

#[cfg(target_os = "android")]
pub mod android;
pub mod fonts;
pub mod media_control;