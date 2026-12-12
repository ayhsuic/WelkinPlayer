// Copyright 2026 Atemukesu
// SPDX-License-Identifier: GPL-3.0-only

//! Commands the merged-in upstream backend removed but this fork's frontend
//! still calls.
//!
//! Upstream moved lyric fetching into provider-specific commands
//! (`lyric_fetch_netease` / `lyric_fetch_qq` / `lyric_fetch_amll`) that resolve
//! and shape responses in Rust. The fork's frontend still builds URLs itself and
//! only needs transport, so the generic tunnel is kept here unchanged.
//!
//! `playback_set_repeat` is upstream's `playback_cycle_repeat` made explicit:
//! this fork's play-mode picker selects a mode directly instead of cycling.

use std::time::Duration;

use reqwest::{header, Client, Url};
use tauri::State;

use crate::core::error::AppError;
use crate::playback::context::{PlaybackContext, RepeatMode};

/// A desktop browser UA; the music platforms reject the default agent.
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
     (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/// Hosts the lyric tunnel is allowed to reach.
const ALLOWED_HOSTS: [&str; 3] = ["api.amll.dev", "music.163.com", "c.y.qq.com"];

fn http_client() -> Result<Client, AppError> {
    Ok(Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .user_agent(USER_AGENT)
        .build()?)
}

/// GET a lyric-provider URL and return the response body as text.
///
/// The frontend builds the URL (query parameters, encoding); Rust only performs
/// transport so the webview never hits CORS. `referer` is required by some
/// platforms and is passed through unchanged.
#[tauri::command]
pub async fn lyric_http_get(url: String, referer: Option<String>) -> Result<String, AppError> {
    let parsed = Url::parse(&url)
        .map_err(|error| AppError::invalid_argument("url", format!("无效的歌词接口地址：{error}")))?;
    if parsed.scheme() != "https" {
        return Err(AppError::invalid_argument("url", "歌词接口必须使用 https"));
    }
    let host = parsed.host_str().unwrap_or_default();
    if !ALLOWED_HOSTS.contains(&host) {
        return Err(AppError::invalid_argument(
            "url",
            format!("不允许的歌词来源：{host}"),
        ));
    }

    log::info!("lyric http GET {}", parsed.as_str());

    let http = http_client()?;
    let mut request = http.get(parsed);
    if let Some(referer) = referer.filter(|value| !value.is_empty()) {
        request = request.header(header::REFERER, referer);
    }

    let response = request.send().await?;
    let status = response.status();
    if !status.is_success() {
        let bytes = response.bytes().await.unwrap_or_default();
        let body = String::from_utf8_lossy(&bytes);
        let preview: String = body.chars().take(200).collect();
        log::warn!("lyric http {status}: {preview}");
        return Err(AppError::other(format!("歌词接口返回 {status}")));
    }

    // Decode the bytes as UTF-8 explicitly. QQ answers with `text/html` and no
    // charset, and these payloads are UTF-8; going through a guessed legacy
    // encoding would turn the Chinese/Japanese text into mojibake.
    let bytes = response.bytes().await?;
    let body = String::from_utf8_lossy(&bytes).into_owned();
    log::info!("lyric http {status} -> {} chars", body.chars().count());
    Ok(body)
}

/// Set the repeat mode explicitly (`off` / `all` / `one`).
///
/// Mirrors [`PlaybackContext::cycle_repeat`]'s normalisation: picking `one`
/// turns shuffle off, because "repeat one" and "shuffle" cannot both apply.
#[tauri::command]
pub fn playback_set_repeat(context: State<PlaybackContext>, mode: RepeatMode) -> Result<(), AppError> {
    context.set_repeat(mode);
    Ok(())
}
