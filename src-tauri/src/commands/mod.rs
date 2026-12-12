// Copyright 2026 Atemukesu
// SPDX-License-Identifier: GPL-3.0-only

//! Tauri command handlers exposed to the frontend.
//!
//! Every command returns `Result<T, AppError>` so failures reach the frontend
//! as structured `{ code, message }` payloads. Domain-specific commands live in
//! submodules (e.g. [`webdav`]) and are registered in `run()` via
//! `tauri::generate_handler!`.

pub mod covers;
pub mod neteasecover;
pub mod qqcover;
pub mod editor;
pub mod lyrics;
pub mod media;
pub mod profile;
pub mod sources;
pub mod sponsor;
#[cfg(any(desktop, target_os = "android"))]
pub mod smart_transition;
pub mod webdav;

use crate::core::error::AppError;

/// Connectivity probe for the frontend <-> Rust IPC channel.
///
/// Returns `"pong"`; used to verify that `invoke("ping")` reaches Rust and
/// that the response travels back to the frontend.
#[tauri::command]
pub fn ping() -> Result<String, AppError> {
    log::debug!("ping received");
    Ok("pong".to_string())
}

/// Bridges frontend diagnostics into the Rust log.
///
/// The webview console is easy to miss when the app runs in a window, so the
/// frontend routes its pipeline traces through here to land on the same stderr
/// stream as the backend under `tauri dev`.
#[tauri::command]
pub fn log_message(level: String, message: String) -> Result<(), AppError> {
    let message = message.trim();

    if message.is_empty() {
        return Ok(());
    }

    match level.as_str() {
        "warn" => log::warn!("{message}"),
        "error" => log::error!("{message}"),
        _ => log::info!("{message}"),
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_returns_pong() {
        assert_eq!(ping().unwrap(), "pong");
    }



    #[test]
    fn error_serializes_to_structured_payload() {
        let error = AppError::invalid_argument("message", "must not be empty");
        let json = serde_json::to_value(&error).unwrap();
        assert_eq!(json["code"], "INVALID_ARGUMENT");
        assert_eq!(
            json["message"],
            "invalid argument `message`: must not be empty"
        );
    }
}
